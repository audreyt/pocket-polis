import { BallotBoxes, Publication, quotas, shortList, USUAL_K } from "../core/privacy";
import { bridgingRank } from "./bridging";
import { diverseBjrTensions } from "./diverse-bjr";
import { buildMatrix, inclusionThreshold } from "./matrix";
import { chooseGroups } from "./kmeans";
import { powerPCA, projectParticipants } from "./pca";
import {
  consensusStatements,
  groupStatementStatsFromTallies,
  propTest,
  representativeStatements,
  SHORT_LIST,
  tallyByGroup,
} from "./repness";
import { hashSeed, mulberry32 } from "./rng";
import type {
  ConsensusStatement,
  DiverseTensionsResult,
  GroupResult,
  MathResult,
  OpinionPoint,
  PcaModel,
  PipelineOutput,
  StatementStat,
  VoteRow,
} from "./types";

const GROUP_LABELS = ["A", "B", "C", "D", "E"];

export const MAX_DISPLAY_POINTS = 1500;

export interface PipelineInput {
  conversationId: string;
  /** 只包含已核准陳述上的投票 */
  votes: VoteRow[];
  /** 已核准陳述的 id */
  statementIds: number[];
  computedAt: number;
  /** 前一次結果的群數（k-smoothing：差距在 buffer 內時保留） */
  previousK?: number | null;
  /** 是否建立 pid → OpinionPoint 字典（預設 true；10k+ 規模設為 false 以省記憶體與避免 SQLITE_TOOBIG） */
  includePidPoints?: boolean;
}

