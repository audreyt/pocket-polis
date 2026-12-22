import type { AiModerationMode, ModerationDecisionResult } from "../ai-moderation-translate";
import gate, { type Decision, type Mode, type Quota, type Status } from "./gate.generated.mjs";

export { gate };

const MAX_NAT = 2 ** 48 - 1;

export function nat(value: number, max = MAX_NAT): number {
  return Math.max(0, Math.min(max, Math.floor(value))) || 0;
}

// For comparisons only: translate both by a common origin before narrowing
// so adjacent large versions or fractional times don't collapse to one Nat.
function orderedPair(a: number, b: number): [number, number] {
  if (Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b >= 0 && a <= MAX_NAT && b <= MAX_NAT) {
    return [a, b];
  }
  return [nat(Math.ceil(a - b)), nat(Math.ceil(b - a))];
}

export function install(stored: number, incoming: number): boolean {
  return !Number.isNaN(stored) && gate.install(...orderedPair(stored, incoming));
}

export function voteGate(closed: boolean, stored: number, sent?: number) {
  const snapshot = sent !== undefined && Number.isInteger(sent) ? sent : stored;
  return gate.vote(closed, ...orderedPair(stored, snapshot)).$;
}

type Policy = { readonly open: boolean; readonly shard: boolean; readonly stored: number | null };

export function revoked(policy: Policy, expected?: number): boolean {
  const { open, shard, stored } = policy;
  const pinned = typeof expected === "number" && stored !== null;
  if (pinned && !shard && (Number.isNaN(expected) || Number.isNaN(stored))) return true;
  const [current, snapshot] = pinned ? orderedPair(stored, expected) : [0, 0];
  return gate.revoked(open, shard, current, snapshot);
}

type Bucket = { readonly count?: number; readonly window_start?: number };

export function admissionLimit(override: number, verified: boolean) {
  return gate.admission_cap(Number.isFinite(override) ? nat(override, MAX_NAT - 1) : 0, verified);
}

export function reserve(quota: Quota, row: Bucket | undefined, now: number) {
  const start = Number(row?.window_start ?? now);
  // charge constructs a successor even when a full bucket is rejected.
  const slot = gate.reserve(quota, nat(now - start), nat(Number(row?.count ?? 0), MAX_NAT - 1));
  return slot.$ === "Blocked" ? null : { windowStart: slot.reset ? now : start, count: slot.count };
}

export function retry(failures: number) {
  const n = nat(failures);
  return { delayMs: gate.delay(n) * 1000, trip: gate.trip(n) };
}

export function cooling(now: number, since: number, duration: number): boolean {
  const elapsed = now - since;
  if (Number.isNaN(elapsed)) return false;
  const [age, cooldown] = orderedPair(Math.max(0, elapsed), duration);
  return gate.blocks({ $: "Claimed", age, future: elapsed < 0 }, cooldown);
}

export function mode(ai: AiModerationMode, automatic: boolean): Mode {
  const modes = { off: { $: "Off", automatic }, assist: { $: "Assist" }, auto: { $: "Auto" } } as const;
  return modes[ai];
}

export function decision(result?: ModerationDecisionResult): Decision {
  if (!result) return { $: "Missing" };
  const labels = { approve: "Approve", reject: "Reject", pending: "Refer" } as const;
  return { $: labels[result.decision] ?? "Refer" };
}

export const statusText = { Approved: "approved", Pending: "pending", Rejected: "rejected" } as const;
export type { Status };

type Traffic = { readonly count: number; readonly prevCount: number; readonly limit: number };

export function rotation(elapsed: number, width: number) {
  if (!Number.isFinite(width)) return gate.rotate(0, 1).$;
  // When two widths don't fit, pass the age in whole windows instead.
  if (width > MAX_NAT / 2 && Number.isFinite(elapsed)) {
    return gate.rotate(nat(Number(BigInt(Math.floor(elapsed)) / BigInt(width))), 1).$;
  }
  return gate.rotate(nat(elapsed), nat(width)).$;
}

// Normally all four operands and both products fit in a Nat. For a very
// large window or sub-millisecond clock, encode the exact rational as its
// whole part plus a half for any nonzero remainder. This preserves every
// comparison with an integer and its ceiling, without rounding at a tie.
export function weighted(traffic: Traffic, left: number, width: number) {
  const current = nat(traffic.count, Math.floor(MAX_NAT / 2));
  const previous = nat(traffic.prevCount, Math.floor(MAX_NAT / 2));
  // NaN weights in legacy, non-finite calls were unordered and reported NaN.
  if (!Number.isFinite(left) || !Number.isFinite(width)) {
    return { ...gate.weighted({ $: "Load", current, previous, limit: MAX_NAT }, 0, 1), count: NaN };
  }
  const limit = nat(traffic.limit);
  const load = { $: "Load", current, previous, limit } as const;
  if (Number.isInteger(left) && width <= MAX_NAT && previous * width <= MAX_NAT) {
    return gate.weighted(load, left, width);
  }
  let numerator = left;
  let denominator = BigInt(width);
  while (!Number.isInteger(numerator)) {
    numerator *= 2;
    denominator *= 2n;
  }
  const product = BigInt(numerator) * BigInt(previous);
  const whole = Number(product / denominator);
  const fraction = Number(product % denominator !== 0n);
  const result = gate.weighted({ ...load, current: current + whole, previous: fraction }, 1, 2);
  if (result.allowed) return result;
  // Keep a positive tail so the one-second minimum applies only once.
  const offset = left > MAX_NAT ? (BigInt(Math.ceil(left)) - 1n) / 1000n : 0n;
  const tail = Number(BigInt(Math.ceil(left)) - offset * 1000n);
  const blocked = gate.rate(false, result.count, tail);
  return { ...blocked, retry: Number(offset) + blocked.retry };
}
