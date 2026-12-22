import { cooling, gate, nat } from "./gate";
import type { BendList } from "./host";
import kernel, { type Cache, type Left, type Locale, type Right } from "./locale.generated.mjs";

function codes(list: ReturnType<typeof kernel.left>): Left;
function codes(list: ReturnType<typeof kernel.right>): Right;
function codes(list: BendList<Locale>): readonly string[] {
  const result: string[] = [];
  for (let node = list; node.$ === "Con"; node = node.tail) result.push(kernel.code(node.head));
  return result;
}

export const LTR_LOCALES = codes(kernel.left());
export const RTL_LOCALES = codes(kernel.right());
export const CANONICAL_LOCALES = [...LTR_LOCALES, ...RTL_LOCALES] as const;
export type CanonicalLocale = (typeof CANONICAL_LOCALES)[number];

function choice(raw: string | null | undefined): Locale {
  return kernel.choose(typeof raw === "string" ? raw.trim().replaceAll("_", "-").toLowerCase() : "");
}

// Stored rows carry canonical codes and are read by the thousand, so the kernel answers for those once.
const answers = new Map<string, CanonicalLocale>(
  CANONICAL_LOCALES.flatMap((code) => {
    const answer = kernel.code(choice(code));
    return answer ? [[code, answer] as const] : [];
  }),
);

export function canonicalizeLocale(raw: string | null | undefined): CanonicalLocale | null {
  return answers.get(raw ?? "") ?? (kernel.code(choice(raw)) || null);
}

export function isRtlLocale(code: string | null | undefined): boolean {
  return kernel.rtl(choice(code));
}

export function sanitizeStatementInput(
  text: string,
  options?: { preserveLineBreaks?: boolean },
): string {
  // Bend's top-level String boundary replaces lone surrogates, even without String.toWellFormed.
  return kernel.sanitize(text, Boolean(options?.preserveLineBreaks)).trim();
}

export function clampUtf16Clean(text: string, maxLen: number): string {
  const s = text.trim();
  const limit = nat(maxLen);
  // Unlike sanitization, slicing must leave unpaired units elsewhere untouched.
  const end = kernel.cut(s.length, limit, s.charCodeAt(limit - 1) || 0);
  return s.slice(0, end).trim();
}

/** Map order is the eviction queue. The kernel chooses when a key moves. */
class OrderedCache<T> {
  readonly entries = new Map<string, T>();
  protected readonly rule;

  constructor(cache: Cache) {
    this.rule = kernel.policy({ $: cache });
  }

  put(key: string, value: T): void {
    const entries = this.entries;
    const full = gate.full(entries.has(key), entries.size, this.rule.cap);
    const action = kernel.write_slot(full, this.rule).$;
    switch (action) {
      case "Evict": {
        const first = entries.keys().next();
        if (!first.done) entries.delete(first.value);
        break;
      }
      case "Touch":
        entries.delete(key);
        break;
      case "Keep":
        break;
      default:
        return action satisfies never;
    }
    entries.set(key, value);
  }
}

export class TimedCache<T extends object> extends OrderedCache<T & { expiresAt: number }> {
  constructor(cache: Exclude<Cache, "Revisions">) {
    super(cache);
  }

  set(key: string, value: T, now: number): void {
    this.put(key, { expiresAt: now + this.rule.ttl, ...value });
  }

  get(key: string, now: number): (T & { expiresAt: number }) | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    // Zero duration at the absolute deadline: a future deadline alone is fresh.
    const action = kernel.read_hit(cooling(now, entry.expiresAt, 0), this.rule).$;
    switch (action) {
      case "Forget":
        this.entries.delete(key);
        return undefined;
      case "Touch":
        this.entries.delete(key);
        this.entries.set(key, entry);
        return entry;
      case "Keep":
        return entry;
      default:
        return action satisfies never;
    }
  }
}

export function revision(raw: number | string | null | undefined): string | null {
  const label = String(raw ?? "");
  return kernel.valid_rev(label) ? label : null;
}

const revisions = new OrderedCache<BendList<string>>("Revisions");

export function clearCachedSynthesisRevs(conversationId?: string): void {
  if (conversationId) revisions.entries.delete(conversationId);
  else revisions.entries.clear();
}

export function recordSynthesisRev(conversationId: string, rev: number | string | null | undefined): void {
  const label = revision(rev);
  if (label === null) return;
  const previous = revisions.entries.get(conversationId) ?? { $: "Nil" };
  revisions.put(conversationId, kernel.remember(label, previous));
}

export function getCachedSynthesisRevs(conversationId: string): string[] {
  const labels: string[] = [];
  for (let node = revisions.entries.get(conversationId); node?.$ === "Con"; node = node.tail) {
    labels.push(node.head);
  }
  return labels;
}