export function computeMath(input: PipelineInput): PipelineOutput {
  const { votes, statementIds } = input;
  const rng = mulberry32(hashSeed(`${input.conversationId}:${votes.length}:${statementIds.length}`));

  const statementStats = tallyStatements(votes, statementIds);
  const allPids = new Set<string>();
  for (let i = 0; i < votes.length; i++) allPids.add(votes[i]!.pid);

  const threshold = inclusionThreshold(statementIds.length);
  const matrix = buildMatrix(votes, statementIds, threshold);

  const base: MathResult = {
    computedAt: input.computedAt,
    nParticipantsTotal: allPids.size,
    nParticipantsClustered: matrix.pids.length,
    nVotes: votes.length,
    nStatements: statementIds.length,
    inclusionThreshold: threshold,
    k: 0,
    silhouette: null,
    points: [],
    groups: [],
    consensus: { agree: [], disagree: [] },
    statementStats,
    pointsTotal: 0,
    pointsDownsampled: false,
    bridging: null,
    diverseTensions: null,
  };

  if (matrix.pids.length === 0 || statementIds.length === 0) {
    return { publicResult: base, pidPoints: {} };
  }

  const comps = powerPCA(matrix, rng);
  const projected = projectParticipants(matrix, comps);

  // 投影可能放大微小差異；在完整投票空間檢查每個候選 k 的變異解釋率與每格組間變異，
  // 排除純雜訊／零散略過假分群，並避免單一弱 2D 切分（例如 k=2 離群切法）誤殺其他有效的 k=3..5。
  const nS = statementIds.length;
  const { rowPtr, colIdx, vals, colMeans } = matrix;
  let totalFullSpaceVar = 0;
  let nFullSpaceCells = 0;
  for (let i = 0; i < matrix.pids.length; i++) {
    const start = rowPtr[i]!;
    const end = rowPtr[i + 1]!;
    nFullSpaceCells += end - start;
    for (let ptr = start; ptr < end; ptr++) {
      const value = vals[ptr]! - colMeans[colIdx[ptr]!]!;
      totalFullSpaceVar += value * value;
    }
  }

  // 純雜訊的第一主成分最多解釋 (1+√(陳述數/人數))²/陳述數 的變異（Marchenko–Pastur 上緣）。
  // 陳述越多，真實陣營占的比例也越低：Bowling Green 有 607 句，官方的兩群只解釋 5.7%，
  // 仍是雜訊的 13 倍。門檻因此取一成與「雜訊的三倍」之中較低者；30 句以下的討論一律是一成。
  const noiseShare = (1 + Math.sqrt(nS / matrix.pids.length)) ** 2 / nS;

  const passesFullSpaceGuard = (candidateAssignments: number[], kGroups: number): boolean => {
    if (totalFullSpaceVar <= 1e-10 || nFullSpaceCells === 0) return false;
    const sums = new Float64Array(kGroups * nS);
    const groupSizes = new Uint32Array(kGroups);

    for (let i = 0; i < matrix.pids.length; i++) {
      const g = candidateAssignments[i]!;
      groupSizes[g]!++;
      const baseIdx = g * nS;
      const start = rowPtr[i]!;
      const end = rowPtr[i + 1]!;
      for (let ptr = start; ptr < end; ptr++) {
        const j = colIdx[ptr]!;
        sums[baseIdx + j] = sums[baseIdx + j]! + (vals[ptr]! - colMeans[j]!);
      }
    }

    let between = 0;
    for (let g = 0; g < kGroups; g++) {
      const sz = groupSizes[g]!;
      if (sz === 0) continue;
      const baseIdx = g * nS;
      for (let j = 0; j < nS; j++) {
        const s = sums[baseIdx + j]!;
        between += (s * s) / sz;
      }
    }

    return !(
      between / totalFullSpaceVar < Math.min(0.1, 3 * noiseShare * Math.min(kGroups - 1, 2)) ||
      (totalFullSpaceVar / nFullSpaceCells < 0.15 && between / nFullSpaceCells < 0.08)
    );
  };

  const grouping = chooseGroups(projected, rng, input.previousK ?? null, passesFullSpaceGuard);

  // 依群大小重新編號（最大的是 A），視覺與敘事穩定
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
    const rx = round(projected[i]!.x);
    const ry = round(projected[i]!.y);
    allPoints[i] = { x: rx, y: ry, group: g };
    groupSumX[g] = groupSumX[g]! + rx;
    groupSumY[g] = groupSumY[g]! + ry;
    groupSizes[g]!++;
  }

  const tallies = tallyByGroup(matrix, assignments, grouping.k);
  const groupStats = groupStatementStatsFromTallies(statementIds, tallies);
  const reps = representativeStatements(matrix, assignments, grouping.k, SHORT_LIST, tallies);
  const consensus = consensusStatements(matrix, assignments, grouping.k, SHORT_LIST, tallies, MIN_GROUP_STATS_SIZE);

  const groups: GroupResult[] = [];
  const groupCenters: [number, number][] = [];
  for (let g = 0; g < grouping.k; g++) {
    const sz = groupSizes[g]!;
    const cx = round(groupSumX[g]! / Math.max(sz, 1));
    const cy = round(groupSumY[g]! / Math.max(sz, 1));
    const center: [number, number] = [cx, cy];
    groupCenters.push(center);
    groups.push({
      id: g,
      label: GROUP_LABELS[g] ?? `${g + 1}`,
      size: sz,
      center,
      representative: reps[g]?.shown ?? [],
      representativeTied: reps[g]?.tied ?? [],
      statementStats: groupStats[g] ?? [],
    });
  }

  const pcaModel: PcaModel = {
    sids: statementIds.slice(),
    colMeans: Array.from(matrix.colMeans),
    comp1: Array.from(comps[0]),
    comp2: Array.from(comps[1]),
    groupCenters,
  };
  const bridging = bridgingRank(matrix, mulberry32(hashSeed(`${input.conversationId}:bridging:${votes.length}`)));
  // Pre-filter G01-F3 residual-safe statements (residual === 0 or >= k) before DiverseBJR
  // so post-filtering in privacySafeMathResult does not drop early stances and shrink coveredCount.
  const rules = new Publication(MIN_GROUP_STATS_SIZE, groups, new Map(statementStats.map((s) => [s.sid, s])));
  const diverseAllowedSids = new Set<number>();
  for (const st of statementStats) {
    if (rules.settled(st.sid)) diverseAllowedSids.add(st.sid);
  }
  const diverseTensions = diverseBjrTensions(matrix, { allowedSids: diverseAllowedSids });

  const pidPoints: Record<string, OpinionPoint> = {};
  if (input.includePidPoints !== false) {
    for (let i = 0; i < nClustered; i++) {
      pidPoints[matrix.pids[i]!] = allPoints[i]!;
    }
  }

  const pointsTotal = allPoints.length;
  const pointsDownsampled = pointsTotal > MAX_DISPLAY_POINTS;
  const points = pointsDownsampled
    ? downsamplePoints(allPoints, grouping.k, MAX_DISPLAY_POINTS)
    : allPoints;

  return {
    publicResult: {
      ...base,
      k: grouping.k,
      silhouette: grouping.silhouette === null ? null : round(grouping.silhouette),
      points,
      groups,
      consensus,
      pcaModel,
      pointsTotal,
      pointsDownsampled,
      bridging,
      diverseTensions,
    },
    pidPoints,
  };
}

