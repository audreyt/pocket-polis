import { type BendList, itemsOf, listOf } from "../core/host";
import { point, position } from "../core/map";
import kernel, { type Loading, type Term, type Vote } from "../core/map.generated.mjs";
import type { VoteMatrix } from "./matrix";
import type { OpinionPoint, PcaModel, VoteValue } from "./types";

// Keep only a block of whole CSR rows alive across the JS/Bend boundary.
// The next block continues the same counts, in the same participant order.
function* blocks(matrix: VoteMatrix): Generator<BendList<BendList<Vote>>> {
  const { rowPtr, colIdx, vals } = matrix;
  const blockSize = 256;
  for (let from = 0; from < matrix.pids.length; from += blockSize) {
    let result: BendList<BendList<Vote>> = { $: "Nil" };
    for (let i = Math.min(from + blockSize, matrix.pids.length) - 1; i >= from; i--) {
      let row: BendList<Vote> = { $: "Nil" };
      const start = rowPtr[i] ?? 0;
      for (let j = (rowPtr[i + 1] ?? start) - 1; j >= start; j--) {
        const head: Vote = { $: "Vote", col: colIdx[j] ?? 0, code: (vals[j] ?? 0) + 1 };
        row = { $: "Con", head, tail: row };
      }
      result = { $: "Con", head: row, tail: result };
    }
    yield result;
  }
}

function term(input: number): Term {
  const value = Math.fround(input);
  return { $: "Term", value, error: Math.fround(input - value) };
}

export function powerPCA(
  matrix: VoteMatrix,
  rng: () => number,
): [Float64Array, Float64Array] {
  const n = matrix.sids.length;
  // Approved conversations have at most 500 columns. Bound the quadratic
  // allocation for out-of-contract imports; keep the draw stream aligned.
  if (n > 1024) {
    for (let i = 0; i < 2 * n; i++) rng();
    return [new Float64Array(n), new Float64Array(n)];
  }
  const seed = () => listOf(Array.from({ length: n }, () => term(rng())));
  let table = kernel.blank(Math.ceil(Math.log2(Math.max(1, n * n))));
  for (const block of blocks(matrix)) table = kernel.everyone(block, n, table);
  const axes = kernel.axes(table, listOf(Array.from(matrix.colMeans, term)), n, seed(), seed());
  return [Float64Array.from(itemsOf(axes.x)), Float64Array.from(itemsOf(axes.y))];
}

function loadings(means: ArrayLike<number>, x: ArrayLike<number>, y: ArrayLike<number>): Loading[] {
  const length = 2 ** Math.ceil(Math.log2(Math.max(1, means.length)));
  return Array.from({ length }, (_, i) => ({
    $: "Loading",
    mean: Math.fround(means[i] ?? 0),
    axis: position(x[i] ?? 0, y[i] ?? 0),
  }));
}

export function projectParticipants(
  matrix: VoteMatrix,
  comps: [Float64Array, Float64Array],
): { x: number; y: number }[] {
  const model = loadings(matrix.colMeans, comps[0], comps[1]);
  const points = [];
  for (const block of blocks(matrix)) {
    const projected = kernel.participants(block, matrix.sids.length, model);
    for (let ps = projected; ps.$ === "Con"; ps = ps.tail) points.push(point(ps.head));
  }
  return points;
}

export function projectSingleParticipant(
  votes: Record<number, VoteValue> | Map<number, VoteValue>,
  model: PcaModel,
  inclusionThreshold: number,
): OpinionPoint | null {
  const n = model.sids.length;
  if (!n || !model.groupCenters.length || model.colMeans.length < n ||
      model.comp1.length < n || model.comp2.length < n) return null;
  const row: Vote[] = [];
  for (const [col, sid] of model.sids.entries()) {
    const v = votes instanceof Map ? votes.get(sid) : votes[sid];
    if (v === 1 || v === -1 || v === 0) row.push({ $: "Vote", col, code: v + 1 });
  }
  const threshold = Math.min(n + 1, Math.max(0, Math.ceil(inclusionThreshold || 0)));
  if (!kernel.eligible(row.length, threshold)) return null;
  const basis = loadings(model.colMeans, model.comp1, model.comp2);
  const projected = kernel.participants(listOf([listOf(row)]), n, basis);
  if (projected.$ === "Nil") return null;
  // Match the decimal representation used by computeMath for the stored point.
  const x = Math.round(projected.head.x * 10000) / 10000;
  const y = Math.round(projected.head.y * 10000) / 10000;
  const centers = listOf(model.groupCenters.map(([u, v]) => position(u, v)));
  return { x, y, group: kernel.nearest(centers, position(x, y)) };
}
