import { describe, expect, it } from "vitest";
import { MAX_DISPLAY_POINTS, computeMath, privacySafeMathResult } from "../src/math/pipeline";
import { projectSingleParticipant } from "../src/math/pca";
import { mulberry32 } from "../src/math/rng";
import type { OpinionPoint, VoteRow, VoteValue } from "../src/math/types";

function convexHull(points: { x: number; y: number }[]): { x: number; y: number }[] {
  if (points.length <= 2) return points.slice();
  const sorted = points.slice().sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const unique: { x: number; y: number }[] = [];
  for (const p of sorted) {
    const last = unique[unique.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) unique.push(p);
  }
  if (unique.length <= 2) return unique;
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: { x: number; y: number }[] = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: { x: number; y: number }[] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function buildPlantedDataset(nParticipants: number, nStatements: number, seed = 20261208) {
  const rng = mulberry32(seed);
  const statementIds = Array.from({ length: nStatements }, (_, j) => j + 1);
  // 3 個明確區分的意見陣營（各佔 40%、35%、25%），各 8 句強分化 + 6 句共同/背景句
  const clusterProfiles: VoteValue[][] = [
    statementIds.map((_, j) => (j < 10 ? 1 : j < 20 ? -1 : j < 26 ? 1 : 1)),
    statementIds.map((_, j) => (j < 10 ? -1 : j < 20 ? 1 : j < 26 ? -1 : 1)),
    statementIds.map((_, j) => (j < 10 ? -1 : j < 20 ? -1 : j < 26 ? 1 : 1)),
  ];

  const votes: VoteRow[] = [];
  const trueCluster = new Map<string, number>();
  const votesByPid = new Map<string, Record<number, VoteValue>>();

  for (let i = 0; i < nParticipants; i++) {
    const pid = `p${i}`;
    const c = i < nParticipants * 0.4 ? 0 : i < nParticipants * 0.75 ? 1 : 2;
    trueCluster.set(pid, c);
    const profile = clusterProfiles[c]!;
    const pidVotes: Record<number, VoteValue> = {};

    for (let j = 0; j < nStatements; j++) {
      // 加入適度雜訊（約 4% 翻轉、3% pass），形成自然空間散佈與內部點，同時保有清楚的群體結構
      const r = rng();
      let val = profile[j]!;
      if (r < 0.03) val = 0;
      else if (r < 0.07) val = (val === 1 ? -1 : 1) as VoteValue;
      const sid = statementIds[j]!;
      votes.push({ pid, sid, value: val });
      pidVotes[sid] = val;
    }
    votesByPid.set(pid, pidVotes);
  }

  return { statementIds, votes, trueCluster, votesByPid };
}

describe("10k+ scale benchmark & mathematical fidelity", () => {
  it("10,000 participants x 30 statements (300,000 votes) computes in < 2000ms, serializes < 100 KB, preserves hulls, and matches single-participant projection", () => {
    const { statementIds, votes, trueCluster, votesByPid } = buildPlantedDataset(10_000, 30);
    expect(votes.length).toBe(300_000);

    // Warm-up tiny JIT run so benchmark reflects steady Worker isolate performance
    computeMath({
      conversationId: "warmup",
      votes: votes.slice(0, 600),
      statementIds,
      computedAt: 1,
      includePidPoints: false,
    });

    const t0 = performance.now();
    const lean = computeMath({
      conversationId: "scale-10k",
      votes,
      statementIds,
      computedAt: 1700000000,
      includePidPoints: false,
    });
    const elapsedMs = performance.now() - t0;

    const safeResult = privacySafeMathResult(lean.publicResult);
    const jsonBytes = new TextEncoder().encode(JSON.stringify(safeResult)).byteLength;

    console.log(
      `[bench-10k] elapsed=${elapsedMs.toFixed(1)}ms, json=${(jsonBytes / 1024).toFixed(2)}KB (${jsonBytes}B), ` +
        `k=${safeResult.k}, points=${safeResult.points.length}/${safeResult.pointsTotal}`,
    );

    expect(elapsedMs).toBeLessThan(2000);
    expect(jsonBytes).toBeLessThan(100 * 1024);
    expect(lean.pidPoints).toEqual({});

    expect(safeResult.k).toBe(3);
    expect(safeResult.nParticipantsTotal).toBe(10_000);
    expect(safeResult.nParticipantsClustered).toBe(10_000);
    expect(safeResult.nVotes).toBe(300_000);
    expect(safeResult.pointsTotal).toBe(10_000);
    expect(safeResult.pointsDownsampled).toBe(true);
    expect(safeResult.points.length).toBeLessThanOrEqual(MAX_DISPLAY_POINTS);
    expect(safeResult.points.length).toBe(MAX_DISPLAY_POINTS);
    expect(safeResult.pcaModel).toBeDefined();
    expect(safeResult.pcaModel!.groupCenters).toEqual(safeResult.groups.map((g) => g.center));
    expect(safeResult.bridging).not.toBeNull();
    expect(safeResult.bridging!.statements).toHaveLength(30);
    for (const entry of safeResult.bridging!.statements) {
      expect(Number.isFinite(entry.score)).toBe(true);
      expect(Number.isFinite(entry.polarity)).toBe(true);
    }

    // 驗證完整版比對：分群恢復率 > 99%、每個群凸包不變、單點投影完全吻合
    const full = computeMath({
      conversationId: "scale-10k",
      votes,
      statementIds,
      computedAt: 1700000000,
      includePidPoints: true,
    });

    expect(full.publicResult).toEqual(lean.publicResult);

    // 映射預測群與真實群，確認 cluster recovery accuracy > 99%
    const contingency = Array.from({ length: 3 }, () => [0, 0, 0]);
    for (let i = 0; i < 10_000; i++) {
      const pid = `p${i}`;
      const pred = full.pidPoints[pid]!.group;
      const truth = trueCluster.get(pid)!;
      contingency[pred]![truth]!++;
    }
    const matched = contingency.reduce((sum, row) => sum + Math.max(...row), 0);
    const accuracy = matched / 10_000;
    expect(accuracy).toBeGreaterThan(0.99);

    // 驗證每個群在降採樣後的凸包頂點集合與 10,000 全量點的凸包完全一致
    const allByGroup: OpinionPoint[][] = [[], [], []];
    for (let i = 0; i < 10_000; i++) {
      const pt = full.pidPoints[`p${i}`]!;
      allByGroup[pt.group]!.push(pt);
    }
    for (let g = 0; g < 3; g++) {
      const fullHull = convexHull(allByGroup[g]!);
      const downHull = convexHull(safeResult.points.filter((p) => p.group === g));
      expect(downHull).toEqual(fullHull);
    }

    // 驗證所有 10,000 位參與者（含各群與邊緣點）的 projectSingleParticipant 與 pidPoints 誤差 < 1e-4 且同群
    const model = safeResult.pcaModel!;
    const threshold = safeResult.inclusionThreshold;
    for (let i = 0; i < 10_000; i++) {
      const pid = `p${i}`;
      const expected = full.pidPoints[pid]!;
      const actual = projectSingleParticipant(votesByPid.get(pid)!, model, threshold);
      expect(actual).not.toBeNull();
      expect(Math.abs(actual!.x - expected.x)).toBeLessThan(1e-4);
      expect(Math.abs(actual!.y - expected.y)).toBeLessThan(1e-4);
      expect(actual!.group).toBe(expected.group);
    }
  });

  // Four times as many votes as a conversation ever analyses at once (RECOMPUTE_MAX_VOTES), so
  // the time limit is a relation and does not depend on the machine.
  it("50,000 participants x 20 statements (1,000,000 votes) take less than ten times as long as a tenth of them", () => {
    const tenth = buildPlantedDataset(5_000, 20, 998877);
    const t = performance.now();
    computeMath({ conversationId: "scale-5k", ...tenth, computedAt: 1700000000, includePidPoints: false });
    const tenthMs = performance.now() - t;

    const { statementIds, votes } = buildPlantedDataset(50_000, 20, 998877);
    const t0 = performance.now();
    const res = computeMath({
      conversationId: "scale-50k",
      votes,
      statementIds,
      computedAt: 1700000000,
      includePidPoints: false,
    });
    const elapsedMs = performance.now() - t0;
    const jsonBytes = new TextEncoder().encode(JSON.stringify(privacySafeMathResult(res.publicResult))).byteLength;

    console.log(
      `[bench-50k] elapsed=${elapsedMs.toFixed(1)}ms, a tenth=${tenthMs.toFixed(1)}ms, json=${(jsonBytes / 1024).toFixed(2)}KB, k=${res.publicResult.k}`,
    );

    expect(elapsedMs).toBeLessThan(10 * tenthMs);
    expect(jsonBytes).toBeLessThan(100 * 1024);
    expect(res.publicResult.k).toBe(3);
    expect(res.publicResult.pointsTotal).toBe(50_000);
    expect(res.publicResult.pointsDownsampled).toBe(true);
    expect(res.publicResult.points.length).toBeLessThanOrEqual(MAX_DISPLAY_POINTS);
  });

  it("2,500 participants x 500 statements, the most a conversation may have, computes in < 2000ms", () => {
    const statementIds = Array.from({ length: 500 }, (_, j) => j + 1);
    const rng = mulberry32(500);
    const votes: VoteRow[] = [];
    for (let i = 0; i < 2500; i++) {
      const first = Math.floor(rng() * 500);
      for (let n = 0; n < 100; n++) {
        const j = (first + n) % 500;
        const value: VoteValue = rng() < 0.1 ? 0 : (j + i) % 3 === 0 ? 1 : -1;
        votes.push({ pid: `w${i}`, sid: j + 1, value });
      }
    }
    const t0 = performance.now();
    const { publicResult } = computeMath({
      conversationId: "scale-500-statements",
      votes,
      statementIds,
      computedAt: 0,
      includePidPoints: false,
    });
    const elapsedMs = performance.now() - t0;
    console.log(`[bench-500-statements] elapsed=${elapsedMs.toFixed(1)}ms, k=${publicResult.k}`);

    expect(elapsedMs).toBeLessThan(2000);
    expect(publicResult.statementStats).toHaveLength(500);
  });

  it("3,000 participants in a continuous cloud (n > 2000 spatial-bin path) remains k=1", () => {
    const statementIds = Array.from({ length: 10 }, (_, j) => j + 1);
    const votes: VoteRow[] = [];
    for (let i = 0; i < 3000; i++) {
      for (const sid of statementIds) {
        votes.push({
          pid: `c${i}`,
          sid,
          value: i % 10 === sid - 1 ? 0 : 1,
        });
      }
    }
    const { publicResult } = computeMath({
      conversationId: "cloud-3k",
      votes,
      statementIds,
      computedAt: 0,
      previousK: 2,
      includePidPoints: false,
    });
    expect(publicResult.k).toBe(1);
    expect(publicResult.pointsTotal).toBe(3000);
    expect(publicResult.pointsDownsampled).toBe(true);
    expect(publicResult.points.length).toBe(MAX_DISPLAY_POINTS);
  });
});
