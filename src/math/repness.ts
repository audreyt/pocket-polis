import { BallotBoxes, corroborated, coverageFloor, passesOf, reaches, reports } from "../core/privacy";
import type { VoteMatrix } from "./matrix";
import type { ConsensusStatement, RepresentativeStatement, StatementStat } from "./types";

// 統計檢定門檻：90% 信賴（z > 1.2816），與官方 polis 相同。
export const Z_90 = 1.2816;

// Coverage floor: a statement seen by too few clustered participants must not be listed as consensus (G01-F1).
// The kernel rounds this share up in whole numbers and never goes below three.
export const CONSENSUS_COVERAGE_SHARE = 0.1;
export function consensusCoverageFloor(nClustered: number): number {
  return coverageFloor(nClustered);
}

/**
 * 單比例檢定的 z 近似（官方 polismath stats 的 prop-test）：
 * 檢定「投此方向的機率是否顯著大於 0.5」，含 +1/+2 pseudocount。
 */
export function propTest(succ: number, seen: number): number {
  const n = Math.max(seen, 1);
  const p = (succ + 1) / (n + 2);
  return 2 * Math.sqrt(n) * (p - 0.5);
}

/**
 * 雙比例檢定的 z 近似（官方 polismath stats 的 two-prop-test）：
 * 檢定群內與群外投此方向的比例是否顯著不同。
 */
export function twoPropTest(
  succIn: number,
  seenIn: number,
  succOut: number,
  seenOut: number,
): number {
  const p1 = (succIn + 1) / (seenIn + 2);
  const p2 = (succOut + 1) / (seenOut + 2);
  const pHat = (succIn + succOut + 1) / (seenIn + seenOut + 2);
  if (pHat <= 0 || pHat >= 1) return 0;
  const se = Math.sqrt(pHat * (1 - pHat) * (1 / (seenIn + 1) + 1 / (seenOut + 1)));
  return se > 0 ? (p1 - p2) / se : 0;
}

export interface GroupTallies {
  k: number;
  nS: number;
  agreeSucc: Uint32Array;
  disagreeSucc: Uint32Array;
  seen: Uint32Array;
}

/** 單次掃描 CSR 矩陣完成各群 × 各陳述的贊成／反對／見過次數統計（O(nnz)） */
export function tallyByGroup(
  matrix: VoteMatrix,
  assignments: number[],
  k: number,
): GroupTallies {
  const nS = matrix.sids.length;
  const total = k * nS;
  const agreeSucc = new Uint32Array(total);
  const disagreeSucc = new Uint32Array(total);
  const seen = new Uint32Array(total);

  const nRows = matrix.pids.length;
  const { rowPtr, colIdx, vals } = matrix;
  const boxes = new BallotBoxes(total);
  for (let i = 0; i < nRows; i++) {
    const g = assignments[i]!;
    if (g < 0 || g >= k) continue;
    const base = g * nS;
    const start = rowPtr[i]!;
    const end = rowPtr[i + 1]!;
    for (let ptr = start; ptr < end; ptr++) {
      boxes.cast(base + colIdx[ptr]!, vals[ptr]!);
    }
  }
  const counted = boxes.counts();
  for (let idx = 0; idx < total; idx++) {
    const cell = counted[idx]!;
    agreeSucc[idx] = cell.agrees;
    disagreeSucc[idx] = cell.disagrees;
    seen[idx] = cell.seen;
  }
  return { k, nS, agreeSucc, disagreeSucc, seen };
}

export function groupStatementStatsFromTallies(
  sids: number[],
  tallies: GroupTallies,
): StatementStat[][] {
  const { k, nS, agreeSucc, disagreeSucc, seen } = tallies;
  const out: StatementStat[][] = new Array<StatementStat[]>(k);
  for (let g = 0; g < k; g++) {
    const base = g * nS;
    const list = new Array<StatementStat>(nS);
    for (let j = 0; j < nS; j++) {
      const idx = base + j;
      const a = agreeSucc[idx]!;
      const d = disagreeSucc[idx]!;
      const s = seen[idx]!;
      list[j] = {
        sid: sids[j]!,
        agrees: a,
        disagrees: d,
        passes: passesOf(s, a, d),
        seen: s,
      };
    }
    out[g] = list;
  }
  return out;
}

const pseudoProb = (succ: number, seen: number) => (succ + 1) / (seen + 2);

/**
 * 各群的代表性陳述（官方 polis 的 repness）：
 * 群內機率顯著 > 0.5、且與群外比例顯著不同、且 repness 比 > 1 的陳述，
 * 以 metric = prob × probTest × repness × repnessTest 排序取前 topN。
 * 一個群若沒有任何陳述通過檢定，退而取 metric 最高者，讓每群至少有一句。
 */
