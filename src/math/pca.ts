import type { VoteMatrix } from "./matrix";
import type { OpinionPoint, PcaModel, VoteValue } from "./types";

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

/**
 * Sparsity-aware projection（官方 polis 作法）：只用參與者實際投過的欄位
 * 投影，再乘上 sqrt(全部陳述數 / 該參與者投票數)，避免投票少的人
 * 被平均插補拉往中心。
 */
export function projectParticipants(
  matrix: VoteMatrix,
  comps: [Float64Array, Float64Array],
): { x: number; y: number }[] {
  const nRows = matrix.pids.length;
  const nCols = matrix.sids.length;
  const { rowPtr, colIdx, vals, colMeans, voteCounts } = matrix;
  const [comp1, comp2] = comps;
  const out = new Array<{ x: number; y: number }>(nRows);

  for (let i = 0; i < nRows; i++) {
    let x = 0;
    let y = 0;
    const start = rowPtr[i]!;
    const end = rowPtr[i + 1]!;
    for (let k = start; k < end; k++) {
      const j = colIdx[k]!;
      const centered = vals[k]! - colMeans[j]!;
      x += centered * comp1[j]!;
      y += centered * comp2[j]!;
    }
    const nVotes = voteCounts[i]!;
    const scale = nVotes > 0 ? Math.sqrt(nCols / nVotes) : 0;
    out[i] = { x: x * scale, y: y * scale };
  }
  return out;
}

/**
 * 使用既有的 PcaModel 將單一參與者（後端 `?pid=` 或瀏覽器 localStorage）的投票
 * 投影至 2D 意見地圖，並指派至最近的群體中心。
 */
export function projectSingleParticipant(
  votes: Record<number, VoteValue> | Map<number, VoteValue>,
  model: PcaModel,
  inclusionThreshold: number,
): OpinionPoint | null {
  const nCols = model.sids.length;
  if (
    nCols === 0 ||
    model.groupCenters.length === 0 ||
    model.colMeans.length < nCols ||
    model.comp1.length < nCols ||
    model.comp2.length < nCols
  ) {
    return null;
  }

  const isMap = votes instanceof Map;
  let nVoted = 0;
  let rawX = 0;
  let rawY = 0;

  for (let j = 0; j < nCols; j++) {
    const sid = model.sids[j]!;
    const v = isMap ? votes.get(sid) : votes[sid];
    if (v !== 1 && v !== -1 && v !== 0) continue;
    nVoted++;
    const centered = v - model.colMeans[j]!;
    rawX += centered * model.comp1[j]!;
    rawY += centered * model.comp2[j]!;
  }

  if (nVoted === 0 || nVoted < inclusionThreshold) return null;

  const scale = Math.sqrt(nCols / nVoted);
  const x = Math.round(rawX * scale * 10000) / 10000;
  const y = Math.round(rawY * scale * 10000) / 10000;

  let group = 0;
  let bestD2 = Infinity;
  for (let g = 0; g < model.groupCenters.length; g++) {
    const center = model.groupCenters[g]!;
    const dx = x - center[0];
    const dy = y - center[1];
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      group = g;
    }
  }

  return { x, y, group };
}