/**
 * 決定性保留凸包與分層抽樣（上限 maxPoints = 1500）：
 * 永遠保留每一群的 Andrew monotone chain 凸包頂點（外圍邊界完全不變形），
 * 其餘名額依各群內部人數比例做確定性均勻步長抽樣。
 */
function downsamplePoints(
  points: OpinionPoint[],
  k: number,
  maxPoints: number,
): OpinionPoint[] {
  const n = points.length;
  if (n <= maxPoints) return points;

  const byGroup: number[][] = Array.from({ length: k }, () => []);
  for (let i = 0; i < n; i++) {
    const g = points[i]!.group;
    if (g >= 0 && g < k) byGroup[g]!.push(i);
  }

  const hullByGroup: number[][] = new Array(k);
  const isHull = new Uint8Array(n);
  let totalHull = 0;

  for (let g = 0; g < k; g++) {
    const idxList = byGroup[g]!;
    idxList.sort((a, b) => {
      const pa = points[a]!;
      const pb = points[b]!;
      return pa.x !== pb.x ? pa.x - pb.x : pa.y !== pb.y ? pa.y - pb.y : a - b;
    });

    // 凸包只取不重複 (x, y) 代表點，避免重複座標佔滿配額
    const uniqueSorted: number[] = [];
    for (let t = 0; t < idxList.length; t++) {
      const idx = idxList[t]!;
      if (uniqueSorted.length > 0) {
        const prev = points[uniqueSorted[uniqueSorted.length - 1]!]!;
        const cur = points[idx]!;
        if (prev.x === cur.x && prev.y === cur.y) continue;
      }
      uniqueSorted.push(idx);
    }

    const hull = convexHullIndices(points, uniqueSorted);
    hullByGroup[g] = hull;
    totalHull += hull.length;
    for (let t = 0; t < hull.length; t++) isHull[hull[t]!] = 1;
  }

  const selected: number[] = [];

  if (totalHull >= maxPoints) {
    // 極端情況（例如千人嚴格落在同一圓周上）：依群凸包頂點比例做均勻步長抽樣
    const shares = quotas(
      hullByGroup.map((h) => h.length),
      maxPoints,
    );
    for (let g = 0; g < k; g++) {
      const hull = hullByGroup[g]!;
      const q = shares[g]!;
      if (q <= 0 || hull.length === 0) continue;
      for (let m = 0; m < q; m++) {
        const pick = Math.floor(((m + 0.5) * hull.length) / q);
        selected.push(hull[pick]!);
      }
    }
  } else {
    for (let g = 0; g < k; g++) {
      const hull = hullByGroup[g]!;
      for (let t = 0; t < hull.length; t++) selected.push(hull[t]!);
    }
    const remainingBudget = maxPoints - totalHull;
    const interiorByGroup: number[][] = new Array(k);
    const interiorCounts: number[] = new Array(k);
    for (let g = 0; g < k; g++) {
      const idxList = byGroup[g]!;
      const interior: number[] = [];
      for (let t = 0; t < idxList.length; t++) {
        const idx = idxList[t]!;
        if (!isHull[idx]) interior.push(idx);
      }
      interiorByGroup[g] = interior;
      interiorCounts[g] = interior.length;
    }

    const shares = quotas(interiorCounts, remainingBudget);
    for (let g = 0; g < k; g++) {
      const interior = interiorByGroup[g]!;
      const q = shares[g]!;
      if (q <= 0 || interior.length === 0) continue;
      for (let m = 0; m < q; m++) {
        const pick = Math.floor(((m + 0.5) * interior.length) / q);
        selected.push(interior[pick]!);
      }
    }
  }

  selected.sort((a, b) => a - b);
  return selected.map((idx) => points[idx]!);
}

