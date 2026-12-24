import type { VoteValue } from "../math/types";
import kernel, { type Box } from "./chance.generated.mjs";

/** How strongly people differ in the two directions in which they differ most. */
export type Strengths = readonly [first: number, second: number];

/** For every statement a box with all its votes. `columns[i]` is the statement of the vote `votes[i]`. */
export function boxesOf(columns: ArrayLike<number>, votes: ArrayLike<number>, statements: number): Box[] {
  const agrees = new Uint32Array(statements);
  const disagrees = new Uint32Array(statements);
  const passes = new Uint32Array(statements);
  for (let i = 0; i < votes.length; i++) {
    const counter = votes[i]! > 0 ? agrees : votes[i]! < 0 ? disagrees : passes;
    counter[columns[i]!]!++;
  }
  return Array.from({ length: statements }, (_, j): Box => ({
    $: "Box", agrees: agrees[j]!, disagrees: disagrees[j]!, passes: passes[j]!,
  }));
}

/** Everybody answers the same statements again, with votes drawn from the boxes. */
export function dealAgain(columns: ArrayLike<number>, full: readonly Box[], rng: () => number): Int8Array {
  const boxes = full.slice();
  const votes = new Int8Array(columns.length);
  for (let i = 0; i < votes.length; i++) {
    const j = columns[i]!;
    const { vote, rest } = kernel.deal(boxes[j]!, rng() * 2 ** 32);
    boxes[j] = rest;
    const value: VoteValue = vote.$ === "Agree" ? 1 : vote.$ === "Disagree" ? -1 : 0;
    votes[i] = value;
  }
  return votes;
}

/** The most groups to show, now that `shown` are on the map. `dealt` measures one deal. */
export function mostGroups(real: Strengths, dealt: () => Strengths, shown: number): number {
  let luck = kernel.none();
  while (kernel.undecided(luck, shown)) {
    const [first, second] = dealt();
    luck = kernel.count(luck, kernel.matches(first, real[0]), kernel.matches(second, real[1]));
  }
  return kernel.most(luck, shown);
}
