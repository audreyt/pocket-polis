export interface Point {
  x: number;
  y: number;
}

export interface KMeansResult {
  assignments: number[];
  centers: Point[];
  inertia: number;
}

function dist2(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/** 加權 k-means（增量 O(nk) k-means++ 初始化、TypedArray Lloyd 迭代、空群修補）。 */
export function kmeans(
  points: Point[],
  weights: number[],
  k: number,
  rng: () => number,
  restarts = 4,
): KMeansResult {
  const n = points.length;
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    px[i] = points[i]!.x;
    py[i] = points[i]!.y;
    w[i] = weights[i]!;
  }

  let best: KMeansResult | null = null;
  for (let r = 0; r < restarts; r++) {
    const result = kmeansOnceFlat(px, py, w, n, k, rng, 100);
    if (!best || result.inertia < best.inertia) best = result;
  }
  return best!;
}

function kmeansOnceFlat(
  px: Float64Array,
  py: Float64Array,
  w: Float64Array,
  n: number,
  k: number,
  rng: () => number,
  maxIter: number,
): KMeansResult {
  const cx = new Float64Array(k);
  const cy = new Float64Array(k);

  // 增量 O(nk) k-means++ 初始化（依權重，只與最新中心比較以更新 minD2）
  const first = weightedPickFlat(w, n, rng);
  cx[0] = px[first]!;
  cy[0] = py[first]!;

  const minD2 = new Float64Array(n).fill(Infinity);
  const d2w = new Float64Array(n);

  for (let cCount = 1; cCount < k; cCount++) {
    const lastCx = cx[cCount - 1]!;
    const lastCy = cy[cCount - 1]!;
    let total = 0;
    for (let i = 0; i < n; i++) {
      const dx = px[i]! - lastCx;
      const dy = py[i]! - lastCy;
      const d = dx * dx + dy * dy;
      if (d < minD2[i]!) minD2[i] = d;
      const weighted = minD2[i]! * w[i]!;
      d2w[i] = weighted;
      total += weighted;
    }
    let chosen: number;
    if (total < 1e-12) {
      chosen = Math.floor(rng() * n);
    } else {
      chosen = weightedPickWithTotal(d2w, n, total, rng);
    }
    cx[cCount] = px[chosen]!;
    cy[cCount] = py[chosen]!;
  }

  const assignments = new Int32Array(n);
  const sx = new Float64Array(k);
  const sy = new Float64Array(k);
  const sw = new Float64Array(k);

  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      const x = px[i]!;
      const y = py[i]!;
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const dx = x - cx[c]!;
        const dy = y - cy[c]!;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      if (assignments[i] !== bestC) {
        assignments[i] = bestC;
        changed = true;
      }
    }

    sx.fill(0);
    sy.fill(0);
    sw.fill(0);
    for (let i = 0; i < n; i++) {
      const a = assignments[i]!;
      const wi = w[i]!;
      sx[a] = sx[a]! + px[i]! * wi;
      sy[a] = sy[a]! + py[i]! * wi;
      sw[a] = sw[a]! + wi;
    }

    for (let c = 0; c < k; c++) {
      const totalW = sw[c]!;
      if (totalW > 0) {
        cx[c] = sx[c]! / totalW;
        cy[c] = sy[c]! / totalW;
      } else {
        // 空群：把離自己中心最遠的有權重點搬過來（僅從大於該點權重的群搬移，避免點數不足時無窮震盪）
        let farI = -1;
        let farD = -1;
        for (let i = 0; i < n; i++) {
          const wi = w[i]!;
          if (wi <= 0) continue;
          const ac = assignments[i]!;
          if (sw[ac]! <= wi) continue;
          const dx = px[i]! - cx[ac]!;
          const dy = py[i]! - cy[ac]!;
          const d = dx * dx + dy * dy;
          if (d > farD) {
            farD = d;
            farI = i;
          }
        }
        if (farI >= 0 && farD > 0) {
          const oldC = assignments[farI]!;
          sw[oldC] = sw[oldC]! - w[farI]!;
          cx[c] = px[farI]!;
          cy[c] = py[farI]!;
          assignments[farI] = c;
          sw[c] = w[farI]!;
          changed = true;
        }
      }
    }
    if (!changed && iter > 0) break;
  }

  let inertia = 0;
  for (let i = 0; i < n; i++) {
    const ac = assignments[i]!;
    const dx = px[i]! - cx[ac]!;
    const dy = py[i]! - cy[ac]!;
    inertia += (dx * dx + dy * dy) * w[i]!;
  }

  const centers: Point[] = new Array<Point>(k);
  for (let c = 0; c < k; c++) centers[c] = { x: cx[c]!, y: cy[c]! };

  return { assignments: Array.from(assignments), centers, inertia };
}