function convexHullIndices(points: OpinionPoint[], sortedUnique: number[]): number[] {
  const m = sortedUnique.length;
  if (m <= 2) return sortedUnique.slice();

  const cross = (oIdx: number, aIdx: number, bIdx: number) => {
    const o = points[oIdx]!;
    const a = points[aIdx]!;
    const b = points[bIdx]!;
    return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  };

  const lower: number[] = [];
  for (let i = 0; i < m; i++) {
    const idx = sortedUnique[i]!;
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, idx) <= 0) {
      lower.pop();
    }
    lower.push(idx);
  }

  const upper: number[] = [];
  for (let i = m - 1; i >= 0; i--) {
    const idx = sortedUnique[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, idx) <= 0) {
      upper.pop();
    }
    upper.push(idx);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * 公開每群逐陳述票數的最小群體人數（k-匿名下限）。
 * k-means 可能產出 1～2 人的群；其 agree/disagree/pass 逐陳述統計等同於揭露個人投票，
 * 即使關閉開放資料匯出也會外洩。低於此人數的群，statementStats 不進公開 /results、
 * 不進 AI 提示的群體對比、也不得作為張力證據。
 */
export const MIN_GROUP_STATS_SIZE = USUAL_K;

/**
 * 隱私安全版 MathResult（k = MIN_GROUP_STATS_SIZE）。公開 /results 與 AI／確定性綜整一律只看這個版本；
 * 完整版只存在 DO 的 mathCache 內。三層規則：
 *
 * 1. 群體下限：size < k 的群只保留 id / label / size / center（statementStats 與 representative 移除，
 *    標記 statsRedacted）。representativeStatements() 對每群至少退而取一句，單人群的代表性方向就是那個人的投票。
 * 2. 逐格下限：即使群 >= k，某陳述在該群的 seen 仍可能是 1～2，直接公佈 {agrees, disagrees, passes, seen}
 *    等於公佈那一兩個人的選擇。任一格 seen < k 即整列（該陳述所有群的格子）抑制。
 * 3. 互補差分：全體 statementStats 減去已公佈群格，餘數 = 未分群者 + 被抑制格。整列抑制讓被抑制格
 *    不會單獨成為餘數；再要求餘數的 seen 為 0 或 >= k，否則同樣整列抑制。於是每個可公佈或可推導的
 *    池子都 >= k。
 * 代表性陳述亦套用逐格下限（nSeen < k 者移除），因其自帶 nSuccess / nSeen。
 * 4. 差分通道：bridging、consensus 與 pcaModel.colMeans 原只彙總已分群者，
 *    不含未分群 padding；減去已公佈的可報告格即可還原被抑制小群的確切票數。故僅在確有群被抑制時收緊，
 *    consensus 改以可報告群重算（任一可報告群無可公佈格的條目移除，minGroupProb 維持原規則）、
 *    colMeans 改以可報告群參與者重算（pcaModel 其餘欄位保留，供前端本地「你」投影；伺服器端投影用完整版不受影響）。
 *    未有群被抑制時 consensus 與 colMeans 維持原樣。
 * 5. 未分群餘數（G01-F3）：任一 sid 的未分群餘數 = 全體 seen − 所有群格 seen 之和（不論群是否可報告）。
 *    bridging 的 counts 一律改用已公開的全體 totals（與是否抑制無關，保留 score / polarity），
 *    使全體減 bridging 恆為 0；consensus 條目在餘數為 1..k-1 時仍予保留，metric 與 minGroupProb
 *    依既有設計（跨群共識證據）維持原樣，唯 prob / probTest 改以已公開的全體 totals 計算，
 *    使反推只能得到全體票數而非已分群者計數；diverseTensions 的計數只彙總已分群者，
 *    餘數不安全的立場逐則移除（其餘立場、順序與欄位不變，coveredCount / coverageRatio 依保留
 *    立場重算，無一保留時為 null；無立場被移除時整批原樣回傳）。餘數為 0 或 >= k 時維持原樣。
 * 每一條規則的判定都在 core/privacy 核心（定律見 core/privacy/LAWS.bend）；這裡只負責查表、浮點分數與組裝。
 */
