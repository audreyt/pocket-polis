import { describe, expect, it } from "vitest";
import { buildMatrix, centeredValue, inclusionThreshold } from "../src/math/matrix";
import { chooseGroups, K_SMOOTHING_BUFFER, kmeans, selectK, silhouette } from "../src/math/kmeans";
import { computeMath, MAX_DISPLAY_POINTS, MIN_GROUP_STATS_SIZE, privacySafeMathResult } from "../src/math/pipeline";
import { projectSingleParticipant } from "../src/math/pca";
import { shortList } from "../src/core/privacy";
import { propTest, twoPropTest, Z_90 } from "../src/math/repness";
import { hashSeed, mulberry32 } from "../src/math/rng";
import type { VoteRow, VoteValue } from "../src/math/types";

describe("inclusionThreshold", () => {
  it("是官方的 7 票門檻，陳述不足 7 句時需全投", () => {
    expect(inclusionThreshold(20)).toBe(7);
    expect(inclusionThreshold(7)).toBe(7);
    expect(inclusionThreshold(3)).toBe(3);
    expect(inclusionThreshold(0)).toBe(1);
  });
});

describe("buildMatrix", () => {
  it("平均插補後置中，插補格為 0", () => {
    const votes: VoteRow[] = [
      { pid: "p1", sid: 1, value: 1 },
      { pid: "p1", sid: 2, value: -1 },
      { pid: "p2", sid: 1, value: 1 },
      { pid: "p2", sid: 2, value: 1 },
      { pid: "p3", sid: 1, value: -1 },
    ];
    const m = buildMatrix(votes, [1, 2], 1);
    expect(m.pids).toHaveLength(3);
    expect(m.colMeans[0]).toBeCloseTo(1 / 3);
    expect(m.colMeans[1]).toBeCloseTo(0);
    const p3 = m.pids.indexOf("p3");
    expect(m.voteCounts[p3]).toBe(1);
    expect(m.rowPtr[p3 + 1]! - m.rowPtr[p3]!).toBe(1);
    expect(centeredValue(m, p3, 1)).toBe(0); // p3 沒投 s2 → 插補置中後為 0
    expect(centeredValue(m, p3, 0)).toBeCloseTo(-1 - 1 / 3);
  });

  it("重複投票依最後一票覆蓋，且欄索引升冪排列", () => {
    const votes: VoteRow[] = [
      { pid: "p1", sid: 20, value: 1 },
      { pid: "p1", sid: 10, value: -1 },
      { pid: "p1", sid: 20, value: 0 },
    ];
    const m = buildMatrix(votes, [10, 20], 2);
    expect(m.pids).toEqual(["p1"]);
    expect(m.voteCounts[0]).toBe(2);
    expect(Array.from(m.colIdx)).toEqual([0, 1]);
    expect(Array.from(m.vals)).toEqual([-1, 0]);
    expect(m.colMeans[0]).toBeCloseTo(-1);
    expect(m.colMeans[1]).toBeCloseTo(0);
  });

  it("投票數不足門檻的參與者不納入", () => {
    const votes: VoteRow[] = [
      { pid: "p1", sid: 1, value: 1 },
      { pid: "p2", sid: 1, value: 1 },
      { pid: "p2", sid: 2, value: 1 },
    ];
    const m = buildMatrix(votes, [1, 2], 2);
    expect(m.pids).toEqual(["p2"]);
  });
});

describe("統計檢定", () => {
  it("propTest：全體同意時顯著為正、五五波時為零", () => {
    expect(propTest(10, 10)).toBeGreaterThan(Z_90);
    expect(propTest(5, 10)).toBeCloseTo(2 * Math.sqrt(10) * (6 / 12 - 0.5));
    expect(propTest(0, 10)).toBeLessThan(-Z_90);
  });

  it("twoPropTest：群內外一致時為零、群內壓倒性偏高時顯著", () => {
    expect(Math.abs(twoPropTest(5, 10, 5, 10))).toBeLessThan(1e-9);
    expect(twoPropTest(19, 20, 2, 20)).toBeGreaterThan(Z_90);
    expect(twoPropTest(2, 20, 19, 20)).toBeLessThan(-Z_90);
  });
});

describe("kmeans 與 silhouette", () => {
  it("清楚分開的兩坨點：k-means 完整分開、silhouette 高", () => {
    const rng = mulberry32(42);
    const points = [
      ...Array.from({ length: 10 }, (_, i) => ({ x: 0 + i * 0.01, y: 0 })),
      ...Array.from({ length: 10 }, (_, i) => ({ x: 10 + i * 0.01, y: 10 })),
    ];
    const result = kmeans(points, points.map(() => 1), 2, rng);
    const groupOfFirst = result.assignments[0];
    expect(result.assignments.slice(0, 10).every((a) => a === groupOfFirst)).toBe(true);
    expect(result.assignments.slice(10).every((a) => a !== groupOfFirst)).toBe(true);
    expect(silhouette(points, result.assignments, 2)).toBeGreaterThan(0.8);
  });

  it("chooseGroups 在兩坨點時選 k=2", () => {
    const rng = mulberry32(7);
    const points = [
      ...Array.from({ length: 12 }, (_, i) => ({ x: rngJitter(i), y: rngJitter(i + 99) })),
      ...Array.from({ length: 12 }, (_, i) => ({ x: 8 + rngJitter(i + 7), y: 8 + rngJitter(i + 3) })),
    ];
    const result = chooseGroups(points, rng);
    expect(result.k).toBe(2);
  });

  it("selectK：k-smoothing 在差距未超過 buffer 時保留前一次的 k", () => {
    const scores = [
      { k: 2, sil: 0.4 },
      { k: 3, sil: 0.41 },
      { k: 4, sil: 0.3 },
    ];
    expect(selectK(scores, null)).toBe(3); // 無歷史：取最高
    expect(selectK(scores, 2)).toBe(2); // 差 0.01 ≤ buffer：保留
    expect(selectK([{ k: 2, sil: 0.3 }, { k: 3, sil: 0.3 + K_SMOOTHING_BUFFER + 0.01 }], 2)).toBe(3); // 超過 buffer：換
    expect(selectK(scores, 5)).toBe(3); // 歷史 k 不在候選中：取最高
  });

  it("點太少時不分群", () => {
    const rng = mulberry32(1);
    const result = chooseGroups([{ x: 0, y: 0 }, { x: 1, y: 1 }], rng);
    expect(result.k).toBe(1);
  });
});