export function representativeStatements(
  matrix: VoteMatrix,
  assignments: number[],
  k: number,
  topN = 5,
  precomputedTallies?: GroupTallies,
): RepresentativeStatement[][] {
  const tallies = precomputedTallies ?? tallyByGroup(matrix, assignments, k);
  const { nS, agreeSucc, disagreeSucc, seen } = tallies;
  const out: RepresentativeStatement[][] = [];

  for (let g = 0; g < k; g++) {
    const candidates: (RepresentativeStatement & { passes: boolean })[] = [];
    const base = g * nS;
    for (let j = 0; j < nS; j++) {
      const idx = base + j;
      const seenIn = seen[idx]!;
      if (seenIn === 0) continue;

      let seenOut = 0;
      let agreeOut = 0;
      let disagreeOut = 0;
      for (let og = 0; og < k; og++) {
        if (og === g) continue;
        const oIdx = og * nS + j;
        seenOut += seen[oIdx]!;
        agreeOut += agreeSucc[oIdx]!;
        disagreeOut += disagreeSucc[oIdx]!;
      }

      for (const [direction, succIn, succOut] of [
        ["agree", agreeSucc[idx]!, agreeOut],
        ["disagree", disagreeSucc[idx]!, disagreeOut],
      ] as const) {
        const prob = pseudoProb(succIn, seenIn);
        const probZ = propTest(succIn, seenIn);
        const probOut = pseudoProb(succOut, seenOut);
        const repness = prob / probOut;
        const repnessZ = k > 1 ? twoPropTest(succIn, seenIn, succOut, seenOut) : 0;
        const passes = k > 1 ? probZ > Z_90 && repnessZ > Z_90 && repness > 1 : probZ > Z_90;
        const metric = prob * Math.max(probZ, 0) * repness * Math.max(repnessZ, k > 1 ? 0 : 1);
        candidates.push({
          sid: matrix.sids[j]!,
          direction,
          prob,
          probTest: probZ,
          repness,
          repnessTest: repnessZ,
          metric,
          nSuccess: succIn,
          nSeen: seenIn,
          passes,
        });
      }
    }
    // 同一陳述兩個方向都入選時只留 metric 較高者
    const bySid = new Map<number, RepresentativeStatement & { passes: boolean }>();
    for (const c of candidates) {
      const prev = bySid.get(c.sid);
      if (!prev || c.metric > prev.metric) bySid.set(c.sid, c);
    }
    const deduped = [...bySid.values()];
    let selected = deduped
      .filter((c) => c.passes)
      .sort((a, b) => b.metric - a.metric)
      .slice(0, topN);
    if (selected.length === 0 && deduped.length > 0) {
      selected = deduped.sort((a, b) => b.metric - a.metric).slice(0, 1);
    }
    out.push(selected.map(({ passes: _passes, ...rest }) => rest));
  }
  return out;
}

/**
 * Group-aware consensus（官方 polis 的 group-informed consensus）：
 * metric 為各群投同方向機率（含 pseudocount）的乘積——必須每一群都
 * 傾向同一邊，分數才會高。另要求全體比例顯著 > 0.5。
 */
export function consensusStatements(
  matrix: VoteMatrix,
  assignments: number[],
  k: number,
  topN = 5,
  precomputedTallies?: GroupTallies,
  minGroupSize = 3,
): { agree: ConsensusStatement[]; disagree: ConsensusStatement[] } {
  const tallies = precomputedTallies ?? tallyByGroup(matrix, assignments, k);
  const { nS, agreeSucc, disagreeSucc, seen } = tallies;
  const floor = consensusCoverageFloor(assignments.length);
  const groupSizes = new Uint32Array(k);
  for (let i = 0; i < assignments.length; i++) {
    const g = assignments[i]!;
    if (g >= 0 && g < k) groupSizes[g]! += 1;
  }
  const reported = Array.from(groupSizes, (size) => reports(minGroupSize, size));

  const compute = (succArr: Uint32Array, direction: "agree" | "disagree") => {
    const list: ConsensusStatement[] = [];
    for (let j = 0; j < nS; j++) {
      let metric = 1;
      let succAll = 0;
      let seenAll = 0;
      let minGroupProb = Infinity;
      const viewers = new Array<number>(k);
      for (let g = 0; g < k; g++) {
        const idx = g * nS + j;
        const s = succArr[idx]!;
        const n = seen[idx]!;
        const p = pseudoProb(s, n);
        metric *= p;
        succAll += s;
        seenAll += n;
        viewers[g] = n;
        if (reported[g] && p < minGroupProb) minGroupProb = p;
      }
      if (!reaches(floor, seenAll)) continue;
      const probZ = propTest(succAll, seenAll);
      if (probZ <= Z_90) continue;
      list.push({
        sid: matrix.sids[j]!,
        direction,
        prob: (succAll + 1) / (seenAll + 2),
        probTest: probZ,
        metric,
        minGroupProb:
          corroborated(minGroupSize, groupSizes, viewers) && Number.isFinite(minGroupProb) ? minGroupProb : null,
      });
    }
    return list.sort((a, b) => b.metric - a.metric).slice(0, topN);
  };

  return {
    agree: compute(agreeSucc, "agree"),
    disagree: compute(disagreeSucc, "disagree"),
  };
}
