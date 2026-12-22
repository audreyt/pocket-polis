import type { BendList } from "./host";
import type { Position } from "./map.generated.mjs";

export function list<T>(values: Iterable<T>): BendList<T> {
  let result: BendList<T> = { $: "Nil" };
  for (const head of Array.from(values).reverse()) result = { $: "Con", head, tail: result };
  return result;
}

export function array<T>(values: BendList<T>): T[] {
  const out: T[] = [];
  for (let xs = values; xs.$ === "Con"; xs = xs.tail) out.push(xs.head);
  return out;
}

export function position(x: number, y: number): Position {
  return { $: "Point", x: Math.fround(x), y: Math.fround(y) };
}

export function point({ x, y }: Position) {
  return { x, y };
}

export function draws(n: number, rng: () => number): BendList<number> {
  return list(Array.from({ length: n }, () => Math.fround(rng())));
}
