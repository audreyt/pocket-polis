import type { BendList as List } from "./host";

export interface Vote {
  readonly $: "Vote";
  readonly col: number;
  readonly code: number;
}

/** A 32-bit float and what it had to drop, so that together they hold 48 bits. */
export interface Term {
  readonly $: "Term";
  readonly value: number;
  readonly error: number;
}

export interface Votes {
  readonly $: "Votes";
  readonly people: List<List<Vote>>;
  readonly means: List<Term>;
  readonly back: List<Term>;
  readonly depth: number;
  readonly last: number;
  readonly fine: number;
}

export interface Axes {
  readonly $: "Axes";
  readonly x: List<Term>;
  readonly y: List<Term>;
}

/** Runtime interface of core/axes/kernel.bend. */
declare const kernel: {
  readonly axes: (votes: Votes, limit: number, x: List<Term>, y: List<Term>) => Axes;
};
export default kernel;
