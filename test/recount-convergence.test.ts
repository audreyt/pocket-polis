import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class MockDurableObject {
    ctx: any;
    env: any;
    constructor(ctx: any, env: any) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

import { Conversation } from "../src/conversation";
import { VoteShard, shardIndexForPid, voteShardName, type ShardStatementTotal } from "../src/vote-shard";
import { acceptShardSummary, flushEffect, nextWriteVersion } from "../src/core/recount";

class MemorySqlite {
  readonly db = new DatabaseSync(":memory:");
  exec(query: string, ...params: unknown[]) {
    const stmt = this.db.prepare(query);
    const bindParams = params.map((p) => (p === undefined ? null : p));
    const trimmed = query.trim().toUpperCase();
    const returnsRows =
      trimmed.startsWith("SELECT") || trimmed.startsWith("WITH") || /\bRETURNING\b/i.test(query);
    if (!returnsRows) {
      stmt.run(...(bindParams as any[]));
      return { toArray: () => [], one: () => ({}) };
    }
    const rows = stmt.all(...(bindParams as any[])).map((r) => ({ ...r }));
    return {
      toArray: () => rows,
      one: () => {
        if (rows.length === 0) throw new Error(`Expected one row for query: ${query}`);
        return rows[0]!;
      },
    };
  }
}

function makeReleaseHarness() {
  const convDb = new MemorySqlite();
  const shardDb = new MemorySqlite();
  const makeCtx = (db: MemorySqlite, setAlarm: (at: number) => Promise<void>) => ({
    storage: {
      sql: db,
      getAlarm: async () => null,
      setAlarm,
      transactionSync: <T>(fn: () => T): T => {
        db.db.exec("BEGIN");
        try {
          const result = fn();
          db.db.exec("COMMIT");
          return result;
        } catch (error) {
          db.db.exec("ROLLBACK");
          throw error;
        }
      },
    },
  }) as DurableObjectState;
  const setMathAlarm = vi.fn(async (_at: number) => {});
  const conv = new Conversation(makeCtx(convDb, setMathAlarm), {} as Env);
  let sync: Conversation["syncShardSummary"] = (...args) => conv.syncShardSummary(...args);
  const makeShard = () =>
    new VoteShard(makeCtx(shardDb, async () => {}), {
      CONVERSATION: { getByName: () => ({ syncShardSummary: sync }) },
    } as Env);
  const now = 1_700_000_000_000;
  const cid = "release-recount";
  return {
    conv, convDb, shardDb, makeShard, setMathAlarm,
    setSink: (sink: typeof sync) => { sync = sink; },
    init: () => conv.initConversation(cid, {
      title: "Release recount", description: "", status: "open",
      allowSubmissions: false, autoApprove: true, openData: false,
    }, ["S1"], "synthetic-hash", now),
    cast: (shard: VoteShard, value: -1 | 0 | 1) =>
      shard.castVote({ conversationId: cid, shardId: 0, pid: "p1", sid: 1, value, now, skipNext: true }),
    tally: () => convDb.exec(`SELECT agrees, disagrees, passes FROM statements WHERE sid = 1`).one(),
    counts: async () => (await conv.publicInfo())?.counts,
  };
}

describe("Recount release compatibility", () => {
  it.each([null, "0"])("publishes a dirty pre-version shard with persisted version %s", async (stored) => {
    const h = makeReleaseHarness();
    await h.init();
    const shard = h.makeShard();
    await h.cast(shard, 1);
    if (stored === null) h.shardDb.exec(`DELETE FROM meta WHERE key = 'writeVersion'`);
    else h.shardDb.exec(`UPDATE meta SET value = ? WHERE key = 'writeVersion'`, stored);

    const restarted = h.makeShard();
    expect(await restarted.flushToCoordinator()).toBe(true);

    expect(await h.counts()).toEqual({ participants: 1, votes: 1, statements: 1 });
    expect((await restarted.getShardStats()).dirty).toBe(false);
  });

  it("accepts a legacy coordinator's success receipt when it ignores the fifth argument", async () => {
    const h = makeReleaseHarness();
    await h.init();
    h.setSink(async (id, totals, count, now) => {
      await h.conv.syncShardSummary(id, totals, count, now);
      return { ok: true };
    });
    const shard = h.makeShard();
    await h.cast(shard, -1);

    await shard.flushToCoordinator();

    expect(h.tally()).toEqual({ agrees: 0, disagrees: 1, passes: 0 });
    expect((await shard.getShardStats()).dirty).toBe(false);
  });

  it("rejects a divergent legacy push after cutover without letting a fulfillment-only sender clear dirty", async () => {
    const h = makeReleaseHarness();
    await h.init();
    const shard = h.makeShard();
    await h.cast(shard, 1);
    await shard.flushToCoordinator();

    // Rollback fixture: legacy ballot write leaves the new counter untouched.
    h.shardDb.exec(`UPDATE votes SET value = -1 WHERE pid = 'p1' AND sid = 1`);
    h.shardDb.exec(`UPDATE meta SET value = '1' WHERE key = 'dirty'`);
    const { totals, participantCount } = shard.collectSummary();
    const legacyFlush = async () => {
      await h.conv.syncShardSummary(0, totals, participantCount, 1_700_000_001_000);
      h.shardDb.exec(`UPDATE meta SET value = '0' WHERE key = 'dirty'`);
    };

    await expect(legacyFlush()).rejects.toThrow(/unversioned/i);
    expect((await shard.getShardStats()).dirty).toBe(true);
    expect(h.tally()).toEqual({ agrees: 1, disagrees: 0, passes: 0 });
  });

  it.each([null, "0", "2"])("does not acknowledge a divergent snapshot after restart with version %s", async (stored) => {
    const h = makeReleaseHarness();
    await h.init();
    const shard = h.makeShard();
    await h.cast(shard, -1);
    await h.cast(shard, 1);
    await shard.flushToCoordinator(); // accept v2
    h.shardDb.exec(`UPDATE votes SET value = -1 WHERE pid = 'p1' AND sid = 1`);
    h.shardDb.exec(`UPDATE meta SET value = '1' WHERE key = 'dirty'`);
    if (stored === null) h.shardDb.exec(`DELETE FROM meta WHERE key = 'writeVersion'`);
    else h.shardDb.exec(`UPDATE meta SET value = ? WHERE key = 'writeVersion'`, stored);

    const restarted = h.makeShard();
    await expect(restarted.flushToCoordinator()).rejects.toThrow(/not acknowledged|conflict/i);

    expect((await restarted.getShardStats()).dirty).toBe(true);
    expect(h.tally()).toEqual({ agrees: 1, disagrees: 0, passes: 0 });
  });

  it("keeps the snapshot pending while a replacement coordinator is uninitialized", async () => {
    const h = makeReleaseHarness();
    const shard = h.makeShard();
    await h.cast(shard, 1);

    await expect(shard.flushToCoordinator()).rejects.toThrow(/not initialized/i);
    expect((await shard.getShardStats()).dirty).toBe(true);
    expect(await h.counts()).toBeUndefined();

    await h.init();
    expect(await shard.flushToCoordinator()).toBe(true);
    expect(await h.counts()).toEqual({ participants: 1, votes: 1, statements: 1 });
  });

  it("publishes a repaired participant row without requiring a different ballot", async () => {
    const h = makeReleaseHarness();
    await h.init();
    const shard = h.makeShard();
    await h.cast(shard, 1);
    // Partial legacy data: the stored ballot survives but its participant row does not.
    h.shardDb.exec(`DELETE FROM participants WHERE pid = 'p1'`);
    h.shardDb.exec(`UPDATE meta SET value = '0' WHERE key = 'participantCount'`);
    await shard.flushToCoordinator();
    expect(await h.counts()).toEqual({ participants: 0, votes: 1, statements: 1 });

    const restarted = h.makeShard();
    expect(await h.cast(restarted, 1)).toMatchObject({ ok: true });
    expect(await restarted.flushToCoordinator()).toBe(true);

    expect(await h.counts()).toEqual({ participants: 1, votes: 1, statements: 1 });
  });

  it("schedules recompute when an identical retry follows a committed summary and failed alarm", async () => {
    const h = makeReleaseHarness();
    await h.init();
    const shard = h.makeShard();
    await h.cast(shard, 1);
    h.setMathAlarm.mockRejectedValueOnce(new Error("math alarm unavailable"));
    await expect(shard.flushToCoordinator()).rejects.toThrow("math alarm unavailable");
    expect(h.tally()).toEqual({ agrees: 1, disagrees: 0, passes: 0 });

    expect(await shard.flushToCoordinator()).toBe(true);

    expect(h.setMathAlarm).toHaveBeenCalledTimes(2);
    expect((await shard.getShardStats()).dirty).toBe(false);
  });
});

describe("Track B: Recount convergence (core/recount + VoteShard/Conversation)", () => {
  it("enforces core/recount monotonic version, dirty-clear, and stale-rejection decisions", () => {
    expect(nextWriteVersion(0, false)).toBe(0);
    expect(nextWriteVersion(0, true)).toBe(1);
    expect(nextWriteVersion(41, true)).toBe(42);
    const last = 2 ** 48 - 1;
    expect(nextWriteVersion(last - 1, true)).toBe(last);
    expect(() => nextWriteVersion(last, true)).toThrow(RangeError);
    expect(acceptShardSummary(last, last + 1)).toBe("Stale");
    expect(flushEffect(last + 1, last)).toBe("KeepDirty");
    expect(flushEffect(5, 5)).toBe("ClearDirty");
    expect(flushEffect(6, 5)).toBe("KeepDirty");
    expect(acceptShardSummary(2, 3)).toBe("Apply");
    expect(acceptShardSummary(2, 2)).toBe("Duplicate");
    expect(acceptShardSummary(2, 1)).toBe("Stale");
  });

  it("rejects out-of-order stale shard summaries and preserves recount across shard/coord restarts", async () => {
    const convDb = new MemorySqlite();
    const shardDb = new MemorySqlite();
    const held: Array<{
      shardId: number;
      totals: ShardStatementTotal[];
      participantCount: number;
      now: number;
      version?: number;
      resolve: (v: unknown) => void;
    }> = [];

    let convInst: Conversation | null = null;
    let shardInst: VoteShard | null = null;

    const makeCtx = (db: MemorySqlite) => ({
      storage: {
        sql: db,
        transactionSync: <T>(fn: () => T): T => {
          db.db.exec("BEGIN");
          try {
            const out = fn();
            db.db.exec("COMMIT");
            return out;
          } catch (e) {
            db.db.exec("ROLLBACK");
            throw e;
          }
        },
        getAlarm: async () => null,
        setAlarm: async () => {},
        deleteAlarm: async () => {},
      },
    });

    const getConv = () => {
      if (!convInst) convInst = new Conversation(makeCtx(convDb) as any, env);
      return convInst;
    };
    const getShard = () => {
      if (!shardInst) shardInst = new VoteShard(makeCtx(shardDb) as any, env);
      return shardInst;
    };

    const env: any = {
      VOTE_SHARD_COUNT: "4",
      CONVERSATION: {
        getByName: () => ({
          syncShardSummary: (
            shardId: number,
            totals: ShardStatementTotal[],
            participantCount: number,
            now: number,
            version?: number,
          ) =>
            new Promise((resolve) => {
              held.push({ shardId, totals: totals.map((t) => ({ ...t })), participantCount, now, version, resolve });
            }),
        }),
      },
      VOTE_SHARD: { getByName: () => getShard() },
    };

    const cid = "recount-conv";
    await getConv().initConversation(
      cid,
      {
        title: "Recount",
        description: "Test",
        status: "open",
        allowSubmissions: false,
        autoApprove: true,
        openData: true,
      },
      ["S1", "S2"],
      "hash",
      1_700_000_000_000,
    );

    const pid = "voter-1";
    const shardId = shardIndexForPid(pid, 4);

    // Write v1 (Agree) -> start flush f1 (held in flight)
    await getShard().castVote({ conversationId: cid, shardId, pid, sid: 1, value: 1, now: 1000, skipNext: true });
    const f1 = getShard().flushToCoordinator();

    // Write v2 (revote to Disagree) -> start flush f2
    await getShard().castVote({ conversationId: cid, shardId, pid, sid: 1, value: -1, now: 1010, skipNext: true });
    const f2 = getShard().flushToCoordinator();
    expect(held).toHaveLength(2);
    expect(held[0]!.version).toBe(1);
    expect(held[1]!.version).toBe(2);

    // Deliver v2 FIRST, then stale v1 SECOND!
    const m2 = held[1]!;
    const r2 = await getConv().syncShardSummary(m2.shardId, m2.totals, m2.participantCount, m2.now, m2.version);
    m2.resolve(r2);
    await f2;
    expect(r2.decision).toBe("Apply");

    const m1 = held[0]!;
    const r1 = await getConv().syncShardSummary(m1.shardId, m1.totals, m1.participantCount, m1.now, m1.version);
    m1.resolve(r1);
    await f1;
    expect(r1.decision).toBe("Stale");
    expect(r1.applied).toBe(false);

    // Duplicate delivery of v2 is idempotent no-op
    const rDup = await getConv().syncShardSummary(m2.shardId, m2.totals, m2.participantCount, m2.now, m2.version);
    expect(rDup.decision).toBe("Duplicate");
    expect(rDup.applied).toBe(false);

    // Crash both DO instances (SQLite persists!)
    shardInst = null;
    convInst = null;

    // Post-restart revote advances durable writeVersion 2 -> 3 (never resets to 1!)
    await getShard().castVote({ conversationId: cid, shardId, pid, sid: 1, value: 0, now: 1020, skipNext: true });
    const f3 = getShard().flushToCoordinator();
    const m3 = held[2]!;
    expect(m3.version).toBe(3);
    const r3 = await getConv().syncShardSummary(m3.shardId, m3.totals, m3.participantCount, m3.now, m3.version);
    m3.resolve(r3);
    await f3;
    expect(r3.decision).toBe("Apply");

    // Independent recount of shard SQLite matches Conversation statements table!
    const row = convDb.exec(`SELECT agrees, disagrees, passes FROM statements WHERE sid = 1`).one() as any;
    expect({ agrees: Number(row.agrees), disagrees: Number(row.disagrees), passes: Number(row.passes) }).toEqual({
      agrees: 0,
      disagrees: 0,
      passes: 1,
    });
    expect(voteShardName(cid, shardId)).toBe(`shard:${cid}:${shardId}`);
  });

  it("preserves legacy unversioned caller compatibility while preventing missing/invalid summaryVersion from overriding versioned state", async () => {
    const convDb = new MemorySqlite();
    const conv = new Conversation(
      {
        storage: {
          sql: convDb,
          transactionSync: <T>(fn: () => T): T => {
            convDb.db.exec("BEGIN");
            try {
              const out = fn();
              convDb.db.exec("COMMIT");
              return out;
            } catch (e) {
              convDb.db.exec("ROLLBACK");
              throw e;
            }
          },
          getAlarm: async () => null,
          setAlarm: async () => {},
          deleteAlarm: async () => {},
        },
      } as any,
      { VOTE_SHARD_COUNT: "4" } as any,
    );

    await conv.initConversation(
      "legacy-compat",
      {
        title: "Legacy Compat",
        description: "Test",
        status: "open",
        allowSubmissions: false,
        autoApprove: true,
        openData: true,
      },
      ["S1", "S2"],
      "hash",
      1_700_000_000_000,
    );

    // Legacy caller without summaryVersion succeeds on unversioned shard 0
    const rLeg1 = await conv.syncShardSummary(0, [{ sid: 1, agrees: 2, disagrees: 0, passes: 0 }], 2, 1000);
    expect(rLeg1).toEqual({ ok: true, applied: true, decision: "Apply" });
    const rLeg2 = await conv.syncShardSummary(0, [{ sid: 1, agrees: 3, disagrees: 1, passes: 0 }], 4, 1001);
    expect(rLeg2).toEqual({ ok: true, applied: true, decision: "Apply" });

    // Invalid summaryVersion is rejected even on fresh shard 1
    for (const bad of [0, -1, 2 ** 48, Number.NaN, 1.5, Number.POSITIVE_INFINITY, "2" as any, null as any]) {
      const rBad = await conv.syncShardSummary(1, [{ sid: 2, agrees: 9, disagrees: 0, passes: 0 }], 9, 1002, bad);
      expect(rBad.applied).toBe(false);
    }
    const row2 = convDb.exec(`SELECT agrees, disagrees, passes FROM statements WHERE sid = 2`).one() as any;
    expect({ agrees: Number(row2.agrees), disagrees: Number(row2.disagrees), passes: Number(row2.passes) }).toEqual({
      agrees: 0,
      disagrees: 0,
      passes: 0,
    });

    // Versioned update (v2) upgrades shard 0
    const rVer = await conv.syncShardSummary(0, [{ sid: 1, agrees: 5, disagrees: 0, passes: 0 }], 5, 1003, 2);
    expect(rVer).toEqual({ ok: true, applied: true, decision: "Apply" });

    // Legacy missing summaryVersion (undefined) cannot override versioned shard 0
    await expect(
      conv.syncShardSummary(0, [{ sid: 1, agrees: 1, disagrees: 99, passes: 0 }], 1, 1004),
    ).rejects.toThrow(/unversioned/i);

    // Invalid summaryVersion cannot override versioned shard 0
    for (const bad of [0, -5, Number.NaN, 3.5, Number.POSITIVE_INFINITY, "9" as any, null as any]) {
      const rBadVer = await conv.syncShardSummary(0, [{ sid: 1, agrees: 0, disagrees: 77, passes: 0 }], 1, 1005, bad);
      expect(rBadVer.applied).toBe(false);
    }

    const row1 = convDb.exec(`SELECT agrees, disagrees, passes FROM statements WHERE sid = 1`).one() as any;
    expect({ agrees: Number(row1.agrees), disagrees: Number(row1.disagrees), passes: Number(row1.passes) }).toEqual({
      agrees: 5,
      disagrees: 0,
      passes: 0,
    });
  });

  it("fails closed when persisted writeVersion or shardSummaryVersions is corrupt instead of silently resetting", async () => {
    const convDb = new MemorySqlite();
    const shardDb = new MemorySqlite();
    const makeCtx = (db: MemorySqlite) => ({
      storage: {
        sql: db,
        transactionSync: <T>(fn: () => T): T => {
          db.db.exec("BEGIN");
          try {
            const out = fn();
            db.db.exec("COMMIT");
            return out;
          } catch (e) {
            db.db.exec("ROLLBACK");
            throw e;
          }
        },
        getAlarm: async () => null,
        setAlarm: async () => {},
        deleteAlarm: async () => {},
      },
    });
    const conv = new Conversation(makeCtx(convDb) as any, { VOTE_SHARD_COUNT: "4" } as any);
    const shard = new VoteShard(
      makeCtx(shardDb) as any,
      {
        CONVERSATION: {
          getByName: () => conv,
        },
      } as any,
    );

    await conv.initConversation(
      "corrupt-ver",
      {
        title: "Corrupt",
        description: "Test",
        status: "open",
        allowSubmissions: false,
        autoApprove: true,
        openData: true,
      },
      ["S1"],
      "hash",
      1_700_000_000_000,
    );

    await shard.castVote({ conversationId: "corrupt-ver", shardId: 0, pid: "p1", sid: 1, value: 1, now: 1000, skipNext: true });

    for (const badRaw of ["", "abc", "-1", "1.5", "NaN", "9007199254740993", String(2 ** 48)]) {
      shardDb.exec(`UPDATE meta SET value = ? WHERE key = 'writeVersion'`, badRaw);
      await expect(
        shard.castVote({ conversationId: "corrupt-ver", shardId: 0, pid: "p1", sid: 1, value: -1, now: 1001, skipNext: true }),
      ).rejects.toThrow(/Corrupt persisted writeVersion/);
      await expect(shard.flushToCoordinator()).rejects.toThrow(/Corrupt persisted writeVersion/);
    }

    for (const badJson of ["", "{bad", "[]", "null", '{"bad":1}', '{"0":-1}', '{"0":1.5}', '{"0":"2"}']) {
      convDb.exec(
        `INSERT INTO meta (key, value) VALUES ('shardSummaryVersions', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        badJson,
      );
      await expect(
        conv.syncShardSummary(0, [{ sid: 1, agrees: 1, disagrees: 0, passes: 0 }], 1, 1002, 1),
      ).rejects.toThrow(/Corrupt persisted shardSummaryVersions/);
      await expect(
        conv.syncShardSummary(0, [{ sid: 1, agrees: 1, disagrees: 0, passes: 0 }], 1, 1003),
      ).rejects.toThrow(/Corrupt persisted shardSummaryVersions/);
    }
  });
});
