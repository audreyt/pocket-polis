/**
 * Backend 1: Pure TypeScript Baseline (Unverified Algorithmic Equivalent).
 *
 * Implements the exact same mathematical pipeline as `src/math/pipeline.ts`
 * (including `chance`, `bridging`, `diverseBjr`, `repness`, `consensus`,
 * `privacySafeMathResult`) in plain TypeScript without calling ANY Bend-emitted
 * or Wasm kernels, so every stage is compared on 100% equal footing.
 *
 * Paired alongside optional `--original-dir` (actual git archive `cdce690`
 * `src/math`, which predates the `chance` stage) so both pre-proof TS and
 * full-pipeline plain TS are measurable on equal footing.
 */
import { bridgingRank } from "../../src/math/bridging";
import { buildMatrix, inclusionThreshold, type VoteMatrix } from "../../src/math/matrix";
import { propTest, SHORT_LIST, twoPropTest, Z_90 } from "../../src/math/repness";
import type {
  ConsensusStatement,
  DiverseTensionStance,
  DiverseTensionsResult,
  GroupResult,
  MathResult,
  OpinionPoint,
  PcaModel,
  PipelineOutput,
  RepresentativeStatement,
  StatementStat,
  VoteRow,
} from "../../src/math/types";

export interface StageTimings {
  totalMs: number;
  matrixMs: number;
  tallyMs: number;
  axesMs: number;
  projectMs: number;
  chanceMs: number;
  kmeansMs: number;
  repnessMs: number;
  bridgingMs: number;
  diverseMs: number;
  privacyMs: number;
  boundaryMs?: number;
}

const GROUP_LABELS = ["A", "B", "C", "D", "E"];
const MAX_DISPLAY_POINTS = 1500;
const USUAL_K = 3;
const K_SMOOTHING_BUFFER = 0.02;

function tsHashSeed(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function tsMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round4(x: number): number {
  return Math.round(x * 10000) / 10000;
}

function normalizeVec(v: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i]! * v[i]!;
  const norm = Math.sqrt(sum);
  if (norm > 0) for (let i = 0; i < v.length; i++) v[i]! /= norm;
  return norm;
}

