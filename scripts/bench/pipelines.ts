/**
 * Parameterized verified pipeline runner that accepts ANY drop-in kernel bundle
 * implementing the exact Bend kernel ABI:
 *   - Backend 2: Bend-emitted JS (`src/core/*.generated.mjs`)
 *   - Backend 3a: b2r 0.3.0 Wasm (`wasm/index.js` + `wasm/index.wasm`)
 *   - Backend 3b: b2r 0.3.0 Wasm + measured host-codec / rustc -O3 LTO optimization
 *
 * Runs the EXACT same `computeMath` stages as `src/math/pipeline.ts` (including
 * `bridging`, `chance`, `diverseBjr`, `repness`, `privacySafeMathResult`) while
 * recording per-stage timings AND exact JS↔Wasm boundary/encoding timings.
 */
import { type BendList, type BendMaybe, codeUnits, itemsOf, listOf, nat } from "../../src/core/host";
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
  VoteValue,
} from "../../src/math/types";
import type { StageTimings } from "./ts-baseline";

export interface KernelBundle {
  name: string;
  axes: any;
  map: any;
  chance: any;
  diverse: any;
  privacy: any;
  random: any;
  /** Optional hook to read accumulated wire encode+decode time inside host.js */
  resetBoundaryMs?: () => void;
  getBoundaryMs?: () => number;
}

const GROUP_LABELS = ["A", "B", "C", "D", "E"];
const MAX_DISPLAY_POINTS = 1500;
const MOST_PRODUCTS = 120;
const PROJ_BLOCK = 256;
const MOST_CHANCE_VOTES = 20_000;
const CHANCE_ROUNDS = 25;

function round4(x: number): number {
  return Math.round(x * 10000) / 10000;
}

function makeRng(randomKernel: any, text: string): () => number {
  let state = randomKernel.hash(codeUnits(text)) >>> 0;
  return () => {
    const d = randomKernel.step(state);
    state = d.state >>> 0;
    return (d.value >>> 0) / 4294967296;
  };
}

function rowsList(matrix: VoteMatrix, from: number, to: number): BendList<BendList<{ $: "Vote"; col: number; code: number }>> {
  const { rowPtr, colIdx, vals } = matrix;
  let result: BendList<BendList<{ $: "Vote"; col: number; code: number }>> = { $: "Nil" };
  for (let i = to - 1; i >= from; i--) {
    let row: BendList<{ $: "Vote"; col: number; code: number }> = { $: "Nil" };
    const start = rowPtr[i] ?? 0;
    for (let j = (rowPtr[i + 1] ?? start) - 1; j >= start; j--) {
      row = { $: "Con", head: { $: "Vote", col: colIdx[j] ?? 0, code: (vals[j] ?? 0) + 1 }, tail: row };
    }
    result = { $: "Con", head: row, tail: result };
  }
  return result;
}

function term(input: number) {
  const value = Math.fround(input);
  return { $: "Term", value, error: Math.fround(input - value) };
}

function pos(x: number, y: number) {
  return { $: "Point", x: Math.fround(x), y: Math.fround(y) };
}

function draws(n: number, rng: () => number) {
  return listOf(Array.from({ length: n }, () => Math.fround(rng())));
}

function rounds(k: number, count: number, rng: () => number) {
  return listOf(Array.from({ length: Math.ceil(count) }, () => draws(k, rng)));
}

function leastShare(holds: (top: number, bottom: number) => boolean, limit: number) {
  if (holds(0, 1)) return { $: "Share", top: 0, bottom: 1 };
  if (!holds(1, 1)) return { $: "Share", top: 1, bottom: 0 };
  let lowTop = 0, lowBottom = 1, top = 1, bottom = 1;
  while (lowBottom + bottom <= limit) {
    const midTop = lowTop + top;
    const midBottom = lowBottom + bottom;
    if (holds(midTop, midBottom)) {
      top = midTop;
      bottom = midBottom;
    } else {
      lowTop = midTop;
      lowBottom = midBottom;
    }
  }
  return { $: "Share", top, bottom };
}

