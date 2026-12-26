import { MAX_NAT } from "./host";
import kernel from "./recount.generated.mjs";

export type SummaryVerdict = "Apply" | "Duplicate" | "Stale";
export type FlushVerdict = "ClearDirty" | "KeepDirty";

/** Never clamp a version: two distinct snapshots must not compare equal. */
export function isSummaryVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_NAT;
}

/** Durable monotonic write version for a VoteShard (bumps by 1 iff a ballot changed). */
export function nextWriteVersion(stored: number, changed: boolean): number {
  if (!isSummaryVersion(stored) || (changed && stored === MAX_NAT)) {
    throw new RangeError("Shard write version outside Bend Nat range");
  }
  return kernel.next_version(stored, changed);
}

/** Whether a VoteShard may clear its durable dirty flag after a flush of `acked` commits. */
export function flushEffect(current: number, acked: number): FlushVerdict {
  if (!isSummaryVersion(current) || !isSummaryVersion(acked)) return "KeepDirty";
  return kernel.after_flush(current, acked).$;
}

/** Coordinator version guard for shard summaries (rejects stale, ignores duplicates, applies newer). */
export function acceptShardSummary(accepted: number, incoming: number): SummaryVerdict {
  if (!isSummaryVersion(accepted) || !isSummaryVersion(incoming)) return "Stale";
  return kernel.accept_summary(accepted, incoming).$;
}
