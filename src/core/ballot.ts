import type { VoteValue } from "../math/types";
import kernel, { type Ballot } from "./ballot.generated.mjs";
import type { BendMaybe } from "./host";

export interface CounterDelta {
  readonly agrees: number;
  readonly disagrees: number;
  readonly passes: number;
}

function ballotOf(value: VoteValue): Ballot {
  if (value === 1) return { $: "Agree" };
  if (value === -1) return { $: "Disagree" };
  return { $: "Pass" };
}

/** What a vote does to its statement's counters, or null when it repeats the stored answer. */
export function voteChange(before: VoteValue | null, now: VoteValue): CounterDelta | null {
  const stored: BendMaybe<Ballot> = before === null ? { $: "None" } : { $: "Some", value: ballotOf(before) };
  const cast = ballotOf(now);
  if (!kernel.changes(stored, cast)) return null;
  const gain = kernel.gain(cast);
  const loss = kernel.loss(stored);
  return {
    agrees: gain.agrees - loss.agrees,
    disagrees: gain.disagrees - loss.disagrees,
    passes: gain.passes - loss.passes,
  };
}