function makeBallotBoxes(privacyKernel: any, boxes: number) {
  const AGREE = { $: "Agree" };
  const DISAGREE = { $: "Disagree" };
  const PASS = { $: "Pass" };
  const NO_BALLOTS: BendList<any> = { $: "Nil" };
  const NO_VOTES = { $: "Votes", agrees: 0, disagrees: 0, passes: 0 };
  const BATCH = 4096;
  const counted = new Array<any>(boxes).fill(NO_VOTES);
  const waiting = new Array<BendList<any>>(boxes).fill(NO_BALLOTS);
  let pending = 0;
  const flush = () => {
    for (let box = 0; box < waiting.length; box++) {
      const batch = waiting[box]!;
      if (batch.$ === "Nil") continue;
      counted[box] = privacyKernel.count(batch, counted[box]!);
      waiting[box] = NO_BALLOTS;
    }
    pending = 0;
  };
  return {
    cast(box: number, value: number) {
      const b = value === 1 ? AGREE : value === -1 ? DISAGREE : PASS;
      waiting[box] = { $: "Con", head: b, tail: waiting[box]! };
      if (++pending === BATCH) flush();
    },
    counts() {
      flush();
      return counted.map((t) => ({
        agrees: t.agrees,
        disagrees: t.disagrees,
        passes: t.passes,
        seen: privacyKernel.seen(t),
      }));
    },
  };
}

function kernelShortList<T extends { readonly metric: number }>(
  privacyKernel: any,
  ranked: readonly T[],
  limit: number,
): { shown: T[]; tied: T[] } {
  const places = [0];
  for (let i = 1; i < ranked.length; i++) {
    const above = ranked[i - 1]!.metric;
    places.push(places[i - 1]! + (above - ranked[i]!.metric <= 1e-12 * above ? 0 : 1));
  }
  const first = listOf(places.slice(0, limit));
  let end = Math.min(limit, ranked.length);
  while (end < ranked.length && privacyKernel.admitted(first, places[end]!, limit)) end++;
  return { shown: ranked.slice(0, limit), tied: ranked.slice(limit, end) };
}

