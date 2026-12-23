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

import {
  Conversation,
  sanitizeAltUrl,
  signAdmissionToken,
  SYNTHESIS_FORCE_REFRESH_COOLDOWN_MS,
  TRANSLATION_REFRESH_COOLDOWN_MS,
  verifyAdmissionTokenWithSecret,
  type ConversationSettings,
} from "../src/conversation";
import {
  SHARD_PID_BURST_MAX,
  VoteShard,
  shardIndexForPid,
  voteShardName,
} from "../src/vote-shard";
import { SYNTHESIS_AI_CLAIM_KEY } from "../src/ai-budget";
import { SYNTHESIS_PRIVACY_VERSION, type SensemakingSynthesis } from "../src/sensemaking";

class NodeSqliteAdapter {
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

  tableNames(): string[] {
    return this.exec(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
      .toArray()
      .map((r) => String(r.name));
  }
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function createDoHarness(envOverrides: Record<string, unknown> = {}) {
  const convSql = new Map<string, NodeSqliteAdapter>();
  const convInstances = new Map<string, Conversation>();
  const shardSql = new Map<string, NodeSqliteAdapter>();
  const shardInstances = new Map<string, VoteShard>();
  const convAlarms = new Map<string, number | null>();
  const shardAlarms = new Map<string, number | null>();

  const makeCtx = (
    sqlMap: Map<string, NodeSqliteAdapter>,
    alarmMap: Map<string, number | null>,
    name: string,
  ) => {
    const adapter = new NodeSqliteAdapter();
    sqlMap.set(name, adapter);
    return {
      storage: {
        sql: adapter,
        transactionSync: <T>(fn: () => T): T => fn(),
        getAlarm: async () => alarmMap.get(name) ?? null,
        setAlarm: async (ts: number) => {
          alarmMap.set(name, ts);
        },
        deleteAlarm: async () => {
          alarmMap.delete(name);
        },
      },
    };
  };

  const env: any = {
    CONVERSATION: {
      getByName: (name: string) => {
        let inst = convInstances.get(name);
        if (!inst) {
          inst = new Conversation(makeCtx(convSql, convAlarms, name) as any, env);
          convInstances.set(name, inst);
        }
        return inst;
      },
    },
    VOTE_SHARD: {
      getByName: (name: string) => {
        let inst = shardInstances.get(name);
        if (!inst) {
          inst = new VoteShard(makeCtx(shardSql, shardAlarms, name) as any, env);
          shardInstances.set(name, inst);
        }
        return inst;
      },
    },
    ...envOverrides,
  };

  async function initPoll(
    id = "secpoll001",
    settingsOverrides: Partial<ConversationSettings> = {},
    seeds = ["Seed statement one", "Seed statement two", "Seed statement three"],
    now = Date.UTC(2026, 11, 9, 10, 0, 0),
  ) {
    const token = "a".repeat(32);
    const hash = await sha256Hex(token);
    const conv = env.CONVERSATION.getByName(`conv:${id}`) as Conversation;
    const settings: ConversationSettings = {
      title: "Security Test Poll",
      description: "Testing DO invariants",
      autoApprove: true,
      allowSubmissions: true,
      openData: false,
      status: "open",
      aiModeration: "off",
      ...settingsOverrides,
    };
    const res = await conv.initConversation(id, settings, seeds, hash, now);
    expect(res.ok).toBe(true);
    return { id, conv, token, hash, sql: convSql.get(`conv:${id}`)! };
  }

  return {
    env,
    convSql,
    convInstances,
    shardSql,
    shardInstances,
    convAlarms,
    shardAlarms,
    initPoll,
  };
}

describe("M-07 & C-F3: Non-mutating reads on uninitialized Durable Objects", () => {
  it("never runs migrate() or creates SQLite tables on read paths for unknown IDs", async () => {
    const h = createDoHarness();
    const conv = h.env.CONVERSATION.getByName("conv:unknown999") as Conversation;
    const sql = h.convSql.get("conv:unknown999")!;
    const pid = crypto.randomUUID();
    const now = Date.UTC(2026, 11, 9, 12, 0, 0);

    expect(await conv.isConversation()).toBe(false);
    expect(await conv.publicInfo()).toBeNull();
    expect(await conv.getHotMetadata(now)).toBeNull();
    expect(await conv.getResults(null, now)).toBeNull();
    expect(await conv.nextStatement(pid, now)).toBeNull();
    expect(await conv.pickNextWithVotedSids(pid, [])).toBeNull();
    expect(await conv.publicStatements()).toBeNull();
    expect((await conv.checkOrStartSynthesis("unknown999", now)).response.status).toBe("unavailable");
    expect((await conv.translateStatement(1, "ja", now)).ok).toBe(false);
    expect((await conv.translateMeta("ja", now)).ok).toBe(false);
    expect((await conv.translateSynthesis("ja", now)).ok).toBe(false);
    expect(await conv.getStatementForTranslation(1)).toBeNull();
    expect(await conv.exportStatementsCsv(null)).toBeNull();
    expect(await conv.exportStatementsCsv(null, true)).toBeNull();
    expect(await conv.exportCommentsCsv(null)).toBeNull();
    expect(await conv.exportTttcCsv(null)).toBeNull();
    expect(await conv.exportVotesCsv(null)).toBeNull();
    expect(await conv.prepareVotesExport(null)).toBeNull();
    expect(await conv.dumpLocalVotesBatch()).toEqual({ votes: [], nextCursor: null });
    expect("error" in (await conv.adminOverview("a".repeat(32)))).toBe(true);
    expect((await conv.issueAdmissionToken(pid, "ip1", now)).ok).toBe(false);
    expect(await conv.verifyAdmissionToken("v1.a.b.1.c", "unknown999", pid, now)).toBe(false);
    expect((await conv.precheckStatementSubmission(pid, "Hello", now, "ip1")).ok).toBe(false);
    expect((await conv.submitStatement(pid, "Hello", now, "ip1")).ok).toBe(false);
    expect((await conv.castVote(pid, 1, 1, now)).ok).toBe(false);
    expect(await conv.checkExportPolicyGen(1)).toBe(false);
    expect(await conv.listRegisteredConversations({ includePrivate: false, limit: 10 })).toEqual({
      conversations: [],
      total: 0,
      nextCursor: null,
    });
    expect((await conv.setConversationListing("unknown999", true, "spam", now)).ok).toBe(false);
    await conv.alarm();

    expect(sql.tableNames()).toEqual([]);

    // Same for uninitialized VoteShard
    const shard = h.env.VOTE_SHARD.getByName("shard:unknown999:0") as VoteShard;
    const sSql = h.shardSql.get("shard:unknown999:0")!;
    expect(await shard.getParticipantVotes(pid)).toEqual([]);
    expect(await shard.dumpVotesBatch()).toEqual({ votes: [], nextCursor: null });
    expect(shard.collectSummary()).toEqual({ totals: [], participantCount: 0 });
    expect(await shard.flushToCoordinator()).toBe(false);
    expect((await shard.getShardStats()).voteCount).toBe(0);
    await shard.alarm();
    expect(sSql.tableNames()).toEqual([]);
  });
});

describe("M-01 / H1: Admission tokens, IP new-PID throttling, and VoteShard burst/volume caps", () => {
  it("issues and verifies HMAC-SHA256 admission tokens with env.ADMISSION_SECRET mixing and never leaks secret in publicInfo", async () => {
    const h = createDoHarness({ ADMISSION_SECRET: "global-pepper-xyz" });
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { id, conv } = await h.initPoll("admit00001", {}, ["S1", "S2"], now);

    const pub = await conv.publicInfo();
    expect(pub).not.toBeNull();
    expect((pub as unknown as Record<string, unknown>).admissionSecret).toBeUndefined();

    const hot = await conv.getHotMetadata(now);
    expect(hot?.admissionSecret).toMatch(/^[0-9a-f]{64}$/);
    expect(hot?.closeGeneration).toBe(0);

    const pid = crypto.randomUUID();
    const issued = await conv.issueAdmissionToken(pid, "iphash-1", now);
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;

    expect(issued.admissionToken.split(".")).toHaveLength(5);
    expect(issued.admissionToken.startsWith(`v1.${id}.${pid}.`)).toBe(true);
    expect(issued.expiresAt).toBe((Math.floor(now / 1000) + 86400) * 1000);

    // Valid verification via DO RPC and pure helper
    expect(await conv.verifyAdmissionToken(issued.admissionToken, id, pid, now + 1000)).toBe(true);
    expect(
      await verifyAdmissionTokenWithSecret(
        issued.admissionToken,
        id,
        pid,
        hot!.admissionSecret!,
        now + 1000,
        "global-pepper-xyz",
      ),
    ).toBe(true);

    // Fails without global pepper, wrong pid, wrong convId, tampered sig, or after expiry
    expect(
      await verifyAdmissionTokenWithSecret(issued.admissionToken, id, pid, hot!.admissionSecret!, now + 1000),
    ).toBe(false);
    expect(await conv.verifyAdmissionToken(issued.admissionToken, id, crypto.randomUUID(), now + 1000)).toBe(false);
    expect(await conv.verifyAdmissionToken(issued.admissionToken, "otherconv1", pid, now + 1000)).toBe(false);
    expect(await conv.verifyAdmissionToken(`${issued.admissionToken}x`, id, pid, now + 1000)).toBe(false);
    expect(await conv.verifyAdmissionToken(issued.admissionToken, id, pid, issued.expiresAt + 1000)).toBe(false);

    // Pure sign/verify roundtrip
    const manual = await signAdmissionToken(id, pid, Math.floor(now / 1000) + 300, hot!.admissionSecret!, "global-pepper-xyz");
    expect(await conv.verifyAdmissionToken(manual, id, pid, now + 1000)).toBe(true);
  });

  it("enforces per-IP new-PID limits (12 without Turnstile, 120 with Turnstile) without charging re-admissions", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv } = await h.initPoll("admitlim01", {}, ["S1"], now);

    const firstPid = crypto.randomUUID();
    expect((await conv.issueAdmissionToken(firstPid, "ip-a", now)).ok).toBe(true);
    for (let i = 0; i < 11; i++) {
      expect((await conv.issueAdmissionToken(crypto.randomUUID(), "ip-a", now)).ok).toBe(true);
    }

    // 13th new PID from same IP without Turnstile -> 429
    const blocked = await conv.issueAdmissionToken(crypto.randomUUID(), "ip-a", now + 1000);
    expect(blocked).toMatchObject({ ok: false, status: 429 });

    // Re-admitting firstPid does NOT consume a new-PID slot -> succeeds!
    const readmit = await conv.issueAdmissionToken(firstPid, "ip-a", now + 1000);
    expect(readmit.ok).toBe(true);

    // With Turnstile verified, cap rises to 120 -> 13th new PID succeeds!
    const withTurnstile = await conv.issueAdmissionToken(crypto.randomUUID(), "ip-a", now + 2000, {
      turnstileVerified: true,
    });
    expect(withTurnstile.ok).toBe(true);

    // After 10-minute window, limit resets
    const afterWindow = await conv.issueAdmissionToken(crypto.randomUUID(), "ip-a", now + 10 * 60 * 1000 + 1);
    expect(afterWindow.ok).toBe(true);
  });

  it("L04-F2: a participant-only pid (no admit_pid row) consumes a new-PID slot but is exempt from the participant cap", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, sql } = await h.initPoll("l04poll0001", {}, ["S1"], now);

    // A bare participants row (created by submitStatement) is not proof of prior admission.
    const participantPid = crypto.randomUUID();
    expect((await conv.submitStatement(participantPid, "Seed a participant row", now, "ip-seed")).ok).toBe(true);
    expect(sql.exec(`SELECT 1 FROM participants WHERE pid = ?`, participantPid).toArray()).toHaveLength(1);
    expect(
      sql.exec(`SELECT total FROM rate_limits WHERE bucket_key = ?`, `admit_pid:${participantPid}`).toArray(),
    ).toHaveLength(0);

    // Fill the 12-per-window budget for ip-fill with genuinely new pids.
    for (let i = 0; i < 12; i++) {
      expect((await conv.issueAdmissionToken(crypto.randomUUID(), "ip-fill", now)).ok).toBe(true);
    }
    // The participant-only pid is throttled like a new pid from the same IP.
    expect(await conv.issueAdmissionToken(participantPid, "ip-fill", now + 1000)).toMatchObject({
      ok: false,
      status: 429,
      code: "admission_rate_limited",
    });

    // From a fresh IP it is admitted and gains its admit_pid row.
    expect((await conv.issueAdmissionToken(participantPid, "ip-fresh", now + 2000)).ok).toBe(true);
    expect(
      sql.exec(`SELECT total FROM rate_limits WHERE bucket_key = ?`, `admit_pid:${participantPid}`).toArray(),
    ).toHaveLength(1);

    // Participant-cap exemption: an already-counted pid is not rejected at the cap.
    const cappedPid = crypto.randomUUID();
    expect((await conv.submitStatement(cappedPid, "Second participant row", now + 3000, "ip-seed-2")).ok).toBe(true);
    sql.exec(
      `INSERT INTO meta (key, value) VALUES ('participantCount', '50000') ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    );
    expect(await conv.issueAdmissionToken(crypto.randomUUID(), "ip-fresh-2", now + 4000)).toMatchObject({
      ok: false,
      status: 400,
      code: "participant_limit",
    });
    expect((await conv.issueAdmissionToken(cappedPid, "ip-fresh-2", now + 5000)).ok).toBe(true);
  });

  it("enforces per-PID 60 votes/min burst cap and shard vote cap in VoteShard.castVote", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const shard = h.env.VOTE_SHARD.getByName(voteShardName("burstpoll1", 0)) as VoteShard;
    const pid = crypto.randomUUID();

    for (let i = 1; i <= SHARD_PID_BURST_MAX; i++) {
      const res = await shard.castVote({
        conversationId: "burstpoll1",
        shardId: 0,
        pid,
        sid: i,
        value: 1,
        now: now + i * 10,
        skipNext: true,
      });
      expect(res.ok).toBe(true);
    }

    // 61st vote within 60s -> 429 vote_rate_limited
    const burstBlocked = await shard.castVote({
      conversationId: "burstpoll1",
      shardId: 0,
      pid,
      sid: 61,
      value: 1,
      now: now + 30_000,
      skipNext: true,
    });
    expect(burstBlocked).toMatchObject({ ok: false, status: 429, code: "vote_rate_limited" });

    // After 60s window expires, voting resumes
    const resumed = await shard.castVote({
      conversationId: "burstpoll1",
      shardId: 0,
      pid,
      sid: 61,
      value: 1,
      now: now + 61_000,
      skipNext: true,
    });
    expect(resumed.ok).toBe(true);

    // M-08: Shard vote cap rejects new ballots once stored voteCount reaches SHARD_MAX_VOTES
    (shard as any).setMeta("voteCount", "50000");
    const capBlocked = await shard.castVote({
      conversationId: "burstpoll1",
      shardId: 0,
      pid: crypto.randomUUID(),
      sid: 99,
      value: 1,
      now: now + 62_000,
      skipNext: true,
    });
    expect(capBlocked).toMatchObject({ ok: false, status: 400, code: "vote_limit" });
  });
});

describe("M-02 / H2, M-34, and M-58: Atomic precheck slot claim, fail-closed AI moderation, settings revision guard", () => {
  it("atomically claims rate-limit slot in precheckStatementSubmission without double-charging on submitStatement", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv } = await h.initPoll("h2poll0001", { aiModeration: "auto", autoApprove: true }, ["Seed"], now);
    const pid = crypto.randomUUID();

    // 3 prechecks succeed and atomically claim all 3 slots for this PID; 4th is rejected BEFORE AI moderation runs!
    const p1 = await conv.precheckStatementSubmission(pid, "Idea alpha", now, "ip-1");
    const p2 = await conv.precheckStatementSubmission(pid, "Idea beta", now, "ip-1");
    const p3 = await conv.precheckStatementSubmission(pid, "Idea gamma", now, "ip-1");
    const p4 = await conv.precheckStatementSubmission(pid, "Idea delta", now, "ip-1");

    expect(p1.ok).toBe(true);
    expect(p2.ok).toBe(true);
    expect(p3.ok).toBe(true);
    expect(p4).toMatchObject({ ok: false, status: 429, code: "rate_limited" });
    if (!p1.ok || !p2.ok || !p3.ok) return;
    expect(p1.slotClaimed).toBe(true);
    expect(p1.settingsRevision).toBe(0);

    // Submitting all 3 with slotClaimed: true does NOT double-charge -> all 3 succeed!
    const approveDecision = {
      decision: "approve" as const,
      code: "ok",
      scores: {
        safeCivil: 0.99,
        noPiiOrPromo: 0.99,
        onTopic: 0.95,
        clearClaim: 0.95,
        semanticDup: 0.05,
        langConfidence: 0.95,
      },
      clairicFlagged: false,
      detectedLang: "en" as const,
      moderationNote: "{}",
    };

    const s1 = await conv.submitStatement(pid, "Idea alpha", now, "ip-1", null, approveDecision, {
      slotClaimed: p1.slotClaimed,
      expectedSettingsRev: p1.settingsRevision,
    });
    const s2 = await conv.submitStatement(pid, "Idea beta", now, "ip-1", null, approveDecision, {
      slotClaimed: p2.slotClaimed,
      expectedSettingsRev: p2.settingsRevision,
    });
    const s3 = await conv.submitStatement(pid, "Idea gamma", now, "ip-1", null, approveDecision, {
      slotClaimed: p3.slotClaimed,
      expectedSettingsRev: p3.settingsRevision,
    });
    expect(s1).toMatchObject({ ok: true, status: "approved" });
    expect(s2).toMatchObject({ ok: true, status: "approved" });
    expect(s3).toMatchObject({ ok: true, status: "approved" });
  });

  it("M-34 & M-58: holds pending when aiModeration !== off and aiDecision is absent, or when settingsRevision changed mid-flight", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, token } = await h.initPoll("m34m58poll", { aiModeration: "auto", autoApprove: true }, ["Seed"], now);

    // M-34: aiModeration is "auto" and autoApprove is true, but aiDecision is undefined -> MUST hold "pending"!
    const noAiRes = await conv.submitStatement(crypto.randomUUID(), "Unmoderated fallback attempt", now, "ip-2", null, undefined);
    expect(noAiRes).toMatchObject({ ok: true, status: "pending" });

    // M-58: precheck sees settingsRevision=0, then admin changes settings before submitStatement -> MUST hold "pending"!
    const pid = crypto.randomUUID();
    const pre = await conv.precheckStatementSubmission(pid, "Mid-flight policy shift", now, "ip-3");
    expect(pre.ok).toBe(true);
    if (!pre.ok) return;

    await conv.updateSettings(token, { autoApprove: false }, false, now + 100);

    const submitted = await conv.submitStatement(
      pid,
      "Mid-flight policy shift",
      now + 200,
      "ip-3",
      null,
      {
        decision: "approve",
        code: "ok",
        scores: {
          safeCivil: 0.99,
          noPiiOrPromo: 0.99,
          onTopic: 0.99,
          clearClaim: 0.99,
          semanticDup: 0.01,
          langConfidence: 0.99,
        },
        clairicFlagged: false,
        detectedLang: "en",
        moderationNote: "{}",
      },
      { slotClaimed: true, expectedSettingsRev: pre.settingsRevision },
    );
    expect(submitted).toMatchObject({ ok: true, status: "pending" });
  });
});

describe("M-05: Per-IP creation limiter and trusted operator exemption", () => {
  it("enforces per-IP 3/hour and 8/day BEFORE global cap and exempts trusted operators", async () => {
    const h = createDoHarness();
    const limiter = h.env.CONVERSATION.getByName("creation-limiter") as Conversation;
    const t0 = Date.UTC(2026, 11, 9, 0, 0, 0);

    // Trusted operator bypasses all caps and consumes 0 anonymous quota
    for (let i = 0; i < 15; i++) {
      expect((await limiter.reserveCreation(t0 + i * 1000, { trusted: true })).ok).toBe(true);
    }

    // Attacker IP-1 hits per-IP hourly limit after 3 creations (cannot starve global 10/h cap)
    expect((await limiter.reserveCreation(t0 + 1000, { ipHash: "ip-attacker" })).ok).toBe(true);
    expect((await limiter.reserveCreation(t0 + 2000, { ipHash: "ip-attacker" })).ok).toBe(true);
    expect((await limiter.reserveCreation(t0 + 3000, { ipHash: "ip-attacker" })).ok).toBe(true);
    expect((await limiter.reserveCreation(t0 + 4000, { ipHash: "ip-attacker" })).ok).toBe(false);

    // Legitimate IPs still get the remaining 7 global hourly slots
    for (let i = 0; i < 7; i++) {
      expect((await limiter.reserveCreation(t0 + 5000 + i * 100, { ipHash: `ip-user-${i}` })).ok).toBe(true);
    }
    // 11th anonymous creation in same hour hits global 10/h cap
    expect((await limiter.reserveCreation(t0 + 6000, { ipHash: "ip-user-extra" })).ok).toBe(false);

    // Trusted operator STILL succeeds even while global anonymous cap is saturated!
    expect((await limiter.reserveCreation(t0 + 6500, { trusted: true })).ok).toBe(true);

    // Attacker IP-1 across later hours hits 8/day cap (3 + 3 + 2 = 8, 9th blocked)
    const h1 = t0 + 2 * 60 * 60 * 1000;
    expect((await limiter.reserveCreation(h1 + 1, { ipHash: "ip-attacker" })).ok).toBe(true);
    expect((await limiter.reserveCreation(h1 + 2, { ipHash: "ip-attacker" })).ok).toBe(true);
    expect((await limiter.reserveCreation(h1 + 3, { ipHash: "ip-attacker" })).ok).toBe(true);

    const h2 = t0 + 4 * 60 * 60 * 1000;
    expect((await limiter.reserveCreation(h2 + 1, { ipHash: "ip-attacker" })).ok).toBe(true);
    expect((await limiter.reserveCreation(h2 + 2, { ipHash: "ip-attacker" })).ok).toBe(true);
    expect((await limiter.reserveCreation(h2 + 3, { ipHash: "ip-attacker" })).ok).toBe(false);
  });
});

describe("M-10, M-12, C-F4: Translation upsert deduplication/caps and admin refresh cooldowns/validation", () => {
  it("M-10: deduplicates canonical (sid, locale) pairs pre-transaction and rejects > 2,000 items", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, token } = await h.initPoll("m10poll001", {}, ["Seed A", "Seed B"], now);

    // Aliases zh / zh-Hant-TW / zh-TW collapse to ONE canonical (sid=1, lang="zh-TW") write
    const dedupRes = await conv.upsertTranslations(
      token,
      {
        statementTranslations: [
          { sid: 1, lang: "zh", text: "第一版" },
          { sid: 1, lang: "zh-Hant-TW", text: "第二版" },
          { sid: 1, lang: "zh-TW", text: "最終版" },
        ],
      },
      now,
    );
    expect(dedupRes.ok).toBe(true);
    if (dedupRes.ok) {
      expect(dedupRes.updatedStatements).toBe(1);
    }

    // Over 2,000 items rejected before transaction
    const huge = Array.from({ length: 2001 }, (_, i) => ({
      sid: 1,
      lang: "ja",
      text: `Item ${i}`,
    }));
    const cappedRes = await conv.upsertTranslations(token, { statementTranslations: huge }, now);
    expect(cappedRes.ok).toBe(false);
    if (!cappedRes.ok) {
      expect(cappedRes.status).toBe(400);
    }
  });

  it("M-12 & C-F4: rejects invalid/empty sids filters and enforces 60s translation / 5m synthesis cooldowns", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { id, conv, token } = await h.initPoll("m12poll001", {}, ["Seed 1", "Seed 2"], now);

    // C-F4: empty or invalid sids arrays rejected 400 (never fall back to full refresh)
    expect(await conv.listSidsForTranslationRefresh(token, [], true, false, now)).toMatchObject({
      ok: false,
      status: 400,
      code: "invalid_sids",
    });
    expect(await conv.listSidsForTranslationRefresh(token, [-1, 0], true, false, now)).toMatchObject({
      ok: false,
      status: 400,
      code: "invalid_sids",
    });

    // Valid translation refresh succeeds, second within 60s returns 429, after 60s succeeds
    const tr1 = await conv.prepareTranslationRefresh(token, [1], false, false, now);
    expect(tr1).toEqual({ ok: true, sids: [1] });
    const tr2 = await conv.prepareTranslationRefresh(token, [1], false, false, now + 5_000);
    expect(tr2).toMatchObject({ ok: false, status: 429, code: "rate_limited" });
    const tr3 = await conv.prepareTranslationRefresh(
      token,
      [1],
      false,
      false,
      now + TRANSLATION_REFRESH_COOLDOWN_MS + 1,
    );
    expect(tr3).toEqual({ ok: true, sids: [1] });

    // M-12: forceSynthesisRefresh enforces 60-second cooldown
    const sr1 = await conv.forceSynthesisRefresh(token, id, now);
    expect(sr1.ok).toBe(true);
    const sr2 = await conv.forceSynthesisRefresh(token, id, now + 5_000);
    expect(sr2).toMatchObject({ ok: false, status: 429, code: "rate_limited" });
    const sr3 = await conv.forceSynthesisRefresh(token, id, now + SYNTHESIS_FORCE_REFRESH_COOLDOWN_MS + 1);
    expect(sr3.ok).toBe(true);
  });
});

describe("M-14, M-15, C-F7, M-59: Public CSV filtering, timestamp coarsening, openData cutoff, and mid-stream revocation", () => {
  it("M-14: filters public openData statements.csv and comments.csv to approved only while admins see all statuses", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, token, sql } = await h.initPoll("m14poll001", { openData: true, autoApprove: false }, ["Approved seed"], now);

    sql.exec(
      `INSERT INTO statements (text, submitter_pid, status, is_seed, created_at) VALUES (?, ?, 'pending', 0, ?)`,
      "Secret pending text",
      crypto.randomUUID(),
      now + 1000,
    );
    sql.exec(
      `INSERT INTO statements (text, submitter_pid, status, is_seed, created_at) VALUES (?, ?, 'rejected', 0, ?)`,
      "Secret rejected PII",
      crypto.randomUUID(),
      now + 2000,
    );

    const pubStmts = await conv.exportStatementsCsv(null);
    expect(pubStmts).toContain("Approved seed");
    expect(pubStmts).not.toContain("Secret pending text");
    expect(pubStmts).not.toContain("Secret rejected PII");

    const pubComments = await conv.exportCommentsCsv(null);
    expect(pubComments).toContain("Approved seed");
    expect(pubComments).not.toContain("Secret pending text");
    expect(pubComments).not.toContain("Secret rejected PII");

    // Admin with valid token STILL gets all statuses
    const adminStmts = await conv.exportStatementsCsv(token);
    expect(adminStmts).toContain("Approved seed");
    expect(adminStmts).toContain("Secret pending text");
    expect(adminStmts).toContain("Secret rejected PII");

    const adminComments = await conv.exportCommentsCsv(token);
    expect(adminComments).toContain("Secret pending text");
    expect(adminComments).toContain("Secret rejected PII");
  });

  it("M-15 & C-F7 & M-59: excludes private-era votes, coarsens public vote timestamps, and revokes in-flight exports when openData turns off", async () => {
    const h = createDoHarness();
    const t0 = Date.UTC(2026, 11, 9, 10, 15, 22, 456);
    const { id, conv, token } = await h.initPoll("m15poll001", { openData: false }, ["S1", "S2"], t0);

    // Cast private-era vote on a shard AND locally before openData is enabled
    const pidPrivate = crypto.randomUUID();
    const shardIdPrivate = shardIndexForPid(pidPrivate, 16);
    const shardPrivate = h.env.VOTE_SHARD.getByName(voteShardName(id, shardIdPrivate)) as VoteShard;
    await shardPrivate.castVote({
      conversationId: id,
      shardId: shardIdPrivate,
      pid: pidPrivate,
      sid: 1,
      value: 1,
      now: t0 + 1000,
      skipNext: true,
    });
    await shardPrivate.flushToCoordinator();

    // Admin flips openData ON at tToggle
    const tToggle = t0 + 60_000;
    await conv.updateSettings(token, { openData: true }, false, tToggle);

    // Cast public-era vote AFTER openData enabled
    const pidPublic = crypto.randomUUID();
    const shardIdPublic = shardIndexForPid(pidPublic, 16);
    const shardPublic = h.env.VOTE_SHARD.getByName(voteShardName(id, shardIdPublic)) as VoteShard;
    const tPublicVote = tToggle + 5_432;
    await shardPublic.castVote({
      conversationId: id,
      shardId: shardIdPublic,
      pid: pidPublic,
      sid: 2,
      value: -1,
      now: tPublicVote,
      skipNext: true,
    });
    await shardPublic.flushToCoordinator();

    // Public export: ONLY post-toggle vote, coarsened to UTC day (no millisecond precision!)
    const pubCsv = await conv.exportVotesCsv(null);
    expect(pubCsv).not.toBeNull();
    const pubLines = pubCsv!.trim().split("\n");
    expect(pubLines).toHaveLength(2); // header + 1 post-toggle vote
    expect(pubLines[1]).toContain(",2,-1,2026-12-09T00:00:00.000Z");
    expect(pubCsv).not.toContain(".456Z");
    expect(pubCsv).not.toContain("10:16:");

    // Admin export: ALL votes (both private-era & public-era) with exact timestamps
    const adminCsv = await conv.exportVotesCsv(token);
    expect(adminCsv).not.toBeNull();
    expect(adminCsv!.trim().split("\n")).toHaveLength(3);
    expect(adminCsv).toContain(new Date(tPublicVote).toISOString());

    // C-F7 & M-59: Start a public paginated export, then flip openData OFF mid-stream
    const prep = await conv.prepareVotesExport(null);
    expect(prep).not.toBeNull();
    expect(prep!.isAdmin).toBe(false);
    expect(await conv.checkExportPolicyGen(prep!.exportPolicyGen)).toBe(true);

    await conv.updateSettings(token, { openData: false }, false, tToggle + 10_000);

    // In-flight public export is IMMEDIATELY revoked on Conversation AND VoteShard!
    expect(await conv.checkExportPolicyGen(prep!.exportPolicyGen)).toBe(false);
    const revokedLocal = await conv.dumpLocalVotesBatch(0, 100, {
      expectedExportPolicyGen: prep!.exportPolicyGen,
      isAdmin: false,
    });
    expect(revokedLocal.revoked).toBe(true);
    expect(revokedLocal.votes).toEqual([]);

    const revokedShard = await shardPublic.dumpVotesBatch(0, 100, {
      expectedExportPolicyGen: prep!.exportPolicyGen,
      isAdmin: false,
    });
    expect(revokedShard.revoked).toBe(true);
    expect(revokedShard.votes).toEqual([]);
  });

  it("M-15 regression: poll toggled openData true -> false -> true does not retroactively export votes cast while private", async () => {
    const h = createDoHarness();
    const t0 = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { id, conv, token } = await h.initPoll("m15toggle1", { openData: true }, ["S1", "S2", "S3"], t0);

    // 1. Toggle openData OFF at t1 -> enters private era
    const tOff = t0 + 10_000;
    await conv.updateSettings(token, { openData: false }, false, tOff);

    // 2. Cast private-era vote at t2 while openData is OFF
    const pidPrivate = crypto.randomUUID();
    const shardIdPrivate = shardIndexForPid(pidPrivate, 16);
    const shardPrivate = h.env.VOTE_SHARD.getByName(voteShardName(id, shardIdPrivate)) as VoteShard;
    await shardPrivate.castVote({
      conversationId: id,
      shardId: shardIdPrivate,
      pid: pidPrivate,
      sid: 1,
      value: 1,
      now: tOff + 5_000,
      skipNext: true,
    });
    await shardPrivate.flushToCoordinator();

    // 3. Re-enable openData ON at t3 -> openDataEnabledAt = t3, openDataInitiallyEnabled is now "0"
    const tReopen = tOff + 20_000;
    await conv.updateSettings(token, { openData: true }, false, tReopen);

    // 4. Cast new public-era vote at t4 > t3
    const pidPublic = crypto.randomUUID();
    const shardIdPublic = shardIndexForPid(pidPublic, 16);
    const shardPublic = h.env.VOTE_SHARD.getByName(voteShardName(id, shardIdPublic)) as VoteShard;
    await shardPublic.castVote({
      conversationId: id,
      shardId: shardIdPublic,
      pid: pidPublic,
      sid: 2,
      value: -1,
      now: tReopen + 5_000,
      skipNext: true,
    });
    await shardPublic.flushToCoordinator();

    // Public export MUST set openDataEnabledAt = tReopen and exclude the private-era vote on sid=1!
    const prep = await conv.prepareVotesExport(null);
    expect(prep).not.toBeNull();
    expect(prep!.openDataEnabledAt).toBe(tReopen);

    const pubCsv = await conv.exportVotesCsv(null);
    expect(pubCsv).not.toBeNull();
    const pubLines = pubCsv!.trim().split("\n");
    expect(pubLines).toHaveLength(2); // header + only sid=2 post-re-enable vote
    expect(pubLines[1]).toContain(",2,-1,2026-12-09T00:00:00.000Z");

    // Admin export still retrieves both historical and post-re-enable votes
    const adminCsv = await conv.exportVotesCsv(token);
    expect(adminCsv!.trim().split("\n")).toHaveLength(3);
  });

  it("X03-F4: non-admin votes export excludes votes on statements rejected after voting, admin export keeps them", async () => {
    const h = createDoHarness();
    const t0 = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { id, conv, token, sql } = await h.initPoll("x03f4poll1", { openData: true }, ["S1", "S2"], t0);

    // One shard vote per statement, plus one local vote per statement.
    const pid = crypto.randomUUID();
    const shardId = shardIndexForPid(pid, 16);
    const shard = h.env.VOTE_SHARD.getByName(voteShardName(id, shardId)) as VoteShard;
    for (const sid of [1, 2]) {
      expect(
        (
          await shard.castVote({
            conversationId: id,
            shardId,
            pid,
            sid,
            value: 1,
            now: t0 + 1000,
            skipNext: true,
          })
        ).ok,
      ).toBe(true);
    }
    await shard.flushToCoordinator();
    const localPid = crypto.randomUUID();
    sql.exec(`INSERT INTO participants (pid, seq, created_at, last_seen) VALUES (?, ?, ?, ?)`, localPid, 99, t0, t0);
    for (const sid of [1, 2]) {
      sql.exec(`INSERT INTO votes (pid, sid, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, localPid, sid, -1, t0 + 1000, t0 + 1000);
    }

    // Admin rejects statement 1 after the votes were cast.
    expect((await conv.moderateStatement(token, 1, "reject")).ok).toBe(true);

    const prep = await conv.prepareVotesExport(null);
    expect(prep?.approvedSids).toEqual([2]);

    const sidSet = (csv: string | null) =>
      new Set((csv ?? "").trim().split("\n").slice(1).filter(Boolean).map((line) => line.split(",")[1]));
    expect(sidSet(await conv.exportVotesCsv(null))).toEqual(new Set(["2"]));
    expect(sidSet(await conv.exportVotesCsv(token))).toEqual(new Set(["1", "2"]));
  });
});

