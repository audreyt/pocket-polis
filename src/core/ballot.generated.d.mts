import type { BendMaybe } from "./host";

export type Ballot = { readonly $: "Agree" } | { readonly $: "Disagree" } | { readonly $: "Pass" };

export interface Tally {
  readonly $: "Count";
  readonly agrees: number;
  readonly disagrees: number;
  readonly passes: number;
}

/** Runtime interface of core/ballot/kernel.bend. */
declare const kernel: {
  readonly changes: (before: BendMaybe<Ballot>, now: Ballot) => boolean;
  readonly gain: (now: Ballot) => Tally;
  readonly loss: (before: BendMaybe<Ballot>) => Tally;
};
export default kernel;