export function computeMathWithBundle(
  bundle: KernelBundle,
  input: {
    conversationId: string;
    votes: VoteRow[];
    statementIds: number[];
    computedAt: number;
    previousK?: number | null;
  },
): { output: PipelineOutput; timings: StageTimings } {
  bundle.resetBoundaryMs?.();
  const tStart = performance.now();
  const { votes, statementIds } = input;
  const rng = makeRng(bundle.random, `${input.conversationId}:${votes.length}:${statementIds.length}`);

  // 1. Statement tallies via core/privacy BallotBoxes
  const tTally0 = performance.now();
  const sids = [...new Set(statementIds)];
  const boxOf = new Map(sids.map((sid, idx) => [sid, idx]));
  const stmtBoxes = makeBallotBoxes(bundle.privacy, sids.length);
  const allPids = new Set<string>();
  for (let i = 0; i < votes.length; i++) {
    const v = votes[i]!;
    allPids.add(v.pid);
    const box = boxOf.get(v.sid);
    if (box !== undefined) stmtBoxes.cast(box, v.value);
  }
  const statementStats: StatementStat[] = stmtBoxes.counts().map((c, idx) => ({ sid: sids[idx]!, ...c }));
  const tallyMs = performance.now() - tTally0;

  // 2. Matrix build (shared TS)
  const tMat0 = performance.now();
  const threshold = inclusionThreshold(statementIds.length);
  const matrix = buildMatrix(votes, statementIds, threshold);
  const matrixMs = performance.now() - tMat0;

  // 3. Principal axes via core/axes
  const tAxes0 = performance.now();
  const nCols = matrix.colMeans.length;
  const nRows = matrix.pids.length;
  const average = Array.from(matrix.colMeans, term);
  const largest = Math.max(1, 6 * nCols, nRows * Math.sqrt(nCols));
  const axisDraws = () => listOf(Array.from({ length: nCols }, () => term(rng())));
  const peopleAll = rowsList(matrix, 0, nRows);
  const axesOut = bundle.axes.axes(
    {
      $: "Votes",
      people: peopleAll,
      means: listOf(average),
      back: listOf([...average].reverse()),
      depth: Math.ceil(Math.log2(Math.max(1, nCols))),
      last: Math.max(0, nCols - 1),
      fine: 2 ** Math.max(0, 47 - Math.ceil(Math.log2(largest))),
    },
    Math.min(nCols, MOST_PRODUCTS),
    axisDraws(),
    axisDraws(),
  );
  const dir = (terms: BendList<{ value: number; error: number }>) => {
    const out = new Float64Array(nCols);
    itemsOf(terms).forEach(({ value, error }, j) => (out[j] = value + error));
    return out;
  };
  const comps: [Float64Array, Float64Array] = [dir(axesOut.x), dir(axesOut.y)];
  const axesMs = performance.now() - tAxes0;

  // 4. Participant projection via core/map
  const tProj0 = performance.now();
  const loadLen = 2 ** Math.ceil(Math.log2(Math.max(1, matrix.colMeans.length)));
  const model = Array.from({ length: loadLen }, (_, i) => ({
    $: "Loading",
    mean: Math.fround(matrix.colMeans[i] ?? 0),
    axis: pos(comps[0][i] ?? 0, comps[1][i] ?? 0),
  }));
  const projected: { x: number; y: number }[] = [];
  for (let from = 0; from < nRows; from += PROJ_BLOCK) {
    const block = rowsList(matrix, from, Math.min(from + PROJ_BLOCK, nRows));
    const ps = bundle.map.participants(block, nCols, model);
    for (let cur = ps; cur.$ === "Con"; cur = cur.tail) {
      projected.push({ x: cur.head.x, y: cur.head.y });
    }
  }
  const projectMs = performance.now() - tProj0;

  // 5. Chance (core/chance deal + undecided/count/matches/most + shared TS strengths)
  const tChance0 = performance.now();
  const shown = input.previousK ?? 0;
  const chanceRng = makeRng(bundle.random, `${input.conversationId}:chance:${votes.length}`);
  const share = MOST_CHANCE_VOTES / matrix.vals.length;
  let cRowPtr = matrix.rowPtr;
  let cColIdx = matrix.colIdx;
  let cVals = matrix.vals;
  if (share < 1) {
    const rp = [0], ci: number[] = [], vs: number[] = [];
    for (let i = 0; i < nRows; i++) {
      if (chanceRng() >= share) continue;
      for (let at = matrix.rowPtr[i]!; at < matrix.rowPtr[i + 1]!; at++) {
        ci.push(matrix.colIdx[at]!);
        vs.push(matrix.vals[at]!);
      }
      rp.push(ci.length);
    }
    cRowPtr = Uint32Array.from(rp);
    cColIdx = Uint32Array.from(ci);
    cVals = Int8Array.from(vs);
  }
  const bA = new Uint32Array(nCols), bD = new Uint32Array(nCols), bP = new Uint32Array(nCols);
  for (let i = 0; i < cVals.length; i++) {
    if (cVals[i]! > 0) bA[cColIdx[i]!]!++;
    else if (cVals[i]! < 0) bD[cColIdx[i]!]!++;
    else bP[cColIdx[i]!]!++;
  }
  const fullBoxes = Array.from({ length: nCols }, (_, j) => ({
    $: "Box",
    agrees: bA[j]!,
    disagrees: bD[j]!,
    passes: bP[j]!,
  }));
  const cMeans = fullBoxes.map(({ agrees, disagrees, passes }) => (agrees - disagrees) / Math.max(1, agrees + disagrees + passes));
  const dot = (a: Float64Array, b: Float64Array) => {
    let s = 0;
    for (let j = 0; j < a.length; j++) s += a[j]! * b[j]!;
    return s;
  };
  const norm = (v: Float64Array) => {
    const l = Math.sqrt(dot(v, v));
    if (l > 0) for (let j = 0; j < v.length; j++) v[j]! /= l;
    return l;
  };
  const strengths = (vArr: Int8Array): [number, number] => {
    const centered = new Float64Array(vArr.length);
    for (let at = 0; at < vArr.length; at++) centered[at] = vArr[at]! - cMeans[cColIdx[at]!]!;
    let x = Float64Array.from(cMeans, () => chanceRng() - 0.5);
    let y = Float64Array.from(cMeans, () => chanceRng() - 0.5);
    let first = 0, second = 0;
    for (let round = 0; round < CHANCE_ROUNDS; round++) {
      const nextX = new Float64Array(nCols);
      const nextY = new Float64Array(nCols);
      for (let i = 0; i + 1 < cRowPtr.length; i++) {
        let onX = 0, onY = 0;
        for (let at = cRowPtr[i]!; at < cRowPtr[i + 1]!; at++) {
          onX += centered[at]! * x[cColIdx[at]!]!;
          onY += centered[at]! * y[cColIdx[at]!]!;
        }
        for (let at = cRowPtr[i]!; at < cRowPtr[i + 1]!; at++) {
          nextX[cColIdx[at]!]! += onX * centered[at]!;
          nextY[cColIdx[at]!]! += onY * centered[at]!;
        }
      }
      first = norm(nextX);
      const ov = dot(nextY, nextX);
      for (let j = 0; j < nCols; j++) nextY[j]! -= ov * nextX[j]!;
      second = norm(nextY);
      x = nextX;
      y = nextY;
    }
    return [first, second];
  };
  const realStr = strengths(cVals);
  let luck = bundle.chance.none();
  while (bundle.chance.undecided(luck, shown)) {
    const boxes = fullBoxes.slice();
    const dealt = new Int8Array(cColIdx.length);
    for (let i = 0; i < dealt.length; i++) {
      const j = cColIdx[i]!;
      const { vote, rest } = bundle.chance.deal(boxes[j]!, Math.floor(chanceRng() * 2 ** 32));
      boxes[j] = rest;
      dealt[i] = vote.$ === "Agree" ? 1 : vote.$ === "Disagree" ? -1 : 0;
    }
    const [d1, d2] = strengths(dealt);
    luck = bundle.chance.count(
      luck,
      bundle.chance.matches(Math.fround(d1), Math.fround(realStr[0])),
      bundle.chance.matches(Math.fround(d2), Math.fround(realStr[1])),
    );
  }
  const most = bundle.chance.most(luck, shown);
  const chanceMs = performance.now() - tChance0;

  // 6. K-means + silhouette + chooseGroups via core/map
  const tKm0 = performance.now();
  let totalVar = 0;
  for (let at = 0; at < matrix.vals.length; at++) totalVar += (matrix.vals[at]! - matrix.colMeans[matrix.colIdx[at]!]!) ** 2;
  const differsEnough = (assignments: number[], kGroups: number): boolean => {
    if (totalVar / matrix.vals.length >= 0.15) return true;
    const sums = new Float64Array(kGroups * nCols);
    const sizes = new Uint32Array(kGroups);
    for (let i = 0; i < nRows; i++) {
      const g = assignments[i]!;
      sizes[g]!++;
      for (let at = matrix.rowPtr[i]!; at < matrix.rowPtr[i + 1]!; at++) {
        sums[g * nCols + matrix.colIdx[at]!]! += matrix.vals[at]! - matrix.colMeans[matrix.colIdx[at]!]!;
      }
    }
    let between = 0;
    for (let cell = 0; cell < sums.length; cell++) between += sums[cell]! ** 2 / Math.max(1, sizes[Math.floor(cell / nCols)]!);
    return between / matrix.vals.length >= 0.08;
  };
  const xsSamples = listOf(projected.map(({ x, y }) => ({ $: "Sample", p: pos(x, y), w: 1 })));
  const plan = bundle.map.plan(xsSamples);
  const base = bundle.map.base(plan, rounds(plan.k, bundle.map.attempts(true), rng));
  const accepted: any[] = [];
  for (const k of itemsOf(bundle.map.candidates(Math.min(plan.limit, most), base))) {
    const cand = bundle.map.candidate(xsSamples, base, k, rounds(k, bundle.map.attempts(false), rng));
    if (cand.$ === "Split" && differsEnough(itemsOf(cand.ids), k)) accepted.push(cand);
  }
  const prevK: BendMaybe<number> =
    input.previousK !== null && input.previousK !== undefined && Number.isInteger(input.previousK) && input.previousK >= 0
      ? { $: "Some", value: input.previousK }
      : { $: "None" };
  const chosen = bundle.map.choose(xsSamples, listOf(accepted), prevK);
  const rawAssign: number[] = itemsOf(chosen.ids);
  const kmeansMs = performance.now() - tKm0;

  // 7. Repness & consensus (using core/privacy BallotBoxes + shortList + corroboration)
  const tRep0 = performance.now();
  const k = chosen.k;
  const sizes = new Array<number>(k).fill(0);
  for (let i = 0; i < rawAssign.length; i++) sizes[rawAssign[i]!]!++;
  const order = [...sizes.keys()].sort((a, b) => sizes[b]! - sizes[a]!);
  const renumber = new Int32Array(k);
  for (let newId = 0; newId < order.length; newId++) renumber[order[newId]!] = newId;
  const assignments = new Array<number>(nRows);
  const allPoints = new Array<OpinionPoint>(nRows);
  const groupSumX = new Float64Array(k);
  const groupSumY = new Float64Array(k);
  const groupSizes = new Uint32Array(k);
  for (let i = 0; i < nRows; i++) {
    const g = renumber[rawAssign[i]!]!;
    assignments[i] = g;
    const rx = round4(projected[i]!.x);
    const ry = round4(projected[i]!.y);
    allPoints[i] = { x: rx, y: ry, group: g };
    groupSumX[g]! += rx;
    groupSumY[g]! += ry;
    groupSizes[g]!++;
  }
  const gBoxes = makeBallotBoxes(bundle.privacy, k * nCols);
  for (let i = 0; i < nRows; i++) {
    const baseIdx = assignments[i]! * nCols;
    for (let at = matrix.rowPtr[i]!; at < matrix.rowPtr[i + 1]!; at++) {
      gBoxes.cast(baseIdx + matrix.colIdx[at]!, matrix.vals[at]!);
    }
  }
  const gCounted = gBoxes.counts();
  const minK = bundle.privacy.minimum();
  const groups: GroupResult[] = [];
  const groupCenters: [number, number][] = [];
  for (let g = 0; g < k; g++) {
    const baseIdx = g * nCols;
    const gStats: StatementStat[] = [];
    const cands: Array<RepresentativeStatement & { passes: boolean }> = [];
    for (let j = 0; j < nCols; j++) {
      const c = gCounted[baseIdx + j]!;
      gStats.push({
        sid: statementIds[j]!,
        agrees: c.agrees,
        disagrees: c.disagrees,
        passes: bundle.privacy.passes(nat(c.seen), nat(c.agrees), nat(c.disagrees)),
        seen: c.seen,
      });
      if (c.seen === 0) continue;
      let sOut = 0, aOut = 0, dOut = 0;
      for (let og = 0; og < k; og++) {
        if (og === g) continue;
        const oc = gCounted[og * nCols + j]!;
        sOut += oc.seen;
        aOut += oc.agrees;
        dOut += oc.disagrees;
      }
      for (const [direction, sIn, outSucc] of [["agree", c.agrees, aOut], ["disagree", c.disagrees, dOut]] as const) {
        const prob = (sIn + 1) / (c.seen + 2);
        const probZ = propTest(sIn, c.seen);
        const probOut = (outSucc + 1) / (sOut + 2);
        const repness = prob / probOut;
        const repnessZ = k > 1 ? twoPropTest(sIn, c.seen, outSucc, sOut) : 0;
        const ok = k > 1 ? probZ > Z_90 && repnessZ > Z_90 && repness > 1 : probZ > Z_90;
        const metric = prob * Math.max(probZ, 0) * repness * Math.max(repnessZ, k > 1 ? 0 : 1);
        cands.push({ sid: statementIds[j]!, direction, prob, probTest: probZ, repness, repnessTest: repnessZ, metric, nSuccess: sIn, nSeen: c.seen, passes: ok });
      }
    }
    const bySid = new Map<number, RepresentativeStatement & { passes: boolean }>();
    for (const c of cands) {
      const prev = bySid.get(c.sid);
      if (!prev || c.metric > prev.metric) bySid.set(c.sid, c);
    }
    const ranked = [...bySid.values()].sort((a, b) => b.metric - a.metric);
    const { shown: repShown, tied: repTied } = kernelShortList(bundle.privacy, ranked.filter((c) => c.passes), SHORT_LIST);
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
  const floor = bundle.privacy.coverage_floor(nat(nRows));
  const reported = Array.from(groupSizes, (sz) => bundle.privacy.reports(minK, { $: "Cell", size: nat(sz), listed: true, seen: 0 }));
  const computeCons = (isAgree: boolean) => {
    const list: ConsensusStatement[] = [];
    for (let j = 0; j < nCols; j++) {
      let metric = 1, succAll = 0, seenAll = 0, minP = Infinity;
      const viewers: any[] = [];
      for (let g = 0; g < k; g++) {
        const c = gCounted[g * nCols + j]!;
        const s = isAgree ? c.agrees : c.disagrees;
        const p = (s + 1) / (c.seen + 2);
        metric *= p;
        succAll += s;
        seenAll += c.seen;
        viewers.push({ $: "Cell", size: nat(groupSizes[g]!), listed: true, seen: nat(c.seen) });
        if (reported[g] && p < minP) minP = p;
      }
      if (!bundle.privacy.reaches(floor, nat(seenAll))) continue;
      const probZ = propTest(succAll, seenAll);
      if (probZ <= Z_90) continue;
      list.push({
        sid: statementIds[j]!,
        direction: isAgree ? "agree" : "disagree",
        prob: (succAll + 1) / (seenAll + 2),
        probTest: probZ,
        metric,
        minGroupProb: bundle.privacy.corroborated(minK, listOf(viewers)) && Number.isFinite(minP) ? minP : null,
      });
    }
    return kernelShortList(bundle.privacy, list.sort((a, b) => b.metric - a.metric), SHORT_LIST);
  };
  const consA = computeCons(true);
  const consD = computeCons(false);
  const consensus = { agree: consA.shown, disagree: consD.shown, tied: { agree: consA.tied, disagree: consD.tied } };
  const repnessMs = performance.now() - tRep0;

  // 8. Bridging (shared TS ALS)
  const tBridge0 = performance.now();
  const bridging = bridgingRank(matrix, makeRng(bundle.random, `${input.conversationId}:bridging:${votes.length}`));
  const bridgingMs = performance.now() - tBridge0;

  // 9. Privacy settled check + DiverseBJR via core/diverse
  const tPriv0 = performance.now();
  const totalsMap = new Map(statementStats.map((s) => [s.sid, s]));
  const diverseAllowed = new Set<number>();
  for (let j = 0; j < nCols; j++) {
    const sid = statementIds[j]!;
    const cells = listOf(groups.map((g, gi) => ({ $: "Cell", size: nat(g.size), listed: true, seen: nat(gCounted[gi * nCols + j]!.seen) })));
    const tot = totalsMap.get(sid);
    const totMaybe = tot ? { $: "Some", value: nat(tot.seen) } : { $: "None" };
    if (bundle.privacy.settled(minK, totMaybe, bundle.privacy.clustered(cells))) diverseAllowed.add(sid);
  }
  const privacyMs1 = performance.now() - tPriv0;

  const tDiv0 = performance.now();
  const dSeen = new Uint32Array(nCols), dAgree = new Uint32Array(nCols), dDisagree = new Uint32Array(nCols), dPass = new Uint32Array(nCols);
  for (let i = 0; i < nRows; i++) {
    for (let ptr = matrix.rowPtr[i]!; ptr < matrix.rowPtr[i + 1]!; ptr++) {
      const j = matrix.colIdx[ptr]!;
      const v = matrix.vals[ptr]!;
      dSeen[j]!++;
      if (v === 1) dAgree[j]!++;
      else if (v === -1) dDisagree[j]!++;
      else if (v === 0) dPass[j]!++;
    }
  }
  let largestSeen = 1;
  const cols: any[] = [];
  for (let j = 0; j < nCols; j++) {
    if (dSeen[j]! > largestSeen) largestSeen = dSeen[j]!;
    cols.push({ $: "Column", col: j, sid: statementIds[j]!, allowed: diverseAllowed.has(statementIds[j]!), agrees: dAgree[j]!, disagrees: dDisagree[j]!, seen: dSeen[j]! });
  }
  const stances = itemsOf<any>(
    bundle.diverse.shortlist(
      { $: "Rule", crowd: nRows, share: leastShare((t, b) => !(t / b < 0.15), largestSeen), most: 32, least: 3 },
      listOf(cols),
    ),
  );
  let diverseTensions: DiverseTensionsResult | null = null;
  if (stances.length > 0) {
    const words = (nRows + 31) >>> 5;
    const agreeBits = new Array<Uint32Array | undefined>(nCols);
    const disagreeBits = new Array<Uint32Array | undefined>(nCols);
    const packed = stances.map((st) => {
      const bits = new Uint32Array(words);
      (st.agree ? agreeBits : disagreeBits)[st.of.col] = bits;
      return bits;
    });
    for (let i = 0; i < nRows; i++) {
      const wi = i >>> 5;
      const mask = 1 << (i & 31);
      for (let ptr = matrix.rowPtr[i]!; ptr < matrix.rowPtr[i + 1]!; ptr++) {
        const v = matrix.vals[ptr]!;
        const b = v === 1 ? agreeBits[matrix.colIdx[ptr]!] : v === -1 ? disagreeBits[matrix.colIdx[ptr]!] : undefined;
        if (b) b[wi] = (b[wi]! | mask) >>> 0;
      }
    }
    const entries = stances.map((stance, idx) => ({ $: "Entry", stance, bits: listOf(packed[idx]!) }));
    const outcome = bundle.diverse.select(nRows, 5, leastShare((t, b) => 1 - t / b <= 0.55, 2 * largestSeen), listOf(entries));
    const chosenStances: DiverseTensionStance[] = itemsOf<any>(outcome.picks).map((pick) => {
      const st = pick.cand.stance;
      const supportCount = bundle.diverse.support(st);
      return {
        sid: st.of.sid,
        direction: st.agree ? "agree" : "disagree",
        supportCount,
        supportShare: round4(supportCount / nRows),
        newlyCovered: pick.fresh,
        seen: st.of.seen,
        agrees: st.of.agrees,
        disagrees: st.of.disagrees,
        passes: dPass[st.of.col]!,
      };
    });
    if (chosenStances.length > 0) {
      diverseTensions = {
        method: "diverse-bjr-bipolar",
        targetK: outcome.slots,
        epsilon: 0.55,
        nParticipants: nRows,
        minSeen: bundle.diverse.floor(nRows),
        coveredCount: outcome.covered,
        coverageRatio: round4(outcome.covered / nRows),
        minPairwiseDistance:
          outcome.closest.$ === "None" ? null : round4(1 - outcome.closest.value.inter / outcome.closest.value.union),
        stances: chosenStances,
      };
    }
  }
  const diverseMs = performance.now() - tDiv0;

  const tPriv2 = performance.now();
  const pidPoints: Record<string, OpinionPoint> = {};
  for (let i = 0; i < nRows; i++) pidPoints[matrix.pids[i]!] = allPoints[i]!;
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
    nParticipantsClustered: nRows,
    nVotes: votes.length,
    nStatements: statementIds.length,
    inclusionThreshold: threshold,
    k,
    silhouette: chosen.sil.$ === "Some" ? round4(chosen.sil.value) : null,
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
      boundaryMs: bundle.getBoundaryMs?.(),
    },
  };
}
