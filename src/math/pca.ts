import { type BendList, listOf } from "../core/host";
import { point, position } from "../core/map";
import kernel, { type Loading, type Vote } from "../core/map.generated.mjs";
import type { VoteMatrix } from "./matrix";
import type { OpinionPoint, PcaModel, VoteValue } from "./types";

// Keep only a block of whole CSR rows alive across the JS/Bend boundary.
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

/**
 * 稀疏 CSR Power Iteration 求平均插補置中矩陣的前兩個主成分（與官方 polis 一致）。
 * 因未投票條目於平均插補置中後皆為 0，X_c v 與 X_c^T (X_c v) 僅需走訪 CSR 非零項目，
 * 數學結果與稠密矩陣 100% 等價，同時在 300 次疊代內零配置（zero-allocation）。
 */
export function powerPCA(
  matrix: VoteMatrix,
  rng: () => number,
): [Float64Array, Float64Array] {
  const nCols = matrix.sids.length;
  if (nCols === 0) return [new Float64Array(0), new Float64Array(0)];

  const nnz = matrix.vals.length;
  const centeredVals = new Float64Array(nnz);
  const { colIdx, vals, colMeans } = matrix;
  for (let k = 0; k < nnz; k++) {
    centeredVals[k] = vals[k]! - colMeans[colIdx[k]!]!;
  }

  const comp1 = powerIterateSparse(matrix, centeredVals, nCols, rng, null);
  const comp2 = powerIterateSparse(matrix, centeredVals, nCols, rng, comp1);
  return [comp1, comp2];
}

function powerIterateSparse(
  matrix: VoteMatrix,
  centeredVals: Float64Array,
  nCols: number,
  rng: () => number,
  deflate: Float64Array | null,
): Float64Array {
  let v = new Float64Array(nCols);
  for (let j = 0; j < nCols; j++) v[j] = rng() - 0.5;
  orthogonalize(v, deflate);
  if (!normalize(v)) return new Float64Array(nCols);

  let next = new Float64Array(nCols);
  const nRows = matrix.pids.length;
  const { rowPtr, colIdx } = matrix;
  const maxIter = 300;
  const tol = 1e-10;

  for (let iter = 0; iter < maxIter; iter++) {
    next.fill(0);
    for (let i = 0; i < nRows; i++) {
      let dot = 0;
      const start = rowPtr[i]!;
      const end = rowPtr[i + 1]!;
      for (let k = start; k < end; k++) {
        dot += centeredVals[k]! * v[colIdx[k]!]!;
      }
      for (let k = start; k < end; k++) {
        const j = colIdx[k]!;
        next[j] = next[j]! + centeredVals[k]! * dot;
      }
    }
    orthogonalize(next, deflate);
    if (!normalize(next)) return new Float64Array(nCols);

    let diff = 0;
    for (let j = 0; j < nCols; j++) diff += Math.abs(next[j]! - v[j]!);

    const swap = v;
    v = next;
    next = swap;

    if (diff < tol) break;
  }

  // 固定符號（絕對值最大的分量為正），讓結果在重算間穩定
  let maxAbs = 0;
  let maxIdx = 0;
  for (let j = 0; j < nCols; j++) {
    const absVal = Math.abs(v[j]!);
    if (absVal > maxAbs) {
      maxAbs = absVal;
      maxIdx = j;
    }
  }
  if (v[maxIdx]! < 0) {
    for (let j = 0; j < nCols; j++) v[j] = -v[j]!;
  }
  return v;
}

function orthogonalize(v: Float64Array, against: Float64Array | null): void {
  if (!against) return;
  let dot = 0;
  for (let j = 0; j < v.length; j++) dot += v[j]! * against[j]!;
  for (let j = 0; j < v.length; j++) v[j] = v[j]! - dot * against[j]!;
}

function normalize(v: Float64Array): boolean {
  let norm = 0;
  for (let j = 0; j < v.length; j++) norm += v[j]! * v[j]!;
  norm = Math.sqrt(norm);
  if (norm < 1e-12) return false;
  for (let j = 0; j < v.length; j++) v[j] = v[j]! / norm;
  return true;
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
