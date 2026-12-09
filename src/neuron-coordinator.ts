import { DurableObject } from "cloudflare:workers";
import {
  GENERATION_NEURON_CEILING,
  MAX_DAILY_NEURON_CEILING,
  NEURON_COORDINATOR_INSTANCE,
  resolveDailyNeuronCeiling,
  resolvePerPollDailyNeuronCeiling,
} from "./ai-budget";

export { NEURON_COORDINATOR_INSTANCE };
const DAY_STATE_KEY = "day";
const SCOPE_KEY_PREFIX = "scope:";
const SCOPE_KEY_RE = /^[a-zA-Z0-9:_-]{1,128}$/;

export interface DailyNeuronState {
  utcDay: string;
  reserved: number;
}

export function utcDayKey(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function parseDailyNeuronState(raw: unknown): DailyNeuronState | "absent" | "malformed" {
  if (raw == null) return "absent";
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return "malformed";
    }
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "malformed";
  const rec = value as Record<string, unknown>;
  if (typeof rec.utcDay !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(rec.utcDay)) return "malformed";
  const dayMs = Date.parse(`${rec.utcDay}T00:00:00.000Z`);
  if (!Number.isFinite(dayMs) || utcDayKey(dayMs) !== rec.utcDay) return "malformed";
  if (typeof rec.reserved !== "number" || !Number.isFinite(rec.reserved) || rec.reserved < 0) {
    return "malformed";
  }
  return { utcDay: rec.utcDay, reserved: rec.reserved };
}

/**
 * Pure UTC-day reservation. Malformed state fails closed. Reservations are never refunded.
 */
export function tryReserveDailyNeurons(
  raw: unknown,
  neurons: number,
  now: number,
  ceiling = GENERATION_NEURON_CEILING,
): { ok: true; next: DailyNeuronState } | { ok: false } {
  if (!Number.isFinite(neurons) || neurons < 0) return { ok: false };
  if (!Number.isFinite(ceiling) || ceiling <= 0) return { ok: false };
  const parsed = parseDailyNeuronState(raw);
  if (parsed === "malformed") return { ok: false };
  const day = utcDayKey(now);
  const current =
    parsed === "absent" || parsed.utcDay !== day ? { utcDay: day, reserved: 0 } : parsed;
  if (current.reserved + neurons > ceiling) return { ok: false };
  return { ok: true, next: { utcDay: day, reserved: current.reserved + neurons } };
}

export function normalizeScopeMetaKey(scopeKey: string): string | null {
  if (typeof scopeKey !== "string") return null;
  const trimmed = scopeKey.trim();
  if (!SCOPE_KEY_RE.test(trimmed)) return null;
  return `${SCOPE_KEY_PREFIX}${trimmed}`;
}

/**
 * Pure atomic reservation across both the global UTC-day ledger and a per-scope
 * (e.g. per-conversation) UTC-day ledger. Both must succeed or neither commits.
 * Malformed state on either side fails closed. Reservations are never refunded.
 */
export function tryReserveScopedDailyNeurons(
  globalRaw: unknown,
  scopeRaw: unknown,
  neurons: number,
  now: number,
  globalCeiling = GENERATION_NEURON_CEILING,
  scopeCeiling = globalCeiling,
): { ok: true; nextGlobal: DailyNeuronState; nextScope: DailyNeuronState } | { ok: false } {
  if (!Number.isFinite(scopeCeiling) || scopeCeiling <= 0 || scopeCeiling > MAX_DAILY_NEURON_CEILING) {
    return { ok: false };
  }
  const effectiveScopeCeiling = Math.min(scopeCeiling, globalCeiling);
  const globalRes = tryReserveDailyNeurons(globalRaw, neurons, now, globalCeiling);
  if (!globalRes.ok) return { ok: false };
  const scopeRes = tryReserveDailyNeurons(scopeRaw, neurons, now, effectiveScopeCeiling);
  if (!scopeRes.ok) return { ok: false };
  return { ok: true, nextGlobal: globalRes.next, nextScope: scopeRes.next };
}

export class NeuronCoordinator extends DurableObject<Env> {
  private migrated = false;

  private sql() {
    this.migrate();
    return this.ctx.storage.sql;
  }

  private migrate(): void {
    if (this.migrated) return;
    this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    this.migrated = true;
  }