function dotVec(a: Float64Array, b: Float64Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

/** Pure TS 64-bit power iteration PCA (same sparsity-centered matrix & sign convention as core/axes). */
function tsPowerPCA(matrix: VoteMatrix, rng: () => number): [Float64Array, Float64Array] {
  const nRows = matrix.pids.length;
  const nCols = matrix.sids.length;
  const { rowPtr, colIdx, vals, colMeans } = matrix;
  const centered = new Float64Array(vals.length);
  for (let at = 0; at < vals.length; at++) centered[at] = vals[at]! - colMeans[colIdx[at]!]!;

  const maxIter = Math.min(nCols, 120);

  const findAxis = (other: Float64Array | null): Float64Array => {
    const v = new Float64Array(nCols);
    for (let j = 0; j < nCols; j++) v[j] = rng() - 0.5;
    if (other) {
      const ov = dotVec(v, other);
      for (let j = 0; j < nCols; j++) v[j]! -= ov * other[j]!;
    }
    if (normalizeVec(v) < 1e-12) return new Float64Array(nCols);

    const next = new Float64Array(nCols);
    for (let iter = 0; iter < maxIter; iter++) {
      next.fill(0);
      for (let i = 0; i < nRows; i++) {
        const start = rowPtr[i]!;
        const end = rowPtr[i + 1]!;
        let score = 0;
        for (let at = start; at < end; at++) score += centered[at]! * v[colIdx[at]!]!;
        for (let at = start; at < end; at++) next[colIdx[at]!]! += score * centered[at]!;
      }
      if (other) {
        const ov = dotVec(next, other);
        for (let j = 0; j < nCols; j++) next[j]! -= ov * other[j]!;
      }
      const norm = normalizeVec(next);
      if (norm < 1e-12) return new Float64Array(nCols);
      let diff = 0;
      for (let j = 0; j < nCols; j++) {
        const d = next[j]! - v[j]!;
        diff += d * d;
        v[j] = next[j]!;
      }
      if (diff < 1e-12) break;
    }
    // Same upright sign convention as core/axes
    let maxAbs = 0;
    let maxVal = 0;
    for (let j = 0; j < nCols; j++) {
      const a = Math.abs(v[j]!);
      if (a > maxAbs) {
        maxAbs = a;
        maxVal = v[j]!;
      }
    }
    if (maxVal < 0) for (let j = 0; j < nCols; j++) v[j] = -v[j]!;
    return v;
  };

  const c1 = findAxis(null);
  const c2 = findAxis(c1);
  return [c1, c2];
}

function tsProjectParticipants(
  matrix: VoteMatrix,
  comps: [Float64Array, Float64Array],
): { x: number; y: number }[] {
  const nRows = matrix.pids.length;
  const nCols = matrix.sids.length;
  const { rowPtr, colIdx, vals, colMeans } = matrix;
  const [c1, c2] = comps;
  const points = new Array<{ x: number; y: number }>(nRows);
  for (let i = 0; i < nRows; i++) {
    const start = rowPtr[i]!;
    const end = rowPtr[i + 1]!;
    let x = 0;
    let y = 0;
    for (let at = start; at < end; at++) {
      const j = colIdx[at]!;
      const cv = vals[at]! - colMeans[j]!;
      x += cv * c1[j]!;
      y += cv * c2[j]!;
    }
    const scale = Math.sqrt(nCols / Math.max(end - start, 1));
    points[i] = { x: x * scale, y: y * scale };
  }
  return points;
}

/** Pure TS `chance` (same algorithm & parameters as src/math/chance.ts + core/chance). */
function tsSupportedGroups(matrix: VoteMatrix, rng: () => number, shown: number): number {
  const MOST_VOTES = 20_000;
  const ROUNDS = 25;
  const share = MOST_VOTES / matrix.vals.length;
  let rowPtr = matrix.rowPtr;
  let colIdx = matrix.colIdx;
  let vals = matrix.vals;
  if (share < 1) {
    const rp = [0];
    const ci: number[] = [];
    const vs: number[] = [];
    for (let i = 0; i < matrix.pids.length; i++) {
      if (rng() >= share) continue;
      for (let at = matrix.rowPtr[i]!; at < matrix.rowPtr[i + 1]!; at++) {
        ci.push(matrix.colIdx[at]!);
        vs.push(matrix.vals[at]!);
      }
      rp.push(ci.length);
    }
    rowPtr = Uint32Array.from(rp);
    colIdx = Uint32Array.from(ci);
    vals = Int8Array.from(vs);
  }
  const nCols = matrix.sids.length;
  const agrees = new Uint32Array(nCols);
  const disagrees = new Uint32Array(nCols);
  const passes = new Uint32Array(nCols);
  for (let at = 0; at < vals.length; at++) {
    const v = vals[at]!;
    if (v > 0) agrees[colIdx[at]!]!++;
    else if (v < 0) disagrees[colIdx[at]!]!++;
    else passes[colIdx[at]!]!++;
  }
  const means = new Float64Array(nCols);
  for (let j = 0; j < nCols; j++) {
    const tot = agrees[j]! + disagrees[j]! + passes[j]!;
    means[j] = tot > 0 ? (agrees[j]! - disagrees[j]!) / tot : 0;
  }

  const strengths = (vArr: Int8Array): [number, number] => {
    const centered = new Float64Array(vArr.length);
    for (let at = 0; at < vArr.length; at++) centered[at] = vArr[at]! - means[colIdx[at]!]!;
    let x = Float64Array.from(means, () => rng() - 0.5);
    let y = Float64Array.from(means, () => rng() - 0.5);
    let first = 0;
    let second = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const nextX = new Float64Array(nCols);
      const nextY = new Float64Array(nCols);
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
      first = normalizeVec(nextX);
      const ov = dotVec(nextY, nextX);
      for (let j = 0; j < nCols; j++) nextY[j]! -= ov * nextX[j]!;
      second = normalizeVec(nextY);
      x = nextX;
      y = nextY;
    }
    return [first, second];
  };

  const real = strengths(vals);
  const remA = new Uint32Array(nCols);
  const remD = new Uint32Array(nCols);
  const remP = new Uint32Array(nCols);
  const dealtVals = new Int8Array(vals.length);

  let deals = 0;
  let firstHits = 0;
  let secondHits = 0;
  const allow1 = shown >= 2 ? 9 : 4;
  const allow2 = shown >= 3 ? 9 : 4;
  while (deals < 99 && firstHits <= allow1) {
    remA.set(agrees);
    remD.set(disagrees);
    remP.set(passes);
    for (let at = 0; at < vals.length; at++) {
      const j = colIdx[at]!;
      const a = remA[j]!;
      const d = remD[j]!;
      const p = remP[j]!;
      const left = a + d + p;
      const pick = Math.floor(rng() * 2 ** 32) % left;
      if (pick < a) {
        remA[j] = a - 1;
        dealtVals[at] = 1;
      } else if (pick < a + d) {
        remD[j] = d - 1;
        dealtVals[at] = -1;
      } else {
        remP[j] = p - 1;
        dealtVals[at] = 0;
      }
    }
    const [d1, d2] = strengths(dealtVals);
    deals++;
    if (!(d1 < real[0])) firstHits++;
    if (!(d2 < real[1])) secondHits++;
  }
  if (firstHits > allow1) return 1;
  if (secondHits > allow2) return 2;
  return 5;
}