describe("L10-F3 remainder: updateSettings sanitizes title and description like creation", () => {
  it("sanitizes a new title and description (keeping line breaks) and rejects a title that sanitizes to empty", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, token } = await h.initPoll("l10f3settings1", {}, ["S1"], now);

    const updated = await conv.updateSettings(
      token,
      {
        title: "New\u202E\u200B Title\u061C",
        description: "First\u061Ctag\u{E0061}\nSecond\u180E line\u202E",
      },
      false,
      now + 1000,
    );
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.settings.title).toBe("New Title");
    expect(updated.settings.description).toBe("Firsttag\nSecond line");

    const emptied = await conv.updateSettings(token, { title: "\u202E\u200B\u061C" }, false, now + 2000);
    expect(emptied).toEqual({ ok: false, error: "title is required", status: 400 });
    expect((await conv.publicInfo())?.title).toBe("New Title");
  });
});

describe("M-16: Public /results single-vote timing-differencing guard", () => {
  it("defers public snapshot refresh until >= 3 new votes, >= 3 new voters, or >= 60s elapsed", async () => {
    const h = createDoHarness();
    const t0 = Date.UTC(2026, 11, 9, 10, 0, 0);
    // Use Conversation without setAlarm so computeResults exercises synchronous refresh guard directly
    const adapter = new NodeSqliteAdapter();
    const ctx = {
      storage: {
        sql: adapter,
        transactionSync: <T>(fn: () => T): T => fn(),
      },
    } as any;
    const conv = new Conversation(ctx, {} as Env);
    const hash = await sha256Hex("b".repeat(32));
    await conv.initConversation(
      "m16poll001",
      {
        title: "Timing Guard",
        description: "",
        autoApprove: true,
        allowSubmissions: true,
        openData: false,
        status: "open",
      },
      ["S1", "S2", "S3", "S4"],
      hash,
      t0,
    );

    // Seed initial 4 voters (12 votes) and compute initial snapshot at t0
    for (let i = 0; i < 4; i++) {
      const pid = crypto.randomUUID();
      await conv.castVote(pid, 1, i < 2 ? 1 : -1, t0);
      await conv.castVote(pid, 2, i < 2 ? 1 : -1, t0);
      await conv.castVote(pid, 3, i < 2 ? -1 : 1, t0);
    }
    const r0 = await conv.getResults(null, t0);
    expect(r0?.result.nVotes).toBe(12);

    // 1 new vote at t0 + 20s (< 60s, voteDelta = 1 < 3) -> MUST NOT reveal single-vote delta!
    const singleVoter = crypto.randomUUID();
    await conv.castVote(singleVoter, 1, 1, t0 + 20_000);
    const r1 = await conv.getResults(null, t0 + 25_000);
    expect(r1?.result.nVotes).toBe(12);

    // 2nd new vote (voteDelta = 2 < 3) -> still deferred!
    await conv.castVote(singleVoter, 2, 1, t0 + 26_000);
    const r2 = await conv.getResults(null, t0 + 30_000);
    expect(r2?.result.nVotes).toBe(12);

    // 3rd new vote (voteDelta = 3 >= 3) -> refreshes snapshot!
    await conv.castVote(singleVoter, 3, 1, t0 + 31_000);
    const r3 = await conv.getResults(null, t0 + 35_000);
    expect(r3?.result.nVotes).toBe(15);

    // Another single vote, then >= 60s elapses -> refreshes after 60s defer window!
    await conv.castVote(singleVoter, 4, 1, t0 + 36_000);
    const r4Early = await conv.getResults(null, t0 + 55_000);
    expect(r4Early?.result.nVotes).toBe(15);
    const r4After60s = await conv.getResults(null, t0 + 35_000 + 60_000);
    expect(r4After60s?.result.nVotes).toBe(16);
  });
});