  /**
   * Atomically reserve conservative neurons for the coordinator's current UTC day.
   * When `scopeKey` is provided, atomically enforces BOTH the global UTC-day ceiling
   * and the per-scope (e.g. per-conversation) UTC-day ceiling inside the same
   * `transactionSync` — both succeed or neither commits.
   * Billing day is always taken from coordinator-side time at THIS reservation —
   * never from a caller-supplied timestamp (a long generation must not charge
   * post-midnight usage to yesterday while Cloudflare meters the new day).
   * Mutates storage before returning true. No refunds. Fail-closed.
   */
  async reserve(
    globalNeurons: number,
    scopeKey?: string,
    scopeCeiling?: number,
  ): Promise<boolean> {
    const now = Date.now();
    const globalCeiling = resolveDailyNeuronCeiling(this.env?.DAILY_NEURON_CEILING);

    if (scopeKey === undefined) {
      if (scopeCeiling !== undefined) return false;
      return this.ctx.storage.transactionSync(() => {
        const rows = this.sql().exec(`SELECT value FROM meta WHERE key = ?`, DAY_STATE_KEY).toArray();
        const raw = rows.length > 0 ? (rows[0]!.value as string) : null;
        const prev = parseDailyNeuronState(raw);
        const result = tryReserveDailyNeurons(raw, globalNeurons, now, globalCeiling);
        if (!result.ok) return false;
        if (prev !== "absent" && prev !== "malformed" && prev.utcDay !== result.next.utcDay) {
          this.sql().exec(
            `DELETE FROM meta WHERE key LIKE 'scope:%' AND value LIKE '%"utcDay":"%' AND value NOT LIKE ?`,
            `%"utcDay":"${result.next.utcDay}"%`,
          );
        }
        this.sql().exec(
          `INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          DAY_STATE_KEY,
          JSON.stringify(result.next),
        );
        return true;
      });
    }

    const scopeMetaKey = normalizeScopeMetaKey(scopeKey);
    if (!scopeMetaKey) return false;

    let effectiveScopeCeiling: number;
    if (scopeCeiling !== undefined) {
      if (
        typeof scopeCeiling !== "number" ||
        !Number.isFinite(scopeCeiling) ||
        scopeCeiling <= 0 ||
        scopeCeiling > MAX_DAILY_NEURON_CEILING
      ) {
        return false;
      }
      effectiveScopeCeiling = Math.min(scopeCeiling, globalCeiling);
    } else {
      const rawPerPoll = (this.env as { PER_POLL_DAILY_NEURON_CEILING?: string } | undefined)
        ?.PER_POLL_DAILY_NEURON_CEILING;
      effectiveScopeCeiling = resolvePerPollDailyNeuronCeiling(rawPerPoll, globalCeiling);
    }

    return this.ctx.storage.transactionSync(() => {
      const globalRows = this.sql()
        .exec(`SELECT value FROM meta WHERE key = ?`, DAY_STATE_KEY)
        .toArray();
      const globalRaw = globalRows.length > 0 ? (globalRows[0]!.value as string) : null;

      const scopeRows = this.sql()
        .exec(`SELECT value FROM meta WHERE key = ?`, scopeMetaKey)
        .toArray();
      const scopeRaw = scopeRows.length > 0 ? (scopeRows[0]!.value as string) : null;

      const prevGlobal = parseDailyNeuronState(globalRaw);
      const result = tryReserveScopedDailyNeurons(
        globalRaw,
        scopeRaw,
        globalNeurons,
        now,
        globalCeiling,
        effectiveScopeCeiling,
      );
      if (!result.ok) return false;

      if (
        prevGlobal !== "absent" &&
        prevGlobal !== "malformed" &&
        prevGlobal.utcDay !== result.nextGlobal.utcDay
      ) {
        this.sql().exec(
          `DELETE FROM meta WHERE key LIKE 'scope:%' AND key != ? AND value LIKE '%"utcDay":"%' AND value NOT LIKE ?`,
          scopeMetaKey,
          `%"utcDay":"${result.nextGlobal.utcDay}"%`,
        );
      }

      this.sql().exec(
        `INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        DAY_STATE_KEY,
        JSON.stringify(result.nextGlobal),
      );
      this.sql().exec(
        `INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        scopeMetaKey,
        JSON.stringify(result.nextScope),
      );
      return true;
    });
  }
}
