import { DurableObject } from "cloudflare:workers";
import { fnv1a, shardIndexForPid, voteShardName } from "./ai-budget";
import { voteChange } from "./core/ballot";
import { gate, install, reserve, retry, revoked, voteGate } from "./core/gate";
import { nat } from "./core/host";
import { flushEffect, isSummaryVersion, nextWriteVersion } from "./core/recount";
import { coarsenVoteTimestamp } from "./export";
import { logEvent } from "./log";
import type { VoteValue } from "./math/types";

export { fnv1a, shardIndexForPid, voteShardName };

/**
 * Vote shard Durable Object.
 *
 * Each conversation spreads its votes over N shards (VOTE_SHARD_COUNT). A
 * participant's shard is derived from fnv1a(pid), so every vote a participant
 * casts stays in one object. Shards hold no statement text: they keep raw votes
 * and push per-statement totals to the conversation object a few seconds after
 * the last change.
 */

export const SHARD_FLUSH_INTERVAL_MS = 3_000;
export const PARTICIPANT_TOUCH_INTERVAL_MS = 5 * 60 * 1000;
export const SHARD_PID_BURST_WINDOW_MS = 60_000;
export const SHARD_PID_BURST_MAX = 60;
export const SHARD_MAX_VOTES = 50_000;
export const SHARD_MAX_PARTICIPANTS = 10_000;
const TOUCH_CACHE_MAX_ENTRIES = 10_000;
const PID_BURST_CACHE_MAX_ENTRIES = 10_000;

export interface ShardStatementTotal {
  sid: number;
  agrees: number;
  disagrees: number;
  passes: number;
}

export interface ShardVoteBatchItem {
  rowId: number;
  pid: string;
  participantSeq: number;
  sid: number;
  value: VoteValue;
  updatedAt: number;
}

export interface ShardVoteBatch {
  votes: ShardVoteBatchItem[];
  nextCursor: number | null;
  revoked?: boolean;
}

export interface DumpVotesBatchOptions {
  expectedExportPolicyGen?: number;
  isAdmin?: boolean;
  minUpdatedAt?: number | null;
  coarsenTimestamps?: boolean;
  // X03-F4: for non-admin exports, only votes on these currently-approved sids are returned.
  approvedSids?: number[];
}

export interface ShardCastVoteInput {
  conversationId: string;
  shardId: number;
  pid: string;
  sid: number;
  value: VoteValue;
  now: number;
  skipNext?: boolean;
  expectedCloseGeneration?: number;
}

export type ShardCastVoteResult =
  | {
      ok: true;
      sharded: true;
      votedSids?: number[];
    }
  | {
      ok: false;
      sharded?: true;
      error: string;
      code?: string;
      status?: number;
      votedSids?: undefined;
    };

/**
 * The part of the Conversation object's RPC that shards call. The binding
 * (`Env.CONVERSATION`) and the method arrive with the sharding rollout, so the
 * lookup below casts to it instead of importing Conversation, which would be a cycle.
 */
interface ShardSummarySink {
  syncShardSummary(
    shardId: number,
    totals: ShardStatementTotal[],
    participantCount: number,
    now: number,
    summaryVersion?: number,
  ): Promise<ShardSummaryReply>;
}

export interface ShardSummaryReply {
  readonly ok: true;
  readonly applied?: boolean;
  readonly decision?: "Apply" | "Duplicate" | "Stale";
}

type EnvWithConversation = Env & { CONVERSATION: { getByName(name: string): ShardSummarySink } };

const DUMP_LIMIT_MAX = 10_000;

export class VoteShard extends DurableObject<Env> {
  private migrated = false;
  /** True while an alarm is believed to be pending, so a vote needs no storage read. */
  private alarmScheduled = false;
  private touchCache = new Map<string, number>();
  private pidBurstCache = new Map<string, { windowStart: number; count: number }>();

  private isInitialized(): boolean {
    if (this.migrated) return true;
    const rawSql = this.ctx.storage.sql;
    try {
      const rows = rawSql
        .exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'`)
        .toArray();
      if (rows.length > 0) return true;
    } catch {
      // Fall through to mock check
    }
    try {
      const probe = rawSql.exec(`SELECT 1 AS ok`).toArray();
      if (probe.length > 0) return false;
    } catch {
      return false;
    }
    try {
      const rows = rawSql.exec(`SELECT key, value FROM meta`).toArray();
      return rows.length > 0;
    } catch {
      return false;
    }
  }