describe("M-23, M-24, M-27, M-28, M-30, M-35, M-38, M-52, M-60", () => {
  it("M-23: tracks closeGeneration on close/reopen/rejection and rejects stale cross-isolate shard votes", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { id, conv, token } = await h.initPoll("m23poll001", {}, ["S1", "S2"], now);

    const pid = crypto.randomUUID();
    const shardId = shardIndexForPid(pid, 16);
    const shard = h.env.VOTE_SHARD.getByName(voteShardName(id, shardId)) as VoteShard;

    const meta0 = await conv.getHotMetadata(now);
    expect(meta0?.closeGeneration).toBe(0);

    expect(
      (
        await shard.castVote({
          conversationId: id,
          shardId,
          pid,
          sid: 1,
          value: 1,
          now,
          skipNext: true,
          expectedCloseGeneration: 0,
        })
      ).ok,
    ).toBe(true);
    await shard.flushToCoordinator();

    // Admin rejects statement 2 -> closeGeneration increments to 1, pushed to shard
    await conv.moderateStatement(token, 2, "reject");
    const meta1 = await conv.getHotMetadata(now + 100);
    expect(meta1?.closeGeneration).toBe(1);

    // Stale isolate still sending expectedCloseGeneration=0 gets 409!
    const staleReject = await shard.castVote({
      conversationId: id,
      shardId,
      pid,
      sid: 2,
      value: 1,
      now: now + 200,
      skipNext: true,
      expectedCloseGeneration: 0,
    });
    expect(staleReject).toMatchObject({ ok: false, status: 409, code: "stale_close_generation" });

    // Admin closes poll -> closeGeneration increments to 2, closed=true pushed to ALL shards
    await conv.updateSettings(token, { status: "closed" }, false, now + 300);
    const closedVote = await shard.castVote({
      conversationId: id,
      shardId,
      pid,
      sid: 1,
      value: -1,
      now: now + 400,
      skipNext: true,
      expectedCloseGeneration: 1,
    });
    expect(closedVote).toMatchObject({ ok: false, status: 400, code: "conversation_closed" });

    // Reopening increments closeGeneration to 3 -> fresh expectedCloseGeneration=3 succeeds!
    await conv.updateSettings(token, { status: "open" }, false, now + 500);
    const meta3 = await conv.getHotMetadata(now + 600);
    expect(meta3?.closeGeneration).toBe(3);
    const reopenedVote = await shard.castVote({
      conversationId: id,
      shardId,
      pid,
      sid: 1,
      value: -1,
      now: now + 700,
      skipNext: true,
      expectedCloseGeneration: 3,
    });
    expect(reopenedVote.ok).toBe(true);
  });

  it("M-24: sanitizeAltUrl rejects protocol-relative, backslash, and arbitrary external origins", () => {
    expect(sanitizeAltUrl("/c/abc1234567")).toBe("/c/abc1234567");
    expect(sanitizeAltUrl("/r/abc1234567?lang=en")).toBe("/r/abc1234567?lang=en");
    expect(sanitizeAltUrl("https://polis.tw/c/abc1234567")).toBe("https://polis.tw/c/abc1234567");
    expect(sanitizeAltUrl("https://en.polis.tw/c/abc1234567")).toBe("https://en.polis.tw/c/abc1234567");

    expect(sanitizeAltUrl("//evil.example/phish")).toBe("");
    expect(sanitizeAltUrl("/\\evil.example/phish")).toBe("");
    expect(sanitizeAltUrl("https://evil.example/phish")).toBe("");
    expect(sanitizeAltUrl("https://evilpolis.tw/phish")).toBe("");
    expect(sanitizeAltUrl("http://polis.tw/c/abc1234567")).toBe("");
    expect(sanitizeAltUrl("https://user:pass@polis.tw/c/abc1234567")).toBe("");
    expect(sanitizeAltUrl("javascript:alert(1)")).toBe("");
  });

  it("M-27: caps touchCache at 10,000 entries in both Conversation and VoteShard", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv } = await h.initPoll("m27poll001", {}, ["S1"], now);
    for (let i = 0; i < 10_200; i++) {
      (conv as any).setTouchCache(`pid-${i}`, now + i);
    }
    expect(((conv as any).touchCache as Map<string, number>).size).toBe(10_000);
    expect(((conv as any).touchCache as Map<string, number>).has("pid-0")).toBe(false);
    expect(((conv as any).touchCache as Map<string, number>).has("pid-10199")).toBe(true);

    const shard = h.env.VOTE_SHARD.getByName("shard:m27poll001:0") as VoteShard;
    for (let i = 0; i < 10_200; i++) {
      (shard as any).setTouchCache(`pid-${i}`, now + i);
    }
    expect(((shard as any).touchCache as Map<string, number>).size).toBe(10_000);
  });

  it("M-28: transient registry failure does not fail initConversation/updateSettings and retries via alarm()", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const registry = h.env.CONVERSATION.getByName("conversation-registry") as Conversation;
    const regSpy = vi.spyOn(registry, "registerConversation").mockRejectedValueOnce(new Error("transient registry down"));

    const { id, conv, token } = await h.initPoll("m28poll001", { openData: true }, ["S1"], now);
    const listedTitle = async () =>
      (await registry.listRegisteredConversations({ includePrivate: false, limit: 10 })).conversations[0]?.title;
    expect(await listedTitle()).toBeUndefined();
    expect(h.convAlarms.get(`conv:${id}`)).not.toBeNull();

    // Alarm retries and succeeds cleanly
    await conv.alarm();
    expect(await listedTitle()).toBe("Security Test Poll");
    expect(regSpy).toHaveBeenCalledTimes(2);

    // Same resilience on updateSettings
    regSpy.mockRejectedValueOnce(new Error("transient registry down again"));
    const updated = await conv.updateSettings(token, { title: "Updated Title" }, false, now + 5000);
    expect(updated.ok).toBe(true);
    expect(await listedTitle()).toBe("Security Test Poll");
    await conv.alarm();
    expect(await listedTitle()).toBe("Updated Title");
  });

  it.each([false, true])("the public directory follows the votes (results read before the alarm: %s)", async (readFirst) => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { id, conv } = await h.initPoll("dircount01", { openData: true }, ["S1", "S2"], now);
    const registry = h.env.CONVERSATION.getByName("conversation-registry") as Conversation;
    const listed = async () =>
      (await registry.listRegisteredConversations({ includePrivate: false, limit: 10 })).conversations[0]?.counts;
    expect(await listed()).toEqual({ statements: 2, participants: 0, votes: 0 });

    const shard = h.env.VOTE_SHARD.getByName(voteShardName(id, 0)) as VoteShard;
    for (const [round, pid] of [crypto.randomUUID(), crypto.randomUUID()].entries()) {
      for (const sid of [1, 2]) {
        const vote = await shard.castVote({ conversationId: id, shardId: 0, pid, sid, value: 1, now: now + 1000 + round, skipNext: true });
        expect(vote.ok).toBe(true);
      }
      await shard.alarm();
      if (readFirst) await conv.getResults(null, now + 2000 + round);
      await conv.alarm();
      expect(await listed()).toEqual({ statements: 2, participants: round + 1, votes: 2 * (round + 1) });
    }
  });

  it("a directory snapshot that arrives late does not relist a poll whose openData was withdrawn", async () => {
    const h = createDoHarness();
    const { conv, token } = await h.initPoll("dirlate001", { openData: true }, ["S1"]);
    const registry = h.env.CONVERSATION.getByName("conversation-registry") as Conversation;
    const listed = async () => (await registry.listRegisteredConversations({ includePrivate: false, limit: 10 })).total;
    const before = (await conv.publicInfo())!;
    const sentAt = Date.now() - 1000;
    expect(await listed()).toBe(1);

    expect((await conv.updateSettings(token, { openData: false }, false, Date.now())).ok).toBe(true);
    expect(await listed()).toBe(0);
    await registry.registerConversation(before, sentAt);
    expect(await listed()).toBe(0);
  });

  it("M-30: persists shardCount at initConversation even if env.VOTE_SHARD_COUNT changes later", async () => {
    const h = createDoHarness({ VOTE_SHARD_COUNT: "12" });
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv } = await h.initPoll("m30poll001", {}, ["S1"], now);

    expect((await conv.getHotMetadata(now))?.shardCount).toBe(12);
    // Operator later changes env.VOTE_SHARD_COUNT to 4
    h.env.VOTE_SHARD_COUNT = "4";
    expect((await conv.getHotMetadata(now + 1000))?.shardCount).toBe(12);
  });

  it("M-35 & M-38: takedownConversation closes/delists poll and rotateAdminToken rotates credentials safely", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { id, conv, token } = await h.initPoll("m35poll001", { openData: true }, ["S1"], now);
    const registry = h.env.CONVERSATION.getByName("conversation-registry") as Conversation;

    // M-38: rotateAdminToken rejects wrong current token & invalid hash, then rotates cleanly
    const newToken = "f".repeat(32);
    const newHash = await sha256Hex(newToken);
    expect((await conv.rotateAdminToken("wrong", newHash, now)).ok).toBe(false);
    expect((await conv.rotateAdminToken(token, "not-a-sha256", now)).ok).toBe(false);
    expect((await conv.rotateAdminToken(token, newHash, now)).ok).toBe(true);

    // Old token rejected, new token accepted
    expect("error" in (await conv.adminOverview(token))).toBe(true);
    expect("error" in (await conv.adminOverview(newToken))).toBe(false);

    // M-35: takedownConversation closes poll, disables openData, and delists from registry
    const td = await conv.takedownConversation("Code of Conduct violation", now + 1000);
    expect(td.ok).toBe(true);
    const info = await conv.publicInfo();
    expect(info?.status).toBe("closed");
    expect(info?.openData).toBe(false);
    expect(info?.allowSubmissions).toBe(false);

    const pubList = await registry.listRegisteredConversations({ includePrivate: false, limit: 20 });
    expect(pubList.conversations.some((c) => c.id === id)).toBe(false);
    const adminList = await registry.listRegisteredConversations({
      includePrivate: true,
      includeDelisted: true,
      limit: 20,
    });
    const entry = adminList.conversations.find((c) => c.id === id);
    expect(entry?.delisted).toBe(true);
    expect(entry?.delistedReason).toBe("Code of Conduct violation");
  });

  it("L06-F1: conversation admin cannot re-open or mutate a taken-down poll; only a trusted open lifts the takedown", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, token } = await h.initPoll("l06poll0001", { openData: true }, ["S1"], now);

    expect((await conv.takedownConversation("Code of Conduct violation", now + 1000)).ok).toBe(true);

    // Read-only admin access stays available while taken down.
    expect("error" in (await conv.adminOverview(token))).toBe(false);

    // The conversation admin token cannot re-open the poll or mutate it.
    const reopen = await conv.updateSettings(
      token,
      { status: "open", allowSubmissions: true, openData: true },
      false,
      now + 2000,
    );
    expect(reopen).toMatchObject({ ok: false, error: "conversation taken down", status: 403 });
    expect((await conv.publicInfo())?.status).toBe("closed");
    expect(await conv.addSeedStatement(token, "Sneaky seed", now + 3000)).toMatchObject({
      ok: false,
      error: "conversation taken down",
      status: 403,
    });

    // A trusted call that does not set status to "open" does not lift the takedown.
    expect((await conv.updateSettings(token, { title: "Still taken down" }, true, now + 4000)).ok).toBe(true);
    expect(
      await conv.updateSettings(token, { status: "open" }, false, now + 5000),
    ).toMatchObject({ ok: false, error: "conversation taken down", status: 403 });

    // Only a trusted "open" lifts the takedown and clears it for the poll admin.
    const lifted = await conv.updateSettings(token, { status: "open" }, true, now + 6000);
    expect(lifted.ok).toBe(true);
    expect((await conv.publicInfo())?.status).toBe("open");
    expect((await conv.updateSettings(token, { title: "Reopened by admin" }, false, now + 7000)).ok).toBe(true);
  });

  it("M-52: verifyAdmin uses crypto.subtle.timingSafeEqual when available", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, token } = await h.initPoll("m52poll001", {}, ["S1"], now);

    const mockTse = vi.fn((a: ArrayBufferView, b: ArrayBufferView) => {
      const ua = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
      const ub = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
      if (ua.length !== ub.length) return false;
      return ua.every((v, idx) => v === ub[idx]);
    });
    const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: typeof mockTse };
    const prev = subtle.timingSafeEqual;
    subtle.timingSafeEqual = mockTse;
    try {
      expect("error" in (await conv.adminOverview(token))).toBe(false);
      expect("error" in (await conv.adminOverview("wrong-token"))).toBe(true);
      expect(mockTse).toHaveBeenCalledTimes(2);
    } finally {
      if (prev === undefined) delete subtle.timingSafeEqual;
      else subtle.timingSafeEqual = prev;
    }
  });

  it("M-60: prunes expired ip:, admit_ip:, admit_pid:, and old pid: rows on daily salt rollover", async () => {
    const h = createDoHarness();
    const day1 = Date.UTC(2026, 11, 9, 10, 0, 0);
    const day2 = Date.UTC(2026, 11, 10, 10, 0, 0);
    const { conv, sql } = await h.initPoll("m60poll001", {}, ["S1"], day1);

    await conv.getHotMetadata(day1);
    sql.exec(
      `INSERT INTO rate_limits (bucket_key, count, window_start, total) VALUES
         ('ip:2026-12-09:oldhash', 3, ?, 3),
         ('admit_ip:staleip', 5, ?, 5),
         ('pid:very-old-pid', 1, ?, 1),
         ('pid:recent-pid', 2, ?, 2)`,
      day1,
      day1 - 36 * 60 * 60 * 1000,
      day2 - 10 * 24 * 60 * 60 * 1000,
      day2 - 60 * 60 * 1000,
    );

    // Day rollover triggers getOrRotateDailySalt() pruning
    await conv.getHotMetadata(day2);

    const remaining = sql
      .exec(`SELECT bucket_key FROM rate_limits ORDER BY bucket_key`)
      .toArray()
      .map((r) => String(r.bucket_key));
    expect(remaining).not.toContain("ip:2026-12-09:oldhash");
    expect(remaining).not.toContain("admit_ip:staleip");
    expect(remaining).not.toContain("pid:very-old-pid");
    expect(remaining).toContain("pid:recent-pid");
  });
});

describe("M-08: Alarm exponential backoff/circuit breaker and bounded recompute sampling", () => {
  it("backs off exponentially and opens circuit breaker after 5 consecutive alarm failures", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { id, conv } = await h.initPoll("m08alarm01", {}, ["S1", "S2"], now);

    const recomputeSpy = vi.spyOn(conv as any, "recompute").mockRejectedValue(new Error("simulated OOM"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (let i = 1; i <= 5; i++) {
        await conv.alarm();
        expect(Number((conv as any).getMeta("alarmFailureCount"))).toBe(i);
      }
      expect(recomputeSpy).toHaveBeenCalledTimes(5);
      const circuitUntil = Number((conv as any).getMeta("alarmCircuitOpenUntil"));
      expect(circuitUntil).toBeGreaterThan(Date.now());

      // 6th alarm while circuit is open skips recompute completely!
      await conv.alarm();
      expect(recomputeSpy).toHaveBeenCalledTimes(5);
    } finally {
      errSpy.mockRestore();
    }

    // Bounded sampling guard in collectAllApprovedVotes caps returned VoteRow[]
    recomputeSpy.mockRestore();
    for (let p = 0; p < 30; p++) {
      const pid = crypto.randomUUID();
      await conv.castVote(pid, 1, 1, now + p);
      await conv.castVote(pid, 2, -1, now + p);
    }
    const sampled = await (conv as any).collectAllApprovedVotes(id, new Set([1, 2]), 20);
    expect(sampled.length).toBeLessThanOrEqual(20);
    expect(sampled.length).toBeGreaterThan(0);

    // VoteShard alarm circuit breaker after 5 consecutive flush failures
    const shard = h.env.VOTE_SHARD.getByName(voteShardName(id, 0)) as VoteShard;
    await shard.castVote({
      conversationId: id,
      shardId: 0,
      pid: crypto.randomUUID(),
      sid: 1,
      value: 1,
      now,
      skipNext: true,
    });
    const flushSpy = vi.spyOn(shard, "flushToCoordinator").mockRejectedValue(new Error("coord unavailable"));
    const shardErrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (let i = 1; i <= 5; i++) {
        await shard.alarm();
        expect(Number((shard as any).getMeta("alarmFailureCount"))).toBe(i);
      }
      expect(flushSpy).toHaveBeenCalledTimes(5);
      await shard.alarm();
      expect(flushSpy).toHaveBeenCalledTimes(5);
    } finally {
      shardErrSpy.mockRestore();
      flushSpy.mockRestore();
    }
  });
});

describe("C-F1: Bounded rejected statement retention and paginated adminOverview", () => {
  it("caps stored rejected rows at 200 while keeping rate-limit counters intact and supports rejected pagination", async () => {
    const h = createDoHarness();
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, token, sql } = await h.initPoll("cf1poll001", { aiModeration: "auto" }, ["Seed"], now);

    for (let i = 0; i < 205; i++) {
      sql.exec(
        `INSERT INTO statements (text, submitter_pid, status, is_seed, created_at) VALUES (?, ?, 'rejected', 0, ?)`,
        `Old rejected ${i}`,
        crypto.randomUUID(),
        now + i,
      );
    }

    const spamPid = crypto.randomUUID();
    const rejectDecision = {
      decision: "reject" as const,
      code: "moderation_spam",
      error: "rejected",
      httpStatus: 422,
      scores: {
        safeCivil: 0.1,
        noPiiOrPromo: 0.1,
        onTopic: 0.1,
        clearClaim: 0.1,
        semanticDup: 0.0,
        langConfidence: 0.9,
      },
      clairicFlagged: true,
      detectedLang: "en" as const,
      moderationNote: "{}",
    };

    const sub = await conv.submitStatement(spamPid, "Spam rejection trigger", now + 1000, "ip-spam", null, rejectDecision);
    expect(sub).toMatchObject({ ok: false, status: 422 });

    // Stored rejected rows pruned to exactly 200
    const rejCount = Number(sql.exec(`SELECT COUNT(*) AS n FROM statements WHERE status = 'rejected'`).one().n);
    expect(rejCount).toBe(200);
    // Rejected submission did NOT insert a participant row
    const spamPart = sql.exec(`SELECT 1 FROM participants WHERE pid = ?`, spamPid).toArray();
    expect(spamPart).toHaveLength(0);
    // Rate-limit counter WAS recorded independently of rejected pruning
    const rl = sql.exec(`SELECT total FROM rate_limits WHERE bucket_key = ?`, `pid:${spamPid}`).one();
    expect(Number(rl.total)).toBe(1);

    // Paginated adminOverview
    const page1 = await conv.adminOverview(token, false, { rejectedLimit: 25 });
    expect("error" in page1).toBe(false);
    if ("error" in page1) return;
    const rej1 = page1.statements.filter((s) => s.status === "rejected");
    expect(rej1).toHaveLength(25);
    expect(page1.rejectedPagination.hasMore).toBe(true);
    expect(page1.rejectedPagination.nextBeforeSid).not.toBeNull();

    const page2 = await conv.adminOverview(token, false, {
      rejectedLimit: 25,
      rejectedBeforeSid: page1.rejectedPagination.nextBeforeSid!,
    });
    expect("error" in page2).toBe(false);
    if ("error" in page2) return;
    const rej2 = page2.statements.filter((s) => s.status === "rejected");
    expect(rej2).toHaveLength(25);
    expect(Math.max(...rej2.map((s) => s.sid))).toBeLessThan(Math.min(...rej1.map((s) => s.sid)));
  });
});