export function privacySafeMathResult(result: MathResult, k = MIN_GROUP_STATS_SIZE): MathResult {
  const totals = new Map(result.statementStats.map((s) => [s.sid, s]));
  const rules = new Publication(k, result.groups, totals);
  const people = result.nParticipantsClustered;

  const rawDiverse = result.diverseTensions ?? null;
  const safeDiverse = ((): DiverseTensionsResult | null => {
    if (!rawDiverse) return null;
    const verdict = rules.tensions(people, rawDiverse.nParticipants, rawDiverse.stances);
    if (verdict.$ === "Withheld") return null;
    if (verdict.$ === "Whole") return rawDiverse;
    // 未分群餘數不安全的立場逐則移除（G01-F3），其餘立場與順序不變。聚合欄位依保留立場重算；
    // minPairwiseDistance 無法由已公開欄位重算故保留原值，僅剩一則時歸 null。
    return {
      ...rawDiverse,
      stances: rawDiverse.stances.filter((s) => rules.settled(s.sid)),
      coveredCount: verdict.covered,
      coverageRatio: rawDiverse.nParticipants > 0 ? round(verdict.covered / rawDiverse.nParticipants) : 0,
      minPairwiseDistance: verdict.apart ? rawDiverse.minPairwiseDistance : null,
    };
  })();

  const sanitizeConsensus = (list: ConsensusStatement[]): ConsensusStatement[] =>
    list.map((c) => (rules.keepsFloor(people, c.sid) ? c : { ...c, minGroupProb: null }));

  // consensus 改以可報告群重算：prob / metric / probTest 皆只來自已公佈的可報告格，
  // 差分只能得到 1（或可報告群自身的資訊）；沒有可公佈格的條目移除，不清空整批。
  const recomputeConsensus = (list: ConsensusStatement[]): ConsensusStatement[] => {
    if (!rules.suppressed) return list;
    const out: ConsensusStatement[] = [];
    for (const c of list) {
      if (!rules.survives(c.sid)) continue;
      let succ = 0;
      let metric = 1;
      for (const cell of rules.reportedCells(c.sid)) {
        const s = c.direction === "agree" ? cell.agrees : cell.disagrees;
        succ += s;
        metric *= (s + 1) / (cell.seen + 2);
      }
      const seen = rules.shownViewers(c.sid);
      out.push({ ...c, prob: (succ + 1) / (seen + 2), probTest: propTest(succ, seen), metric });
    }
    out.sort((a, b) => b.metric - a.metric || a.sid - b.sid);
    return out;
  };

  // 未分群餘數不安全時（G01-F3）：consensus 條目、metric 與 minGroupProb 依既有設計保留，
  // 但只彙總已分群者的 prob / probTest 改以已公開的全體 totals 計算，使 prob 反推只能得到
  // 全體票數。須在可報告群重算之後套用（先重算 metric，再以 totals 取代 prob / probTest）；
  // 餘數安全（0 或 >= k）的條目不動。
  const totalsBasedConsensus = (list: ConsensusStatement[]): ConsensusStatement[] =>
    list.map((c) => {
      const total = rules.publicTotal(c.sid);
      if (!total) return c;
      const succ = c.direction === "agree" ? total.agrees : total.disagrees;
      return { ...c, prob: (succ + 1) / (total.seen + 2), probTest: propTest(succ, total.seen) };
    });

  // 同分與否依公開後的 metric 重新判定：重算可能改變名次，讀者看到的截斷必須能由看得到的分數解釋。
  const publishConsensus = (direction: "agree" | "disagree") => {
    const ranked = [...result.consensus[direction], ...(result.consensus.tied?.[direction] ?? [])];
    const { shown, tied } = shortList(recomputeConsensus(sanitizeConsensus(ranked)), SHORT_LIST);
    return { shown: totalsBasedConsensus(shown), tied: totalsBasedConsensus(tied) };
  };
  const agree = publishConsensus("agree");
  const disagree = publishConsensus("disagree");

  // bridging 一律保留 score / polarity，counts 改用已公開的全體 totals（不論是否有群被抑制）:
  // 全體減 bridging 恆為 0，不再是僅入圖彙總的精確差分；無全體統計的陳述直接移除。
  const safeBridging = (() => {
    if (!result.bridging) return result.bridging;
    const statements = [];
    for (const s of result.bridging.statements) {
      const total = totals.get(s.sid);
      if (!total) continue;
      statements.push({ ...s, seen: total.seen, agrees: total.agrees, disagrees: total.disagrees });
    }
    return { ...result.bridging, statements };
  })();

  const safePcaModel: PcaModel | undefined = (() => {
    if (!rules.reaches(people) || !result.pcaModel) return undefined;
    if (!rules.suppressed) return result.pcaModel;
    const colMeans = result.pcaModel.sids.map((sid) => {
      let sum = 0;
      let seen = 0;
      for (const cell of rules.reportedCells(sid)) {
        sum += cell.agrees - cell.disagrees;
        seen += cell.seen;
      }
      return seen > 0 ? sum / seen : 0;
    });
    return { ...result.pcaModel, colMeans };
  })();

  return {
    ...result,
    bridging: safeBridging,
    pcaModel: safePcaModel,
    consensus: {
      agree: agree.shown,
      disagree: disagree.shown,
      ...(result.consensus.tied && { tied: { agree: agree.tied, disagree: disagree.tied } }),
    },
    diverseTensions: safeDiverse,
    groups: result.groups.map((g) => {
      if (!rules.reaches(g.size)) {
        const { statementStats: _omit, ...rest } = g;
        return { ...rest, representative: [], representativeTied: [], statsRedacted: true };
      }
      const { shown, tied } = shortList(
        [...g.representative, ...(g.representativeTied ?? [])]
          .filter((r) => rules.reaches(r.nSeen) && rules.publishable(r.sid)),
        SHORT_LIST,
      );
      return {
        ...g,
        representative: shown,
        representativeTied: tied,
        statementStats: (g.statementStats ?? []).filter((s) => rules.publishable(s.sid)),
      };
    }),
  };
}

/** @deprecated 舊名；請用 privacySafeMathResult */
export const redactSmallGroupStats = privacySafeMathResult;

function tallyStatements(votes: VoteRow[], statementIds: number[]): StatementStat[] {
  const sids = [...new Set(statementIds)];
  const boxOf = new Map(sids.map((sid, box) => [sid, box]));
  const boxes = new BallotBoxes(sids.length);
  for (let i = 0; i < votes.length; i++) {
    const v = votes[i]!;
    const box = boxOf.get(v.sid);
    if (box !== undefined) boxes.cast(box, v.value);
  }
  return boxes.counts().map((counted, box) => ({ sid: sids[box]!, ...counted }));
}

function round(x: number): number {
  return Math.round(x * 10000) / 10000;
}