  private migrate(): void {
    if (this.migrated) return;
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    sql.exec(
      `CREATE TABLE IF NOT EXISTS votes (
         pid TEXT NOT NULL,
         sid INTEGER NOT NULL,
         value INTEGER NOT NULL,
         created_at INTEGER NOT NULL,
         updated_at INTEGER NOT NULL,
         PRIMARY KEY (pid, sid)
       )`,
    );
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_votes_sid ON votes(sid)`);
    sql.exec(
      `CREATE TABLE IF NOT EXISTS participants (
         pid TEXT PRIMARY KEY,
         seq INTEGER NOT NULL,
         created_at INTEGER NOT NULL,
         last_seen INTEGER NOT NULL
       )`,
    );
    this.migrated = true;
  }

  private sql(): SqlStorage {
    this.migrate();
    return this.ctx.storage.sql;
  }

  private getMeta(key: string): string | null {
    if (!this.isInitialized()) return null;
    const rows = this.sql().exec(`SELECT value FROM meta WHERE key = ?`, key).toArray();
    return rows.length > 0 ? (rows[0]!.value as string) : null;
  }

  private setMeta(key: string, value: string): void {
    this.sql().exec(
      `INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      key,
      value,
    );
  }

  private setMetaIfAbsent(key: string, value: string): void {
    if (this.getMeta(key) === null) this.setMeta(key, value);
  }

  private setTouchCache(pid: string, now: number): void {
    if (this.touchCache.has(pid)) {
      this.touchCache.delete(pid);
    } else if (this.touchCache.size >= TOUCH_CACHE_MAX_ENTRIES) {
      const oldest = this.touchCache.keys().next().value;
      if (oldest !== undefined) this.touchCache.delete(oldest);
    }
    this.touchCache.set(pid, now);
  }

  private checkAndRecordPidBurst(pid: string, now: number): boolean {
    const existing = this.pidBurstCache.get(pid);
    const charge = reserve(
      { $: "Burst", width: SHARD_PID_BURST_WINDOW_MS, limit: SHARD_PID_BURST_MAX },
      existing && { window_start: existing.windowStart, count: existing.count },
      now,
    );
    if (!charge) return false;
    if (existing) {
      this.pidBurstCache.delete(pid);
    } else if (this.pidBurstCache.size >= PID_BURST_CACHE_MAX_ENTRIES) {
      const oldest = this.pidBurstCache.keys().next().value;
      if (oldest !== undefined) this.pidBurstCache.delete(oldest);
    }
    this.pidBurstCache.set(pid, charge);
    return true;
  }

  private participantCount(): number {
    return Number(this.getMeta("participantCount") ?? "0");
  }

  private writeVersion(): number {
    const raw = this.getMeta("writeVersion");
    if (raw === null) return 0;
    if (!/^\d+$/.test(raw)) {
      throw new Error(`Corrupt persisted writeVersion: ${JSON.stringify(raw)}`);
    }
    const n = Number(raw);
    if (!isSummaryVersion(n)) {
      throw new Error(`Corrupt persisted writeVersion: ${JSON.stringify(raw)}`);
    }
    return n;
  }

  private storedVoteCount(): number {
    const raw = this.getMeta("voteCount");
    if (raw !== null) {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0) return n;
    }
    if (!this.isInitialized()) return 0;
    const count = Number(this.sql().exec(`SELECT COUNT(*) AS n FROM votes`).one().n);
    this.setMeta("voteCount", String(count));
    return count;
  }

  private touchParticipant(pid: string, now: number):
    | { ok: true; kind: "Cached" | "Touched" | "Created" }
    | { ok: false; error: string } {
    const cached = this.touchCache.get(pid);
    if (cached !== undefined && now - cached < PARTICIPANT_TOUCH_INTERVAL_MS) {
      return { ok: true, kind: "Cached" };
    }
    const rows = this.sql().exec(`SELECT last_seen FROM participants WHERE pid = ?`, pid).toArray();
    if (rows.length === 0) {
      const currentCount = this.participantCount();
      if (gate.full(false, nat(currentCount), SHARD_MAX_PARTICIPANTS)) {
        return { ok: false, error: "participant limit reached" };
      }
      const seq = currentCount + 1;
      this.sql().exec(
        `INSERT INTO participants (pid, seq, created_at, last_seen) VALUES (?, ?, ?, ?)`,
        pid,
        seq,
        now,
        now,
      );
      this.setMeta("participantCount", String(seq));
    } else if (now - Number(rows[0]!.last_seen) > PARTICIPANT_TOUCH_INTERVAL_MS) {
      this.sql().exec(`UPDATE participants SET last_seen = ? WHERE pid = ?`, now, pid);
    }
    return { ok: true, kind: rows.length === 0 ? "Created" : "Touched" };
  }

  private votedSids(pid: string): number[] {
    if (!this.isInitialized()) return [];
    return this.sql()
      .exec(`SELECT sid FROM votes WHERE pid = ?`, pid)
      .toArray()
      .map((row) => Number(row.sid));
  }

  async setCloseGeneration(gen: number, closed?: boolean): Promise<{ ok: true }> {
    if (!Number.isInteger(gen) || gen < 0) return { ok: true };
    const current = Number(this.getMeta("closeGeneration") ?? "0");
    if (install(current, gen)) {
      this.setMeta("closeGeneration", String(gen));
      if (typeof closed === "boolean") {
        this.setMeta("closed", closed ? "1" : "0");
      }
    }
    return { ok: true };
  }

  async setExportPolicy(gen: number, openData: boolean): Promise<{ ok: true }> {
    if (!Number.isInteger(gen) || gen < 0) return { ok: true };
    const current = Number(this.getMeta("exportPolicyGen") ?? "0");
    if (install(current, gen)) {
      this.setMeta("exportPolicyGen", String(gen));
      this.setMeta("openData", openData ? "1" : "0");
    }
    return { ok: true };
  }

  async castVote(input: ShardCastVoteInput): Promise<ShardCastVoteResult> {
    const { conversationId, shardId, pid, sid, value, now, expectedCloseGeneration } = input;

    // M-23: Reject late cross-isolate votes against closed or superseded closeGeneration.
    const initialized = this.isInitialized();
    const admission = voteGate(
      initialized && this.getMeta("closed") === "1",
      initialized ? Number(this.getMeta("closeGeneration") ?? "0") : 0,
      initialized || (expectedCloseGeneration ?? -1) >= 0 ? expectedCloseGeneration : undefined,
    );
    if (admission === "Closed") {
      return { ok: false, error: "conversation closed", code: "conversation_closed", status: 400 };
    }
    if (admission === "Stale") {
      return {
        ok: false,
        error: "conversation state changed, please refresh",
        code: "stale_close_generation",
        status: 409,
      };
    }
    if (admission === "Reopen") {
      this.setMeta("closeGeneration", String(expectedCloseGeneration));
      this.setMeta("closed", "0");
    }

    // M-01: Per-PID vote burst cap (max 60 votes/min per PID).
    if (!this.checkAndRecordPidBurst(pid, now)) {
      return {
        ok: false,
        error: "too many votes, please slow down",
        code: "vote_rate_limited",
        status: 429,
      };
    }

    // No await from here to the end of the SQLite section: every write of one
    // vote lands in the same storage turn, so no interleaved read sees half of it.
    this.setMetaIfAbsent("conversationId", conversationId);
    this.setMetaIfAbsent("shardId", String(shardId));

    const prevRows = this.sql()
      .exec(`SELECT value FROM votes WHERE pid = ? AND sid = ?`, pid, sid)
      .toArray();
    const prev = prevRows.length > 0 ? (Number(prevRows[0]!.value) as VoteValue) : null;

    // M-08: Bound total stored votes per shard before admitting a new ballot.
    if (gate.full(prev !== null, prev === null ? nat(this.storedVoteCount()) : 0, SHARD_MAX_VOTES)) {
      return {
        ok: false,
        error: "vote limit reached",
        code: "vote_limit",
        status: 400,
      };
    }

    const ballotChanged = voteChange(prev, value) !== null;
    const write = this.ctx.storage.transactionSync(() => {
      const touch = this.touchParticipant(pid, now);
      if (!touch.ok) return touch;
      const summaryChanged = ballotChanged || touch.kind === "Created";
      if (summaryChanged) {
        const nextVer = nextWriteVersion(this.writeVersion(), true);
        if (ballotChanged) {
          this.sql().exec(
            `INSERT INTO votes (pid, sid, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(pid, sid) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
            pid,
            sid,
            value,
            now,
            now,
          );
          if (prev === null) {
            this.setMeta("voteCount", String(this.storedVoteCount() + 1));
          }
        }
        this.setMeta("writeVersion", String(nextVer));
        this.setMeta("dirty", "1");
      }
      return { ...touch, summaryChanged };
    });
    if (!write.ok) {
      return {
        ok: false,
        error: write.error,
        code: "participant_limit",
        status: 400,
      };
    }

    if (write.kind !== "Cached") this.setTouchCache(pid, now);
    const votedSids = input.skipNext ? undefined : this.votedSids(pid);

    if (
      this.needsFlush(write.summaryChanged) && !this.alarmScheduled && typeof this.ctx.storage?.setAlarm === "function"
    ) {
      this.alarmScheduled = true;
      try {
        const existing =
          typeof this.ctx.storage.getAlarm === "function" ? await this.ctx.storage.getAlarm() : null;
        if (existing === null) {
          await this.ctx.storage.setAlarm(now + SHARD_FLUSH_INTERVAL_MS);
        }
      } catch (error) {
        this.alarmScheduled = false;
        throw error;
      }
    }
    return { ok: true, sharded: true, ...(votedSids ? { votedSids } : {}) };
  }

  private needsFlush(changed: boolean): boolean {
    return changed || this.getMeta("dirty") === "1";
  }

  async getParticipantVotes(pid: string): Promise<Array<{ sid: number; value: VoteValue }>> {
    if (!this.isInitialized()) return [];
    return this.sql()
      .exec(`SELECT sid, value FROM votes WHERE pid = ? ORDER BY sid`, pid)
      .toArray()
      .map((row) => ({ sid: Number(row.sid), value: Number(row.value) as VoteValue }));
  }

  async dumpVotesBatch(
    lastRowId = 0,
    limit = 2000,
    options?: DumpVotesBatchOptions,
  ): Promise<ShardVoteBatch> {
    if (!this.isInitialized()) return { votes: [], nextCursor: null };

    // C-F7 & M-59: Revoke in-flight public paginated exports if openData toggled off.
    if (options && !options.isAdmin) {
      const shardGenRaw = this.getMeta("exportPolicyGen");
      const stored = shardGenRaw === null ? null : Number(shardGenRaw);
      if (revoked({ open: this.getMeta("openData") !== "0", shard: true, stored }, options.expectedExportPolicyGen)) {
        return { votes: [], nextCursor: null, revoked: true };
      }
    }

    const clamped = Math.min(DUMP_LIMIT_MAX, Math.max(1, Math.floor(limit)));
    const minUpdatedAt =
      options && !options.isAdmin && typeof options.minUpdatedAt === "number" && options.minUpdatedAt > 0
        ? options.minUpdatedAt
        : null;
    const rows =
      minUpdatedAt !== null
        ? this.sql()
            .exec(
              `SELECT v.rowid AS row_id, v.pid, COALESCE(p.seq, 0) AS participant_seq, v.sid, v.value, v.updated_at
               FROM votes v
               LEFT JOIN participants p ON p.pid = v.pid
               WHERE v.rowid > ? AND v.updated_at >= ?
               ORDER BY v.rowid ASC
               LIMIT ?`,
              lastRowId,
              minUpdatedAt,
              clamped,
            )
            .toArray()
        : this.sql()
            .exec(
              `SELECT v.rowid AS row_id, v.pid, COALESCE(p.seq, 0) AS participant_seq, v.sid, v.value, v.updated_at
               FROM votes v
               LEFT JOIN participants p ON p.pid = v.pid
               WHERE v.rowid > ?
               ORDER BY v.rowid ASC
               LIMIT ?`,
              lastRowId,
              clamped,
            )
            .toArray();
    if (rows.length === 0) return { votes: [], nextCursor: null };
    const shouldCoarsen = Boolean(options?.coarsenTimestamps && !options?.isAdmin);
    const mapped = rows.map((row) => ({
      rowId: Number(row.row_id),
      pid: String(row.pid),
      participantSeq: Number(row.participant_seq),
      sid: Number(row.sid),
      value: Number(row.value) as VoteValue,
      updatedAt: shouldCoarsen ? coarsenVoteTimestamp(Number(row.updated_at), "day") : Number(row.updated_at),
    }));
    const approvedFilter =
      options && !options.isAdmin && Array.isArray(options.approvedSids) ? new Set(options.approvedSids) : null;
    const votes = approvedFilter ? mapped.filter((v) => approvedFilter.has(v.sid)) : mapped;
    const lastRowIdOut = mapped[mapped.length - 1]!.rowId;
    return { votes, nextCursor: rows.length < clamped ? null : lastRowIdOut };
  }

  collectSummary(): { totals: ShardStatementTotal[]; participantCount: number } {
    if (!this.isInitialized()) return { totals: [], participantCount: 0 };
    const totals = this.sql()
      .exec(
        `SELECT sid,
                SUM(value = 1) AS agrees,
                SUM(value = -1) AS disagrees,
                SUM(value = 0) AS passes
         FROM votes
         GROUP BY sid
         ORDER BY sid`,
      )
      .toArray()
      .map((row) => ({
        sid: Number(row.sid),
        agrees: Number(row.agrees),
        disagrees: Number(row.disagrees),
        passes: Number(row.passes),
      }));
    return { totals, participantCount: this.participantCount() };
  }

  /**
   * Push the full summary to the conversation object if votes changed since the
   * last push. Returns whether a push happened. A vote that lands while the push
   * is in flight keeps the shard dirty and gets its own alarm.
   */
  async flushToCoordinator(): Promise<boolean> {
    if (!this.isInitialized()) return false;
    const conversationId = this.getMeta("conversationId");
    const shardIdRaw = this.getMeta("shardId");
    if (conversationId === null || shardIdRaw === null) return false;
    if (this.getMeta("dirty") !== "1") return false;
    const shardId = Number(shardIdRaw);

    // Ensure pre-upgrade dirty shards without a durable writeVersion still carry a positive version.
    let verAtSnapshot = this.writeVersion();
    if (verAtSnapshot === 0) {
      verAtSnapshot = nextWriteVersion(0, true);
      this.setMeta("writeVersion", String(verAtSnapshot));
    }
    const summary = this.collectSummary();
    const conversation = (this.env as EnvWithConversation).CONVERSATION.getByName(`conv:${conversationId}`);
    const reply = await conversation.syncShardSummary(
      shardId, summary.totals, summary.participantCount, Date.now(), verAtSnapshot,
    );

    if (flushEffect(this.writeVersion(), verAtSnapshot) === "ClearDirty") {
      // An older coordinator may return just { ok: true }. A negative receipt from
      // a versioned coordinator is not evidence that this snapshot was committed.
      if (reply?.ok !== true || (reply.applied === false && reply.decision !== "Duplicate")) {
        throw new Error(
          `Shard ${shardId} summary version ${verAtSnapshot} not acknowledged (${reply?.decision ?? "no apply"})`,
        );
      }
      this.setMeta("dirty", "0");
      return true;
    }
    if (!this.alarmScheduled) {
      await this.scheduleFlushAlarm(Date.now() + SHARD_FLUSH_INTERVAL_MS);
    }
    return true;
  }

  private async scheduleFlushAlarm(at: number): Promise<void> {
    if (typeof this.ctx.storage?.setAlarm !== "function") return;
    this.alarmScheduled = true;
    try {
      await this.ctx.storage.setAlarm(at);
    } catch (error) {
      this.alarmScheduled = false;
      // If called by alarm(), reject so the runtime can retry the consumed alarm.
      throw error;
    }
  }

  async alarm(): Promise<void> {
    this.alarmScheduled = false;
    if (!this.isInitialized()) return;
    const now = Date.now();
    const circuitUntil = Number(this.getMeta("alarmCircuitOpenUntil") ?? "0");
    if (gate.circuit_open(nat(now), nat(circuitUntil))) {
      await this.scheduleFlushAlarm(circuitUntil);
      return;
    }
    try {
      await this.flushToCoordinator();
      if (this.getMeta("alarmFailureCount") && this.getMeta("alarmFailureCount") !== "0") {
        this.setMeta("alarmFailureCount", "0");
        this.setMeta("alarmCircuitOpenUntil", "");
      }
    } catch (error) {
      logEvent("error", "vote_shard.flush_alarm_error", {
        conversationId: this.getMeta("conversationId") ?? undefined,
        shardId: this.getMeta("shardId") ?? undefined,
        error,
      });
      const failures = Number(this.getMeta("alarmFailureCount") ?? "0") + 1;
      this.setMeta("alarmFailureCount", String(failures));
      const { delayMs, trip } = retry(failures);
      if (trip) {
        this.setMeta("alarmCircuitOpenUntil", String(now + delayMs));
      }
      await this.scheduleFlushAlarm(now + delayMs);
    }
  }

  async getShardStats(): Promise<{
    conversationId: string | null;
    shardId: number | null;
    participantCount: number;
    voteCount: number;
    dirty: boolean;
  }> {
    if (!this.isInitialized()) {
      return {
        conversationId: null,
        shardId: null,
        participantCount: 0,
        voteCount: 0,
        dirty: false,
      };
    }
    const conversationId = this.getMeta("conversationId");
    const shardIdRaw = this.getMeta("shardId");
    const count = this.sql().exec(`SELECT COUNT(*) AS n FROM votes`).one();
    return {
      conversationId,
      shardId: shardIdRaw === null ? null : Number(shardIdRaw),
      participantCount: this.participantCount(),
      voteCount: Number(count.n),
      dirty: this.getMeta("dirty") === "1",
    };
  }
}