describe("C-F5 & C-F6: Post-await revalidation on translations and pre-claim/pre-reserve job freshness", () => {
  it("C-F5: does not persist or return statement translation if statement is rejected mid-flight", async () => {
    let releaseAi!: () => void;
    const gate = new Promise<void>((r) => {
      releaseAi = r;
    });
    const aiRun = vi.fn(async () => {
      await gate;
      return { response: "日本語に翻訳された意見です。" };
    });
    const h = createDoHarness({
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
    });
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, token, sql } = await h.initPoll("cf5stmt001", {}, ["Statement to revoke mid-flight"], now);

    const inflight = conv.translateStatement(1, "ja", now);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // Moderator rejects sid=1 while AI translation is awaited
    expect(aiRun).toHaveBeenCalledTimes(1);
    await conv.moderateStatement(token, 1, "reject");
    releaseAi();

    const res = await inflight;
    expect(res).toMatchObject({ ok: false, status: 404 });

    // Must NOT have persisted to statement_translations!
    const persisted = sql.exec(`SELECT * FROM statement_translations WHERE sid = 1 AND lang = 'ja'`).toArray();
    expect(persisted).toHaveLength(0);

    // Fallback path when AI throws after mid-flight rejection ALSO returns 404 (never returns rejected text!)
    let releaseFail!: () => void;
    const failGate = new Promise<void>((r) => {
      releaseFail = r;
    });
    aiRun.mockImplementation(async () => {
      await failGate;
      throw new Error("provider failure");
    });
    await conv.addSeedStatement(token, "Second statement to reject on fallback", now + 10);
    const failInflight = conv.translateStatement(2, "fr", now + 20);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await conv.moderateStatement(token, 2, "reject");
    releaseFail();
    const failRes = await failInflight;
    expect(failRes).toMatchObject({ ok: false, status: 404 });
  });

  it("C-F5: does not persist or return synthesis translation if synthesis is superseded mid-flight", async () => {
    let releaseAi!: () => void;
    const gate = new Promise<void>((r) => {
      releaseAi = r;
    });
    const aiRun = vi.fn(async () => {
      await gate;
      return { response: JSON.stringify({ overview: { summary: "Translated", participantContext: "" }, themes: [], commonGround: { summary: "", keyPoints: [] }, groupPortraits: [], tensions: [] }) };
    });
    const h = createDoHarness({
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
    });
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, token, sql } = await h.initPoll("cf5syn0001", {}, ["S1", "S2", "S3"], now);

    const readySynthesis: SensemakingSynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      model: "meta/muse-ember-1.1",
      generatedAt: now - 5000,
      mathRevision: 1,
      lang: "en",
      overview: { summary: "Original summary", participantContext: "10 voters", citedStatementIds: [1] },
      themes: [],
      commonGround: { summary: "CG", keyPoints: [] },
      groupPortraits: [],
      tensions: [],
      provenance: {
        generatedAt: now - 5000,
        mathRevision: 1,
        participantCount: 10,
        clusteredCount: 10,
        statementCount: 3,
        voteCount: 30,
        groupCount: 2,
      },
    };
    (conv as any).setMeta("synthesis_data", JSON.stringify(readySynthesis));
    vi.spyOn(conv, "getResults").mockResolvedValue({
      result: {
        conversationId: "cf5syn0001",
        computedAt: 1,
        nParticipantsTotal: 10,
        nParticipantsClustered: 10,
        nVotes: 30,
        nStatements: 3,
        inclusionThreshold: 2,
        k: 2,
        silhouette: 0.7,
        points: [],
        groups: [
          { id: 0, label: "A", size: 5, center: [1, 0], representative: [], statementStats: [] },
          { id: 1, label: "B", size: 5, center: [-1, 0], representative: [], statementStats: [] },
        ],
        consensus: { agree: [], disagree: [] },
        statementStats: [],
      },
      you: null,
    });

    const inflight = conv.translateSynthesis("ja", now);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // Moderator rejects sid=1 -> clears synthesis_data & synthesis_translations while AI translation is awaited
    expect(aiRun).toHaveBeenCalledTimes(1);
    await conv.moderateStatement(token, 1, "reject");
    releaseAi();

    const res = await inflight;
    expect(res).toMatchObject({ ok: false, status: 404 });

    const persisted = sql.exec(`SELECT * FROM synthesis_translations`).toArray();
    expect(persisted).toHaveLength(0);
  });

  it("unpinned translateSynthesis follows onto newer ready cached synthesis instead of returning 404 mid-flight", async () => {
    let releaseAi!: () => void;
    const gate = new Promise<void>((r) => {
      releaseAi = r;
    });
    const aiRun = vi.fn(async () => {
      await gate;
      return {
        response: JSON.stringify({
          overview: { summary: "古い日本語の要約。", participantContext: "10人の投票者" },
          themes: [],
          commonGround: { summary: "古い共通基盤。", keyPoints: [] },
          groupPortraits: [],
          tensions: [],
        }),
      };
    });
    const h = createDoHarness({
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
    });
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, sql } = await h.initPoll("cf5next001", {}, ["S1", "S2", "S3"], now);

    const rev1 = now - 5000;
    const rev2 = now - 1000;
    const makeReady = (generatedAt: number): SensemakingSynthesis => ({
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      model: "meta/muse-ember-1.1",
      generatedAt,
      mathRevision: generatedAt,
      lang: "en",
      overview: { summary: "Original summary", participantContext: "10 voters", citedStatementIds: [1] },
      themes: [],
      commonGround: { summary: "CG", keyPoints: [] },
      groupPortraits: [],
      tensions: [],
      provenance: {
        generatedAt,
        mathRevision: generatedAt,
        participantCount: 10,
        clusteredCount: 10,
        statementCount: 3,
        voteCount: 30,
        groupCount: 2,
      },
    });
    (conv as any).setMeta("synthesis_data", JSON.stringify(makeReady(rev1)));
    vi.spyOn(conv, "getResults").mockResolvedValue({
      result: {
        conversationId: "cf5next001",
        computedAt: rev2,
        nParticipantsTotal: 10,
        nParticipantsClustered: 10,
        nVotes: 30,
        nStatements: 3,
        inclusionThreshold: 2,
        k: 2,
        silhouette: 0.7,
        points: [],
        groups: [
          { id: 0, label: "A", size: 5, center: [1, 0], representative: [], statementStats: [] },
          { id: 1, label: "B", size: 5, center: [-1, 0], representative: [], statementStats: [] },
        ],
        consensus: { agree: [], disagree: [] },
        statementStats: [],
      },
      you: null,
    });

    const inflight = conv.translateSynthesis("ja", now);
    for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(aiRun).toHaveBeenCalledTimes(1);

    // A newer ready synthesis rev2 lands with its ja translation already prewarm-cached
    const rev2Ready = makeReady(rev2);
    const rev2CachedJa: SensemakingSynthesis = {
      ...rev2Ready,
      overview: { ...rev2Ready.overview, summary: "新しい日本語の要約。", participantContext: "10人の投票者" },
      commonGround: { ...rev2Ready.commonGround, summary: "新しい共通基盤。" },
      translated: true,
      translatedLang: "ja",
      translationSource: "ai-ember",
    };
    (conv as any).setMeta("synthesis_data", JSON.stringify(rev2Ready));
    sql.exec(
      `INSERT INTO synthesis_translations (generated_at, lang, payload_json, source, updated_at) VALUES (?, 'ja', ?, 'ai-ember', ?)`,
      rev2,
      JSON.stringify(rev2CachedJa),
      now,
    );
    releaseAi();

    const res = await inflight;
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.result.generatedAt).toBe(rev2);
      expect(res.result.translated).toBe(true);
      expect(res.result.cached).toBe(true);
      expect(res.result.overview.summary).toBe("新しい日本語の要約。");
    }
    expect(aiRun).toHaveBeenCalledTimes(1);
    const persistedRevs = sql.exec(`SELECT generated_at FROM synthesis_translations`).toArray();
    expect(persistedRevs.map((r) => Number(r.generated_at))).toEqual([rev2]);
  });

  it("unpinned translateSynthesis retries once for uncached newer ready synthesis mid-flight", async () => {
    let releaseFirst!: () => void;
    const gate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    let call = 0;
    const aiRun = vi.fn(async () => {
      call++;
      if (call === 1) {
        await gate;
        return {
          response: JSON.stringify({
            overview: { summary: "古い日本語の要約。", participantContext: "10人の投票者" },
            themes: [],
            commonGround: { summary: "古い共通基盤。", keyPoints: [] },
            groupPortraits: [],
            tensions: [],
          }),
        };
      }
      return {
        response: JSON.stringify({
          overview: { summary: "再試行された日本語の要約。", participantContext: "10人の投票者" },
          themes: [],
          commonGround: { summary: "新しい共通基盤。", keyPoints: [] },
          groupPortraits: [],
          tensions: [],
        }),
      };
    });
    const h = createDoHarness({
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
    });
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, sql } = await h.initPoll("cf5next002", {}, ["S1", "S2", "S3"], now);

    const rev1 = now - 5000;
    const rev2 = now - 1000;
    const makeReady = (generatedAt: number): SensemakingSynthesis => ({
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      model: "meta/muse-ember-1.1",
      generatedAt,
      mathRevision: generatedAt,
      lang: "en",
      overview: { summary: "Original summary", participantContext: "10 voters", citedStatementIds: [1] },
      themes: [],
      commonGround: { summary: "CG", keyPoints: [] },
      groupPortraits: [],
      tensions: [],
      provenance: {
        generatedAt,
        mathRevision: generatedAt,
        participantCount: 10,
        clusteredCount: 10,
        statementCount: 3,
        voteCount: 30,
        groupCount: 2,
      },
    });
    (conv as any).setMeta("synthesis_data", JSON.stringify(makeReady(rev1)));
    vi.spyOn(conv, "getResults").mockResolvedValue({
      result: {
        conversationId: "cf5next002",
        computedAt: rev2,
        nParticipantsTotal: 10,
        nParticipantsClustered: 10,
        nVotes: 30,
        nStatements: 3,
        inclusionThreshold: 2,
        k: 2,
        silhouette: 0.7,
        points: [],
        groups: [
          { id: 0, label: "A", size: 5, center: [1, 0], representative: [], statementStats: [] },
          { id: 1, label: "B", size: 5, center: [-1, 0], representative: [], statementStats: [] },
        ],
        consensus: { agree: [], disagree: [] },
        statementStats: [],
      },
      you: null,
    });

    const inflight = conv.translateSynthesis("ja", now);
    for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(aiRun).toHaveBeenCalledTimes(1);

    (conv as any).setMeta("synthesis_data", JSON.stringify(makeReady(rev2)));
    releaseFirst();

    const res = await inflight;
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.result.generatedAt).toBe(rev2);
      expect(res.result.translated).toBe(true);
      expect(res.result.cached).toBe(false);
      expect(res.result.overview.summary).toBe("再試行された日本語の要約。");
    }
    expect(aiRun).toHaveBeenCalledTimes(2);
    const persistedRevs = sql.exec(`SELECT generated_at FROM synthesis_translations`).toArray();
    expect(persistedRevs.map((r) => Number(r.generated_at))).toEqual([rev2]);
  });

  it("C-F6: superseded synthesis job never writes SYNTHESIS_AI_CLAIM_KEY or calls NeuronCoordinator.reserve()", async () => {
    const reserveSpy = vi.fn().mockResolvedValue(true);
    const aiRun = vi.fn().mockResolvedValue({ response: "{}" });
    const h = createDoHarness({
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: reserveSpy }) },
    });
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { id, conv } = await h.initPoll("cf6job0001", {}, ["S1", "S2", "S3"], now);

    (conv as any).setMeta(
      "synthesis_pending",
      JSON.stringify({ jobId: "job-old", sourceRevision: 10, startedAt: now }),
    );

    // Supersede synthesis_pending DURING await getResults()!
    vi.spyOn(conv, "getResults").mockImplementation(async () => {
      (conv as any).setMeta(
        "synthesis_pending",
        JSON.stringify({ jobId: "job-newer", sourceRevision: 11, startedAt: now + 100 }),
      );
      return {
        result: {
          conversationId: id,
          computedAt: 10,
          nParticipantsTotal: 10,
          nParticipantsClustered: 10,
          nVotes: 30,
          nStatements: 3,
          inclusionThreshold: 2,
          k: 2,
          silhouette: 0.7,
          points: [],
          groups: [
            { id: 0, label: "A", size: 5, center: [1, 0], representative: [], statementStats: [] },
            { id: 1, label: "B", size: 5, center: [-1, 0], representative: [], statementStats: [] },
          ],
          consensus: { agree: [], disagree: [] },
          statementStats: [],
        },
        you: null,
      };
    });

    const result = await conv.processSensemakingJob(10, "job-old", now);
    expect(result.ok).toBe(true);
    expect((conv as any).getMeta(SYNTHESIS_AI_CLAIM_KEY)).toBeNull();
    expect(reserveSpy).not.toHaveBeenCalled();
    expect(aiRun).not.toHaveBeenCalled();
    expect(JSON.parse((conv as any).getMeta("synthesis_pending")).jobId).toBe("job-newer");
  });

  it("translateMeta persists translated title/description, exposes metaTranslated, and aborts persistence if settings change mid-flight", async () => {
    let releaseAi!: () => void;
    let callCount = 0;
    const aiRun = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return {
          output_text: JSON.stringify({
            title: "[Simulation] Defense Budget Referendum",
            description: "Fictional civic deliberation demo.",
          }),
        };
      }
      await new Promise<void>((r) => {
        releaseAi = r;
      });
      return {
        output_text: JSON.stringify({
          title: "Stale French Title",
          description: "Stale French Description",
        }),
      };
    });

    const h = createDoHarness({
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
    });
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, token } = await h.initPoll(
      "metatr0001",
      { title: "【模擬】國防預算公投", description: "虛構審議展示案例。" },
      ["意見一", "意見二", "意見三"],
      now,
    );

    const beforeInfo = await conv.publicInfo("en");
    expect(beforeInfo?.title).toBe("【模擬】國防預算公投");
    expect(beforeInfo?.metaTranslated).toBe(false);

    // First call translates and persists into SQLite
    const tr1 = await conv.translateMeta("en", now);
    expect(tr1.ok).toBe(true);
    if (tr1.ok) {
      expect(tr1.result.translated).toBe(true);
      expect(tr1.result.cached).toBe(false);
      expect(tr1.result.title).toBe("[Simulation] Defense Budget Referendum");
      expect(tr1.result.description).toBe("Fictional civic deliberation demo.");
    }
    expect(aiRun).toHaveBeenCalledTimes(1);

    // Subsequent publicInfo("en") and translateMeta("en") hit SQLite cache with 0 AI calls
    const afterInfo = await conv.publicInfo("en");
    expect(afterInfo?.title).toBe("[Simulation] Defense Budget Referendum");
    expect(afterInfo?.description).toBe("Fictional civic deliberation demo.");
    expect(afterInfo?.originalTitle).toBe("【模擬】國防預算公投");
    expect(afterInfo?.metaTranslated).toBe(true);

    const tr2 = await conv.translateMeta("en", now + 100);
    expect(tr2.ok).toBe(true);
    if (tr2.ok) {
      expect(tr2.result.cached).toBe(true);
      expect(tr2.result.translated).toBe(true);
    }
    expect(aiRun).toHaveBeenCalledTimes(1);

    // C-F5: If settings change while AI translation for "fr" is in-flight, stale result is NOT persisted
    const inflightFr = conv.translateMeta("fr", now + 200);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await conv.updateSettings(token, { title: "新標題" }, false, now + 250);
    releaseAi();
    const resFr = await inflightFr;
    expect(resFr.ok).toBe(true);
    if (resFr.ok) {
      expect(resFr.result.translated).toBe(false);
      expect(resFr.fallback).toBe(true);
    }
    const afterChange = await conv.publicInfo("fr");
    expect(afterChange?.title).toBe("新標題");
    expect(afterChange?.metaTranslated).toBe(false);
  });

  it("translateSynthesis rejects k < 2 consistency mismatch and re-translates incomplete cached synthesis_translations", async () => {
    const aiRun = vi.fn().mockResolvedValue({
      output_text: JSON.stringify({
        overview: { summary: "Complete EN overview.", participantContext: "20 voters in 2 groups." },
        themes: [{ id: "t1", title: "Theme 1", description: "Theme 1 desc." }],
        commonGround: { summary: "Shared ground.", keyPoints: [{ idx: 0, title: "Shared point", description: "Shared desc." }] },
        groupPortraits: [
          { groupId: 0, title: "Group A", summary: "Group A summary", keyStances: [{ sid: 1, summary: "Stance A" }] },
          { groupId: 1, title: "Group B", summary: "Group B summary", keyStances: [{ sid: 2, summary: "Stance B" }] },
        ],
        tensions: [
          {
            idx: 0,
            topic: "Core tension",
            groupAPerspective: "A view",
            groupBPerspective: "B view",
            tensions: "Divergence",
            bridgingQuestion: "How to bridge?",
          },
        ],
      }),
    });

    const h = createDoHarness({
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
    });
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { id, conv, sql } = await h.initPoll("syntr00001", { title: "測試題目" }, ["意見一", "意見二", "意見三"], now);

    const readyZh = {
      version: "v1",
      privacyVersion: 2,
      status: "ready",
      generationMode: "ai",
      model: "meta/muse-ember-1.1",
      generatedAt: now,
      mathRevision: now,
      isStale: false,
      provenance: { generatedAt: now, mathRevision: now, participantCount: 20, clusteredCount: 20, statementCount: 3, voteCount: 60, groupCount: 2 },
      lang: "zh",
      overview: { summary: "中文綜整", participantContext: "20 人分 2 群", citedStatementIds: [1] },
      themes: [{ id: "t1", title: "主題一", description: "描述", primaryStatementIds: [1], secondaryStatementIds: [], statementIds: [1] }],
      commonGround: { summary: "共識", keyPoints: [{ title: "共識一", description: "共識描述", direction: "agree", citedStatementIds: [1] }] },
      groupPortraits: [
        { groupId: 0, groupLabel: "A", size: 10, title: "群 A", summary: "A 摘要", keyStances: [{ sid: 1, stance: "agree", summary: "A 立場" }], citedStatementIds: [1] },
        { groupId: 1, groupLabel: "B", size: 10, title: "群 B", summary: "B 摘要", keyStances: [{ sid: 2, stance: "disagree", summary: "B 立場" }], citedStatementIds: [2] },
      ],
      tensions: [{ topic: "分歧", groupAId: 0, groupALabel: "A", groupBId: 1, groupBLabel: "B", groupAPerspective: "A", groupBPerspective: "B", tensions: "張力", bridgingQuestion: "提問", citedStatementIds: [1, 2] }],
    };
    (conv as any).setMeta("synthesis_data", JSON.stringify(readyZh));

    // Seed an incomplete cached EN translation (simulating a poisoned k=1 cache with only 1 portrait and 0 tensions)
    const partialCachedEn = {
      ...readyZh,
      groupPortraits: [{ ...readyZh.groupPortraits[0], title: "Partial Group A", keyStances: [], citedStatementIds: [] }],
      tensions: [],
      translated: true,
      translatedLang: "en",
    };
    sql.exec(
      `INSERT INTO synthesis_translations (generated_at, lang, payload_json, source, updated_at) VALUES (?, 'en', ?, 'ai-ember', ?)`,
      now,
      JSON.stringify(partialCachedEn),
      now,
    );

    // 1. When live math has k=1, translateSynthesis returns 404 (matches /synthesis insufficient)
    const getResultsSpy = vi.spyOn(conv, "getResults").mockResolvedValue({
      result: {
        conversationId: id,
        computedAt: now,
        nParticipantsTotal: 20,
        nParticipantsClustered: 20,
        nVotes: 60,
        nStatements: 3,
        inclusionThreshold: 2,
        k: 1,
        silhouette: null,
        points: [],
        groups: [{ id: 0, label: "A", size: 20, center: [0, 0], representative: [], statementStats: [] }],
        consensus: { agree: [], disagree: [] },
        statementStats: [],
      },
      you: null,
    });
    const resK1 = await conv.translateSynthesis("en", now + 10);
    expect(resK1).toMatchObject({ ok: false, status: 404 });
    expect(aiRun).not.toHaveBeenCalled();

    // 2. When live math has k=2, incomplete cached row is bypassed and full 2-group translation is regenerated
    getResultsSpy.mockResolvedValue({
      result: {
        conversationId: id,
        computedAt: now,
        nParticipantsTotal: 20,
        nParticipantsClustered: 20,
        nVotes: 60,
        nStatements: 3,
        inclusionThreshold: 2,
        k: 2,
        silhouette: 0.65,
        points: [],
        groups: [
          { id: 0, label: "A", size: 10, center: [1, 0], representative: [], statementStats: [{ sid: 1, agrees: 9, disagrees: 1, passes: 0, seen: 10 }, { sid: 2, agrees: 1, disagrees: 9, passes: 0, seen: 10 }] },
          { id: 1, label: "B", size: 10, center: [-1, 0], representative: [], statementStats: [{ sid: 1, agrees: 1, disagrees: 9, passes: 0, seen: 10 }, { sid: 2, agrees: 9, disagrees: 1, passes: 0, seen: 10 }] },
        ],
        consensus: { agree: [], disagree: [] },
        statementStats: [],
      },
      you: null,
    });
    const resK2 = await conv.translateSynthesis("en", now + 20);
    expect(resK2.ok).toBe(true);
    if (resK2.ok) {
      expect(resK2.result.cached).toBe(false);
      expect(resK2.result.groupPortraits).toHaveLength(2);
      expect(resK2.result.tensions).toHaveLength(1);
      expect(resK2.result.overview.summary).toBe("Complete EN overview.");
    }
    expect(aiRun).toHaveBeenCalledTimes(1);
  });

  it("translateSynthesis persists full tensions to SQLite even when live math shifts (B↔C swap) or temporarily drops a group", async () => {
    const aiRun = vi.fn().mockResolvedValue({
      output_text: JSON.stringify({
        overview: { summary: "完整繁中綜整。", participantContext: "99 位參與者分為 3 群。" },
        themes: [{ id: "t1", title: "代表制度", description: "討論各國與個人代表權。" }],
        commonGround: { summary: "共同基礎。", keyPoints: [{ idx: 0, title: "面向公部門", description: "建議應送交政府機構。" }] },
        groupPortraits: [
          { groupId: 0, title: "第 A 群", summary: "A 群摘要", keyStances: [{ sid: 1, summary: "支持意見一" }] },
          { groupId: 1, title: "第 B 群", summary: "B 群摘要", keyStances: [{ sid: 2, summary: "支持意見二" }] },
          { groupId: 2, title: "第 C 群", summary: "C 群摘要", keyStances: [{ sid: 1, summary: "保留態度" }] },
        ],
        tensions: [
          {
            idx: 0,
            topic: "國家保障名額強度",
            groupAPerspective: "A 群支持每國一席",
            groupBPerspective: "C 群偏向比例代表",
            tensions: "主權席次與個人機會均等的張力",
            bridgingQuestion: "如何兼顧國家代表性與個人公平？",
          },
        ],
      }),
    });

    const h = createDoHarness({
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
    });
    const now = Date.UTC(2026, 11, 10, 1, 10, 0);
    const { id, conv, sql } = await h.initPoll("syntr00002", { title: "AI Governance" }, ["S1", "S2", "S3"], now);

    const readyEn: SensemakingSynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      generationMode: "ai",
      model: "meta/muse-ember-1.1",
      generatedAt: now,
      mathRevision: now - 1000,
      isStale: false,
      provenance: { generatedAt: now, mathRevision: now - 1000, participantCount: 99, clusteredCount: 99, statementCount: 3, voteCount: 297, groupCount: 3 },
      lang: "en",
      overview: { summary: "Complete EN synthesis.", participantContext: "99 participants in 3 groups.", citedStatementIds: [1] },
      themes: [{ id: "t1", title: "Representation", description: "Model of seats.", primaryStatementIds: [1], secondaryStatementIds: [], statementIds: [1] }],
      commonGround: { summary: "Shared baseline.", keyPoints: [{ title: "Target public bodies", description: "Address governments.", direction: "agree", citedStatementIds: [3] }] },
      groupPortraits: [
        { groupId: 0, groupLabel: "A", size: 45, title: "Group A", summary: "A view", keyStances: [{ sid: 1, stance: "agree", summary: "Supports #1" }], citedStatementIds: [1] },
        { groupId: 1, groupLabel: "B", size: 27, title: "Group B", summary: "B view", keyStances: [{ sid: 2, stance: "agree", summary: "Supports #2" }], citedStatementIds: [2] },
        { groupId: 2, groupLabel: "C", size: 27, title: "Group C", summary: "C view", keyStances: [{ sid: 1, stance: "disagree", summary: "Cool on #1" }], citedStatementIds: [1] },
      ],
      tensions: [
        {
          topic: "Country guarantees",
          groupAId: 0,
          groupALabel: "A",
          groupBId: 2,
          groupBLabel: "C",
          groupAPerspective: "Group A backs country seats.",
          groupBPerspective: "Group C backs equal odds.",
          tensions: "Sovereign presence vs demographic parity.",
          bridgingQuestion: "How can both values be balanced?",
          citedStatementIds: [1, 2],
        },
      ],
    };
    (conv as any).setMeta("synthesis_data", JSON.stringify(readyEn));

    // Shifted math after B<->C swap: group 0 vs 2 gap on #1 and #2 is < 0.35, while group 2 temporarily shrank to size 2
    const getResultsSpy = vi.spyOn(conv, "getResults").mockResolvedValue({
      result: {
        conversationId: id,
        computedAt: now,
        nParticipantsTotal: 99,
        nParticipantsClustered: 99,
        nVotes: 297,
        nStatements: 3,
        inclusionThreshold: 2,
        k: 3,
        silhouette: 0.41,
        points: [],
        groups: [
          {
            id: 0,
            label: "A",
            size: 45,
            center: [1, 0],
            representative: [{ sid: 1, direction: "agree", prob: 0.85, probTest: 1, repness: 2, repnessTest: 1, metric: 2, nSuccess: 17, nSeen: 20 }],
            statementStats: [
              { sid: 1, agrees: 17, disagrees: 3, passes: 0, seen: 20 },
              { sid: 2, agrees: 12, disagrees: 8, passes: 0, seen: 20 },
              { sid: 3, agrees: 19, disagrees: 1, passes: 0, seen: 20 },
            ],
          },
          {
            id: 1,
            label: "B",
            size: 52,
            center: [0, 1],
            representative: [{ sid: 2, direction: "agree", prob: 0.8, probTest: 1, repness: 2, repnessTest: 1, metric: 2, nSuccess: 16, nSeen: 20 }],
            statementStats: [
              { sid: 1, agrees: 4, disagrees: 16, passes: 0, seen: 20 },
              { sid: 2, agrees: 16, disagrees: 4, passes: 0, seen: 20 },
              { sid: 3, agrees: 18, disagrees: 2, passes: 0, seen: 20 },
            ],
          },
          {
            id: 2,
            label: "C",
            size: 2,
            center: [-1, 0],
            representative: [],
          },
        ],
        consensus: { agree: [{ sid: 3, prob: 0.9, pVal: 0.01 }], disagree: [] },
        statementStats: [
          { sid: 1, agrees: 21, disagrees: 19, passes: 0, seen: 40 },
          { sid: 2, agrees: 28, disagrees: 12, passes: 0, seen: 40 },
          { sid: 3, agrees: 37, disagrees: 3, passes: 0, seen: 40 },
        ],
      },
      you: null,
    });

    // While group C < k, response enforces k-anonymity (drops C from output), yet SQLite stores complete afterMathReady translation!
    const shrunkRes = await conv.translateSynthesis("zh-TW", now + 10);
    expect(shrunkRes.ok).toBe(true);
    if (shrunkRes.ok) {
      expect(shrunkRes.result.tensions).toEqual([]);
      expect(shrunkRes.result.groupPortraits.map((p) => p.groupId)).toEqual([0, 1]);
    }
    const storedRow = sql
      .exec(`SELECT payload_json FROM synthesis_translations WHERE generated_at = ? AND lang = 'zh-TW'`, now)
      .toArray()[0] as { payload_json: string };
    const storedParsed = JSON.parse(storedRow.payload_json) as SensemakingSynthesis;
    expect(storedParsed.tensions).toHaveLength(1);
    expect(storedParsed.tensions[0]!.topic).toBe("國家保障名額強度");
    expect(storedParsed.groupPortraits).toHaveLength(3);

    // Next math tick: group C returns >= k (27), stale mathRevision != computedAt, B<->C swap (<0.35 gap) -> cached SQLite translation serves complete tension cleanly without extra AI calls!
    getResultsSpy.mockResolvedValue({
      result: {
        conversationId: id,
        computedAt: now + 50,
        nParticipantsTotal: 99,
        nParticipantsClustered: 99,
        nVotes: 297,
        nStatements: 3,
        inclusionThreshold: 2,
        k: 3,
        silhouette: 0.41,
        points: [],
        groups: [
          {
            id: 0,
            label: "A",
            size: 45,
            center: [1, 0],
            representative: [{ sid: 1, direction: "agree", prob: 0.85, probTest: 1, repness: 2, repnessTest: 1, metric: 2, nSuccess: 17, nSeen: 20 }],
            statementStats: [
              { sid: 1, agrees: 17, disagrees: 3, passes: 0, seen: 20 },
              { sid: 2, agrees: 12, disagrees: 8, passes: 0, seen: 20 },
              { sid: 3, agrees: 19, disagrees: 1, passes: 0, seen: 20 },
            ],
          },
          {
            id: 1,
            label: "B",
            size: 27,
            center: [0, 1],
            representative: [{ sid: 2, direction: "agree", prob: 0.8, probTest: 1, repness: 2, repnessTest: 1, metric: 2, nSuccess: 16, nSeen: 20 }],
            statementStats: [
              { sid: 1, agrees: 4, disagrees: 16, passes: 0, seen: 20 },
              { sid: 2, agrees: 16, disagrees: 4, passes: 0, seen: 20 },
              { sid: 3, agrees: 18, disagrees: 2, passes: 0, seen: 20 },
            ],
          },
          {
            id: 2,
            label: "C",
            size: 27,
            center: [-1, 0],
            representative: [],
            statementStats: [
              { sid: 1, agrees: 14, disagrees: 6, passes: 0, seen: 20 },
              { sid: 2, agrees: 11, disagrees: 9, passes: 0, seen: 20 },
              { sid: 3, agrees: 18, disagrees: 2, passes: 0, seen: 20 },
            ],
          },
        ],
        consensus: { agree: [{ sid: 3, prob: 0.9, pVal: 0.01 }], disagree: [] },
        statementStats: [
          { sid: 1, agrees: 35, disagrees: 25, passes: 0, seen: 60 },
          { sid: 2, agrees: 39, disagrees: 21, passes: 0, seen: 60 },
          { sid: 3, agrees: 55, disagrees: 5, passes: 0, seen: 60 },
        ],
      },
      you: null,
    });
    const swappedRes = await conv.translateSynthesis("zh-TW", now + 60);
    expect(swappedRes.ok).toBe(true);
    if (swappedRes.ok) {
      expect(swappedRes.result.cached).toBe(true);
      expect(swappedRes.result.tensions).toHaveLength(1);
      expect(swappedRes.result.tensions[0]!.topic).toBe("國家保障名額強度");
    }
    expect(aiRun).toHaveBeenCalledTimes(1);
  });

  it("translateSynthesis invalidates cached SQLite rows with untranslated Latin leaks while keeping clean cached locales untouched", async () => {
    const aiRun = vi.fn().mockResolvedValue({
      output_text: JSON.stringify({
        overview: { summary: "完整繁中綜整。", participantContext: "99 位參與者分為 3 群。" },
        themes: [{ id: "t1", title: "代表制度", description: "討論各國與個人代表權。" }],
        commonGround: { summary: "共同基礎。", keyPoints: [{ idx: 0, title: "面向公部門", description: "建議應送交政府機構。" }] },
        groupPortraits: [
          { groupId: 0, title: "第 A 群", summary: "A 群摘要", keyStances: [{ sid: 1, summary: "支持意見一" }] },
          { groupId: 1, title: "第 B 群", summary: "B 群摘要", keyStances: [{ sid: 2, summary: "支持意見二" }] },
        ],
        tensions: [
          {
            idx: 0,
            topic: "保障國家席位與個人平等",
            groupAPerspective: "A 群支持每國一席。",
            groupBPerspective: "至於保障國家席位，意見較為分歧：48%同意。",
            tensions: "主權席次與個人機會均等的張力。",
            bridgingQuestion: "如何兼顧國家代表性與個人公平？",
          },
        ],
      }),
    });

    const h = createDoHarness({
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
    });
    const now = Date.UTC(2026, 11, 10, 3, 45, 0);
    const { id, conv, sql } = await h.initPoll("synleak001", { title: "AI Governance" }, ["S1", "S2", "S3"], now);

    const readyEn: SensemakingSynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      generationMode: "ai",
      model: "meta/muse-ember-1.1",
      generatedAt: now,
      mathRevision: now,
      isStale: false,
      provenance: { generatedAt: now, mathRevision: now, participantCount: 99, clusteredCount: 99, statementCount: 3, voteCount: 297, groupCount: 2 },
      lang: "en",
      overview: { summary: "Complete EN synthesis.", participantContext: "99 participants in 2 groups.", citedStatementIds: [1] },
      themes: [{ id: "t1", title: "Representation", description: "Model of seats.", primaryStatementIds: [1], secondaryStatementIds: [], statementIds: [1] }],
      commonGround: { summary: "Shared baseline.", keyPoints: [{ title: "Target public bodies", description: "Address governments.", direction: "agree", citedStatementIds: [3] }] },
      groupPortraits: [
        { groupId: 0, groupLabel: "A", size: 55, title: "Group A", summary: "A view", keyStances: [{ sid: 1, stance: "agree", summary: "Supports #1" }], citedStatementIds: [1] },
        { groupId: 1, groupLabel: "B", size: 44, title: "Group B", summary: "B view", keyStances: [{ sid: 2, stance: "agree", summary: "Supports #2" }], citedStatementIds: [2] },
      ],
      tensions: [
        {
          topic: "Country guarantees",
          groupAId: 0,
          groupALabel: "A",
          groupBId: 1,
          groupBLabel: "B",
          groupAPerspective: "Group A backs country seats.",
          groupBPerspective: "Views are more mixed on guaranteed country seats: 48% agree.",
          tensions: "Sovereign presence vs individual parity.",
          bridgingQuestion: "How can both values be balanced?",
          citedStatementIds: [1, 2],
        },
      ],
    };
    (conv as any).setMeta("synthesis_data", JSON.stringify(readyEn));

    vi.spyOn(conv, "getResults").mockResolvedValue({
      result: {
        conversationId: id,
        computedAt: now,
        nParticipantsTotal: 99,
        nParticipantsClustered: 99,
        nVotes: 297,
        nStatements: 3,
        inclusionThreshold: 2,
        k: 2,
        silhouette: 0.45,
        points: [],
        groups: [
          {
            id: 0,
            label: "A",
            size: 55,
            center: [1, 0],
            representative: [{ sid: 1, direction: "agree", prob: 0.85, probTest: 1, repness: 2, repnessTest: 1, metric: 2, nSuccess: 17, nSeen: 20 }],
            statementStats: [
              { sid: 1, agrees: 17, disagrees: 3, passes: 0, seen: 20 },
              { sid: 2, agrees: 4, disagrees: 16, passes: 0, seen: 20 },
              { sid: 3, agrees: 19, disagrees: 1, passes: 0, seen: 20 },
            ],
          },
          {
            id: 1,
            label: "B",
            size: 44,
            center: [-1, 0],
            representative: [{ sid: 2, direction: "agree", prob: 0.8, probTest: 1, repness: 2, repnessTest: 1, metric: 2, nSuccess: 16, nSeen: 20 }],
            statementStats: [
              { sid: 1, agrees: 4, disagrees: 16, passes: 0, seen: 20 },
              { sid: 2, agrees: 16, disagrees: 4, passes: 0, seen: 20 },
              { sid: 3, agrees: 18, disagrees: 2, passes: 0, seen: 20 },
            ],
          },
        ],
        consensus: { agree: [{ sid: 3, prob: 0.9, pVal: 0.01 }], disagree: [] },
        statementStats: [
          { sid: 1, agrees: 21, disagrees: 19, passes: 0, seen: 40 },
          { sid: 2, agrees: 20, disagrees: 20, passes: 0, seen: 40 },
          { sid: 3, agrees: 37, disagrees: 3, passes: 0, seen: 40 },
        ],
      },
      you: null,
    });

    // Seed poisoned zh-TW cached row containing "意見較為mixed：48%同意" AND a clean cached ko row
    const poisonedZhTw: SensemakingSynthesis = {
      ...readyEn,
      overview: { ...readyEn.overview, summary: "完整繁中綜整。", participantContext: "99 位參與者分為 2 群。" },
      themes: [{ ...readyEn.themes[0]!, title: "代表制度", description: "討論各國與個人代表權。" }],
      commonGround: { summary: "共同基礎。", keyPoints: [{ ...readyEn.commonGround.keyPoints[0]!, title: "面向公部門", description: "建議應送交政府機構。" }] },
      groupPortraits: [
        { ...readyEn.groupPortraits[0]!, title: "第 A 群", summary: "A 群摘要", keyStances: [{ sid: 1, stance: "agree", summary: "支持意見一" }] },
        { ...readyEn.groupPortraits[1]!, title: "第 B 群", summary: "B 群摘要", keyStances: [{ sid: 2, stance: "agree", summary: "支持意見二" }] },
      ],
      tensions: [
        {
          ...readyEn.tensions[0]!,
          topic: "保障國家席位與個人平等",
          groupAPerspective: "A 群支持每國一席。",
          groupBPerspective: "至於保障國家席位，意見較為mixed：48%同意。",
          tensions: "主權席次與個人機會均等的張力。",
          bridgingQuestion: "如何兼顧國家代表性與個人公平？",
        },
      ],
      translated: true,
      translatedLang: "zh-TW",
      translationSource: "ai-ember",
    };
    const cleanKo: SensemakingSynthesis = {
      ...readyEn,
      overview: { ...readyEn.overview, summary: "완전한 한국어 종합.", participantContext: "99명, 2개 집단." },
      themes: [{ ...readyEn.themes[0]!, title: "대표성", description: "의석 배분 모델." }],
      commonGround: { summary: "공통 기반.", keyPoints: [{ ...readyEn.commonGround.keyPoints[0]!, title: "공공기관 대상", description: "정부에 권고안을 전달해야 합니다." }] },
      groupPortraits: [
        { ...readyEn.groupPortraits[0]!, title: "집단 A", summary: "집단 A 요약", keyStances: [{ sid: 1, stance: "agree", summary: "의견 1 지지" }] },
        { ...readyEn.groupPortraits[1]!, title: "집단 B", summary: "집단 B 요약", keyStances: [{ sid: 2, stance: "agree", summary: "의견 2 지지" }] },
      ],
      tensions: [
        {
          ...readyEn.tensions[0]!,
          topic: "국가 의석 보장 대 개인 평등",
          groupAPerspective: "집단 A는 국가 의석 보장을 지지합니다.",
          groupBPerspective: "집단 B는 개인 균등 기회를 우선합니다.",
          tensions: "주권 대표성과 개인 비례성 간의 긴장.",
          bridgingQuestion: "두 가치를 어떻게 조화시킬 수 있을까요?",
        },
      ],
      translated: true,
      translatedLang: "ko",
      translationSource: "ai-ember",
    };
    sql.exec(
      `INSERT INTO synthesis_translations (generated_at, lang, payload_json, source, updated_at) VALUES (?, 'zh-TW', ?, 'ai-ember', ?)`,
      now,
      JSON.stringify(poisonedZhTw),
      now,
    );
    sql.exec(
      `INSERT INTO synthesis_translations (generated_at, lang, payload_json, source, updated_at) VALUES (?, 'ko', ?, 'ai-ember', ?)`,
      now,
      JSON.stringify(cleanKo),
      now,
    );

    // 1. Clean ko row serves straight from cache with 0 AI calls
    const koRes = await conv.translateSynthesis("ko", now + 10);
    expect(koRes.ok).toBe(true);
    if (koRes.ok) {
      expect(koRes.result.cached).toBe(true);
      expect(koRes.result.overview.summary).toBe("완전한 한국어 종합.");
    }
    expect(aiRun).not.toHaveBeenCalled();

    // 2. Poisoned zh-TW row is rejected on read, re-translated cleanly, and overwrites SQLite
    const zhRes = await conv.translateSynthesis("zh-TW", now + 20);
    expect(zhRes.ok).toBe(true);
    if (zhRes.ok) {
      expect(zhRes.result.cached).toBe(false);
      expect(zhRes.result.tensions[0]!.groupBPerspective).toBe("至於保障國家席位，意見較為分歧：48%同意。");
    }
    expect(aiRun).toHaveBeenCalledTimes(1);

    // 3. Subsequent read serves the healed SQLite row from cache without calling AI again
    const zhCachedRes = await conv.translateSynthesis("zh-TW", now + 30);
    expect(zhCachedRes.ok).toBe(true);
    if (zhCachedRes.ok) {
      expect(zhCachedRes.result.cached).toBe(true);
      expect(zhCachedRes.result.tensions[0]!.groupBPerspective).toBe("至於保障國家席位，意見較為分歧：48%同意。");
    }
    expect(aiRun).toHaveBeenCalledTimes(1);
  });

  it("approving or adding statements during cooldown preserves AI synthesis and translations (isStale: true), while rejecting clears them immediately", async () => {
    const h = createDoHarness({ SYNTHESIS_COOLDOWN_MS: "120000" });
    const now = Date.UTC(2026, 11, 9, 16, 42, 0);
    const { id, token, conv, sql } = await h.initPoll(
      "synpres001",
      { autoApprove: true, allowSubmissions: true },
      ["Seed statement one.", "Seed statement two.", "Seed statement three."],
      now,
    );

    const readyAi: SensemakingSynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      generationMode: "ai",
      model: "meta/muse-ember-1.1",
      generatedAt: now,
      mathRevision: now - 1000,
      lang: "en",
      overview: {
        summary: "AI synthesis covering all initial groups.",
        participantContext: "20 participants voted.",
        citedStatementIds: [1, 2],
      },
      themes: [
        {
          id: "t1",
          title: "Governance pace",
          description: "Key theme.",
          primaryStatementIds: [1, 2],
          secondaryStatementIds: [],
          statementIds: [1, 2],
        },
      ],
      commonGround: { summary: "Broad agreement on transparency.", keyPoints: [] },
      groupPortraits: [
        { groupId: 0, groupLabel: "A", size: 10, title: "Group A", summary: "A view.", keyStances: [], citedStatementIds: [1] },
        { groupId: 1, groupLabel: "B", size: 10, title: "Group B", summary: "B view.", keyStances: [], citedStatementIds: [2] },
      ],
      tensions: [],
      provenance: {
        generatedAt: now,
        mathRevision: now - 1000,
        participantCount: 20,
        clusteredCount: 20,
        statementCount: 3,
        voteCount: 60,
        groupCount: 2,
      },
    };
    const seedAiAndTranslation = () => {
      (conv as any).setMeta("synthesis_data", JSON.stringify(readyAi));
      (conv as any).setMeta(SYNTHESIS_AI_CLAIM_KEY, JSON.stringify({ claimedAt: now, jobId: "job-ai" }));
      sql.exec(
        `INSERT OR REPLACE INTO synthesis_translations (generated_at, lang, payload_json, source, updated_at)
         VALUES (?, 'zh-TW', ?, 'ai-ember', ?)`,
        now,
        JSON.stringify({ ...readyAi, translated: true, translatedLang: "zh-TW" }),
        now,
      );
    };
    seedAiAndTranslation();

    let mathRev = now;
    vi.spyOn(conv, "getResults").mockImplementation(async () => ({
      result: {
        conversationId: id,
        computedAt: ++mathRev,
        nParticipantsTotal: 20,
        nParticipantsClustered: 20,
        nVotes: 60,
        nStatements: 4,
        inclusionThreshold: 2,
        k: 2,
        silhouette: 0.7,
        points: [],
        groups: [
          { id: 0, label: "A", size: 10, center: [1, 0], representative: [], statementStats: [] },
          { id: 1, label: "B", size: 10, center: [-1, 0], representative: [], statementStats: [] },
        ],
        consensus: { agree: [], disagree: [] },
        statementStats: [],
      },
      you: null,
    }));

    // 1. Auto-approved submitStatement during active 2-min cooldown must NOT wipe synthesis_data or fall back to deterministic
    const submitRes = await conv.submitStatement(
      "00000000-0000-4000-8000-000000000001",
      "A brand-new approved statement submitted during cooldown.",
      now + 5_000,
      "iphash-1",
    );
    expect(submitRes).toMatchObject({ ok: true, status: "approved" });
    expect(sql.exec(`SELECT COUNT(*) AS n FROM synthesis_translations`).one().n).toBe(1);
    const afterSubmit = await conv.checkOrStartSynthesis(id, now + 6_000);
    expect(afterSubmit.response.status).toBe("ready");
    if (afterSubmit.response.status === "ready") {
      expect(afterSubmit.response.model).toBe("meta/muse-ember-1.1");
      expect(afterSubmit.response.generationMode).toBe("ai");
      expect(afterSubmit.response.isStale).toBe(true);
    }

    // 2. addSeedStatement during cooldown preserves AI synthesis and translations
    const seedRes = await conv.addSeedStatement(token, "Additional seed statement during cooldown.", now + 7_000);
    expect(seedRes).toMatchObject({ ok: true, synthesisRev: null });
    expect(sql.exec(`SELECT COUNT(*) AS n FROM synthesis_translations`).one().n).toBe(1);

    // 3. moderateStatement(approve) and bulkModerateStatements(approve-only) preserve AI synthesis and translations
    sql.exec(
      `INSERT INTO statements (text, submitter_pid, status, is_seed, created_at, original_lang)
       VALUES ('Pending one.', NULL, 'pending', 0, ?, 'en'),
              ('Pending two.', NULL, 'pending', 0, ?, 'en')`,
      now + 8_000,
      now + 8_001,
    );
    const pendingSids = sql
      .exec(`SELECT sid FROM statements WHERE status = 'pending' ORDER BY sid ASC`)
      .toArray()
      .map((r) => Number(r.sid));
    expect(pendingSids).toHaveLength(2);

    const modApprove = await conv.moderateStatement(token, pendingSids[0]!, "approve");
    expect(modApprove).toMatchObject({ ok: true, synthesisRev: null });
    expect(sql.exec(`SELECT COUNT(*) AS n FROM synthesis_translations`).one().n).toBe(1);

    const bulkApprove = await conv.bulkModerateStatements(token, [{ sid: pendingSids[1]!, action: "approve" }]);
    expect(bulkApprove).toMatchObject({ ok: true, updated: 1, synthesisRev: null });
    expect(sql.exec(`SELECT COUNT(*) AS n FROM synthesis_translations`).one().n).toBe(1);

    const afterApprovals = await conv.checkOrStartSynthesis(id, now + 10_000);
    expect(afterApprovals.response.status).toBe("ready");
    if (afterApprovals.response.status === "ready") {
      expect(afterApprovals.response.model).toBe("meta/muse-ember-1.1");
      expect(afterApprovals.response.isStale).toBe(true);
    }

    // 4. Rejecting a statement via moderateStatement MUST clear synthesis_data & synthesis_translations immediately
    const modReject = await conv.moderateStatement(token, 1, "reject");
    expect(modReject).toMatchObject({ ok: true, synthesisRev: now });
    expect((conv as any).getMeta("synthesis_data")).toBe("");
    expect(sql.exec(`SELECT COUNT(*) AS n FROM synthesis_translations`).one().n).toBe(0);

    // 5. Bulk moderation containing a reject MUST also clear synthesis_data & synthesis_translations immediately
    seedAiAndTranslation();
    const bulkReject = await conv.bulkModerateStatements(token, [{ sid: 2, action: "reject" }]);
    expect(bulkReject).toMatchObject({ ok: true, updated: 1, synthesisRev: now });
    expect((conv as any).getMeta("synthesis_data")).toBe("");
    expect(sql.exec(`SELECT COUNT(*) AS n FROM synthesis_translations`).one().n).toBe(0);
  });

  it("transient AI fallback preserves valid meta/muse-ember-1.1 AI synthesis & translations, backs off 30s, then re-enqueues", async () => {
    const aiRun = vi.fn().mockRejectedValue(new Error("transient AI gateway 503"));
    const sendBatch = vi.fn().mockResolvedValue(undefined);
    const h = createDoHarness({
      SYNTHESIS_COOLDOWN_MS: "120000",
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
      SENSEMAKING_QUEUE: { sendBatch },
    });
    const now = Date.UTC(2026, 11, 9, 16, 49, 22);
    const { id, conv, sql } = await h.initPoll(
      "nodwngrd01",
      { autoApprove: true, allowSubmissions: true },
      ["Seed statement one.", "Seed statement two.", "Seed statement three."],
      now,
    );

    const readyAi: SensemakingSynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      generationMode: "ai",
      model: "meta/muse-ember-1.1",
      generatedAt: now,
      mathRevision: now - 1000,
      lang: "en",
      overview: {
        summary: "Valid live AI synthesis.",
        participantContext: "54 clustered participants.",
        citedStatementIds: [1, 2],
      },
      themes: [
        {
          id: "t1",
          title: "Humanity pace",
          description: "Key deliberation theme.",
          primaryStatementIds: [1],
          secondaryStatementIds: [2],
          statementIds: [1, 2],
        },
      ],
      commonGround: {
        summary: "Broad consensus.",
        keyPoints: [
          {
            title: "Address governments, not only companies",
            description: "Broad support.",
            direction: "agree",
            citedStatementIds: [1],
          },
        ],
      },
      groupPortraits: [
        {
          groupId: 0,
          groupLabel: "A",
          size: 28,
          title: "Group A",
          summary: "Group A view.",
          keyStances: [{ sid: 1, stance: "agree", summary: "Supports s1" }],
          citedStatementIds: [1],
        },
        {
          groupId: 1,
          groupLabel: "B",
          size: 17,
          title: "Group B",
          summary: "Group B view.",
          keyStances: [{ sid: 2, stance: "disagree", summary: "Opposes s2" }],
          citedStatementIds: [2],
        },
      ],
      tensions: [
        {
          groupAId: 0,
          groupALabel: "A",
          groupBId: 1,
          groupBLabel: "B",
          topic: "Pace vs caution",
          groupAPerspective: "A perspective",
          groupBPerspective: "B perspective",
          tensions: "Tension description",
          bridgingQuestion: "How to balance?",
          citedStatementIds: [1, 2],
        },
      ],
      provenance: {
        generatedAt: now,
        mathRevision: now - 1000,
        participantCount: 66,
        clusteredCount: 54,
        statementCount: 3,
        voteCount: 1106,
        groupCount: 2,
      },
    };
    (conv as any).setMeta("synthesis_data", JSON.stringify(readyAi));
    sql.exec(
      `INSERT OR REPLACE INTO synthesis_translations (generated_at, lang, payload_json, source, updated_at)
       VALUES (?, 'zh-TW', ?, 'ai-ember', ?)`,
      now,
      JSON.stringify({ ...readyAi, translated: true, translatedLang: "zh-TW" }),
      now,
    );

    const newMathRevision = now + 130_000;
    const mathResult = {
      conversationId: id,
      computedAt: newMathRevision,
      nParticipantsTotal: 68,
      nParticipantsClustered: 56,
      nVotes: 1155,
      nStatements: 3,
      inclusionThreshold: 2,
      k: 2,
      silhouette: 0.42,
      points: [],
      groups: [
        {
          id: 0,
          label: "A",
          size: 28,
          center: [1, 0] as [number, number],
          representative: [{ sid: 1, z: 3, agreeRate: 0.9, nSeen: 28, nAgree: 25, nDisagree: 3, nPass: 0 }],
          statementStats: [],
        },
        {
          id: 1,
          label: "B",
          size: 17,
          center: [-1, 0] as [number, number],
          representative: [{ sid: 2, z: -3, agreeRate: 0.1, nSeen: 17, nAgree: 2, nDisagree: 15, nPass: 0 }],
          statementStats: [],
        },
      ],
      consensus: { agree: [], disagree: [] },
      statementStats: [],
    };
    vi.spyOn(conv, "getResults").mockResolvedValue({ result: mathResult, you: null });

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // 1. After cooldown expires, checkOrStartSynthesis serves preserved AI synthesis and enqueues refresh job
      const tRefresh = now + 130_000;
      const startRes = await conv.checkOrStartSynthesis(id, tRefresh);
      expect(startRes.response.status).toBe("ready");
      if (startRes.response.status === "ready") {
        expect(startRes.response.model).toBe("meta/muse-ember-1.1");
        expect(startRes.response.generationMode).toBe("ai");
        expect(startRes.response.isStale).toBe(true);
        expect(startRes.response.refreshPending).toBe(true);
      }
      expect(startRes.needsEnqueue).toBeDefined();

      // 2. Background job hits transient AI failure -> generateSensemaking falls back to deterministic
      const jobRes = await conv.processSensemakingJob(
        startRes.needsEnqueue!.sourceRevision,
        startRes.needsEnqueue!.jobId,
        tRefresh,
      );
      expect(jobRes).toEqual({ ok: true });
      expect(sendBatch).not.toHaveBeenCalled();

      // Must preserve AI synthesis_data and synthesis_translations intact
      const storedAfter = JSON.parse((conv as any).getMeta("synthesis_data")) as SensemakingSynthesis;
      expect(storedAfter.model).toBe("meta/muse-ember-1.1");
      expect(storedAfter.generationMode).toBe("ai");
      expect(storedAfter.generatedAt).toBe(now);
      expect(sql.exec(`SELECT COUNT(*) AS n FROM synthesis_translations`).one().n).toBe(1);

      // Must clear pending, enqueued revision, and this job's AI claim, and write 30s synthesis_failure backoff
      expect((conv as any).getMeta("synthesis_pending")).toBe("");
      expect((conv as any).getMeta("synthesis_enqueued_revision")).toBe("");
      expect((conv as any).getMeta(SYNTHESIS_AI_CLAIM_KEY)).toBe("");
      const failure = JSON.parse((conv as any).getMeta("synthesis_failure"));
      expect(failure).toEqual({
        failedAt: tRefresh,
        retryAfter: tRefresh + 30_000,
        reason: "transient_ai_fallback",
      });

      // Must log structured warning event
      expect(
        warnSpy.mock.calls.some((args) =>
          String(args[0]).includes("conversation.synthesis_preserved_ai_over_deterministic"),
        ),
      ).toBe(true);

      // 3. persistDeterministicReady directly also preserves AI synthesis & translations
      (conv as any).setMeta("synthesis_pending", JSON.stringify({ jobId: "tmp", sourceRevision: newMathRevision, startedAt: tRefresh }));
      const directDet = (conv as any).persistDeterministicReady(
        "en",
        "Security Test Poll",
        mathResult,
        [
          { sid: 1, text: "Seed statement one." },
          { sid: 2, text: "Seed statement two." },
          { sid: 3, text: "Seed statement three." },
        ],
        newMathRevision,
        tRefresh + 1_000,
      ) as SensemakingSynthesis;
      expect(directDet.model).toBe("meta/muse-ember-1.1");
      expect(directDet.generationMode).toBe("ai");
      expect(directDet.isStale).toBe(true);
      expect((conv as any).getMeta("synthesis_pending")).toBe("");
      expect(sql.exec(`SELECT COUNT(*) AS n FROM synthesis_translations`).one().n).toBe(1);

      // 4. During 30s backoff, checkOrStartSynthesis keeps serving preserved AI synthesis (not unavailable or deterministic)
      const duringBackoff = await conv.checkOrStartSynthesis(id, tRefresh + 10_000);
      expect(duringBackoff.needsEnqueue).toBeUndefined();
      expect(duringBackoff.response.status).toBe("ready");
      if (duringBackoff.response.status === "ready") {
        expect(duringBackoff.response.model).toBe("meta/muse-ember-1.1");
        expect(duringBackoff.response.generationMode).toBe("ai");
        expect(duringBackoff.response.isStale).toBe(true);
        expect(duringBackoff.response.refreshPending).toBeUndefined();
      }

      // 5. After 30s backoff expires, a fresh AI job is enqueued while still serving preserved AI synthesis
      const afterBackoff = await conv.checkOrStartSynthesis(id, tRefresh + 30_000);
      expect(afterBackoff.needsEnqueue).toBeDefined();
      expect(afterBackoff.needsEnqueue?.jobId).not.toBe(startRes.needsEnqueue!.jobId);
      expect(afterBackoff.response.status).toBe("ready");
      if (afterBackoff.response.status === "ready") {
        expect(afterBackoff.response.model).toBe("meta/muse-ember-1.1");
        expect(afterBackoff.response.generationMode).toBe("ai");
        expect(afterBackoff.response.isStale).toBe(true);
        expect(afterBackoff.response.refreshPending).toBe(true);
      }
    } finally {
      warnSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it("getPreservableAiSynthesis rejects AI syntheses citing rejected statements across all citation fields", async () => {
    const aiRun = vi.fn().mockRejectedValue(new Error("transient AI failure"));
    const h = createDoHarness({
      SYNTHESIS_COOLDOWN_MS: "120000",
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
    });
    const now = Date.UTC(2026, 11, 9, 16, 55, 0);
    const { id, conv, sql } = await h.initPoll(
      "nodwngrd02",
      { autoApprove: true, allowSubmissions: true },
      ["Seed statement one.", "Seed statement two.", "Seed statement three.", "Seed statement four."],
      now,
    );

    const makeBaseAi = (): SensemakingSynthesis => ({
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      generationMode: "ai",
      model: "meta/muse-ember-1.1",
      generatedAt: now,
      mathRevision: now - 1000,
      lang: "en",
      overview: { summary: "Overview", participantContext: "20p", citedStatementIds: [1] },
      themes: [{ id: "t1", title: "Theme", description: "Desc", primaryStatementIds: [1], secondaryStatementIds: [], statementIds: [1] }],
      commonGround: { summary: "CG", keyPoints: [{ title: "KP", description: "D", direction: "agree", citedStatementIds: [1] }] },
      groupPortraits: [
        { groupId: 0, groupLabel: "A", size: 10, title: "A", summary: "A", keyStances: [{ sid: 1, stance: "agree", summary: "s1" }], citedStatementIds: [1] },
        { groupId: 1, groupLabel: "B", size: 10, title: "B", summary: "B", keyStances: [{ sid: 3, stance: "disagree", summary: "s3" }], citedStatementIds: [3] },
      ],
      tensions: [
        { groupAId: 0, groupALabel: "A", groupBId: 1, groupBLabel: "B", topic: "T", groupAPerspective: "A", groupBPerspective: "B", tensions: "T", bridgingQuestion: "Q", citedStatementIds: [1] },
      ],
      provenance: { generatedAt: now, mathRevision: now - 1000, participantCount: 20, clusteredCount: 20, statementCount: 4, voteCount: 60, groupCount: 2 },
    });

    const approvedWithout2 = new Set([1, 3, 4]);
    const approvedAll = new Set([1, 2, 3, 4]);

    // Check every single citation surface blocks preservation when sid=2 is not approved
    const variants: SensemakingSynthesis[] = [
      (() => { const s = makeBaseAi(); s.overview.citedStatementIds = [2]; return s; })(),
      (() => { const s = makeBaseAi(); s.themes[0]!.primaryStatementIds = [2]; return s; })(),
      (() => { const s = makeBaseAi(); s.themes[0]!.secondaryStatementIds = [2]; return s; })(),
      (() => { const s = makeBaseAi(); s.themes[0]!.statementIds = [2]; return s; })(),
      (() => { const s = makeBaseAi(); s.commonGround.keyPoints[0]!.citedStatementIds = [2]; return s; })(),
      (() => { const s = makeBaseAi(); s.groupPortraits[0]!.citedStatementIds = [2]; return s; })(),
      (() => { const s = makeBaseAi(); s.groupPortraits[0]!.keyStances[0]!.sid = 2; return s; })(),
      (() => { const s = makeBaseAi(); s.tensions[0]!.citedStatementIds = [2]; return s; })(),
    ];

    for (const variant of variants) {
      (conv as any).setMeta("synthesis_data", JSON.stringify(variant));
      expect((conv as any).getPreservableAiSynthesis(approvedAll)).not.toBeNull();
      expect((conv as any).getPreservableAiSynthesis(approvedWithout2)).toBeNull();
    }

    // Reject sid=2 directly in SQL while synthesis_data still cites sid=2
    const citedTwo = variants[0]!;
    (conv as any).setMeta("synthesis_data", JSON.stringify(citedTwo));
    sql.exec(
      `INSERT OR REPLACE INTO synthesis_translations (generated_at, lang, payload_json, source, updated_at)
       VALUES (?, 'zh-TW', ?, 'ai-ember', ?)`,
      now,
      JSON.stringify({ ...citedTwo, translated: true, translatedLang: "zh-TW" }),
      now,
    );
    sql.exec(`UPDATE statements SET status = 'rejected' WHERE sid = 2`);

    const newRev = now + 200_000;
    vi.spyOn(conv, "getResults").mockResolvedValue({
      result: {
        conversationId: id,
        computedAt: newRev,
        nParticipantsTotal: 20,
        nParticipantsClustered: 20,
        nVotes: 60,
        nStatements: 3,
        inclusionThreshold: 2,
        k: 2,
        silhouette: 0.6,
        points: [],
        groups: [
          { id: 0, label: "A", size: 10, center: [1, 0], representative: [], statementStats: [] },
          { id: 1, label: "B", size: 10, center: [-1, 0], representative: [], statementStats: [] },
        ],
        consensus: { agree: [], disagree: [] },
        statementStats: [],
      },
      you: null,
    });

    // During synthesis_failure backoff, revoked-citation cache must NOT be served
    (conv as any).setMeta(
      "synthesis_failure",
      JSON.stringify({ failedAt: newRev, retryAfter: newRev + 30_000, reason: "transient_ai_fallback" }),
    );
    const duringBackoff = await conv.checkOrStartSynthesis(id, newRev + 5_000);
    expect(duringBackoff.response.status).toBe("unavailable");

    // Once backoff expires and AI fails, revoked-citation cache is overwritten by clean deterministic synthesis
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const retryStart = await conv.checkOrStartSynthesis(id, newRev + 30_000);
      expect(retryStart.response.status).toBe("pending");
      expect(retryStart.needsEnqueue).toBeDefined();
      await conv.processSensemakingJob(
        retryStart.needsEnqueue!.sourceRevision,
        retryStart.needsEnqueue!.jobId,
        newRev + 30_000,
      );
      const stored = JSON.parse((conv as any).getMeta("synthesis_data")) as SensemakingSynthesis;
      expect(stored.model).toBe("deterministic");
      expect(stored.generationMode).toBe("deterministic");
      expect(stored.overview.citedStatementIds).not.toContain(2);
      expect(sql.exec(`SELECT COUNT(*) AS n FROM synthesis_translations`).one().n).toBe(0);
    } finally {
      warnSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it("when no prior AI synthesis exists, transient AI failure still persists and serves deterministic fallback normally", async () => {
    const aiRun = vi.fn().mockRejectedValue(new Error("AI unavailable"));
    const sendBatch = vi.fn().mockResolvedValue(undefined);
    const h = createDoHarness({
      SYNTHESIS_COOLDOWN_MS: "120000",
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
      SENSEMAKING_QUEUE: { sendBatch },
    });
    const now = Date.UTC(2026, 11, 9, 17, 0, 0);
    const { id, conv } = await h.initPoll(
      "nodwngrd03",
      { autoApprove: true, allowSubmissions: true },
      ["Seed statement one.", "Seed statement two.", "Seed statement three."],
      now,
    );

    vi.spyOn(conv, "getResults").mockResolvedValue({
      result: {
        conversationId: id,
        computedAt: now,
        nParticipantsTotal: 20,
        nParticipantsClustered: 20,
        nVotes: 60,
        nStatements: 3,
        inclusionThreshold: 2,
        k: 2,
        silhouette: 0.65,
        points: [],
        groups: [
          { id: 0, label: "A", size: 10, center: [1, 0], representative: [], statementStats: [] },
          { id: 1, label: "B", size: 10, center: [-1, 0], representative: [], statementStats: [] },
        ],
        consensus: { agree: [], disagree: [] },
        statementStats: [],
      },
      you: null,
    });

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const startRes = await conv.checkOrStartSynthesis(id, now);
      expect(startRes.response.status).toBe("pending");
      expect(startRes.needsEnqueue).toBeDefined();

      const jobRes = await conv.processSensemakingJob(
        startRes.needsEnqueue!.sourceRevision,
        startRes.needsEnqueue!.jobId,
        now,
      );
      expect(jobRes).toEqual({ ok: true });
      expect(sendBatch).not.toHaveBeenCalled();

      const stored = JSON.parse((conv as any).getMeta("synthesis_data")) as SensemakingSynthesis;
      expect(stored.status).toBe("ready");
      expect(stored.model).toBe("deterministic");
      expect(stored.generationMode).toBe("deterministic");
      expect((conv as any).getMeta("synthesis_failure")).toBe("");
      expect((conv as any).getMeta("synthesis_pending")).toBe("");

      const afterRes = await conv.checkOrStartSynthesis(id, now + 5_000);
      expect(afterRes.needsEnqueue).toBeUndefined();
      expect(afterRes.response.status).toBe("ready");
      if (afterRes.response.status === "ready") {
        expect(afterRes.response.model).toBe("deterministic");
        expect(afterRes.response.generationMode).toBe("deterministic");
        expect(afterRes.response.isStale).toBe(false);
      }
    } finally {
      warnSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it("rejecting a pending statement via moderateStatement or bulkModerateStatements preserves AI synthesis, translations, and closeGeneration", async () => {
    const h = createDoHarness({ SYNTHESIS_COOLDOWN_MS: "120000" });
    const now = Date.UTC(2026, 11, 10, 6, 0, 0);
    const { id, token, conv, sql } = await h.initPoll(
      "pendrej001",
      { autoApprove: false, allowSubmissions: true },
      ["Seed statement one.", "Seed statement two.", "Seed statement three.", "Seed statement four."],
      now,
    );

    const readyAi: SensemakingSynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      generationMode: "ai",
      model: "meta/muse-ember-1.1",
      generatedAt: now,
      mathRevision: now + 1,
      lang: "en",
      overview: {
        summary: "AI synthesis covering all initial groups.",
        participantContext: "20 participants voted.",
        citedStatementIds: [1, 2],
      },
      themes: [
        {
          id: "t1",
          title: "Governance pace",
          description: "Key theme.",
          primaryStatementIds: [1, 2],
          secondaryStatementIds: [],
          statementIds: [1, 2],
        },
      ],
      commonGround: { summary: "Broad agreement on transparency.", keyPoints: [] },
      groupPortraits: [
        { groupId: 0, groupLabel: "A", size: 10, title: "Group A", summary: "A view.", keyStances: [], citedStatementIds: [1] },
        { groupId: 1, groupLabel: "B", size: 10, title: "Group B", summary: "B view.", keyStances: [], citedStatementIds: [2] },
      ],
      tensions: [],
      provenance: {
        generatedAt: now,
        mathRevision: now + 1,
        participantCount: 20,
        clusteredCount: 20,
        statementCount: 3,
        voteCount: 60,
        groupCount: 2,
      },
    };
    (conv as any).setMeta("synthesis_data", JSON.stringify(readyAi));
    (conv as any).setMeta(SYNTHESIS_AI_CLAIM_KEY, JSON.stringify({ claimedAt: now, jobId: "job-ai" }));
    (conv as any).setMeta("synthesis_enqueued_revision", String(now + 1));
    sql.exec(
      `INSERT OR REPLACE INTO synthesis_translations (generated_at, lang, payload_json, source, updated_at)
       VALUES (?, 'zh-TW', ?, 'ai-ember', ?)`,
      now,
      JSON.stringify({ ...readyAi, translated: true, translatedLang: "zh-TW" }),
      now,
    );

    vi.spyOn(conv, "getResults").mockResolvedValue({
      result: {
        conversationId: id,
        computedAt: now + 1,
        nParticipantsTotal: 20,
        nParticipantsClustered: 20,
        nVotes: 60,
        nStatements: 3,
        inclusionThreshold: 2,
        k: 2,
        silhouette: 0.7,
        points: [],
        groups: [
          { id: 0, label: "A", size: 10, center: [1, 0], representative: [], statementStats: [] },
          { id: 1, label: "B", size: 10, center: [-1, 0], representative: [], statementStats: [] },
        ],
        consensus: { agree: [], disagree: [] },
        statementStats: [],
      },
      you: null,
    });

    sql.exec(
      `INSERT INTO statements (text, submitter_pid, status, is_seed, created_at, original_lang)
       VALUES ('Pending one to reject.', NULL, 'pending', 0, ?, 'en'),
              ('Pending two to reject.', NULL, 'pending', 0, ?, 'en')`,
      now + 1000,
      now + 2000,
    );
    const pendingSids = sql
      .exec(`SELECT sid FROM statements WHERE status = 'pending' ORDER BY sid ASC`)
      .toArray()
      .map((r) => Number(r.sid));
    expect(pendingSids).toHaveLength(2);
    const closeGenBefore = (conv as any).closeGeneration();

    const singleReject = await conv.moderateStatement(token, pendingSids[0]!, "reject");
    expect(singleReject).toMatchObject({ ok: true, synthesisRev: null });
    expect((conv as any).closeGeneration()).toBe(closeGenBefore);
    expect(sql.exec(`SELECT COUNT(*) AS n FROM synthesis_translations`).one().n).toBe(1);

    const bulkReject = await conv.bulkModerateStatements(token, [{ sid: pendingSids[1]!, action: "reject" }]);
    expect(bulkReject).toMatchObject({ ok: true, updated: 1, synthesisRev: null });
    expect((conv as any).closeGeneration()).toBe(closeGenBefore);
    expect(sql.exec(`SELECT COUNT(*) AS n FROM synthesis_translations`).one().n).toBe(1);

    const check = await conv.checkOrStartSynthesis(id, now + 10_000);
    expect(check.needsEnqueue).toBeUndefined();
    expect(check.response.status).toBe("ready");
    if (check.response.status === "ready") {
      expect(check.response.model).toBe("meta/muse-ember-1.1");
      expect(check.response.generationMode).toBe("ai");
      expect(check.response.isStale).toBe(false);
    }

    // Sanity check: rejecting an already-approved statement MUST still revoke synthesis and bump closeGeneration
    const approvedReject = await conv.moderateStatement(token, 1, "reject");
    expect(approvedReject).toMatchObject({ ok: true, synthesisRev: now });
    expect((conv as any).closeGeneration()).toBe(closeGenBefore + 1);
    expect((conv as any).getMeta("synthesis_data")).toBe("");
    expect(sql.exec(`SELECT COUNT(*) AS n FROM synthesis_translations`).one().n).toBe(0);
  });

  it("auto-upgrades cooldown-deferred deterministic fallback once SYNTHESIS_COOLDOWN_MS elapses without re-enqueueing timed-out revisions", async () => {
    const h = createDoHarness({ SYNTHESIS_COOLDOWN_MS: "120000" });
    const now = Date.UTC(2026, 11, 10, 6, 4, 0);
    const { id, token, conv, sql } = await h.initPoll(
      "autoupgr01",
      { autoApprove: true, allowSubmissions: true },
      ["Seed statement one.", "Seed statement two.", "Seed statement three.", "Seed statement four."],
      now,
    );

    const mathRev = now + 2_000;
    const readyAi: SensemakingSynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      generationMode: "ai",
      model: "meta/muse-ember-1.1",
      generatedAt: now,
      mathRevision: now,
      lang: "en",
      overview: { summary: "Initial AI summary.", participantContext: "20 participants voted.", citedStatementIds: [1, 2] },
      themes: [],
      commonGround: { summary: "Shared ground.", keyPoints: [] },
      groupPortraits: [
        { groupId: 0, groupLabel: "A", size: 10, title: "Group A", summary: "A view.", keyStances: [], citedStatementIds: [1] },
        { groupId: 1, groupLabel: "B", size: 10, title: "Group B", summary: "B view.", keyStances: [], citedStatementIds: [2] },
      ],
      tensions: [],
      provenance: {
        generatedAt: now,
        mathRevision: now,
        participantCount: 20,
        clusteredCount: 20,
        statementCount: 3,
        voteCount: 60,
        groupCount: 2,
      },
    };
    (conv as any).setMeta("synthesis_data", JSON.stringify(readyAi));
    (conv as any).setMeta(SYNTHESIS_AI_CLAIM_KEY, JSON.stringify({ claimedAt: now, jobId: "job-prev" }));

    vi.spyOn(conv, "getResults").mockResolvedValue({
      result: {
        conversationId: id,
        computedAt: mathRev,
        nParticipantsTotal: 20,
        nParticipantsClustered: 20,
        nVotes: 60,
        nStatements: 3,
        inclusionThreshold: 2,
        k: 2,
        silhouette: 0.7,
        points: [],
        groups: [
          { id: 0, label: "A", size: 10, center: [1, 0], representative: [], statementStats: [] },
          { id: 1, label: "B", size: 10, center: [-1, 0], representative: [], statementStats: [] },
        ],
        consensus: { agree: [], disagree: [] },
        statementStats: [],
      },
      you: null,
    });

    // Rejecting an approved statement inside active claim cooldown clears synthesis_data
    await conv.moderateStatement(token, 1, "reject");
    expect((conv as any).getMeta("synthesis_data")).toBe("");
    expect((conv as any).getMeta("synthesis_enqueued_revision")).toBe("");

    // First read inside cooldown writes deterministic fallback with same mathRevision and empty enqueued key
    const insideCooldown = await conv.checkOrStartSynthesis(id, now + 5_000);
    expect(insideCooldown.needsEnqueue).toBeUndefined();
    expect(insideCooldown.response.status).toBe("ready");
    if (insideCooldown.response.status === "ready") {
      expect(insideCooldown.response.generationMode).toBe("deterministic");
      expect(insideCooldown.response.mathRevision).toBe(mathRev);
      expect(insideCooldown.response.isStale).toBe(false);
    }

    // Still inside cooldown: continues serving deterministic without enqueueing
    const midCooldown = await conv.checkOrStartSynthesis(id, now + 60_000);
    expect(midCooldown.needsEnqueue).toBeUndefined();
    expect(midCooldown.response.status).toBe("ready");
    if (midCooldown.response.status === "ready") {
      expect(midCooldown.response.generationMode).toBe("deterministic");
    }

    // Once cooldown expires: auto-enqueues upgrade while returning deterministic with isStale + refreshPending
    const afterCooldown = await conv.checkOrStartSynthesis(id, now + 130_000);
    expect(afterCooldown.needsEnqueue).toMatchObject({
      conversationId: id,
      sourceRevision: mathRev,
    });
    expect(afterCooldown.response.status).toBe("ready");
    if (afterCooldown.response.status === "ready") {
      expect(afterCooldown.response.generationMode).toBe("deterministic");
      expect(afterCooldown.response.isStale).toBe(true);
      expect(afterCooldown.response.refreshPending).toBe(true);
    }

    // Simulate job timing out without AI completion -> settled to deterministic WITH enqueued key matching mathRev:
    // after timeout + cooldown, must NOT re-enqueue the already-attempted revision.
    (conv as any).setMeta("synthesis_pending", "");
    (conv as any).setMeta("synthesis_enqueued_revision", String(mathRev));
    expect(sql.exec(`SELECT COUNT(*) AS n FROM synthesis_translations`).one().n).toBe(0);
    const alreadyTried = await conv.checkOrStartSynthesis(id, now + 300_000);
    expect(alreadyTried.needsEnqueue).toBeUndefined();
    expect(alreadyTried.response.status).toBe("ready");
    if (alreadyTried.response.status === "ready") {
      expect(alreadyTried.response.generationMode).toBe("deterministic");
      expect(alreadyTried.response.isStale).toBe(false);
    }
  });
});

describe("L05-F1/F2/F3: translation failure backoff, rejected-statement results, stale synthesis math", () => {
  it("L05-F1: failed statement and meta translations back off for 5 minutes instead of re-running the AI cascade", async () => {
    const aiRun = vi.fn(async () => {
      throw new Error("provider failure");
    });
    const h = createDoHarness({
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
    });
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, sql } = await h.initPoll("l05f1stmt1", {}, ["Statement one"], now);

    const stmt1 = await conv.translateStatement(1, "ja", now);
    expect(stmt1).toMatchObject({ ok: true, fallback: true });
    expect(aiRun.mock.calls.length).toBeGreaterThan(0);
    const afterStmtFail = aiRun.mock.calls.length;

    const stmt2 = await conv.translateStatement(1, "ja", now + 60_000);
    expect(stmt2).toMatchObject({ ok: true, fallback: true });
    expect(aiRun.mock.calls.length).toBe(afterStmtFail);

    const meta1 = await conv.translateMeta("ja", now);
    expect(meta1).toMatchObject({ ok: true, fallback: true });
    const afterMetaFail = aiRun.mock.calls.length;
    expect(afterMetaFail).toBeGreaterThan(afterStmtFail);

    const meta2 = await conv.translateMeta("ja", now + 60_000);
    expect(meta2).toMatchObject({ ok: true, fallback: true });
    expect(aiRun.mock.calls.length).toBe(afterMetaFail);

    // After the 300s backoff window the on-demand path may retry the AI layer again.
    const stmt3 = await conv.translateStatement(1, "ja", now + 300_001);
    expect(stmt3).toMatchObject({ ok: true, fallback: true });
    expect(aiRun.mock.calls.length).toBeGreaterThan(afterMetaFail);

    // Recording the next failure prunes expired markers only: a seeded expired marker is
    // removed, while unrelated meta rows (id, settings) stay byte-for-byte untouched.
    const idBefore = String(
      (sql.exec(`SELECT value FROM meta WHERE key = 'id'`).one() as { value: string }).value,
    );
    const settingsBefore = String(
      (sql.exec(`SELECT value FROM meta WHERE key = 'settings'`).one() as { value: string }).value,
    );
    (conv as any).setMeta("translationFailure:statement:999:ko", String(now - 300_001));
    const stmtFr = await conv.translateStatement(1, "fr", now + 400_000);
    expect(stmtFr).toMatchObject({ ok: true, fallback: true });
    expect(sql.exec(`SELECT value FROM meta WHERE key = 'translationFailure:statement:999:ko'`).toArray()).toHaveLength(0);
    expect(String((sql.exec(`SELECT value FROM meta WHERE key = 'id'`).one() as { value: string }).value)).toBe(idBefore);
    expect(
      String((sql.exec(`SELECT value FROM meta WHERE key = 'settings'`).one() as { value: string }).value),
    ).toBe(settingsBefore);
  });

  it("L05-F1: failed synthesis translation backs off for unpinned reads while pinned queue reads still retry", async () => {
    const aiRun = vi.fn(async () => {
      throw new Error("provider failure");
    });
    const h = createDoHarness({
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
    });
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { id, conv } = await h.initPoll("l05f1syn01", {}, ["S1", "S2", "S3"], now);
    const readySynthesis: SensemakingSynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      model: "meta/muse-ember-1.1",
      generatedAt: now - 5000,
      mathRevision: 1,
      lang: "en",
      overview: { summary: "Original summary", participantContext: "10 voters", citedStatementIds: [1] },
      themes: [],
      commonGround: { summary: "CG", keyPoints: [] },
      groupPortraits: [],
      tensions: [],
      provenance: {
        generatedAt: now - 5000,
        mathRevision: 1,
        participantCount: 10,
        clusteredCount: 10,
        statementCount: 3,
        voteCount: 30,
        groupCount: 2,
      },
    };
    (conv as any).setMeta("synthesis_data", JSON.stringify(readySynthesis));
    vi.spyOn(conv, "getResults").mockResolvedValue({
      result: {
        conversationId: id,
        computedAt: 1,
        nParticipantsTotal: 10,
        nParticipantsClustered: 10,
        nVotes: 30,
        nStatements: 3,
        inclusionThreshold: 2,
        k: 2,
        silhouette: 0.7,
        points: [],
        groups: [
          { id: 0, label: "A", size: 5, center: [1, 0], representative: [], statementStats: [] },
          { id: 1, label: "B", size: 5, center: [-1, 0], representative: [], statementStats: [] },
        ],
        consensus: { agree: [], disagree: [] },
        statementStats: [],
      },
      you: null,
    });

    const first = await conv.translateSynthesis("am", now);
    expect(first).toMatchObject({ ok: true, fallback: true });
    expect(aiRun.mock.calls.length).toBeGreaterThan(0);
    const afterFail = aiRun.mock.calls.length;

    const second = await conv.translateSynthesis("am", now + 60_000);
    expect(second).toMatchObject({ ok: true, fallback: true });
    expect(aiRun.mock.calls.length).toBe(afterFail);

    // Queue prewarm calls pinned (expectedGeneratedAt) and must still be able to retry.
    const pinned = await conv.translateSynthesis("am", now + 61_000, now - 5000);
    expect(pinned).toMatchObject({ ok: true, fallback: true });
    expect(aiRun.mock.calls.length).toBeGreaterThan(afterFail);
  });

  it("L05-F1: pinned queue prewarm failures do not trip the 5-minute backoff for subsequent on-demand reads", async () => {
    let shouldFail = true;
    const aiRun = vi.fn(async () => {
      if (shouldFail) throw new Error("transient workers-ai error");
      return {
        output_text: JSON.stringify({
          overview: { summary: "תקציר עברי.", participantContext: "10 מצביעים ב-2 קבוצות." },
          themes: [],
          commonGround: { summary: "מכנה משותף.", keyPoints: [] },
          groupPortraits: [
            { groupId: 0, title: "קבוצה A", summary: "תיאור A", keyStances: [] },
            { groupId: 1, title: "קבוצה B", summary: "תיאור B", keyStances: [] },
          ],
          tensions: [],
        }),
      };
    });
    const h = createDoHarness({
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
    });
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const rev = now - 5000;
    const { id, conv } = await h.initPoll("l05f1pin01", {}, ["S1", "S2", "S3"], now);
    const readySynthesis: SensemakingSynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      model: "meta/muse-ember-1.1",
      generatedAt: rev,
      mathRevision: 1,
      lang: "en",
      overview: { summary: "Original summary", participantContext: "10 voters", citedStatementIds: [1] },
      themes: [],
      commonGround: { summary: "CG", keyPoints: [] },
      groupPortraits: [
        { groupId: 0, groupLabel: "A", size: 5, title: "Group A", summary: "Desc A", keyStances: [], citedStatementIds: [] },
        { groupId: 1, groupLabel: "B", size: 5, title: "Group B", summary: "Desc B", keyStances: [], citedStatementIds: [] },
      ],
      tensions: [],
      provenance: {
        generatedAt: rev,
        mathRevision: 1,
        participantCount: 10,
        clusteredCount: 10,
        statementCount: 3,
        voteCount: 30,
        groupCount: 2,
      },
    };
    (conv as any).setMeta("synthesis_data", JSON.stringify(readySynthesis));
    vi.spyOn(conv, "getResults").mockResolvedValue({
      result: {
        conversationId: id,
        computedAt: 1,
        nParticipantsTotal: 10,
        nParticipantsClustered: 10,
        nVotes: 30,
        nStatements: 3,
        inclusionThreshold: 2,
        k: 2,
        silhouette: 0.7,
        points: [],
        groups: [
          { id: 0, label: "A", size: 5, center: [1, 0], representative: [], statementStats: [] },
          { id: 1, label: "B", size: 5, center: [-1, 0], representative: [], statementStats: [] },
        ],
        consensus: { agree: [], disagree: [] },
        statementStats: [],
      },
      you: null,
    });

    const pinnedFail = await conv.translateSynthesis("he", now, rev);
    expect(pinnedFail).toMatchObject({ ok: true, fallback: true });
    const callsAfterPinned = aiRun.mock.calls.length;
    expect(callsAfterPinned).toBeGreaterThan(0);

    // Immediately afterwards within the 5m window, an unpinned on-demand read must NOT be blocked by backoff.
    shouldFail = false;
    const unpinnedRecover = await conv.translateSynthesis("he", now + 10_000);
    expect(unpinnedRecover).toMatchObject({ ok: true, result: { translated: true, translatedLang: "he" } });
    expect(aiRun.mock.calls.length).toBeGreaterThan(callsAfterPinned);
  });

  it("L05-F3: translateSynthesis re-reads math after the AI await so a group dropping below k is excluded mid-flight", async () => {
    let releaseAi!: () => void;
    const gate = new Promise<void>((r) => {
      releaseAi = r;
    });
    const aiRun = vi.fn(async () => {
      await gate;
      return {
        output_text: JSON.stringify({
          overview: { summary: "完整繁中綜整。", participantContext: "99 位參與者分為 3 群。" },
          themes: [{ id: "t1", title: "代表制度", description: "討論各國與個人代表權。" }],
          commonGround: { summary: "共同基礎。", keyPoints: [{ idx: 0, title: "面向公部門", description: "建議應送交政府機構。" }] },
          groupPortraits: [
            { groupId: 0, title: "第 A 群", summary: "A 群摘要", keyStances: [{ sid: 1, summary: "支持意見一" }] },
            { groupId: 1, title: "第 B 群", summary: "B 群摘要", keyStances: [{ sid: 2, summary: "支持意見二" }] },
            { groupId: 2, title: "第 C 群", summary: "C 群摘要", keyStances: [{ sid: 1, summary: "保留態度" }] },
          ],
          tensions: [
            {
              idx: 0,
              topic: "國家保障名額強度",
              groupAPerspective: "A 群支持每國一席",
              groupBPerspective: "C 群偏向比例代表",
              tensions: "主權席次與個人機會均等的張力",
              bridgingQuestion: "如何兼顧國家代表性與個人公平？",
            },
          ],
        }),
      };
    });
    const h = createDoHarness({
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => ({ reserve: vi.fn().mockResolvedValue(true) }) },
    });
    const now = Date.UTC(2026, 11, 10, 1, 10, 0);
    const { id, conv } = await h.initPoll("l05f3syn01", { title: "AI Governance" }, ["S1", "S2", "S3"], now);
    const readyEn: SensemakingSynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      generationMode: "ai",
      model: "meta/muse-ember-1.1",
      generatedAt: now,
      mathRevision: now - 1000,
      isStale: false,
      provenance: { generatedAt: now, mathRevision: now - 1000, participantCount: 99, clusteredCount: 99, statementCount: 3, voteCount: 297, groupCount: 3 },
      lang: "en",
      overview: { summary: "Complete EN synthesis.", participantContext: "99 participants in 3 groups.", citedStatementIds: [1] },
      themes: [{ id: "t1", title: "Representation", description: "Model of seats.", primaryStatementIds: [1], secondaryStatementIds: [], statementIds: [1] }],
      commonGround: { summary: "Shared baseline.", keyPoints: [{ title: "Target public bodies", description: "Address governments.", direction: "agree", citedStatementIds: [3] }] },
      groupPortraits: [
        { groupId: 0, groupLabel: "A", size: 45, title: "Group A", summary: "A view", keyStances: [{ sid: 1, stance: "agree", summary: "Supports #1" }], citedStatementIds: [1] },
        { groupId: 1, groupLabel: "B", size: 27, title: "Group B", summary: "B view", keyStances: [{ sid: 2, stance: "agree", summary: "Supports #2" }], citedStatementIds: [2] },
        { groupId: 2, groupLabel: "C", size: 27, title: "Group C", summary: "C view", keyStances: [{ sid: 1, stance: "disagree", summary: "Cool on #1" }], citedStatementIds: [1] },
      ],
      tensions: [
        {
          topic: "Country guarantees",
          groupAId: 0,
          groupALabel: "A",
          groupBId: 2,
          groupBLabel: "C",
          groupAPerspective: "Group A backs country seats.",
          groupBPerspective: "Group C backs equal odds.",
          tensions: "Sovereign presence vs demographic parity.",
          bridgingQuestion: "How can both values be balanced?",
          citedStatementIds: [1, 2],
        },
      ],
    };
    (conv as any).setMeta("synthesis_data", JSON.stringify(readyEn));

    const healthyMath = {
      conversationId: id,
      computedAt: now,
      nParticipantsTotal: 99,
      nParticipantsClustered: 99,
      nVotes: 297,
      nStatements: 3,
      inclusionThreshold: 2,
      k: 3,
      silhouette: 0.41,
      points: [],
      groups: [
        { id: 0, label: "A", size: 45, center: [1, 0], representative: [{ sid: 1, direction: "agree", prob: 0.85, probTest: 1, repness: 2, repnessTest: 1, metric: 2, nSuccess: 17, nSeen: 20 }], statementStats: [{ sid: 1, agrees: 17, disagrees: 3, passes: 0, seen: 20 }, { sid: 2, agrees: 12, disagrees: 8, passes: 0, seen: 20 }, { sid: 3, agrees: 19, disagrees: 1, passes: 0, seen: 20 }] },
        { id: 1, label: "B", size: 27, center: [0, 1], representative: [{ sid: 2, direction: "agree", prob: 0.8, probTest: 1, repness: 2, repnessTest: 1, metric: 2, nSuccess: 16, nSeen: 20 }], statementStats: [{ sid: 1, agrees: 4, disagrees: 16, passes: 0, seen: 20 }, { sid: 2, agrees: 16, disagrees: 4, passes: 0, seen: 20 }, { sid: 3, agrees: 18, disagrees: 2, passes: 0, seen: 20 }] },
        { id: 2, label: "C", size: 27, center: [-1, 0], representative: [{ sid: 1, direction: "disagree", prob: 0.8, probTest: 1, repness: 2, repnessTest: 1, metric: 2, nSuccess: 14, nSeen: 20 }], statementStats: [{ sid: 1, agrees: 14, disagrees: 6, passes: 0, seen: 20 }, { sid: 2, agrees: 11, disagrees: 9, passes: 0, seen: 20 }, { sid: 3, agrees: 18, disagrees: 2, passes: 0, seen: 20 }] },
      ],
      consensus: { agree: [{ sid: 3, prob: 0.9, pVal: 0.01 }], disagree: [] },
      statementStats: [{ sid: 1, agrees: 35, disagrees: 25, passes: 0, seen: 60 }, { sid: 2, agrees: 39, disagrees: 21, passes: 0, seen: 60 }, { sid: 3, agrees: 55, disagrees: 5, passes: 0, seen: 60 }],
    };
    const shrunkMath = {
      ...healthyMath,
      groups: healthyMath.groups.map((g) => (g.id === 2 ? { ...g, size: 2, representative: [], statementStats: [] } : g)),
    };
    let shrunk = false;
    vi.spyOn(conv, "getResults").mockImplementation(async () => ({
      result: (shrunk ? shrunkMath : healthyMath) as any,
      you: null,
    }));

    const inflight = conv.translateSynthesis("zh-TW", now + 10);
    for (let i = 0; i < 20 && aiRun.mock.calls.length === 0; i++) await Promise.resolve();
    expect(aiRun.mock.calls.length).toBeGreaterThan(0);
    // Group C drops below k=3 while the model call is in flight; generatedAt is unchanged.
    shrunk = true;
    releaseAi();

    const res = await inflight;
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.result.groupPortraits.map((p) => p.groupId)).toEqual([0, 1]);
      expect(res.result.tensions).toEqual([]);
    }
  });

  it("L05-F2: getResults never serves a just-rejected approved statement from the stale math cache (setAlarm harness)", async () => {
    const h = createDoHarness();
    const t0 = Date.UTC(2026, 11, 9, 10, 0, 0);
    const { conv, token } = await h.initPoll(
      "l05f2poll1",
      {},
      ["Alpha statement", "Beta statement", "Gamma statement", "Delta statement"],
      t0,
    );
    for (let i = 0; i < 6; i++) {
      const pid = crypto.randomUUID();
      const half = i < 3;
      await conv.castVote(pid, 1, half ? 1 : -1, t0);
      await conv.castVote(pid, 2, half ? -1 : 1, t0);
      await conv.castVote(pid, 3, i % 2 === 0 ? 1 : -1, t0);
      await conv.castVote(pid, 4, 1, t0);
    }
    const before = await conv.getResults(null, t0);
    expect(before?.result.nStatements).toBe(4);
    expect(before?.result.statementStats.map((s) => s.sid)).toContain(1);

    await conv.moderateStatement(token, 1, "reject");

    // No alarm() fires in this harness; the very next read must already exclude sid 1.
    const after = await conv.getResults(null, t0 + 1000);
    expect(after).not.toBeNull();
    const result = after!.result;
    expect(result.nStatements).toBe(3);
    const sidLists: number[][] = [
      result.statementStats.map((s) => s.sid),
      result.groups.flatMap((g) => (g.statementStats ?? []).map((s) => s.sid)),
      result.groups.flatMap((g) => (g.representative ?? []).map((r: any) => r.sid)),
      (result.consensus?.agree ?? []).map((c: any) => c.sid),
      (result.consensus?.disagree ?? []).map((c: any) => c.sid),
      (result.bridging?.statements ?? []).map((s: any) => s.sid),
    ];
    for (const sids of sidLists) expect(sids).not.toContain(1);
  });
});
