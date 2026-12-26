import type { BendList, BendMaybe } from "./host";

export type Ballot = { readonly $: "Agree" } | { readonly $: "Disagree" } | { readonly $: "Pass" };

export type Tally = {
  readonly $: "Count";
  readonly agrees: number;
  readonly disagrees: number;
  readonly passes: number;
};

export type SummaryDecision =
  | { readonly $: "Apply" }
  | { readonly $: "Duplicate" }
  | { readonly $: "Stale" };

export type FlushEffect =
  | { readonly $: "ClearDirty" }
  | { readonly $: "KeepDirty" };

export type Slot = {
  readonly $: "SlotState";
  readonly ver: number;
  readonly tally: Tally;
};

declare const kernel: {
  readonly one: (b: Ballot) => Tally;
  readonly zero: () => Tally;
  readonly same: (x: Ballot, y: Ballot) => boolean;
  readonly changes: (before: BendMaybe<Ballot>, now: Ballot) => boolean;
  readonly plus: (x: Tally, y: Tally) => Tally;
  readonly minus: (x: Tally, y: Tally) => Tally;
  readonly gain: (now: Ballot) => Tally;
  readonly loss: (before: BendMaybe<Ballot>) => Tally;
  readonly next_version: (stored: number, changed: boolean) => number;
  readonly after_flush: (current: number, acked: number) => FlushEffect;
  readonly accept_summary: (accepted: number, incoming: number) => SummaryDecision;
  readonly apply_decision: (dec: SummaryDecision, slot: Slot, incomingVer: number, incomingTally: Tally) => Slot;
  readonly apply_summary: (slot: Slot, incomingVer: number, incomingTally: Tally) => Slot;
  readonly sum_tallies: (ts: BendList<Tally>) => Tally;
};

export default kernel;
