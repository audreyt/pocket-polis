// 分群有多少可能只是運氣：把每一句的票重新隨機發給投過這句的人，看真實的票是不是分歧得更明顯。
// 發票與判定的規則在 core/chance，這裡只量「大家在最分歧的兩個方向上差多少」。

import { boxesOf, dealAgain, mostGroups, type Strengths } from "../core/chance";
import type { VoteMatrix } from "./matrix";

type Ballots = Pick<VoteMatrix, "rowPtr" | "colIdx" | "vals">;

/** 超過這個票數就隨機抽一部分人來比。真實的票與重發的票都來自同一批人，所以誤判率不變。 */
const MOST_VOTES = 20_000;

/** 每個方向的迭代次數。真實與重發的票算法相同，次數只影響偵測力，不影響誤判率。 */
const ROUNDS = 25;

/** 這些票最多撐得起幾群；shown 是地圖上現在的群數。 */
export function supportedGroups(matrix: VoteMatrix, rng: () => number, shown: number): number {
  const ballots = someOf(matrix, rng);
  const statements = matrix.sids.length;
  const boxes = boxesOf(ballots.colIdx, ballots.vals, statements);
  const means = boxes.map(({ agrees, disagrees, passes }) => (agrees - disagrees) / Math.max(1, agrees + disagrees + passes));
  return mostGroups(
    strengths(ballots, means, rng),
    () => strengths({ ...ballots, vals: dealAgain(ballots.colIdx, boxes, rng) }, means, rng),
    shown,
  );
}

function someOf(matrix: VoteMatrix, rng: () => number): Ballots {
  const share = MOST_VOTES / matrix.vals.length;
  if (share >= 1) return matrix;
  const rowPtr = [0];
  const colIdx: number[] = [];
  const vals: number[] = [];
  for (let i = 0; i < matrix.pids.length; i++) {
    if (rng() >= share) continue;
    for (let at = matrix.rowPtr[i]!; at < matrix.rowPtr[i + 1]!; at++) {
      colIdx.push(matrix.colIdx[at]!);
      vals.push(matrix.vals[at]!);
    }
    rowPtr.push(colIdx.length);
  }
  return { rowPtr: Uint32Array.from(rowPtr), colIdx: Uint32Array.from(colIdx), vals: Int8Array.from(vals) };
}

/** 置中後的票在最強兩個方向上的變異量，以 power iteration 逼近，第二個方向與第一個正交。 */
function strengths({ rowPtr, colIdx, vals }: Ballots, means: readonly number[], rng: () => number): Strengths {
  const centered = new Float64Array(vals.length);
  for (let at = 0; at < vals.length; at++) centered[at] = vals[at]! - means[colIdx[at]!]!;
  let x = Float64Array.from(means, () => rng() - 0.5);
  let y = Float64Array.from(means, () => rng() - 0.5);
  let first = 0;
  let second = 0;
  for (let round = 0; round < ROUNDS; round++) {
    // 每人的票只走一趟，兩個方向一起算。
    const nextX = new Float64Array(means.length);
    const nextY = new Float64Array(means.length);
    for (let i = 0; i + 1 < rowPtr.length; i++) {
      const start = rowPtr[i]!;
      const end = rowPtr[i + 1]!;
      let onX = 0;
      let onY = 0;
      for (let at = start; at < end; at++) {
        onX += centered[at]! * x[colIdx[at]!]!;
        onY += centered[at]! * y[colIdx[at]!]!;
      }
      for (let at = start; at < end; at++) {
        nextX[colIdx[at]!]! += onX * centered[at]!;
        nextY[colIdx[at]!]! += onY * centered[at]!;
      }
    }
    first = normalize(nextX);
    const overlap = dot(nextY, nextX);
    for (let j = 0; j < nextY.length; j++) nextY[j]! -= overlap * nextX[j]!;
    second = normalize(nextY);
    x = nextX;
    y = nextY;
  }
  return [first, second];
}

/** 就地縮放為單位長度，回傳原本的長度；零向量不變。 */
function normalize(vector: Float64Array): number {
  const length = Math.sqrt(dot(vector, vector));
  if (length > 0) for (let j = 0; j < vector.length; j++) vector[j]! /= length;
  return length;
}

function dot(a: Float64Array, b: Float64Array): number {
  let sum = 0;
  for (let j = 0; j < a.length; j++) sum += a[j]! * b[j]!;
  return sum;
}