function rngJitter(seed: number): number {
  return mulberry32(seed)() * 0.5;
}

describe("computeMath 整條管線", () => {
  it("兩派對立＋一句全體同意：分成兩群、代表性與共識正確", () => {
    // 陣營 X（20 人）：同意 s1..s4、不同意 s5..s8
    // 陣營 Y（20 人）：相反
    // s9：兩派都同意（共識句）
    const votes: VoteRow[] = [];
    const vote = (pid: string, sid: number, value: VoteValue) => votes.push({ pid, sid, value });
    for (let i = 0; i < 20; i++) {
      const x = `x${i}`;
      const y = `y${i}`;
      for (let s = 1; s <= 4; s++) {
        vote(x, s, 1);
        vote(y, s, -1);
      }
      for (let s = 5; s <= 8; s++) {
        vote(x, s, -1);
        vote(y, s, 1);
      }
      vote(x, 9, 1);
      vote(y, 9, 1);
    }
    const { publicResult, pidPoints } = computeMath({
      conversationId: "testconv123",
      votes,
      statementIds: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      computedAt: 1000,
    });

    expect(publicResult.nParticipantsTotal).toBe(40);
    expect(publicResult.nParticipantsClustered).toBe(40);
    expect(publicResult.k).toBe(2);
    expect(publicResult.groups.map((g) => g.size)).toEqual([20, 20]);

    // 兩陣營各自被分到同一群
    const groupOfX = pidPoints["x0"]!.group;
    const groupOfY = pidPoints["y0"]!.group;
    expect(groupOfX).not.toBe(groupOfY);
    for (let i = 0; i < 20; i++) {
      expect(pidPoints[`x${i}`]!.group).toBe(groupOfX);
      expect(pidPoints[`y${i}`]!.group).toBe(groupOfY);
    }

    // 代表性陳述：X 群的代表句應是 s1..s8 其中之一，且方向正確
    const gx = publicResult.groups.find((g) => g.id === groupOfX)!;
    expect(gx.representative.length).toBeGreaterThan(0);
    for (const r of gx.representative) {
      expect(r.sid).not.toBe(9); // 共識句不該是代表性陳述
      if (r.sid <= 4) expect(r.direction).toBe("agree");
      else expect(r.direction).toBe("disagree");
      expect(r.repness).toBeGreaterThan(1);
    }

    // 群內統計：X 群對 s1 應全投同意 (20 票)，對 s5 應全投不同意 (20 票)
    expect(gx.statementStats).toBeDefined();
    expect(gx.statementStats?.find((s) => s.sid === 1)?.agrees).toBe(20);
    expect(gx.statementStats?.find((s) => s.sid === 5)?.disagrees).toBe(20);

    // 共識：s9 應該是同意方向的第一名
    expect(publicResult.consensus.agree.length).toBeGreaterThan(0);
    expect(publicResult.consensus.agree[0]!.sid).toBe(9);
    // 對立句不該出現在共識清單
    for (const c of publicResult.consensus.agree) expect(c.sid).toBe(9);
  });

  it("G01-F1 consensus coverage floor excludes a statement seen by only 5 of 205 participants", () => {
    // 200 honest participants in two opposed camps on sid 1-19, both agree on sid 20.
    // 5 attackers vote agree on sid 21 (seen by nobody else) plus sid 1-6 filler (7 votes = inclusion threshold).
    const votes: VoteRow[] = [];
    const vote = (pid: string, sid: number, value: VoteValue) => votes.push({ pid, sid, value });
    for (let i = 0; i < 100; i++) {
      for (const sid of Array.from({ length: 19 }, (_, j) => j + 1)) vote(`a${i}`, sid, 1);
      vote(`a${i}`, 20, 1);
      for (const sid of Array.from({ length: 19 }, (_, j) => j + 1)) vote(`b${i}`, sid, -1);
      vote(`b${i}`, 20, 1);
    }
    for (let i = 0; i < 5; i++) {
      vote(`atk${i}`, 21, 1);
      for (let sid = 1; sid <= 6; sid++) vote(`atk${i}`, sid, 1);
    }
    const { publicResult } = computeMath({
      conversationId: "g01-f1-consensus-floor",
      votes,
      statementIds: Array.from({ length: 21 }, (_, j) => j + 1),
      computedAt: 1000,
    });
    expect(publicResult.nParticipantsClustered).toBe(205);
    const agreeSids = publicResult.consensus.agree.map((c) => c.sid);
    expect(agreeSids).not.toContain(21);
    // A statement seen by the full floor and agreed by both camps still appears.
    expect(agreeSids).toContain(20);
  });

  it("同輸入重算結果一致（決定性）", () => {
    const votes: VoteRow[] = [];
    for (let i = 0; i < 10; i++) {
      for (let s = 1; s <= 7; s++) {
        votes.push({ pid: `p${i}`, sid: s, value: ((i + s) % 3 === 0 ? 1 : -1) as VoteValue });
      }
    }
    const input = { conversationId: "abc", votes, statementIds: [1, 2, 3, 4, 5, 6, 7], computedAt: 0 };
    const a = computeMath(input);
    const b = computeMath(input);
    expect(a.publicResult).toEqual(b.publicResult);
  });

  it("沒有投票時回傳空結果不噴錯", () => {
    const { publicResult } = computeMath({
      conversationId: "abc",
      votes: [],
      statementIds: [1, 2],
      computedAt: 0,
    });
    expect(publicResult.nParticipantsTotal).toBe(0);
    expect(publicResult.k).toBe(0);
    expect(publicResult.points).toEqual([]);
    expect(publicResult.pointsTotal).toBe(0);
    expect(publicResult.pointsDownsampled).toBe(false);
    expect(publicResult.pcaModel).toBeUndefined();
  });

  it("includePidPoints=false 跳過 pidPoints 字典，且 pcaModel + projectSingleParticipant 與完整計算一致", () => {
    const votes: VoteRow[] = [];
    for (let i = 0; i < 20; i++) {
      for (let s = 1; s <= 4; s++) {
        votes.push({ pid: `x${i}`, sid: s, value: 1 });
        votes.push({ pid: `y${i}`, sid: s, value: -1 });
      }
      for (let s = 5; s <= 8; s++) {
        votes.push({ pid: `x${i}`, sid: s, value: -1 });
        votes.push({ pid: `y${i}`, sid: s, value: 1 });
      }
      votes.push({ pid: `x${i}`, sid: 9, value: 1 });
      votes.push({ pid: `y${i}`, sid: 9, value: 1 });
    }
    const full = computeMath({
      conversationId: "pca-single",
      votes,
      statementIds: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      computedAt: 1000,
    });
    const lean = computeMath({
      conversationId: "pca-single",
      votes,
      statementIds: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      computedAt: 1000,
      includePidPoints: false,
    });

    expect(lean.pidPoints).toEqual({});
    expect(lean.publicResult).toEqual(full.publicResult);
    expect(full.publicResult.pcaModel).toBeDefined();
    expect(full.publicResult.pointsTotal).toBe(40);
    expect(full.publicResult.pointsDownsampled).toBe(false);

    const model = full.publicResult.pcaModel!;
    const x0Map = new Map<number, VoteValue>();
    const y0Obj: Record<number, VoteValue> = {};
    for (const v of votes) {
      if (v.pid === "x0") x0Map.set(v.sid, v.value);
      if (v.pid === "y0") y0Obj[v.sid] = v.value;
    }

    const px0 = projectSingleParticipant(x0Map, model, full.publicResult.inclusionThreshold);
    const py0 = projectSingleParticipant(y0Obj, model, full.publicResult.inclusionThreshold);
    expect(px0).not.toBeNull();
    expect(py0).not.toBeNull();
    expect(Math.abs(px0!.x - full.pidPoints["x0"]!.x)).toBeLessThan(1e-4);
    expect(Math.abs(px0!.y - full.pidPoints["x0"]!.y)).toBeLessThan(1e-4);
    expect(px0!.group).toBe(full.pidPoints["x0"]!.group);
    expect(Math.abs(py0!.x - full.pidPoints["y0"]!.x)).toBeLessThan(1e-4);
    expect(Math.abs(py0!.y - full.pidPoints["y0"]!.y)).toBeLessThan(1e-4);
    expect(py0!.group).toBe(full.pidPoints["y0"]!.group);

    // 未達門檻時應回傳 null
    expect(projectSingleParticipant({ 1: 1, 2: -1 }, model, 7)).toBeNull();
  });

  it(`超過 ${MAX_DISPLAY_POINTS} 人時保留各群凸包頂點並進行分層抽樣`, () => {
    const sids = [1, 2, 3, 4, 5, 6, 7, 8];
    const votes: VoteRow[] = [];
    const rng = mulberry32(12345);
    for (let i = 0; i < 1800; i++) {
      const pid = `p${i}`;
      const camp = i < 1200 ? 1 : -1;
      for (const sid of sids) {
        const flip = rng() < 0.04 ? -1 : 1;
        const val = ((sid <= 4 ? camp : -camp) * flip) as VoteValue;
        votes.push({ pid, sid, value: val });
      }
    }
    const { publicResult } = computeMath({
      conversationId: "downsample-hull",
      votes,
      statementIds: sids,
      computedAt: 0,
      includePidPoints: false,
    });
    expect(publicResult.pointsTotal).toBe(1800);
    expect(publicResult.pointsDownsampled).toBe(true);
    expect(publicResult.points.length).toBeLessThanOrEqual(MAX_DISPLAY_POINTS);
    expect(publicResult.groups.length).toBe(2);
  });
});

