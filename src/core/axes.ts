import kernel, { type Term, type Vote } from "./axes.generated.mjs";
import { type BendList, itemsOf, listOf } from "./host";

/** The most products per axis. The maps measured so far needed 33 at most. */
const MOST_PRODUCTS = 120;

function term(input: number): Term {
  const value = Math.fround(input);
  return { $: "Term", value, error: Math.fround(input - value) };
}

/**
 * The two directions in which the votes differ most. `people` holds each
 * participant's votes, each statement at most once. A direction that does not
 * exist, as when everybody agrees, is all zeros.
 */
export function principalAxes(
  people: BendList<BendList<Vote>>,
  count: number,
  means: ArrayLike<number>,
  rng: () => number,
): [Float64Array, Float64Array] {
  const n = means.length;
  const average = Array.from(means, term);
  // A person adds up at most six ones per statement, and a statement at most sqrt(n) ones per
  // person. Both sums have to stay below 2^48, so the smallest step follows from the larger one.
  const largest = Math.max(1, 6 * n, count * Math.sqrt(n));
  const draws = () => listOf(Array.from({ length: n }, () => term(rng())));
  const { x, y } = kernel.axes(
    {
      $: "Votes",
      people,
      means: listOf(average),
      back: listOf([...average].reverse()),
      depth: Math.ceil(Math.log2(Math.max(1, n))),
      last: Math.max(0, n - 1),
      fine: 2 ** Math.max(0, 47 - Math.ceil(Math.log2(largest))),
    },
    Math.min(n, MOST_PRODUCTS),
    draws(),
    draws(),
  );
  const direction = (terms: BendList<Term>) => {
    const out = new Float64Array(n);
    itemsOf(terms).forEach(({ value, error }, j) => (out[j] = value + error));
    return out;
  };
  return [direction(x), direction(y)];
}
