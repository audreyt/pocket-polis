import type { CachedApprovedStatement } from "../cache";
import type { ConversationRegistryEntry } from "../conversation";
import door, { type Policy, type Row } from "./door.generated.mjs";
import { nat } from "./gate";
import { codeUnits, type BendList, type BendMaybe } from "./host";

export { door };

/** Keep one excess unit beyond even the longest field (a revision). */
export function decimalUnits(raw: string | null | undefined) {
  return codeUnits(typeof raw === "string" ? raw.slice(0, 14) : "");
}

export function parseStrictPositiveInt(raw: string | null | undefined): number | null {
  return door.strict(decimalUnits(raw)) || null;
}

export function parsePositiveIntEnv(raw: string | undefined, fallback: number): number {
  return door.env(decimalUnits(typeof raw === "string" ? raw.trim() : ""), fallback);
}

export function cacheControl(policy: Policy): string {
  switch (policy.$) {
    case "Private": return "no-store, no-cache, must-revalidate";
    case "Stale": return "no-store";
    case "Public": return `public, max-age=${policy.browser}, s-maxage=${policy.shared}`;
    default: return policy satisfies never;
  }
}

export function optionalFlag(value: unknown): BendMaybe<boolean> {
  return typeof value === "boolean" ? { $: "Some", value } : { $: "None" };
}

const hide = door.redactions();
export function publicEntry(entry: ConversationRegistryEntry) {
  const { [hide.status]: _status, [hide.reason]: _reason, [hide.approval]: _approval, ...rest } = entry;
  return rest;
}

/** Set membership and entropy stay with the host; Bend sees only approved positions. */
export function pickNextStatementLocally(
  statements: readonly CachedApprovedStatement[],
  votedSet: ReadonlySet<number>,
  random = Math.random,
) {
  const rows = statements.reduceRight<BendList<Row>>((tail, row, index) => {
    const head: Row = votedSet.has(row.sid)
      ? { $: "Answered" }
      : { $: "Left", index, votes: nat(row.voteCount, 2 ** 48 - 2) };
    return { $: "Con", head, tail };
  }, { $: "Nil" });
  const pool = door.pool(rows);
  const slot = pool.width ? Math.floor(random() * pool.width) : 0;
  const picked = door.draw(pool.entries, slot);
  const row = picked.$ === "Some" ? statements[picked.value] : null;
  return {
    statement: row ? { sid: row.sid, text: row.text } : null,
    progress: { voted: pool.voted, total: pool.total },
  };
}