describe("rng", () => {
  it("hashSeed 對相同字串穩定", () => {
    expect(hashSeed("abc")).toBe(hashSeed("abc"));
    expect(hashSeed("abc")).not.toBe(hashSeed("abd"));
  });
});

describe("短名單與同分", () => {
  const all = Array.from({ length: 20 }, (_, i) => i + 1);
  const unanimous = [1, 5, 6, 9, 12, 13, 17, 18];
  const split = all.filter((sid) => !unanimous.includes(sid));
  const votes: VoteRow[] = Array.from({ length: 40 }, (_, i) =>
    all.map((sid): VoteRow => ({ pid: `p${i}`, sid, value: unanimous.includes(sid) || i < 20 ? 1 : -1 })),
  ).flat();
  const run = (statementIds: number[]) =>
    computeMath({ conversationId: "ties", votes, statementIds, computedAt: 0 }).publicResult;
  const everyone = ({ agree, tied }: ReturnType<typeof run>["consensus"]) =>
    [...agree, ...tied!.agree].map((c) => c.sid).sort((a, b) => a - b);

  it("八則同分爭五席：輸入順序怎麼輪替，前五則加同分者都是同一批", () => {
    for (let turn = 0; turn < unanimous.length; turn++) {
      const { consensus } = run([...unanimous.slice(turn), ...unanimous.slice(0, turn), ...split]);
      expect(consensus.agree).toHaveLength(5);
      expect(consensus.tied!.agree).toHaveLength(3);
      expect(everyone(consensus)).toEqual(unanimous);
    }
  });

  it("各群代表性陳述的同分者同樣另列", () => {
    for (const g of run(all).groups) {
      expect(g.representative).toHaveLength(5);
      expect([...g.representative, ...g.representativeTied!].map((r) => r.sid).sort((a, b) => a - b)).toEqual(split);
    }
  });

  it("分數較低者不算同分，連乘順序造成的末位誤差仍算同分", () => {
    const list = (...metrics: number[]) => metrics.map((metric) => ({ metric }));
    expect(shortList(list(5, 4, 3, 2, 1, 1, 0.9), 5).tied).toEqual(list(1));
    expect(shortList(list(1, 1), 5)).toEqual({ shown: list(1, 1), tied: [] });
    expect(0.1 * 0.2 * 0.3).not.toBe(0.3 * 0.2 * 0.1);
    expect(shortList(list(0.1 * 0.2 * 0.3, 0.3 * 0.2 * 0.1), 1).tied).toHaveLength(1);
  });

  it("有小群被抑制時，小群的同分者不外流，共識的同分者仍完整", () => {
    const raw = run(all);
    const secret = raw.groups[0]!.representative;
    const tiny = { id: 2, label: "C", size: 1, center: [0, 0] as [number, number], representative: secret, representativeTied: secret, statementStats: [] };
    const safe = privacySafeMathResult({ ...raw, groups: [...raw.groups, tiny] });
    expect(safe.groups[2]!.representativeTied).toEqual([]);
    expect(everyone(safe.consensus)).toEqual(unanimous);
  });
});