function weightedPickFlat(weights: Float64Array, n: number, rng: () => number): number {
  let total = 0;
  for (let i = 0; i < n; i++) total += weights[i]!;
  if (total <= 0) return Math.floor(rng() * n);
  return weightedPickWithTotal(weights, n, total, rng);
}

function weightedPickWithTotal(
  weights: Float64Array,
  n: number,
  total: number,
  rng: () => number,
): number {
  let t = rng() * total;
  for (let i = 0; i < n; i++) {
    t -= weights[i]!;
    if (t <= 0) return i;
  }
  return n - 1;
}

/**
 * 加權平均 silhouette 係數。權重視為「重複次數」（base cluster 的大小）：
 * a(i) 把同群其他 w−1 份自身複本視為距離 0，b(i) 取其他群的加權平均距離。
 * 不加權時傳全 1 即為標準 silhouette。
 */
export function silhouette(
  points: Point[],
  assignments: number[],
  k: number,
  weights?: number[],
): number {
  const n = points.length;
  if (n < 2 || k < 2) return 0;
  const w = weights ?? new Array<number>(n).fill(1);
  const clusterIdx: number[][] = Array.from({ length: k }, () => []);
  const clusterWeight = new Array<number>(k).fill(0);
  for (let i = 0; i < n; i++) {
    clusterIdx[assignments[i]!]!.push(i);
    clusterWeight[assignments[i]!]! += w[i]!;
  }

  let sum = 0;
  let totalWeight = 0;
  for (let i = 0; i < n; i++) {
    const ownWeight = clusterWeight[assignments[i]!]!;
    if (ownWeight <= 1) continue;
    let a = 0;
    for (const j of clusterIdx[assignments[i]!]!) {
      if (j !== i) a += w[j]! * Math.sqrt(dist2(points[i]!, points[j]!));
    }
    a /= ownWeight - 1;
    let b = Infinity;
    for (let c = 0; c < k; c++) {
      if (c === assignments[i] || clusterWeight[c]! === 0) continue;
      let d = 0;
      for (const j of clusterIdx[c]!) d += w[j]! * Math.sqrt(dist2(points[i]!, points[j]!));
      b = Math.min(b, d / clusterWeight[c]!);
    }
    if (!isFinite(b)) continue;
    const denom = Math.max(a, b);
    sum += w[i]! * (denom > 0 ? (b - a) / denom : 0);
    totalWeight += w[i]!;
  }
  return totalWeight > 0 ? sum / totalWeight : 0;
}

export interface GroupingResult {
  k: number;
  assignments: number[];
  centers: Point[];
  silhouette: number | null;
}

// k-smoothing（官方 polis 行為）：k 只有在新的 silhouette 明顯更好時才改變，
// 避免每次重算群數跳動。
export const K_SMOOTHING_BUFFER = 0.02;

/** 從各 k 的 silhouette 分數中選 k：預設取最高分；前一次的 k 在差距
 * 未超過 buffer 時優先保留。 */
export function selectK(
  scores: { k: number; sil: number }[],
  previousK: number | null,
): number {
  let best = scores[0]!;
  for (const s of scores) if (s.sil > best.sil) best = s;
  if (previousK !== null) {
    const prev = scores.find((s) => s.k === previousK);
    if (prev && best.sil - prev.sil <= K_SMOOTHING_BUFFER) return prev.k;
  }
  return best.k;
}

function countDistinctUpTo(points: Point[], limit: number): number {
  const seen = new Set<string>();
  let prevX = NaN;
  let prevY = NaN;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    if (p.x === prevX && p.y === prevY) continue;
    prevX = p.x;
    prevY = p.y;
    seen.add(`${p.x.toFixed(9)},${p.y.toFixed(9)}`);
    if (seen.size >= limit) return limit;
  }
  return seen.size;
}

/**
 * 自適應 2D 空間分箱（k-d 樹均值切分，抗極端離群值壓縮）：
 * 在 n > 2000 時以 O(n log M) 將點位壓縮為 <= 1024 個加權微群中心，
 * 再送入 k=100 base clustering，使 10k–50k 點可在數毫秒內完成分群。
 */