/** Pure TS weighted k-means++ + silhouette + chooseGroups (same two-level strategy as core/map). */
function tsKmeans(
  xs: Float64Array,
  ys: Float64Array,
  ws: Float64Array,
  k: number,
  rng: () => number,
  restarts: number,
): { assignments: Int32Array; cx: Float64Array; cy: Float64Array; inertia: number } {
  const n = xs.length;
  let bestInertia = Infinity;
  let bestAssign = new Int32Array(n);
  let bestCx = new Float64Array(k);
  let bestCy = new Float64Array(k);

  const cx = new Float64Array(k);
  const cy = new Float64Array(k);
  const dists = new Float64Array(n);
  const assign = new Int32Array(n);
  const sumX = new Float64Array(k);
  const sumY = new Float64Array(k);
  const sumW = new Float64Array(k);

  for (let r = 0; r < restarts; r++) {
    // k-means++ init
    let totalW = 0;
    for (let i = 0; i < n; i++) totalW += ws[i]!;
    let target = rng() * totalW;
    let firstIdx = 0;
    for (let i = 0; i < n; i++) {
      target -= ws[i]!;
      if (target <= 0) {
        firstIdx = i;
        break;
      }
    }
    cx[0] = xs[firstIdx]!;
    cy[0] = ys[firstIdx]!;
    dists.fill(Infinity);
    for (let c = 1; c < k; c++) {
      let sumD = 0;
      const pcx = cx[c - 1]!;
      const pcy = cy[c - 1]!;
      for (let i = 0; i < n; i++) {
        const dx = xs[i]! - pcx;
        const dy = ys[i]! - pcy;
        const d2 = dx * dx + dy * dy;
        if (d2 < dists[i]!) dists[i] = d2;
        sumD += dists[i]! * ws[i]!;
      }
      let t = rng() * sumD;
      let pick = 0;
      for (let i = 0; i < n; i++) {
        t -= dists[i]! * ws[i]!;
        if (t <= 0) {
          pick = i;
          break;
        }
      }
      cx[c] = xs[pick]!;
      cy[c] = ys[pick]!;
    }

    // Lloyd iterations (max 50)
    for (let iter = 0; iter < 50; iter++) {
      let moved = false;
      sumX.fill(0);
      sumY.fill(0);
      sumW.fill(0);
      for (let i = 0; i < n; i++) {
        const px = xs[i]!;
        const py = ys[i]!;
        let bestC = 0;
        let bestD = Infinity;
        for (let c = 0; c < k; c++) {
          const dx = px - cx[c]!;
          const dy = py - cy[c]!;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestD) {
            bestD = d2;
            bestC = c;
          }
        }
        if (assign[i] !== bestC) {
          assign[i] = bestC;
          moved = true;
        }
        const w = ws[i]!;
        sumX[bestC]! += px * w;
        sumY[bestC]! += py * w;
        sumW[bestC]! += w;
      }
      for (let c = 0; c < k; c++) {
        if (sumW[c]! > 0) {
          cx[c] = sumX[c]! / sumW[c]!;
          cy[c] = sumY[c]! / sumW[c]!;
        }
      }
      if (!moved) break;
    }

    let inertia = 0;
    for (let i = 0; i < n; i++) {
      const c = assign[i]!;
      const dx = xs[i]! - cx[c]!;
      const dy = ys[i]! - cy[c]!;
      inertia += (dx * dx + dy * dy) * ws[i]!;
    }
    if (inertia < bestInertia) {
      bestInertia = inertia;
      bestAssign = assign.slice();
      bestCx = cx.slice();
      bestCy = cy.slice();
    }
  }
  return { assignments: bestAssign, cx: bestCx, cy: bestCy, inertia: bestInertia };
}

function tsWeightedSilhouette(
  xs: Float64Array,
  ys: Float64Array,
  ws: Float64Array,
  assignments: Int32Array,
  k: number,
): number {
  const n = xs.length;
  if (k <= 1 || n <= 1) return 0;
  const clusterW = new Float64Array(k);
  for (let i = 0; i < n; i++) clusterW[assignments[i]!]! += ws[i]!;
  let totalSil = 0;
  let totalW = 0;
  const distSum = new Float64Array(k);
  for (let i = 0; i < n; i++) {
    const own = assignments[i]!;
    const wi = ws[i]!;
    const xi = xs[i]!;
    const yi = ys[i]!;
    distSum.fill(0);
    for (let j = 0; j < n; j++) {
      const dx = xi - xs[j]!;
      const dy = yi - ys[j]!;
      distSum[assignments[j]!]! += Math.hypot(dx, dy) * ws[j]!;
    }
    const ownDen = clusterW[own]! - 1;
    const a = ownDen > 0 ? distSum[own]! / ownDen : 0;
    let b = Infinity;
    for (let c = 0; c < k; c++) {
      if (c === own || clusterW[c]! <= 0) continue;
      const d = distSum[c]! / clusterW[c]!;
      if (d < b) b = d;
    }
    const m = Math.max(a, b);
    const s = m > 0 && Number.isFinite(b) ? (b - a) / m : 0;
    totalSil += s * wi;
    totalW += wi;
  }
  return totalW > 0 ? totalSil / totalW : 0;
}

