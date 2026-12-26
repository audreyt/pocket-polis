#!/usr/bin/env bun
/**
 * Track B: Real SQLite execution replay, crash/restart, out-of-order/duplicate
 * network delivery, chaos fuzz, and semantic mutant harness for VoteShard + Conversation.
 *
 * Compares published counts from Conversation SQLite (`statements`, `publicStatements`,
 * and `recompute` / `privacySafeMathResult`) against an independent ground-truth recount
 * directly over every shard's (and local) SQLite `votes` table.
 *
 * Run: bun scripts/verify-recount-convergence.ts
 */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mock } from "bun:test";

// A crashed test harness or unrelated assertion must never count as a kill.
class RecountMismatch extends Error {}

// Mock cloudflare:workers DurableObject base class for offline local execution
mock.module("cloudflare:workers", () => ({
  DurableObject: class MockDurableObject {
    ctx: any;
    env: any;
    constructor(ctx: any, env: any) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

const { Conversation } = await import("../src/conversation");
const { VoteShard, shardIndexForPid, voteShardName } = await import("../src/vote-shard");
import type { ShardStatementTotal } from "../src/vote-shard";
import type { VoteValue } from "../src/math/types";

class SqliteStorageAdapter {
  readonly db = new DatabaseSync(":memory:");

  exec(query: string, ...params: unknown[]) {
    const stmt = this.db.prepare(query);
    const bindParams = params.map((p) => (p === undefined ? null : p));
    const trimmed = query.trim().toUpperCase();
    const returnsRows =
      trimmed.startsWith("SELECT") ||
      trimmed.startsWith("WITH") ||
      /\bRETURNING\b/i.test(query);

    if (!returnsRows) {
      stmt.run(...(bindParams as any[]));
      return {
        toArray: () => [],
        one: () => ({}),
      };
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

interface InflightMsg {
  id: number;
  shardId: number;
  totals: ShardStatementTotal[];
  participantCount: number;
  now: number;
  summaryVersion?: number;
  resolve?: (val: unknown) => void;
  reject?: (err: Error) => void;
  settled: boolean;
}

type MutantMode =
  | "none"
  | "stale_overwrite"
  | "double_count"
  | "missed_revote_dirty_clear"
  | "crash_resets_version";

interface Tally {
  agrees: number;
  disagrees: number;
  passes: number;
}

function makeHarness(opts: { shardCount?: number; mutant?: MutantMode; holdMessages?: boolean } = {}) {
  const shardCount = opts.shardCount ?? 4;
  const mutant: MutantMode = opts.mutant ?? "none";
  let holdMessages = opts.holdMessages ?? false;

  // Durable SQLite databases survive DO crashes/restarts
  const convDbs = new Map<string, SqliteStorageAdapter>();
  const shardDbs = new Map<string, SqliteStorageAdapter>();
  const convAlarms = new Map<string, number | null>();
  const shardAlarms = new Map<string, number | null>();

  let convInst: InstanceType<typeof Conversation> | null = null;
  const shardInsts = new Map<string, InstanceType<typeof VoteShard>>();

  let nextMsgId = 1;
  const inflight: InflightMsg[] = [];
  let failNextSetAlarm = false;

  const makeCtx = (db: SqliteStorageAdapter, alarmMap: Map<string, number | null>, name: string) => ({
    storage: {
      sql: db,
      transactionSync: <T>(fn: () => T): T => {
        db.db.exec("BEGIN");
        try {
          const out = fn();
          db.db.exec("COMMIT");
          return out;
        } catch (err) {
          db.db.exec("ROLLBACK");
          throw err;
        }
      },
      getAlarm: async () => alarmMap.get(name) ?? null,
      setAlarm: async (ts: number) => {
        if (failNextSetAlarm) {
          failNextSetAlarm = false;
          throw new Error("simulated_setAlarm_crash");
        }
        alarmMap.set(name, ts);
      },
      deleteAlarm: async () => {
        alarmMap.delete(name);
      },
    },
  });

  const getConv = (name: string): InstanceType<typeof Conversation> => {
    let db = convDbs.get(name);
    if (!db) {
      db = new SqliteStorageAdapter();
      convDbs.set(name, db);
    }
    if (!convInst) {
      convInst = new Conversation(makeCtx(db, convAlarms, name) as any, env);
    }
    return convInst;
  };

  const getShard = (name: string): InstanceType<typeof VoteShard> => {
    let db = shardDbs.get(name);
    if (!db) {
      db = new SqliteStorageAdapter();
      shardDbs.set(name, db);
    }
    let inst = shardInsts.get(name);
    if (!inst) {
      inst = new VoteShard(makeCtx(db, shardAlarms, name) as any, env);
      shardInsts.set(name, inst);
    }
    return inst;
  };

  const applySummaryToConv = async (conv: InstanceType<typeof Conversation>, msg: InflightMsg) => {
    if (mutant === "stale_overwrite") {
      // Mutant 1: omit version guard -> reproduces pre-fix out-of-order overwrite bug
      return await conv.syncShardSummary(msg.shardId, msg.totals, msg.participantCount, msg.now, undefined);
    }
    if (mutant === "double_count") {
      // Mutant 2: accumulate deltas instead of replacing shard_totals
      const res = await conv.syncShardSummary(msg.shardId, msg.totals, msg.participantCount, msg.now, undefined);
      const db = convDbs.values().next().value!;
      for (const t of msg.totals) {
        db.exec(
          `UPDATE statements SET agrees = agrees + ?, disagrees = disagrees + ?, passes = passes + ? WHERE sid = ?`,
          t.agrees,
          t.disagrees,
          t.passes,
          t.sid,
        );
      }
      return res;
    }
    return await conv.syncShardSummary(msg.shardId, msg.totals, msg.participantCount, msg.now, msg.summaryVersion);
  };

  const env: any = {
    VOTE_SHARD_COUNT: String(shardCount),
    CONVERSATION: {
      getByName: (name: string) => {
        const real = getConv(name);
        return new Proxy(real, {
          get(target, prop, receiver) {
            if (prop === "syncShardSummary") {
              return (
                shardId: number,
                totals: ShardStatementTotal[],
                participantCount: number,
                now: number,
                summaryVersion?: number,
              ) => {
                const clonedTotals = totals.map((t) => ({ ...t }));
                if (!holdMessages) {
                  return applySummaryToConv(target, {
                    id: nextMsgId++,
                    shardId,
                    totals: clonedTotals,
                    participantCount,
                    now,
                    summaryVersion,
                    settled: true,
                  });
                }
                return new Promise((resolve, reject) => {
                  inflight.push({
                    id: nextMsgId++,
                    shardId,
                    totals: clonedTotals,
                    participantCount,
                    now,
                    summaryVersion,
                    resolve,
                    reject,
                    settled: false,
                  });
                });
              };
            }
            const val = Reflect.get(target, prop, receiver);
            return typeof val === "function" ? val.bind(target) : val;
          },
        });
      },
    },
    VOTE_SHARD: {
      getByName: (name: string) => getShard(name),
    },
  };

  /** Destroy volatile DO instance while preserving durable SQLite DB. */
  const crashShard = (cid: string, shardId: number) => {
    const name = voteShardName(cid, shardId);
    shardInsts.delete(name);
    if (mutant === "crash_resets_version") {
      // Mutant 4: simulate old volatile in-memory writeSeq resetting to 0 on restart
      const db = shardDbs.get(name);
      if (db) {
        try {
          db.exec(`DELETE FROM meta WHERE key = 'writeVersion'`);
        } catch {
          // table not initialized yet
        }
      }
    }
  };

  const crashConv = () => {
    convInst = null;
  };

  const deliverIndex = async (cid: string, idx: number, loseReply = false) => {
    if (idx < 0 || idx >= inflight.length) return false;
    const msg = inflight.splice(idx, 1)[0]!;
    const conv = getConv(`conv:${cid}`);
    const res = await applySummaryToConv(conv, msg);
    if (!msg.settled && msg.resolve) {
      msg.settled = true;
      if (loseReply) msg.reject?.(new Error("simulated_lost_reply"));
      else msg.resolve(res);
    }
    return true;
  };

  const duplicateIndex = (idx: number) => {
    if (idx < 0 || idx >= inflight.length) return;
    const orig = inflight[idx]!;
    inflight.push({
      id: nextMsgId++,
      shardId: orig.shardId,
      totals: orig.totals.map((t) => ({ ...t })),
      participantCount: orig.participantCount,
      now: orig.now,
      summaryVersion: orig.summaryVersion,
      settled: true, // duplicate delivery has no waiting caller
    });
  };

  const dropIndex = (idx: number) => {
    if (idx < 0 || idx >= inflight.length) return;
    const msg = inflight.splice(idx, 1)[0]!;
    if (!msg.settled && msg.reject) {
      msg.settled = true;
      msg.reject(new Error("simulated_rpc_drop"));
    }
  };

  /** Independent ground-truth recount directly over every SQLite `votes` table. */
  const independentRecount = (cid: string, sids: number[]): {
    bySid: Map<number, Tally>;
    totalVotes: number;
    uniqueParticipants: number;
    overlapViolations: number;
  } => {
    const bySid = new Map<number, Tally>();
    for (const sid of sids) bySid.set(sid, { agrees: 0, disagrees: 0, passes: 0 });
    const seenPairs = new Set<string>();
    const seenPids = new Set<string>();
    let overlapViolations = 0;

    const scanDb = (db: SqliteStorageAdapter) => {
      try {
        const rows = db.exec(`SELECT pid, sid, value FROM votes`).toArray();
        for (const r of rows) {
          const pid = String(r.pid);
          const sid = Number(r.sid);
          const val = Number(r.value);
          const key = `${pid}\0${sid}`;
          if (seenPairs.has(key)) overlapViolations++;
          seenPairs.add(key);
          seenPids.add(pid);
          const t = bySid.get(sid);
          if (!t) continue;
          if (val === 1) t.agrees++;
          else if (val === -1) t.disagrees++;
          else if (val === 0) t.passes++;
          else throw new Error(`Invalid vote polarity ${val}`);
        }
      } catch {
        // uninitialized shard has no votes table yet
      }
    };

    const convDb = convDbs.get(`conv:${cid}`);
    if (convDb) scanDb(convDb);
    for (let s = 0; s < shardCount; s++) {
      const sdb = shardDbs.get(voteShardName(cid, s));
      if (sdb) scanDb(sdb);
    }

    let totalVotes = 0;
    for (const t of bySid.values()) totalVotes += t.agrees + t.disagrees + t.passes;
    return { bySid, totalVotes, uniqueParticipants: seenPids.size, overlapViolations };
  };

  /** Read published counts from Conversation's `statements` table. */
  const publishedCounts = (cid: string): Map<number, Tally> => {
    const convDb = convDbs.get(`conv:${cid}`)!;
    const rows = convDb
      .exec(`SELECT sid, agrees, disagrees, passes FROM statements WHERE status = 'approved' ORDER BY sid`)
      .toArray();
    const out = new Map<number, Tally>();
    for (const r of rows) {
      out.set(Number(r.sid), {
        agrees: Number(r.agrees),
        disagrees: Number(r.disagrees),
        passes: Number(r.passes),
      });
    }
    return out;
  };

  const assertMatchesRecount = (cid: string, sids: number[], label: string) => {
    const gt = independentRecount(cid, sids);
    if (gt.overlapViolations > 0) {
      throw new Error(`[${label}] disjoint ownership violated: ${gt.overlapViolations} duplicate (pid,sid)`);
    }
    const pub = publishedCounts(cid);
    for (const sid of sids) {
      const a = pub.get(sid) ?? { agrees: 0, disagrees: 0, passes: 0 };
      const b = gt.bySid.get(sid) ?? { agrees: 0, disagrees: 0, passes: 0 };
      if (a.agrees !== b.agrees || a.disagrees !== b.disagrees || a.passes !== b.passes) {
        throw new RecountMismatch(
          `[${label}] MISMATCH on sid=${sid}: published=${JSON.stringify(a)} vs recount=${JSON.stringify(b)}`,
        );
      }
    }
  };

  /** Quiescent synchronization cut: flush every dirty shard (with immediate delivery). */
  const syncAllDirtyShards = async (cid: string) => {
    const prevHold = holdMessages;
    holdMessages = false;
    try {
      for (let s = 0; s < shardCount; s++) {
        const name = voteShardName(cid, s);
        if (!shardDbs.has(name)) continue;
        const shard = getShard(name);
        await shard.flushToCoordinator();
      }
    } finally {
      holdMessages = prevHold;
    }
  };

  const castSharded = async (cid: string, pid: string, sid: number, value: VoteValue, now: number) => {
    const shardId = shardIndexForPid(pid, shardCount);
    const shard = getShard(voteShardName(cid, shardId));
    const res = await shard.castVote({ conversationId: cid, shardId, pid, sid, value, now, skipNext: true });
    if (!res.ok) throw new Error(`castVote failed: ${res.error}`);
    return shardId;
  };

  const forceMutantDirtyClear = (cid: string, shardId: number) => {
    if (mutant === "missed_revote_dirty_clear") {
      const db = shardDbs.get(voteShardName(cid, shardId));
      if (db) db.exec(`UPDATE meta SET value = '0' WHERE key = 'dirty'`);
    }
  };

  const corruptShardWriteVersion = (cid: string, shardId: number, rawValue: string) => {
    const db = shardDbs.get(voteShardName(cid, shardId));
    if (!db) throw new Error(`Shard DB not found for shard ${shardId}`);
    db.exec(
      `INSERT INTO meta (key, value) VALUES ('writeVersion', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      rawValue,
    );
  };

  const corruptConvSummaryVersions = (cid: string, rawValue: string) => {
    const db = convDbs.get(`conv:${cid}`);
    if (!db) throw new Error(`Conv DB not found for ${cid}`);
    db.exec(
      `INSERT INTO meta (key, value) VALUES ('shardSummaryVersions', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      rawValue,
    );
  };

  return {
    env,
    inflight,
    getConv,
    getShard,
    setHold: (v: boolean) => {
      holdMessages = v;
    },
    setFailNextSetAlarm: (v: boolean) => {
      failNextSetAlarm = v;
    },
    crashShard,
    crashConv,
    deliverIndex,
    duplicateIndex,
    dropIndex,
    takeShardAlarm: (cid: string, shardId: number) =>
      shardAlarms.delete(voteShardName(cid, shardId)),
    independentRecount,
    publishedCounts,
    assertMatchesRecount,
    syncAllDirtyShards,
    castSharded,
    forceMutantDirtyClear,
    corruptShardWriteVersion,
    corruptConvSummaryVersions,
    shardCount,
  };
}

async function initPoll(h: ReturnType<typeof makeHarness>, cid: string, nStatements: number) {
  const conv = h.getConv(`conv:${cid}`);
  const seeds = Array.from({ length: nStatements }, (_, i) => `Statement ${i + 1}`);
  const res = await conv.initConversation(
    cid,
    {
      title: "Convergence Replay",
      description: "Offline recount verification",
      status: "open",
      allowSubmissions: false,
      autoApprove: true,
      openData: true,
    },
    seeds,
    "hash",
    1_700_000_000_000,
  );
  if (!res.ok) throw new Error(res.error);
  return Array.from({ length: nStatements }, (_, i) => i + 1);
}

// ============================================================================
// Scenarios
// ============================================================================

async function scenarioOutOfOrderStaleDelivery(mutant: MutantMode = "none") {
  const h = makeHarness({ shardCount: 4, mutant, holdMessages: true });
  const cid = "s-ooo";
  const sids = await initPoll(h, cid, 4);
  const pid = "pid-alpha";
  const t0 = 1_700_000_001_000;

  // Vote 1: Agree (v1) -> start flush f1 (held in flight!)
  const sid0 = await h.castSharded(cid, pid, 1, 1, t0);
  const shard = h.getShard(voteShardName(cid, sid0));
  const f1 = shard.flushToCoordinator();
  // Vote 2: Revote to Disagree (v2) while f1 is in flight -> start flush f2!
  await h.castSharded(cid, pid, 1, -1, t0 + 10);
  const f2 = shard.flushToCoordinator();

  // Deliver f2 (v2) FIRST, then deliver stale f1 (v1) SECOND!
  if (h.inflight.length !== 2) throw new Error(`Expected 2 inflight, got ${h.inflight.length}`);
  await h.deliverIndex(cid, 1); // v2
  await f2;
  await h.deliverIndex(cid, 0); // stale v1!
  await f1;

  h.assertMatchesRecount(cid, sids, `out-of-order(${mutant})`);
}

async function scenarioDuplicateAndRetryDelivery(mutant: MutantMode = "none") {
  const h = makeHarness({ shardCount: 4, mutant, holdMessages: true });
  const cid = "s-dup";
  const sids = await initPoll(h, cid, 4);
  const t0 = 1_700_000_002_000;

  const s0 = await h.castSharded(cid, "p1", 1, 1, t0);
  await h.castSharded(cid, "p1", 2, -1, t0 + 1);
  await h.castSharded(cid, "p1", 2, -1, t0 + 2); // duplicate same ballot

  const shard = h.getShard(voteShardName(cid, s0));
  const f1 = shard.flushToCoordinator();
  h.duplicateIndex(0);
  h.duplicateIndex(0);
  // Deliver original + 2 duplicates!
  while (h.inflight.length > 0) await h.deliverIndex(cid, 0);
  await f1;

  h.assertMatchesRecount(cid, sids, `duplicate-retry(${mutant})`);
}

async function scenarioMidFlightRevoteAndCrashRestart(mutant: MutantMode = "none") {
  const h = makeHarness({ shardCount: 4, mutant, holdMessages: true });
  const cid = "s-midflight";
  const sids = await initPoll(h, cid, 4);
  const t0 = 1_700_000_003_000;

  const s0 = await h.castSharded(cid, "p-crash", 1, 1, t0);
  const shard = h.getShard(voteShardName(cid, s0));
  const f1 = shard.flushToCoordinator();

  // Mid-flight revote lands while f1 (v1) is in flight!
  await h.castSharded(cid, "p-crash", 1, 0, t0 + 5);
  await h.deliverIndex(cid, 0); // v1 commits on coordinator
  await f1; // shard sees writeVersion(2) != verAtSnapshot(1), so dirty MUST stay "1"!
  h.forceMutantDirtyClear(cid, s0); // Mutant 3 clears dirty unconditionally

  // Crash BOTH shard AND coordinator!
  h.crashShard(cid, s0);
  h.crashConv();

  // Recovery sync flushes all shards that are still dirty in SQLite
  await h.syncAllDirtyShards(cid);
  h.assertMatchesRecount(cid, sids, `midflight-revote-crash(${mutant})`);
}

async function scenarioPostRestartMonotonicVersion(mutant: MutantMode = "none") {
  const h = makeHarness({ shardCount: 4, mutant, holdMessages: false });
  const cid = "s-restart-ver";
  const sids = await initPoll(h, cid, 4);
  const t0 = 1_700_000_004_000;

  // Two distinct writes bump shard writeVersion to 2, then flush -> coordinator accepts v2
  const s0 = await h.castSharded(cid, "p-res", 1, 1, t0);
  await h.castSharded(cid, "p-res", 2, -1, t0 + 1);
  await h.syncAllDirtyShards(cid);
  h.assertMatchesRecount(cid, sids, `pre-crash(${mutant})`);

  // Crash shard (Mutant 4 wipes writeVersion to 0!)
  h.crashShard(cid, s0);

  // One revote after restart -> must advance version to 3 (not 1!), so coordinator accepts it!
  await h.castSharded(cid, "p-res", 1, -1, t0 + 10);
  try {
    await h.syncAllDirtyShards(cid);
  } catch (error) {
    if (mutant !== "crash_resets_version" ||
      !(error instanceof Error) || !/summary version 1 not acknowledged \(Stale\)/.test(error.message)) throw error;
    if (!(await h.getShard(voteShardName(cid, s0)).getShardStats()).dirty) {
      throw new Error("A reset shard must retain dirty when its summary is not acknowledged");
    }
  }
  h.assertMatchesRecount(cid, sids, `post-crash-revote(${mutant})`);
}

async function scenarioSetAlarmCrashAndRecovery() {
  const h = makeHarness({ shardCount: 4, mutant: "none", holdMessages: false });
  const cid = "s-alarm-crash";
  const sids = await initPoll(h, cid, 4);
  const t0 = 1_700_000_005_000;

  h.setFailNextSetAlarm(true);
  let threw = false;
  try {
    await h.castSharded(cid, "p-alarm", 1, 1, t0);
  } catch (e: any) {
    threw = e.message === "simulated_setAlarm_crash";
  }
  if (!threw) throw new Error("Expected setAlarm crash");

  // Crash shard right after SQLite commit + failed setAlarm
  const s0 = shardIndexForPid("p-alarm", 4);
  h.crashShard(cid, s0);
  // SQLite ballot & dirty=1 survived! Recovery flush converges.
  await h.syncAllDirtyShards(cid);
  h.assertMatchesRecount(cid, sids, "setAlarm-crash-recovery");
}

async function scenarioAlarmRetrySurvivesFailedReschedule() {
  const h = makeHarness({ holdMessages: true });
  const cid = "s-alarm-retry";
  const sids = await initPoll(h, cid, 1);
  const shardId = await h.castSharded(cid, "p-retry", 1, 1, 1_700_000_006_000);
  const shardName = voteShardName(cid, shardId);
  const shard = h.getShard(shardName);

  // The runtime consumes the scheduled alarm when it calls the handler.
  assert.ok(h.takeShardAlarm(cid, shardId));
  const run = shard.alarm();
  assert.equal(h.inflight.length, 1);
  h.setFailNextSetAlarm(true);
  h.dropIndex(0);
  await assert.rejects(run, /simulated_setAlarm_crash/);
  assert.equal(h.takeShardAlarm(cid, shardId), false);

  // Only a rejected handler gets a runtime retry when no replacement alarm was set.
  h.crashShard(cid, shardId);
  h.setHold(false);
  await h.getShard(shardName).alarm();
  h.assertMatchesRecount(cid, sids, "alarm-runtime-retry");
  assert.equal((await h.getShard(shardName).getShardStats()).dirty, false);
}

async function scenarioCoordinatorCommitWithLostReply() {
  const h = makeHarness({ holdMessages: true });
  const cid = "s-lost-reply";
  const sids = await initPoll(h, cid, 1);
  const shardId = await h.castSharded(cid, "p-ack", 1, -1, 1_700_000_007_000);
  const shardName = voteShardName(cid, shardId);
  const shard = h.getShard(shardName);

  const flush = shard.flushToCoordinator();
  const lostReply = assert.rejects(flush, /simulated_lost_reply/);
  assert.equal(h.inflight[0]?.summaryVersion, 1);
  assert.ok(await h.deliverIndex(cid, 0, true));
  await lostReply;
  h.assertMatchesRecount(cid, sids, "before-retry-lost-reply");
  assert.equal((await shard.getShardStats()).dirty, true);

  h.crashConv();
  h.crashShard(cid, shardId);
  assert.ok(h.takeShardAlarm(cid, shardId));
  const retryAlarm = h.getShard(shardName).alarm();
  assert.equal(h.inflight[0]?.summaryVersion, 1);
  assert.ok(await h.deliverIndex(cid, 0));
  await retryAlarm;
  h.assertMatchesRecount(cid, sids, "after-retry-lost-reply");
  assert.equal((await h.getShard(shardName).getShardStats()).dirty, false);
}

async function scenarioLocalNonShardedArbitraryHistory() {
  // Exercise Conversation.castVote directly (no VOTE_SHARD) with revotes, duplicates, crashes
  const h = makeHarness({ shardCount: 4, mutant: "none", holdMessages: false });
  const cid = "s-local";
  const sids = await initPoll(h, cid, 5);
  let seed = 0x12345678;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  const vals: VoteValue[] = [-1, 0, 1];
  for (let step = 0; step < 200; step++) {
    const pid = `local-p-${nextRand() % 15}`;
    const sid = sids[nextRand() % sids.length]!;
    const val = vals[nextRand() % 3]!;
    const conv = h.getConv(`conv:${cid}`);
    const r = await conv.castVote(pid, sid, val, 1_700_000_010_000 + step);
    if (!r.ok) throw new Error(`local castVote failed: ${r.error}`);
    if (step % 37 === 0) h.crashConv();
    // Local path MUST match recount at EVERY SINGLE STEP (synchronous transactionSync)!
    h.assertMatchesRecount(cid, sids, `local-step-${step}`);
  }
}

async function scenarioChaosFuzzAndPostSyncDrain() {
  const h = makeHarness({ shardCount: 4, mutant: "none", holdMessages: true });
  const cid = "s-chaos";
  const sids = await initPoll(h, cid, 8);
  let seed = 0xdeadbeef;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed >>> 16;
  };
  const vals: VoteValue[] = [-1, 0, 1];
  const pendingFlushes: Promise<unknown>[] = [];

  for (let step = 0; step < 500; step++) {
    const roll = nextRand() % 100;
    if (roll < 45) {
      // Cast / revote / duplicate vote
      const pid = `chaos-p-${nextRand() % 24}`;
      const sid = sids[nextRand() % sids.length]!;
      const val = vals[nextRand() % 3]!;
      await h.castSharded(cid, pid, sid, val, 1_700_000_020_000 + step);
    } else if (roll < 62) {
      // Trigger async flush (held in flight!)
      const shardId = nextRand() % h.shardCount;
      const shard = h.getShard(voteShardName(cid, shardId));
      pendingFlushes.push(shard.flushToCoordinator().catch(() => false));
    } else if (roll < 76 && h.inflight.length > 0) {
      // Deliver an arbitrary (potentially out-of-order!) in-flight message
      const idx = nextRand() % h.inflight.length;
      await h.deliverIndex(cid, idx);
    } else if (roll < 84 && h.inflight.length > 0) {
      // Duplicate an arbitrary in-flight message
      h.duplicateIndex(nextRand() % h.inflight.length);
    } else if (roll < 90 && h.inflight.length > 0) {
      // Drop an arbitrary in-flight message (network timeout/error)
      h.dropIndex(nextRand() % h.inflight.length);
    } else if (roll < 96) {
      // Crash & evict a random shard DO
      h.crashShard(cid, nextRand() % h.shardCount);
    } else {
      // Crash & evict coordinator DO
      h.crashConv();
    }
  }

  // Quiescent cut: sync all dirty shards while stale/duplicate messages may STILL be in flight!
  const lingeringBeforeSync = h.inflight.length;
  await h.syncAllDirtyShards(cid);
  h.assertMatchesRecount(cid, sids, "chaos-after-quiescent-sync");

  // Post-sync drain: deliver EVERY lingering stale/duplicate message in random order!
  while (h.inflight.length > 0) {
    const idx = nextRand() % h.inflight.length;
    await h.deliverIndex(cid, idx);
    h.assertMatchesRecount(cid, sids, `chaos-post-sync-drain-rem-${h.inflight.length}`);
  }
  await Promise.allSettled(pendingFlushes);

  // Also verify full math recompute + privacy-safe output matches recount statementStats!
  const conv = h.getConv(`conv:${cid}`);
  await conv.alarm();
  const computed = await (conv as any).computeResults(null, 1_700_000_099_000);
  if (!computed?.result) throw new Error("computeResults returned null");
  const gt = h.independentRecount(cid, sids);
  if (computed.result.nVotes !== gt.totalVotes) {
    throw new Error(`MathResult nVotes=${computed.result.nVotes} != recount=${gt.totalVotes}`);
  }
  for (const st of computed.result.statementStats) {
    const g = gt.bySid.get(st.sid)!;
    if (st.agrees !== g.agrees || st.disagrees !== g.disagrees || st.passes !== g.passes) {
      throw new Error(`MathResult statementStats mismatch on sid=${st.sid}`);
    }
  }
  return { totalVotes: gt.totalVotes, participants: gt.uniqueParticipants, lingeringBeforeSync };
}

async function scenarioLegacyAndInvalidVersionGuards() {
  const h = makeHarness({ shardCount: 4, mutant: "none", holdMessages: false });
  const cid = "s-legacy-invalid";
  await initPoll(h, cid, 3);
  const conv = h.getConv(`conv:${cid}`);
  const t0 = 1_700_000_050_000;

  // 1. Old/legacy caller without summaryVersion works on an unversioned shard (accepted === 0)
  const rLegacy1 = await conv.syncShardSummary(0, [{ sid: 1, agrees: 2, disagrees: 0, passes: 0 }], 2, t0);
  if (!rLegacy1.applied || rLegacy1.decision !== "Apply") {
    throw new Error(`Expected legacy unversioned apply, got ${JSON.stringify(rLegacy1)}`);
  }
  const rLegacy2 = await conv.syncShardSummary(0, [{ sid: 1, agrees: 3, disagrees: 1, passes: 0 }], 4, t0 + 1);
  if (!rLegacy2.applied || rLegacy2.decision !== "Apply") {
    throw new Error(`Expected repeated legacy unversioned apply, got ${JSON.stringify(rLegacy2)}`);
  }

  // 2. Invalid summaryVersion MUST be rejected even on a fresh shard (shard 1, accepted === 0)
  for (const bad of [0, -1, Number.NaN, 1.5, Number.POSITIVE_INFINITY, "2" as any, null as any]) {
    const rBadFresh = await conv.syncShardSummary(1, [{ sid: 2, agrees: 9, disagrees: 0, passes: 0 }], 9, t0 + 2, bad);
    if (rBadFresh.applied !== false) {
      throw new Error(`Invalid summaryVersion=${String(bad)} unexpectedly applied on fresh shard`);
    }
  }
  const pubAfterBadFresh = h.publishedCounts(cid).get(2)!;
  if (pubAfterBadFresh.agrees !== 0 || pubAfterBadFresh.disagrees !== 0 || pubAfterBadFresh.passes !== 0) {
    throw new Error(`Invalid summaryVersion mutated fresh shard counts: ${JSON.stringify(pubAfterBadFresh)}`);
  }

  // 3. Upgrade shard 0 to versioned state (v2)
  const rVer = await conv.syncShardSummary(0, [{ sid: 1, agrees: 5, disagrees: 0, passes: 0 }], 5, t0 + 3, 2);
  if (!rVer.applied || rVer.decision !== "Apply") {
    throw new Error(`Expected versioned apply v2, got ${JSON.stringify(rVer)}`);
  }

  // 4. Legacy missing summaryVersion (undefined) MUST NOT override newer versioned state (accepted = 2 > 0)
  try {
    await conv.syncShardSummary(0, [{ sid: 1, agrees: 1, disagrees: 99, passes: 0 }], 1, t0 + 4);
    throw new Error("Legacy missing summaryVersion got a fulfilled receipt after cutover");
  } catch (error) {
    if (!(error instanceof Error) || !/unversioned/i.test(error.message)) throw error;
  }

  // 5. Invalid summaryVersion MUST NOT override versioned state either
  for (const bad of [0, -5, Number.NaN, 3.25, Number.POSITIVE_INFINITY, "9" as any, null as any]) {
    const rBadVer = await conv.syncShardSummary(
      0,
      [{ sid: 1, agrees: 0, disagrees: 77, passes: 0 }],
      1,
      t0 + 5,
      bad,
    );
    if (rBadVer.applied !== false) {
      throw new Error(`Invalid summaryVersion=${String(bad)} overrode versioned shard`);
    }
  }

  const pub1 = h.publishedCounts(cid).get(1)!;
  if (pub1.agrees !== 5 || pub1.disagrees !== 0 || pub1.passes !== 0) {
    throw new Error(`Versioned shard counts were corrupted: ${JSON.stringify(pub1)}`);
  }
}

async function scenarioCorruptPersistedVersionFailsClosed() {
  const h = makeHarness({ shardCount: 4, mutant: "none", holdMessages: false });
  const cid = "s-corrupt-ver";
  await initPoll(h, cid, 3);
  const t0 = 1_700_000_060_000;

  // 1. Corrupt VoteShard persisted writeVersion must throw (never silently reset to 0)
  const s0 = await h.castSharded(cid, "p-corrupt", 1, 1, t0);
  const shard = h.getShard(voteShardName(cid, s0));
  for (const badRaw of ["", "abc", "-1", "1.5", "NaN", "9007199254740993"]) {
    h.corruptShardWriteVersion(cid, s0, badRaw);
    let castThrew = false;
    try {
      await shard.castVote({ conversationId: cid, shardId: s0, pid: "p-corrupt", sid: 1, value: -1, now: t0 + 1, skipNext: true });
    } catch (e: any) {
      castThrew = /Corrupt persisted writeVersion/.test(String(e?.message));
    }
    if (!castThrew) throw new Error(`VoteShard.castVote silently accepted corrupt writeVersion=${JSON.stringify(badRaw)}`);

    let flushThrew = false;
    try {
      await shard.flushToCoordinator();
    } catch (e: any) {
      flushThrew = /Corrupt persisted writeVersion/.test(String(e?.message));
    }
    if (!flushThrew) throw new Error(`VoteShard.flushToCoordinator silently accepted corrupt writeVersion=${JSON.stringify(badRaw)}`);
  }

  // 2. Corrupt Conversation persisted shardSummaryVersions must throw (never silently reset to {})
  const conv = h.getConv(`conv:${cid}`);
  for (const badJson of ["", "{not-json", "[]", "null", '{"bad":1}', '{"0":-1}', '{"0":1.5}', '{"0":"2"}']) {
    h.corruptConvSummaryVersions(cid, badJson);
    let syncThrew = false;
    try {
      await conv.syncShardSummary(0, [{ sid: 1, agrees: 1, disagrees: 0, passes: 0 }], 1, t0 + 2, 1);
    } catch (e: any) {
      syncThrew = /Corrupt persisted shardSummaryVersions/.test(String(e?.message));
    }
    if (!syncThrew) {
      throw new Error(`Conversation.syncShardSummary silently reset corrupt shardSummaryVersions=${JSON.stringify(badJson)}`);
    }
    // Even legacy undefined summaryVersion must fail closed when persisted map is corrupt
    let legacyThrew = false;
    try {
      await conv.syncShardSummary(0, [{ sid: 1, agrees: 1, disagrees: 0, passes: 0 }], 1, t0 + 3, undefined);
    } catch (e: any) {
      legacyThrew = /Corrupt persisted shardSummaryVersions/.test(String(e?.message));
    }
    if (!legacyThrew) {
      throw new Error(`Legacy syncShardSummary silently bypassed corrupt shardSummaryVersions=${JSON.stringify(badJson)}`);
    }
  }
}

// ============================================================================
// Run all positive replays + negative semantic mutants
// ============================================================================

async function main() {
  console.log("=== Track B: Real SQLite Execution Replay & Mutant Verification ===");

  await scenarioOutOfOrderStaleDelivery("none");
  console.log("PASS  out-of-order stale delivery rejected");

  await scenarioDuplicateAndRetryDelivery("none");
  console.log("PASS  duplicate/retry delivery idempotent");

  await scenarioMidFlightRevoteAndCrashRestart("none");
  console.log("PASS  mid-flight revote + shard/coord crash converges");

  await scenarioPostRestartMonotonicVersion("none");
  console.log("PASS  post-restart durable writeVersion advances monotonically");

  await scenarioSetAlarmCrashAndRecovery();
  console.log("PASS  manual sync recovers a persisted vote after setAlarm failure");

  await scenarioAlarmRetrySurvivesFailedReschedule();
  console.log("PASS  failed alarm reschedule rejects the handler; runtime retry converges");

  await scenarioCoordinatorCommitWithLostReply();
  console.log("PASS  lost reply after coordinator commit leaves dirty until an idempotent retry");

  await scenarioLocalNonShardedArbitraryHistory();
  console.log("PASS  local non-sharded delta store matches recount at all 200 steps");

  await scenarioLegacyAndInvalidVersionGuards();
  console.log("PASS  legacy compatibility preserved; missing/invalid summaryVersion cannot override versioned state");

  await scenarioCorruptPersistedVersionFailsClosed();
  console.log("PASS  corrupt persisted writeVersion / shardSummaryVersions fails closed (no silent reset)");

  const chaos = await scenarioChaosFuzzAndPostSyncDrain();
  console.log(
    `PASS  500-step multi-shard chaos fuzz + post-sync drain (${chaos.totalVotes} stored ballots, ` +
      `${chaos.participants} participants, ${chaos.lingeringBeforeSync} lingering stale/dup msgs drained cleanly)`,
  );

  // Semantic mutants (each MUST be caught by the recount oracle!)
  const mutants: Array<{ name: string; fn: () => Promise<void> }> = [
    { name: "mutant:stale_overwrite", fn: () => scenarioOutOfOrderStaleDelivery("stale_overwrite") },
    { name: "mutant:double_count", fn: () => scenarioDuplicateAndRetryDelivery("double_count") },
    { name: "mutant:missed_revote_dirty_clear", fn: () => scenarioMidFlightRevoteAndCrashRestart("missed_revote_dirty_clear") },
    { name: "mutant:crash_resets_version", fn: () => scenarioPostRestartMonotonicVersion("crash_resets_version") },
  ];

  let caught = 0;
  for (const m of mutants) {
    try {
      await m.fn();
      throw new Error(`MUTANT ESCAPED: ${m.name} was NOT caught!`);
    } catch (err) {
      if (!(err instanceof RecountMismatch)) throw err;
      caught++;
      console.log(`CAUGHT ${m.name} -> ${err.message}`);
    }
  }
  console.log(`\nSummary: 11/11 real-execution replay suites PASSED, ${caught}/${mutants.length} semantic mutants CAUGHT.`);
}

await main();