describe("privacySafeMathResult（k-匿名）", () => {
  it(`size < ${MIN_GROUP_STATS_SIZE} 的群移除 statementStats，其餘群與其他欄位原樣保留`, () => {
    // 可報告群的格 seen = k（可公佈）；全體 seen = 2k，餘數 k（= 小群那格 + 未分群者，可推導但 >= k）
    const stat = { sid: 1, agrees: MIN_GROUP_STATS_SIZE, disagrees: 0, passes: 0, seen: MIN_GROUP_STATS_SIZE };
    const total = { sid: 1, agrees: MIN_GROUP_STATS_SIZE * 2, disagrees: 0, passes: 0, seen: MIN_GROUP_STATS_SIZE * 2 };
    const result: any = {
      computedAt: 1,
      k: 2,
      nParticipantsClustered: 4,
      nParticipantsTotal: 4,
      nVotes: 4,
      points: [],
      statementStats: [total],
      consensus: { agree: [], disagree: [] },
      groups: [
        { id: 0, label: "A", size: MIN_GROUP_STATS_SIZE, center: [0, 0], representative: [], statementStats: [stat] },
        { id: 1, label: "B", size: 1, center: [0, 0], representative: [], statementStats: [stat] },
      ],
    };
    result.groups[1].representative = [{ sid: 1, direction: "agree", prob: 0.67, probTest: 0.5, repness: 2, repnessTest: 0.5, metric: 1, nSuccess: 1, nSeen: 1 }];
    const redacted = privacySafeMathResult(result);
    expect(redacted.groups[0]!.statementStats).toEqual([stat]);
    expect(redacted.groups[0]!.statsRedacted).toBeUndefined();
    expect("statementStats" in redacted.groups[1]!).toBe(false);
    // 代表性陳述也一併遮蔽（單人群的代表性方向就是那個人的投票），並標記給前端
    expect(redacted.groups[1]!.representative).toEqual([]);
    expect(redacted.groups[1]!.statsRedacted).toBe(true);
    expect(redacted.groups[1]!.size).toBe(1);
    expect(redacted.statementStats).toEqual([total]);
    // 原物件不被修改
    expect(result.groups[1].statementStats).toEqual([stat]);
  });

  it("privacySafeMathResult 保留 pcaModel、pointsTotal、pointsDownsampled 且 groupCenters 不外洩統計", () => {
    const stat = { sid: 1, agrees: MIN_GROUP_STATS_SIZE, disagrees: 0, passes: 0, seen: MIN_GROUP_STATS_SIZE };
    const total = { sid: 1, agrees: MIN_GROUP_STATS_SIZE * 2, disagrees: 0, passes: 0, seen: MIN_GROUP_STATS_SIZE * 2 };
    const result: any = {
      computedAt: 1,
      k: 2,
      nParticipantsClustered: 4,
      nParticipantsTotal: 4,
      nVotes: 4,
      nStatements: 1,
      inclusionThreshold: 1,
      silhouette: 0.9,
      points: [{ x: 1, y: 0, group: 0 }, { x: -1, y: 0, group: 1 }],
      pointsTotal: 4,
      pointsDownsampled: false,
      pcaModel: {
        sids: [1],
        colMeans: [0.5],
        comp1: [1],
        comp2: [0],
        groupCenters: [[1, 0], [-1, 0]],
      },
      statementStats: [total],
      consensus: { agree: [], disagree: [] },
      groups: [
        { id: 0, label: "A", size: MIN_GROUP_STATS_SIZE, center: [1, 0], representative: [], statementStats: [stat] },
        { id: 1, label: "B", size: 1, center: [-1, 0], representative: [], statementStats: [stat] },
      ],
    };
    const safe = privacySafeMathResult(result);
    // pcaModel 保留供本地「你」投影，但 colMeans 不再原樣保留：原值 [0.5] 為含 size 1 小群的入圖平均，
    // 減去可報告群格即可還原小群票數（X03-F3），改由可報告群重算（agrees 3 / seen 3 = 1）
    expect(safe.pcaModel!.sids).toEqual(result.pcaModel.sids);
    expect(safe.pcaModel!.comp1).toEqual(result.pcaModel.comp1);
    expect(safe.pcaModel!.comp2).toEqual(result.pcaModel.comp2);
    expect(safe.pcaModel!.colMeans).toEqual([1]);
    expect(safe.pointsTotal).toBe(4);
    expect(safe.pointsDownsampled).toBe(false);
    expect(safe.groups[1]!.statsRedacted).toBe(true);
    expect("statementStats" in safe.groups[1]!).toBe(false);
    expect(safe.pcaModel!.groupCenters).toEqual(safe.groups.map((g) => g.center));
  });

  it("逐格下限與互補差分：任一群格 seen < k 或餘數落在 1..k-1 即整列抑制；代表性陳述 nSeen < k 移除", () => {
    const k = MIN_GROUP_STATS_SIZE;
    const cell = (sid: number, agrees: number, disagrees: number, passes = 0) => ({ sid, agrees, disagrees, passes, seen: agrees + disagrees + passes });
    const rep = (sid: number, nSeen: number) => ({ sid, direction: "agree" as const, prob: 0.9, probTest: 1, repness: 2, repnessTest: 1, metric: 1, nSuccess: nSeen, nSeen });
    const result: any = {
      computedAt: 1, k: 2, nParticipantsClustered: 12, nParticipantsTotal: 13, nVotes: 0, points: [],
      consensus: { agree: [], disagree: [] },
      // s1：兩群格皆 >= k，餘數 0 → 公佈
      // s2：群 B 的格 seen = 2 (< k) → 整列抑制（A 的格也不公佈，否則 total − A 就是 B 那兩個人）
      // s3：兩群格皆 >= k，但餘數 = 1（一位未分群者）→ 整列抑制
      // s4：兩群格皆 >= k，餘數 = k → 公佈
      statementStats: [cell(1, 8, 4), cell(2, 6, 2), cell(3, 8, 5), cell(4, 9, 6)],
      groups: [
        { id: 0, label: "A", size: 6, center: [0, 0], representative: [rep(1, 6), rep(2, 2)],
          statementStats: [cell(1, 4, 2), cell(2, 5, 1), cell(3, 4, 2), cell(4, 4, 2)] },
        { id: 1, label: "B", size: 6, center: [0, 0], representative: [rep(3, 3)],
          statementStats: [cell(1, 4, 2), cell(2, 1, 1), cell(3, 4, 2), cell(4, 3, 3)] },
      ],
    };
    const safe = privacySafeMathResult(result, k);
    const sidsOf = (g: any) => g.statementStats.map((s: any) => s.sid).sort();
    expect(sidsOf(safe.groups[0])).toEqual([1, 4]);
    expect(sidsOf(safe.groups[1])).toEqual([1, 4]);
    expect(safe.groups[0]!.statsRedacted).toBeUndefined();
    // 全體統計不動（本來就是公開的）
    expect(safe.statementStats).toEqual(result.statementStats);
    // 代表性陳述：nSeen < k 或非 publishableSids（逐格抑制／互補差分）者一併移除
    expect(safe.groups[0]!.representative.map((r) => r.sid)).toEqual([1]);
    expect(safe.groups[1]!.representative.map((r) => r.sid)).toEqual([]);
    // 不變量：每個公佈格 >= k；每個可推導餘數為 0 或 >= k
    for (const s of safe.statementStats) {
      const cells = safe.groups.map((g) => g.statementStats?.find((c) => c.sid === s.sid)).filter(Boolean) as any[];
      for (const c of cells) expect(c.seen).toBeGreaterThanOrEqual(k);
      const residual = s.seen - cells.reduce((a, c) => a + c.seen, 0);
      expect(residual === 0 || residual >= k || cells.length === 0).toBe(true);
    }
  });

  it("differencing attack: suppressed small-group votes not recoverable from bridging/consensus/colMeans; bridging counts always use totals even when nothing suppressed", () => {
    // sid 1 為 publishable：可報告群 A/B 的格子皆公佈，全體餘數 = 小群 seen 2 + 未分群者 2 = 4 (>= k）。
    // 未分群餘數（全體 − 所有群格 = 2）落在 1..k-1：G01-F3 起 consensus prob / probTest 會在
    // 可報告群重算之後再改以全體 totals 計算（條目、metric、minGroupProb 保留），見通道 2。
    // 但 bridging / consensus / colMeans 原皆僅以入圖者（已分群）計算，不含未分群 padding，
    // 攻擊者以它們減去已公佈的可報告格即可完全還原小群（size 2）的確切票數（agrees 2 / disagrees 0）。
    const cellA = { sid: 1, agrees: 4, disagrees: 1, passes: 0, seen: 5 };
    const cellB = { sid: 1, agrees: 3, disagrees: 2, passes: 0, seen: 5 };
    const cellSmall = { sid: 1, agrees: 2, disagrees: 0, passes: 0, seen: 2 }; // 小群機密：agrees 2 / disagrees 0
    const repAgrees = cellA.agrees + cellB.agrees; // 7
    const repDisagrees = cellA.disagrees + cellB.disagrees; // 3
    const repSum = repAgrees - repDisagrees; // 4
    const result: any = {
      computedAt: 1,
      k: 3,
      nParticipantsClustered: 12,
      nParticipantsTotal: 14,
      nVotes: 14,
      nStatements: 1,
      inclusionThreshold: 1,
      silhouette: null,
      points: [],
      // 全體 = 可報告 (7/3/10) + 小群 (2/0/2) + 未分群 padding (1/1/2)
      statementStats: [{ sid: 1, agrees: 10, disagrees: 4, passes: 0, seen: 14 }],
      // 入圖彙總 = 可報告 + 小群：seen 12、agrees 9、disagrees 3、vote sum 6
      bridging: {
        method: "matrix-factorization-1d",
        nParticipants: 12,
        minSeen: 3,
        iterations: 20,
        statements: [{ sid: 1, score: 0.42, polarity: 0.1, seen: 12, agrees: 9, disagrees: 3 }],
      },
      consensus: {
        agree: [
          {
            sid: 1,
            direction: "agree",
            prob: 10 / 14, // (9+1)/(12+2)
            probTest: 1.48,
            metric: (5 / 7) * (4 / 7) * (3 / 4), // 各群 pseudoProb 連乘，含小群的 3/4
            minGroupProb: 4 / 7,
          },
        ],
        disagree: [],
      },
      pcaModel: { sids: [1], colMeans: [0.5], comp1: [1], comp2: [0], groupCenters: [[0, 0], [0, 0], [0, 0]] },
      groups: [
        { id: 0, label: "A", size: 5, center: [0, 0], representative: [], statementStats: [cellA] },
        { id: 1, label: "B", size: 5, center: [0, 0], representative: [], statementStats: [cellB] },
        { id: 2, label: "C", size: 2, center: [0, 0], representative: [], statementStats: [cellSmall] },
      ],
    };
    const safe = privacySafeMathResult(result);
    // 攻擊前提成立：可報告格仍公佈、小群統計已遮蔽
    expect(safe.groups[0]!.statementStats).toEqual([cellA]);
    expect(safe.groups[1]!.statementStats).toEqual([cellB]);
    expect(safe.groups[2]!.statsRedacted).toBe(true);

    // 通道 1 — bridging 保留 score / polarity，counts 改以已公開的全體 totals 呈現：
    // 減去可報告群只得到「小群 + 未分群者」的餘數池 (agrees 3 / disagrees 1)，不是小群確切票數
    expect(safe.bridging).not.toBeNull();
    const b = safe.bridging?.statements.find((s) => s.sid === 1);
    expect(b).toBeDefined();
    expect(b!.agrees).toBe(10);
    expect(b!.disagrees).toBe(4);
    expect(b!.seen).toBe(14);
    expect(b!.score).toBe(0.42);
    expect(b!.polarity).toBe(0.1);
    expect(b!.agrees - repAgrees).not.toBe(2);
    expect(b!.disagrees - repDisagrees).not.toBe(0);

    // 通道 2 — consensus 先以可報告群 (A agrees 4/seen 5、B agrees 3/seen 5) 重算 metric，條目仍在；
    // 再因未分群餘數 = 2 (< k)，prob / probTest 改以全體 totals (agrees 10 / seen 14) 計算（G01-F3）；
    // metric = (5/7)·(4/7)、minGroupProb 維持原規則（依既有設計保留）
    expect(safe.consensus.agree.length).toBeGreaterThan(0);
    const cons = safe.consensus.agree.find((c) => c.sid === 1);
    expect(cons).toBeDefined();
    expect(cons!.prob).toBeCloseTo(11 / 16); // (10+1)/(14+2)，全體 totals 公式
    expect(cons!.probTest).toBeCloseTo(propTest(10, 14));
    expect(cons!.metric).toBeCloseTo((5 / 7) * (4 / 7));
    expect(cons!.minGroupProb).toBeCloseTo(4 / 7);
    // metric 除以已公佈可報告群機率的乘積 = 1，小群機率 (3/4) 不可還原
    const recoveredSmallProb = cons!.metric / ((5 / 7) * (4 / 7));
    expect(recoveredSmallProb).toBeCloseTo(1);
    expect(recoveredSmallProb).not.toBeCloseTo(3 / 4);

    // 通道 3 — colMeans × 入圖 seen 減可報告群 vote sum（前端本地投影仍需 pcaModel，改以可報告者重算）
    const colMean = safe.pcaModel!.colMeans[0]!;
    expect(colMean * 12 - repSum).not.toBeCloseTo(2);
    expect(colMean).toBeCloseTo(repSum / 10);
    expect(safe.pcaModel!.sids).toEqual([1]);
    expect(safe.pcaModel!.comp1).toEqual([1]);
    expect(safe.pcaModel!.comp2).toEqual([0]);
    // 原物件不被修改
    expect(result.pcaModel.colMeans).toEqual([0.5]);
    expect(result.bridging.statements[0].agrees).toBe(9);

    // 無任何群被抑制時，consensus / colMeans 與原結果一致；但 bridging counts 依 G01-F3 新規則
    // 一律改用全體 totals（不再原樣保留入圖彙總），score / polarity 不變
    const noSmall: any = { ...result, nParticipantsClustered: 10, groups: [result.groups[0], result.groups[1]] };
    const safe2 = privacySafeMathResult(noSmall);
    expect(safe2.bridging).toEqual({
      ...noSmall.bridging,
      statements: [{ ...noSmall.bridging.statements[0], seen: 14, agrees: 10, disagrees: 4 }],
    });
    expect(safe2.consensus).toEqual(noSmall.consensus);
    expect(safe2.pcaModel).toEqual(noSmall.pcaModel);
  });

  it("G01-F3: 未分群餘數 1..k-1 不得經 bridging/consensus/diverse 還原；餘數 >= k 時 consensus 保留", () => {
    const buildVotes = (extra: { pid: string; sid: number; value: VoteValue }[]) => {
      const votes: VoteRow[] = [];
      const vote = (pid: string, sid: number, value: VoteValue) => votes.push({ pid, sid, value });
      // 20 名已分群者投滿 10 句：兩陣營在 s1..s8 對立（s1 恰 10 同意 / 10 不同意），s9、s10 全體同意
      for (let i = 0; i < 10; i++) {
        const x = `x${i}`;
        const y = `y${i}`;
        for (let s = 1; s <= 4; s++) {
          vote(x, s, 1);
          vote(y, s, -1);
        }
        for (let s = 5; s <= 8; s++) {
          vote(x, s, -1);
          vote(y, s, 1);
        }
        vote(x, 9, 1);
        vote(y, 9, 1);
        vote(x, 10, 1);
        vote(y, 10, 1);
      }
      for (const e of extra) vote(e.pid, e.sid, e.value);
      return votes;
    };
    const run = (extra: { pid: string; sid: number; value: VoteValue }[]) =>
      computeMath({
        conversationId: "g01f3conv",
        votes: buildVotes(extra),
        statementIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
        computedAt: 1000,
      }).publicResult;
    // 未分群餘數（以原始結果計）：全體 seen − 所有群格 seen 之和（不論群是否可報告）
    const residualOf = (r: any, sid: number) => {
      const total = r.statementStats.find((s: any) => s.sid === sid)!;
      const clusteredSeen = r.groups.reduce(
        (sum: number, g: any) => sum + (g.statementStats?.find((c: any) => c.sid === sid)?.seen ?? 0),
        0,
      );
      return total.seen - clusteredSeen;
    };
    const isResidualSafe = (r: any, sid: number) =>
      residualOf(r, sid) === 0 || residualOf(r, sid) >= MIN_GROUP_STATS_SIZE;

    // 餘數 1：victim 只投 s1、victim2 只投 s9，皆未達納入門檻 7 故未分群
    const raw = run([
      { pid: "victim", sid: 1, value: 1 },
      { pid: "victim2", sid: 9, value: 1 },
    ]);
    expect(raw.nParticipantsClustered).toBe(20);
    expect(residualOf(raw, 1)).toBe(1);
    expect(residualOf(raw, 9)).toBe(1);
    // 攻擊前提：原始 bridging 只彙總已分群者，與全體 totals 相減即餘數票數（s1 餘數 seen 1 / agrees 1）
    const rawBridging1 = raw.bridging!.statements.find((s) => s.sid === 1)!;
    const total1 = raw.statementStats.find((s) => s.sid === 1)!;
    expect(total1.seen - rawBridging1.seen).toBe(1);
    expect(total1.agrees - rawBridging1.agrees).toBe(1);
    expect(raw.consensus.agree.map((c) => c.sid)).toContain(9);

    const safe = privacySafeMathResult(raw);
    // bridging counts 一律改用全體 totals：逐句相減必為 0（score / polarity 保留）
    expect(safe.bridging).not.toBeNull();
    for (const b of safe.bridging!.statements) {
      const total = safe.statementStats.find((s) => s.sid === b.sid)!;
      expect(total.seen - b.seen).toBe(0);
      expect(total.agrees - b.agrees).toBe(0);
      expect(total.disagrees - b.disagrees).toBe(0);
      const rawB = raw.bridging!.statements.find((s) => s.sid === b.sid)!;
      expect(b.score).toBe(rawB.score);
      expect(b.polarity).toBe(rawB.polarity);
    }
    // consensus 條目保留（metric / minGroupProb 依既有設計不變），但餘數不安全的 sid9 之
    // prob / probTest 改以全體 totals 計算：反推 (prob × (seen + 2) − 1) 只能得到已公開的全體
    // agrees，不是已分群者的 20 票；s10 餘數 0，條目與數值皆不動
    expect(safe.consensus.agree.map((c) => c.sid)).toContain(9);
    expect(safe.consensus.agree.map((c) => c.sid)).toContain(10);
    const safe9 = safe.consensus.agree.find((c) => c.sid === 9)!;
    const raw9 = raw.consensus.agree.find((c) => c.sid === 9)!;
    const total9 = raw.statementStats.find((s) => s.sid === 9)!;
    expect(safe9.prob).toBeCloseTo((total9.agrees + 1) / (total9.seen + 2));
    expect(safe9.probTest).toBeCloseTo(propTest(total9.agrees, total9.seen));
    expect(safe9.prob * (total9.seen + 2) - 1).toBeCloseTo(total9.agrees);
    expect(safe9.metric).toBeCloseTo(raw9.metric);
    expect(safe9.minGroupProb).toBeCloseTo(raw9.minGroupProb!);
    const safe10 = safe.consensus.agree.find((c) => c.sid === 10)!;
    const raw10 = raw.consensus.agree.find((c) => c.sid === 10)!;
    expect(safe10.prob).toBe(raw10.prob);
    expect(safe10.probTest).toBe(raw10.probTest);
    // 不變量：每條 consensus 條目——餘數安全者不動，不安全者 prob / probTest 必為全體 totals 公式
    for (const c of [...safe.consensus.agree, ...safe.consensus.disagree]) {
      if (isResidualSafe(raw, c.sid)) continue;
      const total = raw.statementStats.find((s) => s.sid === c.sid)!;
      const succ = c.direction === "agree" ? total.agrees : total.disagrees;
      expect(c.prob).toBeCloseTo((succ + 1) / (total.seen + 2));
      expect(c.probTest).toBeCloseTo(propTest(succ, total.seen));
    }
    // diverse 已於 computeMath 預先排除未分群餘數不安全陳述（G01-F3），並於 privacySafeMathResult 再次把關：
    // sid1（餘數 1）不會出現在 raw 或 safe 中，保留的立場順序／欄位不變且覆蓋人數不少於單則最大支持數
    expect(raw.diverseTensions).not.toBeNull();
    expect(raw.diverseTensions!.stances.map((s) => s.sid)).not.toContain(1);
    expect(safe.diverseTensions).not.toBeNull();
    const safeStances = safe.diverseTensions!.stances;
    expect(safeStances.map((s) => s.sid)).not.toContain(1);
    expect(safeStances.length).toBeGreaterThan(0);
    for (const s of safeStances) {
      expect(isResidualSafe(raw, s.sid)).toBe(true);
      expect(s).toEqual(
        raw.diverseTensions!.stances.find((r) => r.sid === s.sid && r.direction === s.direction),
      );
    }
    const maxSafeSupport = safeStances.reduce((m, s) => Math.max(m, s.supportCount), 0);
    expect(safe.diverseTensions!.coveredCount).toBeGreaterThanOrEqual(maxSafeSupport);
    const expectedCovered = Math.min(
      raw.diverseTensions!.nParticipants,
      Math.max(
        safeStances.reduce((sum, s) => sum + s.newlyCovered, 0),
        maxSafeSupport,
      ),
    );
    expect(safe.diverseTensions!.coveredCount).toBe(expectedCovered);
    expect(safe.diverseTensions!.coverageRatio).toBeCloseTo(
      expectedCovered / raw.diverseTensions!.nParticipants,
    );

    // 餘數 >= k：三名未分群者只投 s9 時，s9 的 consensus 條目保留
    const raw3 = run([
      { pid: "u1", sid: 9, value: 1 },
      { pid: "u2", sid: 9, value: -1 },
      { pid: "u3", sid: 9, value: 1 },
    ]);
    expect(residualOf(raw3, 9)).toBe(MIN_GROUP_STATS_SIZE);
    expect(raw3.consensus.agree.map((c) => c.sid)).toContain(9);
    const safe3 = privacySafeMathResult(raw3);
    expect(safe3.consensus.agree.map((c) => c.sid)).toContain(9);
    // 餘數 >= k：條目不動，prob / probTest 仍為已分群者公式而非 totals 公式
    const raw39 = raw3.consensus.agree.find((c) => c.sid === 9)!;
    const safe39 = safe3.consensus.agree.find((c) => c.sid === 9)!;
    expect(safe39.prob).toBe(raw39.prob);
    expect(safe39.probTest).toBe(raw39.probTest);

    // 手工 MathResult：三則立場中僅 sid1 餘數 1，只移除該則；聚合欄位依保留立場重算
    const stance = (
      sid: number,
      direction: "agree" | "disagree",
      supportCount: number,
      newlyCovered: number,
    ) => ({
      sid,
      direction,
      supportCount,
      supportShare: supportCount / 20,
      newlyCovered,
      seen: 10,
      agrees: direction === "agree" ? supportCount : 10 - supportCount,
      disagrees: direction === "agree" ? 10 - supportCount : supportCount,
      passes: 0,
    });
    const cell = (sid: number, agrees: number, disagrees: number) => ({
      sid,
      agrees,
      disagrees,
      passes: 0,
      seen: agrees + disagrees,
    });
    const manualDiverse = {
      method: "diverse-bjr-bipolar" as const,
      targetK: 3,
      epsilon: 0.15,
      nParticipants: 20,
      minSeen: 4,
      coveredCount: 15,
      coverageRatio: 0.75,
      minPairwiseDistance: 0.42,
      stances: [stance(1, "agree", 6, 5), stance(2, "agree", 6, 7), stance(3, "disagree", 4, 3)],
    };
    const manualResult = (total1Seen: number, total1Agrees: number): any => ({
      computedAt: 1,
      k: 2,
      nParticipantsClustered: 20,
      nParticipantsTotal: 21,
      nVotes: 0,
      points: [],
      consensus: { agree: [], disagree: [] },
      bridging: null,
      // sid1：群格合計 seen 10（餘數隨 total1Seen 而定）；sid2 餘數 0；sid3 餘數 3（>= k）
      statementStats: [
        { sid: 1, agrees: total1Agrees, disagrees: total1Seen - total1Agrees, passes: 0, seen: total1Seen },
        { sid: 2, agrees: 6, disagrees: 4, passes: 0, seen: 10 },
        { sid: 3, agrees: 8, disagrees: 5, passes: 0, seen: 13 },
      ],
      groups: [
        {
          id: 0, label: "A", size: 10, center: [0, 0], representative: [],
          statementStats: [cell(1, 3, 2), cell(2, 3, 2), cell(3, 3, 2)],
        },
        {
          id: 1, label: "B", size: 10, center: [0, 0], representative: [],
          statementStats: [cell(1, 2, 3), cell(2, 3, 2), cell(3, 3, 2)],
        },
      ],
      diverseTensions: manualDiverse,
    });
    const manualSafe = privacySafeMathResult(manualResult(11, 6));
    expect(manualSafe.diverseTensions!.stances).toEqual([
      manualDiverse.stances[1],
      manualDiverse.stances[2],
    ]);
    expect(manualSafe.diverseTensions!.coveredCount).toBe(10); // 7 + 3（保留立場 newlyCovered 之和）
    expect(manualSafe.diverseTensions!.coverageRatio).toBeCloseTo(0.5); // 10 / 20
    expect(manualSafe.diverseTensions!.targetK).toBe(3);
    expect(manualSafe.diverseTensions!.nParticipants).toBe(20);
    expect(manualSafe.diverseTensions!.minPairwiseDistance).toBe(0.42);
    // 全安全（sid1 餘數 0）：無立場被移除，整批原樣回傳（同一物件）
    const allSafeResult = manualResult(10, 5);
    const allSafe = privacySafeMathResult(allSafeResult);
    expect(allSafe.diverseTensions).toEqual(manualDiverse);
    expect(allSafe.diverseTensions).toBe(allSafeResult.diverseTensions);

    // 若早期立場被逐則剔除後，剩餘立場的條件 newlyCovered 之和低於單則 supportCount，
    // coveredCount 至少取 max(supportCount) 以免出現「105 < 204」的矛盾數值。
    const strippedResult = {
      ...manualResult(11, 6),
      nParticipantsClustered: 414,
      diverseTensions: {
        ...manualDiverse,
        nParticipants: 414,
        coveredCount: 367,
        coverageRatio: 0.8865,
        stances: [
          { ...stance(1, "agree", 230, 230), seen: 342 },
          { ...stance(2, "agree", 204, 80), seen: 339 },
          { ...stance(3, "disagree", 143, 15), seen: 338 },
        ],
      },
    };
    const strippedSafe = privacySafeMathResult(strippedResult);
    expect(strippedSafe.diverseTensions!.stances.map((s) => s.sid)).toEqual([2, 3]);
    expect(strippedSafe.diverseTensions!.coveredCount).toBe(204);
    expect(strippedSafe.diverseTensions!.coverageRatio).toBeCloseTo(204 / 414);
  });
});
