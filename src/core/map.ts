import { type BendList, listOf } from "./host";
import type { Position } from "./map.generated.mjs";

export function position(x: number, y: number): Position {
  return { $: "Point", x: Math.fround(x), y: Math.fround(y) };
}

export function point({ x, y }: Position) {
  return { x, y };
}

export function draws(n: number, rng: () => number): BendList<number> {
  return listOf(Array.from({ length: n }, () => Math.fround(rng())));
}