function tsChooseGroups(
  points: { x: number; y: number }[],
  rng: () => number,
  previousK: number | null,
  validateCandidate: (assignments: number[], k: number) => boolean,
  most: number,
): { k: number; assignments: number[]; silhouette: number | null } {
  const n = points.length;
  if (n < 4 || most <= 1) {
    return { k: 1, assignments: new Array(n).fill(0), silhouette: null };
  }
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const ws = new Float64Array(n).fill(1);
  for (let i = 0; i < n; i++) {
    xs[i] = points[i]!.x;
    ys[i] = points[i]!.y;
  }

  // Two-level compression when n > 100 (matching core/map's 100 base clusters)
  let baseX = xs;
  let baseY = ys;
  let baseW = ws;
  let baseLinks: Int32Array | null = null;
  if (n > 100) {
    const baseK = Math.min(100, n);
    const baseFit = tsKmeans(xs, ys, ws, baseK, rng, 2);
    const sumX = new Float64Array(baseK);
    const sumY = new Float64Array(baseK);
    const cnt = new Float64Array(baseK);
    for (let i = 0; i < n; i++) {
      const b = baseFit.assignments[i]!;
      sumX[b]! += xs[i]!;
      sumY[b]! += ys[i]!;
      cnt[b]! += 1;
    }
    const remap = new Int32Array(baseK).fill(-1);
    const bx: number[] = [];
    const by: number[] = [];
    const bw: number[] = [];
    for (let b = 0; b < baseK; b++) {
      if (cnt[b]! > 0) {
        remap[b] = bx.length;
        bx.push(sumX[b]! / cnt[b]!);
        by.push(sumY[b]! / cnt[b]!);
        bw.push(cnt[b]!);
      }
    }
    baseX = Float64Array.from(bx);
    baseY = Float64Array.from(by);
    baseW = Float64Array.from(bw);
    baseLinks = new Int32Array(n);
    for (let i = 0; i < n; i++) baseLinks[i] = remap[baseFit.assignments[i]!]!;
  }

  const maxK = Math.min(5, most, baseX.length, Math.floor(n / 2));
  const accepted: Array<{ k: number; sil: number; assignments: number[] }> = [];
  for (let k = 2; k <= maxK; k++) {
    const fit = tsKmeans(baseX, baseY, baseW, k, rng, 4);
    const fullAssign = new Array<number>(n);
    const counts = new Uint32Array(k);
    for (let i = 0; i < n; i++) {
      const g = baseLinks ? fit.assignments[baseLinks[i]!]! : fit.assignments[i]!;
      fullAssign[i] = g;
      counts[g]!++;
    }
    let valid = true;
    for (let g = 0; g < k; g++) if (counts[g]! < 2) valid = false;
    if (!valid) continue;
    if (!validateCandidate(fullAssign, k)) continue;
    const sil = tsWeightedSilhouette(baseX, baseY, baseW, fit.assignments, k);
    accepted.push({ k, sil, assignments: fullAssign });
  }
  if (accepted.length === 0) {
    return { k: 1, assignments: new Array(n).fill(0), silhouette: null };
  }
  let best = accepted[0]!;
  for (const c of accepted) if (c.sil > best.sil) best = c;
  if (previousK !== null) {
    const prev = accepted.find((c) => c.k === previousK);
    if (prev && best.sil - prev.sil <= K_SMOOTHING_BUFFER) best = prev;
  }
  return { k: best.k, assignments: best.assignments, silhouette: best.sil };
}

function tsShortList<T extends { readonly metric: number }>(
  ranked: readonly T[],
  limit: number,
): { shown: T[]; tied: T[] } {
  if (ranked.length <= limit) return { shown: ranked.slice(), tied: [] };
  const cut = ranked[limit - 1]!.metric;
  let end = limit;
  while (end < ranked.length && cut - ranked[end]!.metric <= 1e-12 * cut) end++;
  return { shown: ranked.slice(0, limit), tied: ranked.slice(limit, end) };
}