function spatialBin(
  points: Point[],
  maxCells = 512,
): { cells: Point[]; weights: number[]; cellOfPoint: Int32Array } {
  const n = points.length;
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const indices = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    px[i] = points[i]!.x;
    py[i] = points[i]!.y;
    indices[i] = i;
  }

  const cells: Point[] = [];
  const weights: number[] = [];
  const cellOfPoint = new Int32Array(n);
  const minLeafSize = Math.max(4, Math.ceil(n / maxCells));
  const maxDepth = 10;

  function partition(start: number, end: number, depth: number): void {
    const count = end - start;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let sumX = 0;
    let sumY = 0;

    for (let t = start; t < end; t++) {
      const idx = indices[t]!;
      const x = px[idx]!;
      const y = py[idx]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      sumX += x;
      sumY += y;
    }

    const emitLeaf = () => {
      const cid = cells.length;
      cells.push({ x: sumX / count, y: sumY / count });
      weights.push(count);
      for (let t = start; t < end; t++) cellOfPoint[indices[t]!] = cid;
    };

    const spanX = maxX - minX;
    const spanY = maxY - minY;
    if (count <= minLeafSize || depth >= maxDepth || (spanX <= 1e-9 && spanY <= 1e-9)) {
      emitLeaf();
      return;
    }

    const splitOnX = spanX >= spanY;
    const coords = splitOnX ? px : py;
    let pivot = (splitOnX ? sumX : sumY) / count;
    let mid = hoistPartition(indices, coords, start, end, pivot);

    if (mid === start || mid === end) {
      pivot = splitOnX ? 0.5 * (minX + maxX) : 0.5 * (minY + maxY);
      mid = hoistPartition(indices, coords, start, end, pivot);
      if (mid === start || mid === end) {
        emitLeaf();
        return;
      }
    }

    partition(start, mid, depth + 1);
    partition(mid, end, depth + 1);
  }

  partition(0, n, 0);
  return { cells, weights, cellOfPoint };
}

function hoistPartition(
  indices: Uint32Array,
  coords: Float64Array,
  start: number,
  end: number,
  pivot: number,
): number {
  let lo = start;
  let hi = end - 1;
  while (lo <= hi) {
    while (lo <= hi && coords[indices[lo]!]! <= pivot) lo++;
    while (lo <= hi && coords[indices[hi]!]! > pivot) hi--;
    if (lo < hi) {
      const tmp = indices[lo]!;
      indices[lo] = indices[hi]!;
      indices[hi] = tmp;
      lo++;
      hi--;
    }
  }
  return lo;
}

/**
 * 當 n > 100 經由 base clustering 選出 k 與中心後，對原始 n 個點執行有限步
 * 最近中心指派與中心精煉（確保分界附近的點一定歸屬最近群心，與單點投影一致）。
 */
function refineAssignments(
  points: Point[],
  initialCenters: Point[],
  initialAssignments: number[],
  k: number,
): { assignments: number[]; centers: Point[] } {
  const n = points.length;
  const cx = new Float64Array(k);
  const cy = new Float64Array(k);
  for (let c = 0; c < k; c++) {
    cx[c] = initialCenters[c]!.x;
    cy[c] = initialCenters[c]!.y;
  }

  let assignments = initialAssignments.slice();
  const nextAssign = new Array<number>(n);
  const sx = new Float64Array(k);
  const sy = new Float64Array(k);
  const counts = new Uint32Array(k);

  for (let iter = 0; iter < 4; iter++) {
    counts.fill(0);
    sx.fill(0);
    sy.fill(0);
    let changed = false;

    for (let i = 0; i < n; i++) {
      const p = points[i]!;
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const dx = p.x - cx[c]!;
        const dy = p.y - cy[c]!;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      nextAssign[i] = bestC;
      if (bestC !== assignments[i]) changed = true;
      counts[bestC]!++;
      sx[bestC] = sx[bestC]! + p.x;
      sy[bestC] = sy[bestC]! + p.y;
    }

    // 不允許精煉步驟把任何群縮減到不足 2 人
    let valid = true;
    for (let c = 0; c < k; c++) {
      if (counts[c]! < 2) {
        valid = false;
        break;
      }
    }
    if (!valid) break;

    assignments = nextAssign.slice();
    for (let c = 0; c < k; c++) {
      cx[c] = sx[c]! / counts[c]!;
      cy[c] = sy[c]! / counts[c]!;
    }
    if (!changed) break;
  }

  const centers: Point[] = new Array<Point>(k);
  for (let c = 0; c < k; c++) centers[c] = { x: cx[c]!, y: cy[c]! };
  return { assignments, centers };
}

function compactWeightedBase(
  centers: Point[],
  weights: number[],
  assignOfParticipant: number[],
): { basePoints: Point[]; baseWeights: number[]; baseAssignOfParticipant: number[] } {
  const remap = new Int32Array(centers.length).fill(-1);
  const basePoints: Point[] = [];
  const baseWeights: number[] = [];
  for (let c = 0; c < centers.length; c++) {
    const weight = weights[c]!;
    if (weight > 0) {
      remap[c] = basePoints.length;
      basePoints.push(centers[c]!);
      baseWeights.push(weight);
    }
  }
  const remapped = new Array<number>(assignOfParticipant.length);
  for (let i = 0; i < assignOfParticipant.length; i++) {
    remapped[i] = remap[assignOfParticipant[i]!]!;
  }
  return { basePoints, baseWeights, baseAssignOfParticipant: remapped };
}

