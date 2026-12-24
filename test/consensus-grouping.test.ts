import { describe, expect, it } from "vitest";
import { boxesOf, dealAgain, mostGroups, type Strengths } from "../src/core/chance";
import { chooseGroups } from "../src/math/kmeans";
import { computeMath } from "../src/math/pipeline";
import { mulberry32 } from "../src/math/rng";
import type { VoteRow } from "../src/math/types";

describe("consensus grouping", () => {
  it.each([24, 120])("keeps a degenerate coincident cloud of %i voters in one group despite previous factions", (n) => {
    const points = Array.from({ length: n }, (_, i) => ({
      x: (i % 5) * 1e-11,
      y: Math.floor(i / 5) * 1e-11,
    }));

    const result = chooseGroups(points, mulberry32(7), 2);

    expect(result.k).toBe(1);
    expect(result.assignments).toEqual(Array(n).fill(0));
    expect(result.centers).toHaveLength(1);
    expect(result.silhouette).toBeNull();
  });

  it.each([12, 120])("does not turn scattered passes among %i agreeing voters into factions", (n) => {
    const statementIds = Array.from({ length: 10 }, (_, j) => j + 1);
    const votes: VoteRow[] = Array.from({ length: n }, (_, i) =>
      statementIds.map((sid) => ({
        pid: `p${i}`,
        sid,
        value: i % 10 === sid - 1 ? 0 : 1,
      } satisfies VoteRow)),
    ).flat();

    const { publicResult, pidPoints } = computeMath({
      conversationId: "weak-consensus",
      votes,
      statementIds,
      computedAt: 0,
      previousK: 2,
    });

    expect(publicResult.k).toBe(1);
    expect(publicResult.groups.map((g) => [g.label, g.size])).toEqual([["A", n]]);
    expect(Object.values(pidPoints).map((p) => p.group)).toEqual(Array(n).fill(0));
    expect(publicResult.groups[0]?.statementStats).toEqual(publicResult.statementStats);
    expect(publicResult.consensus.agree).toHaveLength(5);
    expect(publicResult.consensus.disagree).toEqual([]);
  });

  it.each([1, 0, -1] as const)("keeps identical ballots (%i) in one populated group", (value) => {
    const votes: VoteRow[] = Array.from({ length: 8 }, (_, i) => ({ pid: `p${i}`, sid: 1, value }));

    const { publicResult } = computeMath({
      conversationId: "identical",
      votes,
      statementIds: [1],
      computedAt: 0,
    });

    expect(publicResult.groups.map((g) => g.size)).toEqual([8]);
    expect(publicResult.points.every((p) => p.group === 0 && Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });

  it("does not invent a faction for a lone outlier", () => {
    const points = [...Array.from({ length: 9 }, () => ({ x: 0, y: 0 })), { x: 10, y: 10 }];

    const result = chooseGroups(points, mulberry32(7), 2);

    expect(result.k).toBe(1);
    expect(result.assignments).toEqual(Array(10).fill(0));
  });

  it("preserves three clearly separated groups", () => {
    const points = [0, 10, 20].flatMap((x) =>
      Array.from({ length: 8 }, (_, i) => ({ x: x + i * 0.001, y: 0 })),
    );

    const result = chooseGroups(points, mulberry32(7));

    expect(result.k).toBe(3);
    expect(result.assignments.slice(0, 8)).toEqual(Array(8).fill(result.assignments[0]));
    expect(new Set([result.assignments[0], result.assignments[8], result.assignments[16]]).size).toBe(3);
  });

  it("preserves two real opposing factions in a noisy 24-statement legislature-style deliberation", () => {
    const statementIds = Array.from({ length: 24 }, (_, j) => j + 1);
    const rng = mulberry32(20260901);
    const votes: VoteRow[] = [];

    // 10 partisan statements + 6 shared consensus statements + 8 mixed/noisy statements
    // Mirrors realistic multi-dimensional deliberations where 2 factions explain ~25% of 24D variance
    const sampleVote = (pAgree: number, pDisagree: number): -1 | 0 | 1 => {
      const r = rng();
      if (r < pAgree) return 1;
      if (r < pAgree + pDisagree) return -1;
      return 0;
    };

    for (let i = 0; i < 120; i++) {
      const camp = i < 60 ? 0 : 1;
      const pid = `leg-${i}`;
      for (const sid of statementIds) {
        let value: -1 | 0 | 1;
        if (sid <= 10) {
          // Partisan axis with individual noise (~82% camp alignment)
          const favor = camp === 0 ? sid % 2 === 1 : sid % 2 === 0;
          value = favor ? sampleVote(0.82, 0.08) : sampleVote(0.08, 0.82);
        } else if (sid <= 16) {
          // Shared cross-faction consensus statements
          value = sampleVote(0.8, 0.08);
        } else {
          // Mixed / idiosyncratic secondary dimensions
          value = sampleVote(0.45, 0.35);
        }
        votes.push({ pid, sid, value });
      }
    }

    const { publicResult } = computeMath({
      conversationId: "legislature-2faction-regression",
      votes,
      statementIds,
      computedAt: 0,
    });

    expect(publicResult.k).toBe(2);
    expect(publicResult.groups).toHaveLength(2);
    expect(publicResult.groups[0]!.size).toBeGreaterThanOrEqual(50);
    expect(publicResult.groups[1]!.size).toBeGreaterThanOrEqual(50);
    expect(publicResult.silhouette).not.toBeNull();
    expect(publicResult.silhouette!).toBeGreaterThan(0.5);
  });

  it("preserves multiple factions when 2D PCA silhouette is moderate (0.38–0.46) with strong opposite-sign disagreement", () => {
    const statementIds = Array.from({ length: 18 }, (_, j) => j + 1);
    const rng = mulberry32(108);
    const sampleVote = (pAgree: number, pDisagree: number): -1 | 0 | 1 => {
      const r = rng();
      if (r < pAgree) return 1;
      if (r < pAgree + pDisagree) return -1;
      return 0;
    };

    const votes: VoteRow[] = [];
    for (let i = 0; i < 45; i++) {
      const camp = i % 3;
      const mod = (((i / 3) | 0) / 14) * 0.36;
      const pid = `mf-${i}`;
      for (const sid of statementIds) {
        let value: -1 | 0 | 1;
        if (sid <= 6) {
          value =
            camp === 0
              ? sampleVote(0.9 - mod, 0.06 + mod * 0.6)
              : camp === 1
                ? sampleVote(0.06 + mod * 0.6, 0.9 - mod)
                : sampleVote(0.45, 0.4);
        } else if (sid <= 12) {
          value =
            camp === 2
              ? sampleVote(0.9 - mod, 0.06 + mod * 0.6)
              : camp === 0
                ? sampleVote(0.28 + mod * 0.35, 0.62 - mod * 0.5)
                : sampleVote(0.1 + mod * 0.45, 0.82 - mod);
        } else {
          value = sampleVote(0.82, 0.08);
        }
        votes.push({ pid, sid, value });
      }
    }

    const { publicResult } = computeMath({
      conversationId: "multi-faction-moderate-sil",
      votes,
      statementIds,
      computedAt: 0,
    });

    // Moderate 2D PCA silhouette (< 0.5, would have collapsed to k=1 under the old 0.5 cutoff)
    expect(publicResult.k).toBeGreaterThanOrEqual(2);
    expect(publicResult.groups.length).toBe(publicResult.k);
    expect(publicResult.silhouette).not.toBeNull();
    expect(publicResult.silhouette!).toBeGreaterThanOrEqual(0.38);
    expect(publicResult.silhouette!).toBeLessThan(0.5);

    // Confirm strong opposite-sign statement disagreement across discovered groups
    const oppositeSignStatements = statementIds.filter((sid) => {
      const means = publicResult.groups.map((g) => {
        const st = g.statementStats!.find((s) => s.sid === sid)!;
        return (st.agrees - st.disagrees) / Math.max(st.seen, 1);
      });
      return Math.min(...means) < -0.2 && Math.max(...means) > 0.2;
    });
    expect(oppositeSignStatements.length).toBeGreaterThanOrEqual(8);
  });

  it.each([
    ["finds the two camps", 0.3, 2],
    ["keeps voters without camps in one group", 0, 1],
  ] as const)("%s in a long poll of which everyone answers a fifth", (_, camp, k) => {
    // 200 statements: even a real split explains well under a tenth of all differences.
    const statementIds = Array.from({ length: 200 }, (_, j) => j + 1);
    const rng = mulberry32(607);
    const leaning = statementIds.map(() => 0.3 + 0.4 * rng());
    const votes: VoteRow[] = [];
    for (let i = 0; i < 600; i++) {
      for (const sid of statementIds) {
        if (rng() > 0.2) continue;
        const side = sid <= 120 ? ((i + sid) % 2 === 0 ? camp : -camp) : 0;
        const agree = 0.9 * (leaning[sid - 1]! + side);
        const draw = rng();
        votes.push({ pid: `p${i}`, sid, value: draw < agree ? 1 : draw < 0.9 ? -1 : 0 });
      }
    }

    const { publicResult, pidPoints } = computeMath({ conversationId: "long-poll", votes, statementIds, computedAt: 0 });

    expect(publicResult.k).toBe(k);
    if (k === 2) {
      const together = Array.from({ length: 600 }, (_, i) => pidPoints[`p${i}`]!.group === pidPoints[`p${i % 2}`]!.group);
      expect(together.filter(Boolean).length).toBeGreaterThan(570);
    }
  });

  // Ten polls each. Luck may match a real split, or miss a random one, about once in a hundred polls.
  it.each([
    [24, 12, 1],
    [40, 60, 0.3],
    [80, 20, 1],
  ])("tells camps from luck among %i people and %i statements, of which each answers %f", (people, statements, share) => {
    const statementIds = Array.from({ length: statements }, (_, j) => j + 1);
    const split = (camp: number, seed: number) => {
      const rng = mulberry32(seed);
      const votes: VoteRow[] = [];
      for (let i = 0; i < people; i++) {
        for (const sid of statementIds) {
          if (rng() >= share) continue;
          votes.push({ pid: `p${i}`, sid, value: rng() < 0.5 + ((i + sid) % 2 === 0 ? camp : -camp) ? 1 : -1 });
        }
      }
      return computeMath({ conversationId: `poll-${seed}`, votes, statementIds, computedAt: 0 }).publicResult.k > 1;
    };
    const seeds = Array.from({ length: 10 }, (_, i) => i);

    expect(seeds.filter((seed) => split(0, seed)).length).toBeLessThanOrEqual(1);
    expect(seeds.filter((seed) => split(0.35, seed)).length).toBeGreaterThanOrEqual(9);
  });

  it("deals the votes on every statement again without changing its counts", () => {
    const columns = Array.from({ length: 300 }, (_, i) => (i * 7) % 5);
    const votes = columns.map((column, i) => (i % (column + 2) === 0 ? 1 : i % 3 === 0 ? 0 : -1));
    const boxes = boxesOf(columns, votes, 6);

    const dealt = dealAgain(columns, boxes, mulberry32(1));

    expect([...dealt]).not.toEqual(votes);
    expect(boxesOf(columns, dealt, 6)).toEqual(boxes);
  });

  it.each([
    [0, 0, 5, 99],
    [1, 0, 1, 1],
    [9, 3, 5, 99],
    [10, 3, 1, 10],
  ])("after %i matches and with %i groups on the map, allows %i after %i deals", (matches, shown, most, deals) => {
    let seen = 0;
    const deal = (): Strengths => (seen++ < matches ? [2, 1] : [1, 0]);

    expect(mostGroups([2, 1], deal, shown)).toBe(most);
    expect(seen).toBe(deals);
  });

  it("preserves k >= 2 across n > 100, 500, and 2,000 participants even when a 2D k=2 outlier split fails the full-space variance guard", () => {
    const statementIds = Array.from({ length: 24 }, (_, j) => j + 1);
    const makeDataset = (nParticipants: number, seed: number, duplicateProfiles = false): VoteRow[] => {
      const rng = mulberry32(seed);
      const sampleVote = (pAgree: number, pDisagree: number): -1 | 0 | 1 => {
        const r = rng();
        if (r < pAgree) return 1;
        if (r < pAgree + pDisagree) return -1;
        return 0;
      };
      // 3 real camps + 1 smaller distinct fringe camp + 8 shared consensus statements
      // At n=101..120, k=2 in 2D PCA can peel off the fringe tail (ratio < 0.10), while k=3..4 explains 18-30% variance.
      const baseCount = duplicateProfiles ? 40 : nParticipants;
      const profiles: Array<Array<-1 | 0 | 1>> = [];
      for (let i = 0; i < baseCount; i++) {
        const camp = i % 10 === 0 ? 3 : i % 3;
        const row: Array<-1 | 0 | 1> = [];
        for (const sid of statementIds) {
          if (sid <= 6) {
            row.push(
              camp === 0
                ? sampleVote(0.88, 0.06)
                : camp === 1
                  ? sampleVote(0.08, 0.86)
                  : camp === 2
                    ? sampleVote(0.45, 0.4)
                    : sampleVote(0.15, 0.15),
            );
          } else if (sid <= 12) {
            row.push(
              camp === 2
                ? sampleVote(0.88, 0.06)
                : camp === 0
                  ? sampleVote(0.2, 0.72)
                  : camp === 1
                    ? sampleVote(0.15, 0.75)
                    : sampleVote(0.85, 0.08),
            );
          } else if (sid <= 16) {
            row.push(camp === 3 ? sampleVote(0.05, 0.9) : sampleVote(0.75, 0.15));
          } else {
            // Shared consensus statements
            row.push(sampleVote(0.82, 0.08));
          }
        }
        profiles.push(row);
      }

      const votes: VoteRow[] = [];
      for (let i = 0; i < nParticipants; i++) {
        const prof = profiles[i % baseCount]!;
        const pid = `webinar-${nParticipants}-${i}`;
        for (let j = 0; j < statementIds.length; j++) {
          votes.push({ pid, sid: statementIds[j]!, value: prof[j]! });
        }
      }
      return votes;
    };

    for (const [n, duplicateProfiles] of [
      [101, false],
      [120, false],
      [200, true],
      [500, false],
      [2000, false],
    ] as const) {
      const votes = makeDataset(n, 20261209 + n, duplicateProfiles);
      const t0 = performance.now();
      const { publicResult } = computeMath({
        conversationId: `webinar-transition-${n}`,
        votes,
        statementIds,
        computedAt: 1000,
        includePidPoints: false,
      });
      const elapsedMs = performance.now() - t0;

      expect(publicResult.nParticipantsClustered).toBe(n);
      expect(publicResult.k).toBeGreaterThanOrEqual(2);
      expect(publicResult.groups).toHaveLength(publicResult.k);
      expect(publicResult.groups.every((g) => g.size >= 2)).toBe(true);
      expect(publicResult.pcaModel).toBeDefined();
      expect(publicResult.pcaModel!.groupCenters).toHaveLength(publicResult.k);
      expect(publicResult.bridging).not.toBeNull();
      expect(publicResult.bridging!.statements.length).toBeGreaterThan(0);
      expect(publicResult.pointsDownsampled).toBe(n > 1500);
      expect(elapsedMs).toBeLessThan(2000);
    }
  });
});