function tsDiverseBjr(matrix: VoteMatrix, allowedSids: ReadonlySet<number>): DiverseTensionsResult | null {
  const n = matrix.pids.length;
  const mCols = matrix.sids.length;
  if (n < 4 || mCols === 0) return null;
  const targetK = 5;
  const epsilon = 0.55;
  const minOpp = 0.15;
  const maxCand = 32;
  const minSupp = 3;
  const minSeen = Math.max(3, Math.ceil(n * 0.1));

  const seen = new Uint32Array(mCols);
  const agrees = new Uint32Array(mCols);
  const disagrees = new Uint32Array(mCols);
  const passes = new Uint32Array(mCols);
  const { rowPtr, colIdx, vals, sids } = matrix;
  for (let i = 0; i < n; i++) {
    for (let ptr = rowPtr[i]!; ptr < rowPtr[i + 1]!; ptr++) {
      const j = colIdx[ptr]!;
      const v = vals[ptr]!;
      seen[j]!++;
      if (v === 1) agrees[j]!++;
      else if (v === -1) disagrees[j]!++;
      else if (v === 0) passes[j]!++;
    }
  }
  const contested: Array<{ col: number; sid: number; agrees: number; disagrees: number; seen: number; minority: number }> = [];
  for (let j = 0; j < mCols; j++) {
    const sid = sids[j]!;
    if (!allowedSids.has(sid) || seen[j]! < minSeen) continue;
    const minSide = Math.min(agrees[j]!, disagrees[j]!);
    if (minSide / seen[j]! < minOpp) continue;
    contested.push({ col: j, sid, agrees: agrees[j]!, disagrees: disagrees[j]!, seen: seen[j]!, minority: minSide });
  }
  contested.sort((a, b) => b.minority * a.seen - a.minority * b.seen || b.seen - a.seen || a.sid - b.sid);
  const kept = contested.slice(0, maxCand);
  const stances: Array<{ col: number; sid: number; agree: boolean; support: number; seen: number; agrees: number; disagrees: number }> = [];
  for (const c of kept) {
    if (c.agrees >= minSupp) stances.push({ col: c.col, sid: c.sid, agree: true, support: c.agrees, seen: c.seen, agrees: c.agrees, disagrees: c.disagrees });
    if (c.disagrees >= minSupp) stances.push({ col: c.col, sid: c.sid, agree: false, support: c.disagrees, seen: c.seen, agrees: c.agrees, disagrees: c.disagrees });
  }
  if (stances.length === 0) return null;

  const words = (n + 31) >>> 5;
  const agreeBits = new Array<Uint32Array | undefined>(mCols);
  const disagreeBits = new Array<Uint32Array | undefined>(mCols);
  const packed = stances.map((st) => {
    const bits = new Uint32Array(words);
    (st.agree ? agreeBits : disagreeBits)[st.col] = bits;
    return bits;
  });
  for (let i = 0; i < n; i++) {
    const wi = i >>> 5;
    const mask = 1 << (i & 31);
    for (let ptr = rowPtr[i]!; ptr < rowPtr[i + 1]!; ptr++) {
      const v = vals[ptr]!;
      const b = v === 1 ? agreeBits[colIdx[ptr]!] : v === -1 ? disagreeBits[colIdx[ptr]!] : undefined;
      if (b) b[wi] = (b[wi]! | mask) >>> 0;
    }
  }
  const popcnt32 = (x: number) => {
    x -= (x >>> 1) & 0x55555555;
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24);
  };
  const jaccardDist = (a: Uint32Array, sa: number, b: Uint32Array, sb: number) => {
    let inter = 0;
    for (let w = 0; w < words; w++) inter += popcnt32((a[w]! & b[w]!) >>> 0);
    const union = sa + sb - inter;
    return union > 0 ? 1 - inter / union : 1;
  };

  // Greedy DiverseBJR selection (matching core/diverse Stage 1 + Stage 2)
  const slots = Math.min(targetK, stances.length);
  const covered = new Uint32Array(words);
  const pickedIdx: number[] = [];
  const chosen: DiverseTensionStance[] = [];
  const used = new Uint8Array(stances.length);
  const stage2Floor = Math.max(minSupp, Math.ceil(n * 0.01));

  for (let step = 0; step < slots; step++) {
    let best = -1;
    let bestGain = -1;
    for (let i = 0; i < stances.length; i++) {
      if (used[i]) continue;
      // Exclude epsilon-neighbors of already picked stances
      let close = false;
      for (const p of pickedIdx) {
        if (jaccardDist(packed[i]!, stances[i]!.support, packed[p]!, stances[p]!.support) <= epsilon) {
          close = true;
          break;
        }
      }
      if (close) continue;
      let gain = 0;
      const bi = packed[i]!;
      for (let w = 0; w < words; w++) gain += popcnt32((bi[w]! & ~covered[w]!) >>> 0);
      if (gain === 0) continue;
      if (stances[i]!.support < stage2Floor) continue;
      if (gain > bestGain || (gain === bestGain && best >= 0 && stances[i]!.support > stances[best]!.support)) {
        bestGain = gain;
        best = i;
      }
    }
    if (best < 0) break;
    used[best] = 1;
    pickedIdx.push(best);
    const bi = packed[best]!;
    for (let w = 0; w < words; w++) covered[w] = (covered[w]! | bi[w]!) >>> 0;
    const st = stances[best]!;
    chosen.push({
      sid: st.sid,
      direction: st.agree ? "agree" : "disagree",
      supportCount: st.support,
      supportShare: round4(st.support / n),
      newlyCovered: bestGain,
      seen: st.seen,
      agrees: st.agrees,
      disagrees: st.disagrees,
      passes: passes[st.col]!,
    });
  }
  if (chosen.length === 0) return null;
  let totalCovered = 0;
  for (let w = 0; w < words; w++) totalCovered += popcnt32(covered[w]!);
  let minDist: number | null = null;
  for (let i = 0; i < pickedIdx.length; i++) {
    for (let j = i + 1; j < pickedIdx.length; j++) {
      const d = jaccardDist(
        packed[pickedIdx[i]!]!,
        stances[pickedIdx[i]!]!.support,
        packed[pickedIdx[j]!]!,
        stances[pickedIdx[j]!]!.support,
      );
      if (minDist === null || d < minDist) minDist = d;
    }
  }
  return {
    method: "diverse-bjr-bipolar",
    targetK: slots,
    epsilon,
    nParticipants: n,
    minSeen,
    coveredCount: totalCovered,
    coverageRatio: round4(totalCovered / n),
    minPairwiseDistance: minDist === null ? null : round4(minDist),
    stances: chosen,
  };
}