/**
 * 官方 polis 的兩段式分群：
 * - <= 100 人：直接對參與者分群
 * - 101..2000 人：先做 k=min(100, distinct) 的 base clustering，過濾零權重空群後再對加權 base center 評估 k=2..5
 * - > 2000 人：先以自適應 2D 空間分箱壓縮為 <=1024 微群，再執行 k=100 base clustering 與最終 Voronoi 對齊
 * 只有 silhouette >= 0.25（Kaufman & Rousseeuw 無結構下限）、每群至少兩人且通過可選 validateCandidate
 * （如完整投票空間組間變異守衛）的候選才納入 selectK，否則保留一個大群；k-smoothing 亦不得保留弱分群。
 */
export function chooseGroups(
  points: Point[],
  rng: () => number,
  previousK: number | null = null,
  validateCandidate?: (assignments: number[], k: number) => boolean,
): GroupingResult {
  const n = points.length;
  if (n === 0) return { k: 0, assignments: [], centers: [], silhouette: null };

  const distinct = countDistinctUpTo(points, 5);
  if (n < 4 || distinct < 2) {
    return {
      k: 1,
      assignments: new Array(n).fill(0),
      centers: [centroid(points)],
      silhouette: null,
    };
  }

  let basePoints = points;
  let baseWeights = new Array<number>(n).fill(1);
  let baseAssignOfParticipant: number[] | null = null;

  if (n > 2000) {
    const { cells, weights, cellOfPoint } = spatialBin(points, 512);
    if (cells.length <= 100) {
      basePoints = cells;
      baseWeights = weights;
      baseAssignOfParticipant = Array.from(cellOfPoint);
    } else {
      const base = kmeans(cells, weights, 100, rng, 2);
      const rawWeights = new Array<number>(100).fill(0);
      for (let c = 0; c < cells.length; c++) {
        rawWeights[base.assignments[c]!]! += weights[c]!;
      }
      const rawAssign = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        rawAssign[i] = base.assignments[cellOfPoint[i]!]!;
      }
      ({ basePoints, baseWeights, baseAssignOfParticipant } = compactWeightedBase(
        base.centers,
        rawWeights,
        rawAssign,
      ));
    }
  } else if (n > 100) {
    const kBase = Math.min(100, countDistinctUpTo(points, 100));
    const base = kmeans(points, baseWeights, kBase, rng, 2);
    const rawWeights = new Array<number>(kBase).fill(0);
    for (const a of base.assignments) rawWeights[a]! += 1;
    ({ basePoints, baseWeights, baseAssignOfParticipant } = compactWeightedBase(
      base.centers,
      rawWeights,
      base.assignments,
    ));
  }

  const kMax = Math.min(5, distinct, Math.floor(n / 2), basePoints.length);
  const candidates: {
    k: number;
    assignments: number[];
    centers: Point[];
    sil: number;
  }[] = [];
  for (let k = 2; k <= kMax; k++) {
    const result = kmeans(basePoints, baseWeights, k, rng);
    const sil = silhouette(basePoints, result.assignments, k, baseWeights);
    const sizes = new Array<number>(k).fill(0);
    result.assignments.forEach((group, i) => {
      sizes[group]! += baseWeights[i]!;
    });
    if (sil < 0.25 || !sizes.every((size) => size >= 2)) continue;

    let assignments = result.assignments;
    let centers = result.centers;
    if (baseAssignOfParticipant) {
      const mapped = new Array<number>(n);
      for (let i = 0; i < n; i++) mapped[i] = result.assignments[baseAssignOfParticipant[i]!]!;
      const refined = refineAssignments(points, result.centers, mapped, k);
      assignments = refined.assignments;
      centers = refined.centers;
    }

    if (validateCandidate && !validateCandidate(assignments, k)) continue;
    candidates.push({ k, assignments, centers, sil });
  }
  if (candidates.length === 0) {
    return {
      k: 1,
      assignments: new Array(n).fill(0),
      centers: [centroid(points)],
      silhouette: null,
    };
  }

  const chosenK = selectK(
    candidates.map(({ k, sil }) => ({ k, sil })),
    previousK,
  );
  const best = candidates.find((c) => c.k === chosenK)!;

  return {
    k: best.k,
    assignments: best.assignments,
    centers: best.centers,
    silhouette: best.sil,
  };
}

function centroid(points: Point[]): Point {
  let x = 0;
  let y = 0;
  for (const p of points) {
    x += p.x;
    y += p.y;
  }
  return { x: x / points.length, y: y / points.length };
}