export function computeMathPlainTS(input: {
  conversationId: string;
  votes: VoteRow[];
  statementIds: number[];
  computedAt: number;
  previousK?: number | null;
}): { output: PipelineOutput; timings: StageTimings } {
  const tStart = performance.now();
  const { votes, statementIds } = input;
  const rng = tsMulberry32(tsHashSeed(`${input.conversationId}:${votes.length}:${statementIds.length}`));

  const tTally0 = performance.now();
  const sids = [...new Set(statementIds)];
  const boxOf = new Map(sids.map((sid, idx) => [sid, idx]));
  const stAgrees = new Uint32Array(sids.length);
  const stDisagrees = new Uint32Array(sids.length);
  const stPasses = new Uint32Array(sids.length);
  const allPids = new Set<string>();
  for (let i = 0; i < votes.length; i++) {
    const v = votes[i]!;
    allPids.add(v.pid);
    const idx = boxOf.get(v.sid);
    if (idx === undefined) continue;
    if (v.value === 1) stAgrees[idx]!++;
    else if (v.value === -1) stDisagrees[idx]!++;
    else stPasses[idx]!++;
  }
  const statementStats: StatementStat[] = sids.map((sid, idx) => ({
    sid,
    agrees: stAgrees[idx]!,
    disagrees: stDisagrees[idx]!,
    passes: stPasses[idx]!,
    seen: stAgrees[idx]! + stDisagrees[idx]! + stPasses[idx]!,
  }));
  const tallyMs = performance.now() - tTally0;

  const tMat0 = performance.now();
  const threshold = inclusionThreshold(statementIds.length);
  const matrix = buildMatrix(votes, statementIds, threshold);
  const matrixMs = performance.now() - tMat0;

  const tAxes0 = performance.now();
  const comps = tsPowerPCA(matrix, rng);
  const axesMs = performance.now() - tAxes0;

  const tProj0 = performance.now();
  const projected = tsProjectParticipants(matrix, comps);
  const projectMs = performance.now() - tProj0;

  const tChance0 = performance.now();
  const shown = input.previousK ?? 0;
  const chanceRng = tsMulberry32(tsHashSeed(`${input.conversationId}:chance:${votes.length}`));
  const most = tsSupportedGroups(matrix, chanceRng, shown);
  const chanceMs = performance.now() - tChance0;

  const tKm0 = performance.now();
  let totalVar = 0;
  for (let at = 0; at < matrix.vals.length; at++) {
    totalVar += (matrix.vals[at]! - matrix.colMeans[matrix.colIdx[at]!]!) ** 2;
  }
  const differsEnough = (assignments: number[], kGroups: number): boolean => {
    if (totalVar / matrix.vals.length >= 0.15) return true;
    const sums = new Float64Array(kGroups * matrix.sids.length);
    const sizes = new Uint32Array(kGroups);
    for (let i = 0; i < matrix.pids.length; i++) {
      const g = assignments[i]!;
      sizes[g]!++;
      for (let at = matrix.rowPtr[i]!; at < matrix.rowPtr[i + 1]!; at++) {
        const j = matrix.colIdx[at]!;
        sums[g * matrix.sids.length + j]! += matrix.vals[at]! - matrix.colMeans[j]!;
      }
    }
    let between = 0;
    for (let cell = 0; cell < sums.length; cell++) {
      between += sums[cell]! ** 2 / Math.max(1, sizes[Math.floor(cell / matrix.sids.length)]!);
    }
    return between / matrix.vals.length >= 0.08;
  };
  const grouping = tsChooseGroups(projected, rng, input.previousK ?? null, differsEnough, most);
  const kmeansMs = performance.now() - tKm0;

  const tRep0 = performance.now();
  const sizes = new Array<number>(grouping.k).fill(0);
  for (let i = 0; i < grouping.assignments.length; i++) sizes[grouping.assignments[i]!]!++;
  const order = [...sizes.keys()].sort((a, b) => sizes[b]! - sizes[a]!);
  const renumber = new Int32Array(grouping.k);
  for (let newId = 0; newId < order.length; newId++) renumber[order[newId]!] = newId;

  const nClustered = matrix.pids.length;
  const assignments = new Array<number>(nClustered);
  const allPoints = new Array<OpinionPoint>(nClustered);
  const groupSumX = new Float64Array(grouping.k);
  const groupSumY = new Float64Array(grouping.k);
  const groupSizes = new Uint32Array(grouping.k);
  for (let i = 0; i < nClustered; i++) {
    const g = renumber[grouping.assignments[i]!]!;
    assignments[i] = g;
    const rx = round4(projected[i]!.x);
    const ry = round4(projected[i]!.y);
    allPoints[i] = { x: rx, y: ry, group: g };
    groupSumX[g]! += rx;
    groupSumY[g]! += ry;
    groupSizes[g]!++;
  }

  // Group tallies in plain TS TypedArrays
  const nS = matrix.sids.length;
  const gAgree = new Uint32Array(grouping.k * nS);
  const gDisagree = new Uint32Array(grouping.k * nS);
  const gSeen = new Uint32Array(grouping.k * nS);
  for (let i = 0; i < nClustered; i++) {
    const base = assignments[i]! * nS;
    for (let at = matrix.rowPtr[i]!; at < matrix.rowPtr[i + 1]!; at++) {
      const idx = base + matrix.colIdx[at]!;
      const v = matrix.vals[at]!;
      gSeen[idx]!++;
      if (v === 1) gAgree[idx]!++;
      else if (v === -1) gDisagree[idx]!++;
    }
  }

  const groups: GroupResult[] = [];
  const groupCenters: [number, number][] = [];
  for (let g = 0; g < grouping.k; g++) {
    const base = g * nS;
    const gStats: StatementStat[] = [];
    const cands: Array<RepresentativeStatement & { passes: boolean }> = [];
    for (let j = 0; j < nS; j++) {
      const idx = base + j;
      const a = gAgree[idx]!;
      const d = gDisagree[idx]!;
      const s = gSeen[idx]!;
      gStats.push({ sid: statementIds[j]!, agrees: a, disagrees: d, passes: s - a - d, seen: s });
      if (s === 0) continue;
      let sOut = 0, aOut = 0, dOut = 0;
      for (let og = 0; og < grouping.k; og++) {
        if (og === g) continue;
        const oi = og * nS + j;
        sOut += gSeen[oi]!;
        aOut += gAgree[oi]!;
        dOut += gDisagree[oi]!;
      }
      for (const [direction, sIn, outSucc] of [["agree", a, aOut], ["disagree", d, dOut]] as const) {
        const prob = (sIn + 1) / (s + 2);
        const probZ = propTest(sIn, s);
        const probOut = (outSucc + 1) / (sOut + 2);
        const repness = prob / probOut;
        const repnessZ = grouping.k > 1 ? twoPropTest(sIn, s, outSucc, sOut) : 0;
        const ok = grouping.k > 1 ? probZ > Z_90 && repnessZ > Z_90 && repness > 1 : probZ > Z_90;
        const metric = prob * Math.max(probZ, 0) * repness * Math.max(repnessZ, grouping.k > 1 ? 0 : 1);
        cands.push({ sid: statementIds[j]!, direction, prob, probTest: probZ, repness, repnessTest: repnessZ, metric, nSuccess: sIn, nSeen: s, passes: ok });
      }
    }
    const bySid = new Map<number, RepresentativeStatement & { passes: boolean }>();
    for (const c of cands) {
      const prev = bySid.get(c.sid);
      if (!prev || c.metric > prev.metric) bySid.set(c.sid, c);
    }
    const ranked = [...bySid.values()].sort((a, b) => b.metric - a.metric);
    const { shown: repShown, tied: repTied } = tsShortList(ranked.filter((c) => c.passes), SHORT_LIST);
    const strip = (l: typeof ranked) => l.map(({ passes: _p, ...r }) => r);
    const sz = groupSizes[g]!;
    const center: [number, number] = [round4(groupSumX[g]! / Math.max(sz, 1)), round4(groupSumY[g]! / Math.max(sz, 1))];
    groupCenters.push(center);
    groups.push({
      id: g,
      label: GROUP_LABELS[g] ?? `${g + 1}`,
      size: sz,
      center,
      representative: strip(repShown.length > 0 ? repShown : ranked.slice(0, 1)),
      representativeTied: strip(repTied),
      statementStats: gStats,
    });
  }

  const floor = Math.max(3, Math.ceil(nClustered * 0.1));
  const computeCons = (succArr: Uint32Array, direction: "agree" | "disagree") => {
    const list: ConsensusStatement[] = [];
    for (let j = 0; j < nS; j++) {
      let metric = 1, succAll = 0, seenAll = 0, minP = Infinity;
      let corrob = 0;
      for (let g = 0; g < grouping.k; g++) {
        const idx = g * nS + j;
        const s = succArr[idx]!;
        const n = gSeen[idx]!;
        const p = (s + 1) / (n + 2);
        metric *= p;
        succAll += s;
        seenAll += n;
        if (groupSizes[g]! >= USUAL_K) {
          if (p < minP) minP = p;
          if (n >= USUAL_K) corrob++;
        }
      }
      if (seenAll < floor) continue;
      const probZ = propTest(succAll, seenAll);
      if (probZ <= Z_90) continue;
      list.push({
        sid: statementIds[j]!,
        direction,
        prob: (succAll + 1) / (seenAll + 2),
        probTest: probZ,
        metric,
        minGroupProb: corrob >= 2 && Number.isFinite(minP) ? minP : null,
      });
    }
    return tsShortList(list.sort((a, b) => b.metric - a.metric), SHORT_LIST);
  };
  const consA = computeCons(gAgree, "agree");
  const consD = computeCons(gDisagree, "disagree");
  const consensus = { agree: consA.shown, disagree: consD.shown, tied: { agree: consA.tied, disagree: consD.tied } };
  const repnessMs = performance.now() - tRep0;

  const tBridge0 = performance.now();
  const bridging = bridgingRank(matrix, tsMulberry32(tsHashSeed(`${input.conversationId}:bridging:${votes.length}`)));
  const bridgingMs = performance.now() - tBridge0;

  const tPriv0 = performance.now();
  const totalBySid = new Map(statementStats.map((s) => [s.sid, s]));
  const diverseAllowed = new Set<number>();
  for (let j = 0; j < nS; j++) {
    const sid = statementIds[j]!;
    let clusteredSeen = 0;
    for (let g = 0; g < grouping.k; g++) clusteredSeen += gSeen[g * nS + j]!;
    const rem = (totalBySid.get(sid)?.seen ?? 0) - clusteredSeen;
    if (rem === 0 || rem >= USUAL_K) diverseAllowed.add(sid);
  }
  const privacyMs1 = performance.now() - tPriv0;

  const tDiv0 = performance.now();
  const diverseTensions = tsDiverseBjr(matrix, diverseAllowed);
  const diverseMs = performance.now() - tDiv0;

  const tPriv2 = performance.now();
  const pidPoints: Record<string, OpinionPoint> = {};
  for (let i = 0; i < nClustered; i++) pidPoints[matrix.pids[i]!] = allPoints[i]!;
  const pointsTotal = allPoints.length;
  const pointsDownsampled = pointsTotal > MAX_DISPLAY_POINTS;
  const points = pointsDownsampled ? allPoints.slice(0, MAX_DISPLAY_POINTS) : allPoints;
  const pcaModel: PcaModel = {
    sids: statementIds.slice(),
    colMeans: Array.from(matrix.colMeans),
    comp1: Array.from(comps[0]),
    comp2: Array.from(comps[1]),
    groupCenters,
  };
  const privacyMs = privacyMs1 + (performance.now() - tPriv2);

  const publicResult: MathResult = {
    computedAt: input.computedAt,
    nParticipantsTotal: allPids.size,
    nParticipantsClustered: nClustered,
    nVotes: votes.length,
    nStatements: statementIds.length,
    inclusionThreshold: threshold,
    k: grouping.k,
    silhouette: grouping.silhouette === null ? null : round4(grouping.silhouette),
    points,
    groups,
    consensus,
    statementStats,
    pcaModel,
    pointsTotal,
    pointsDownsampled,
    bridging,
    diverseTensions,
  };

  return {
    output: { publicResult, pidPoints },
    timings: {
      totalMs: performance.now() - tStart,
      matrixMs,
      tallyMs,
      axesMs,
      projectMs,
      chanceMs,
      kmeansMs,
      repnessMs,
      bridgingMs,
      diverseMs,
      privacyMs,
    },
  };
}
