import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

import worker, { clearHotMetaCache } from "../src/index";
import { computeMath } from "../src/math/pipeline";
import { CANONICAL_LOCALES, LTR_LOCALES, RTL_LOCALES, canonicalizeLocale, isRtlLocale } from "../src/cache";
import { Conversation, projectParticipantPoint, type PcaModelShape } from "../src/conversation";
import { NeuronCoordinator } from "../src/neuron-coordinator";
import { VoteShard, shardIndexForPid, voteShardName } from "../src/vote-shard";
import { SYNTHESIS_AI_CLAIM_KEY, fnv1a } from "../src/ai-budget";

class NodeSqliteAdapter {
  private db = new DatabaseSync(":memory:");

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

function createHarness(overrides: Partial<Env> = {}) {
  const convInstances = new Map<string, Conversation>();
  const shardInstances = new Map<string, VoteShard>();
  const coordInstances = new Map<string, NeuronCoordinator>();
  const convAlarms = new Map<string, number | null>();
  const shardAlarms = new Map<string, number | null>();

  const makeCtx = (alarmMap: Map<string, number | null>, name: string) => ({
    storage: {
      sql: new NodeSqliteAdapter(),
      transactionSync: <T>(fn: () => T): T => fn(),
      getAlarm: async () => alarmMap.get(name) ?? null,
      setAlarm: async (ts: number) => {
        alarmMap.set(name, ts);
      },
      deleteAlarm: async () => {
        alarmMap.delete(name);
      },
    },
  });

  const env: any = {
    CONVERSATION: {
      getByName: (name: string) => {
        let inst = convInstances.get(name);
        if (!inst) {
          inst = new Conversation(makeCtx(convAlarms, name) as any, env);
          convInstances.set(name, inst);
        }
        return inst;
      },
    },
    VOTE_SHARD: {
      getByName: (name: string) => {
        let inst = shardInstances.get(name);
        if (!inst) {
          inst = new VoteShard(makeCtx(shardAlarms, name) as any, env);
          shardInstances.set(name, inst);
        }
        return inst;
      },
    },
    NEURON_COORDINATOR: {
      getByName: (name: string) => {
        let inst = coordInstances.get(name);
        if (!inst) {
          inst = new NeuronCoordinator(makeCtx(new Map(), name) as any, env);
          coordInstances.set(name, inst);
        }
        return inst;
      },
    },
    ...overrides,
  };

  const execCtx = { waitUntil: (p: Promise<unknown>) => p } as any;

  return {
    env: env as Env,
    execCtx,
    convInstances,
    shardInstances,
    convAlarms,
    shardAlarms,
    async admit(cid: string, pid: string): Promise<string> {
      const res = await worker.fetch(
        new Request(`https://example.test/api/conversations/${cid}/admit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pid }),
        }),
        env as Env,
        execCtx,
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as { admissionToken: string };
      return data.admissionToken;
    },
    async flushAllShards() {
      for (const [name, shard] of shardInstances) {
        if ((shardAlarms.get(name) ?? null) !== null) {
          shardAlarms.set(name, null);
          await shard.alarm();
        }
      }
    },
    async runConvAlarms() {
      for (const [name, conv] of convInstances) {
        if ((convAlarms.get(name) ?? null) !== null) {
          convAlarms.set(name, null);
          await conv.alarm();
        }
      }
    },
  };
}

describe("Contract A: Canonical 31 locales", () => {
  it("contains exact 27 LTR + 4 RTL locales and normalizes aliases", () => {
    expect(LTR_LOCALES).toHaveLength(27);
    expect(RTL_LOCALES).toHaveLength(4);
    expect(CANONICAL_LOCALES).toHaveLength(31);
    expect(new Set(CANONICAL_LOCALES).size).toBe(31);

    expect(canonicalizeLocale("zh")).toBe("zh-TW");
    expect(canonicalizeLocale("zh-Hant-TW")).toBe("zh-TW");
    expect(canonicalizeLocale("zh-HK")).toBe("zh-TW");
    expect(canonicalizeLocale("zh-Hans")).toBe("zh-CN");
    expect(canonicalizeLocale("zh-SG")).toBe("zh-CN");
    expect(canonicalizeLocale("pt")).toBe("pt-BR");
    expect(canonicalizeLocale("pt_br")).toBe("pt-BR");
    expect(canonicalizeLocale("es-419")).toBe("es");
    expect(canonicalizeLocale("sr-RS")).toBe("sr");
    expect(canonicalizeLocale("sr-Latn")).toBe("sr");
    expect(canonicalizeLocale("AR-eg")).toBe("ar");
    expect(canonicalizeLocale("unknown-xx")).toBeNull();

    for (const rtl of ["ar", "fa", "he", "ur"]) {
      expect(isRtlLocale(rtl)).toBe(true);
    }
    for (const ltr of ["en", "zh-TW", "ja", "hi", "sw", "am", "sr"]) {
      expect(isRtlLocale(ltr)).toBe(false);
    }
  });
});

describe("Sharding, zero-coordinator hot votes, idempotent alarms, & SQLITE_TOOBIG fix", () => {
  beforeEach(() => {
    clearHotMetaCache();
  });

  it("distributes 5000 pids evenly across 16 shards deterministically", () => {
    const counts = new Array<number>(16).fill(0);
    for (let i = 0; i < 5000; i++) {
      const pid = crypto.randomUUID();
      const s = shardIndexForPid(pid, 16);
      expect(s).toBe(shardIndexForPid(pid, 16));
      counts[s]!++;
    }
    for (const c of counts) {
      expect(c).toBeGreaterThan(220);
      expect(c).toBeLessThan(410);
    }
    expect(voteShardName("abc1234567", 4)).toBe("shard:abc1234567:4");
  });

  it("routes hot POST /votes with skipNext:true using 0 coordinator RPCs after warm-up and flushes idempotently", async () => {
    const h = createHarness();
    const createRes = await worker.fetch(
      new Request("https://example.test/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Pace of AI",
          description: "Global round",
          seedStatements: ["Seed 1", "Seed 2", "Seed 3", "Seed 4"],
          autoApprove: true,
        }),
      }),
      h.env,
      h.execCtx,
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { conversationId: string; adminToken: string };
    const cid = created.conversationId;
    const convStub = h.convInstances.get(`conv:${cid}`)!;

    // Cast 40 votes across 10 participants (4 votes each) using skipNext: true
    const pids = Array.from({ length: 10 }, () => crypto.randomUUID());
    const legacyPid = crypto.randomUUID();
    const admissionTokens = new Map<string, string>();
    for (const pid of [...pids, legacyPid]) {
      admissionTokens.set(pid, await h.admit(cid, pid));
    }
    clearHotMetaCache();

    const hotMetaSpy = vi.spyOn(convStub, "getHotMetadata");
    const castVoteSpy = vi.spyOn(convStub, "castVote");

    for (let p = 0; p < pids.length; p++) {
      const pid = pids[p]!;
      const admission = admissionTokens.get(pid)!;
      for (let sid = 1; sid <= 4; sid++) {
        const value = p < 5 ? (sid <= 2 ? 1 : -1) : sid <= 2 ? -1 : 1;
        const voteRes = await worker.fetch(
          new Request(`https://example.test/api/conversations/${cid}/votes`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Polis-Admission": admission,
            },
            body: JSON.stringify({ pid, sid, value, skipNext: true }),
          }),
          h.env,
          h.execCtx,
        );
        expect(voteRes.status).toBe(200);
        const body = (await voteRes.json()) as { ok: boolean; sharded?: boolean };
        expect(body).toEqual({ ok: true, sharded: true });
      }
    }

    // Isolate 5s TTL cache served all 40 votes with only 1 getHotMetadata call and 0 coordinator castVote calls!
    expect(hotMetaSpy).toHaveBeenCalledTimes(1);
    expect(castVoteSpy).not.toHaveBeenCalled();

    // A clean flush or a rejected legacy replay cannot double-count the flushed votes.
    await h.flushAllShards();
    for (const shard of h.shardInstances.values()) {
      const { totals, participantCount } = shard.collectSummary();
      const { shardId } = await shard.getShardStats();
      if (shardId === null) throw new Error("Expected an initialized shard");
      expect(await shard.flushToCoordinator()).toBe(false);
      await expect(convStub.syncShardSummary(shardId, totals, participantCount, Date.now())).rejects.toThrow(/unversioned/i);
    }

    const infoRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}`),
      h.env,
      h.execCtx,
    );
    const info = (await infoRes.json()) as any;
    expect(info.counts.participants).toBe(10);
    expect(info.counts.votes).toBe(40);

    // Run coordinator math alarm -> recompute across active shards in parallel WITHOUT storing pidPoints!
    await h.runConvAlarms();

    const metaRow = (convStub as any).sql().exec(`SELECT value FROM meta WHERE key = 'mathCache'`).one();
    const savedCache = JSON.parse(metaRow.value);
    expect(savedCache.schemaVersion).toBe(9);
    expect(savedCache.pidPoints).toBeUndefined();
    expect(savedCache.publicResult.nVotes).toBe(40);
    expect(savedCache.publicResult.nParticipantsTotal).toBe(10);
    expect(savedCache.publicResult.k).toBeGreaterThanOrEqual(2);

    // Stale-while-revalidate: voting again marks dirty and sets alarm, while GET /results returns immediately
    const extraPid = pids[0]!;
    await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/votes`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Polis-Admission": admissionTokens.get(extraPid)!,
        },
        body: JSON.stringify({ pid: extraPid, sid: 1, value: -1, skipNext: false }),
      }),
      h.env,
      h.execCtx,
    );
    // Legacy skipNext:false returns progress + next cleanly
    const legacyVoteRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/votes`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Polis-Admission": admissionTokens.get(legacyPid)!,
        },
        body: JSON.stringify({ pid: legacyPid, sid: 1, value: 1 }),
      }),
      h.env,
      h.execCtx,
    );
    const legacyBody = (await legacyVoteRes.json()) as any;
    expect(legacyBody.ok).toBe(true);
    expect(legacyBody.progress).toEqual({ voted: 1, total: 4 });
    expect(legacyBody.next).toBeDefined();

    // Anonymous /results carries browser-fresh (max-age=0) + edge-cached (s-maxage=15) headers without SWR
    const resultsRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/results`),
      h.env,
      h.execCtx,
    );
    expect(resultsRes.status).toBe(200);
    expect(resultsRes.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=15");
    expect(resultsRes.headers.get("Cache-Control")).not.toContain("stale-while-revalidate");
  });

  it("projects single participant for ?pid= from VoteShard via PcaModel without storing pidPoints", async () => {
    const h = createHarness();
    const createRes = await worker.fetch(
      new Request("https://example.test/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "PCA Single",
          seedStatements: ["S1", "S2", "S3", "S4"],
        }),
      }),
      h.env,
      h.execCtx,
    );
    const { conversationId: cid } = (await createRes.json()) as { conversationId: string };
    const convStub = h.convInstances.get(`conv:${cid}`)!;

    const pid = crypto.randomUUID();
    const admission = await h.admit(cid, pid);
    for (let sid = 1; sid <= 4; sid++) {
      const vr = await worker.fetch(
        new Request(`https://example.test/api/conversations/${cid}/votes`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Polis-Admission": admission,
          },
          body: JSON.stringify({ pid, sid, value: sid <= 2 ? 1 : -1, skipNext: true }),
        }),
        h.env,
        h.execCtx,
      );
      expect(vr.status).toBe(200);
    }
    await h.flushAllShards();

    // Inject Contract B pcaModel in mathCache to verify ?pid= reads ONLY that pid's VoteShard and projects
    const pcaModel: PcaModelShape = {
      sids: [1, 2, 3, 4],
      colMeans: [0, 0, 0, 0],
      comp1: [0.5, 0.5, -0.5, -0.5],
      comp2: [0.1, -0.1, 0.1, -0.1],
      groupCenters: [
        [2, 0],
        [-2, 0],
      ],
    };
    (convStub as any).setMeta("revision", String((convStub as any).revision()));
    (convStub as any).dirty = false;
    (convStub as any).setMeta(
      "mathCache",
      JSON.stringify({
        schemaVersion: 9,
        revision: (convStub as any).revision(),
        publicResult: {
          computedAt: Date.now(),
          nParticipantsTotal: 1,
          nParticipantsClustered: 1,
          nVotes: 4,
          nStatements: 4,
          inclusionThreshold: 4,
          k: 2,
          silhouette: 0.9,
          points: [{ x: 2, y: 0, group: 0 }],
          groups: [
            { id: 0, label: "A", size: 5, center: [2, 0], representative: [], statementStats: [] },
            { id: 1, label: "B", size: 5, center: [-2, 0], representative: [], statementStats: [] },
          ],
          consensus: { agree: [], disagree: [] },
          statementStats: [],
          pcaModel,
        },
      }),
    );

    const pidRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/results?pid=${pid}`, {
        headers: { "X-Polis-Admission": admission },
      }),
      h.env,
      h.execCtx,
    );
    expect(pidRes.status).toBe(200);
    expect(pidRes.headers.get("Cache-Control")).toContain("no-store");
    const pidData = (await pidRes.json()) as { you: { x: number; y: number; group: number } | null };
    expect(pidData.you).toEqual({ x: 2, y: 0, group: 0 });

    // Direct helper check for insufficient votes (< threshold)
    const tooFew = projectParticipantPoint(new Map([[1, 1]]), pcaModel, 4);
    expect(tooFew).toBeNull();
  });

  it("streams votes.csv across multiple shards via ReadableStream without OOM", async () => {
    const h = createHarness();
    const createRes = await worker.fetch(
      new Request("https://example.test/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Export Test",
          seedStatements: ["S1", "S2"],
          openData: true,
        }),
      }),
      h.env,
      h.execCtx,
    );
    const { conversationId: cid } = (await createRes.json()) as { conversationId: string };

    const voters = Array.from({ length: 24 }, () => crypto.randomUUID());
    for (const pid of voters) {
      const admission = await h.admit(cid, pid);
      const vr = await worker.fetch(
        new Request(`https://example.test/api/conversations/${cid}/votes`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Polis-Admission": admission,
          },
          body: JSON.stringify({ pid, sid: 1, value: 1, skipNext: true }),
        }),
        h.env,
        h.execCtx,
      );
      expect(vr.status).toBe(200);
    }
    await h.flushAllShards();

    const csvRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/export/votes.csv`),
      h.env,
      h.execCtx,
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("Content-Type")).toContain("text/csv");
    const csvText = await csvRes.text();
    const lines = csvText.trim().split("\n");
    expect(lines[0]).toBe("participant,statement_id,vote,updated_at");
    expect(lines).toHaveLength(25);
    const labels = new Set(lines.slice(1).map((l) => l.split(",")[0]));
    expect(labels.size).toBe(24);
  });
});

describe("Multilingual APIs, rate limiting, caps, duplicate rejection, and admin ops", () => {
  beforeEach(() => {
    clearHotMetaCache();
  });

  it("supports multilingual seed creation, bulk translations, localized statements-public, and AI /translate with safe fallback", async () => {
    const aiRun = vi.fn().mockResolvedValue({ response: "AIが翻訳した意見です。" });
    const h = createHarness({ AI: { run: aiRun } as any });

    const createRes = await worker.fetch(
      new Request("https://example.test/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Humanity Sets the Pace",
          description: "Multilingual round",
          originalLang: "en",
          seedStatements: ["Safety before speed.", "Local voices matter."],
          titleTranslations: { zh: "人類決定步調", ar: "الإنسانية تحدد الإيقاع" },
          descriptionTranslations: { "zh-TW": "多語審議", ar: "جولة متعددة اللغات" },
          seedTranslations: {
            zh: ["安全優先於速度。", "在地聲音很重要。"],
            ar: ["السلامة قبل السرعة.", "الأصوات المحلية مهمة."],
          },
          autoApprove: true,
        }),
      }),
      h.env,
      h.execCtx,
    );
    expect(createRes.status).toBe(201);
    const { conversationId: cid, adminToken } = (await createRes.json()) as {
      conversationId: string;
      adminToken: string;
    };

    // Localized info (?lang=zh aliases zh-TW)
    const infoZh = (await (
      await worker.fetch(new Request(`https://example.test/api/conversations/${cid}?lang=zh`), h.env, h.execCtx)
    ).json()) as any;
    expect(infoZh.title).toBe("人類決定步調");
    expect(infoZh.lang).toBe("zh-TW");
    expect(infoZh.availableLanguages).toEqual(["ar", "en", "zh-TW"]);

    // Localized statements-public
    const stmtsAr = (await (
      await worker.fetch(
        new Request(`https://example.test/api/conversations/${cid}/statements-public?lang=ar`),
        h.env,
        h.execCtx,
      )
    ).json()) as any;
    expect(stmtsAr.title).toBe("الإنسانية تحدد الإيقاع");
    expect(stmtsAr.lang).toBe("ar");
    expect(stmtsAr.statements).toEqual([
      {
        sid: 1,
        text: "السلامة قبل السرعة.",
        originalText: "Safety before speed.",
        originalLang: "en",
        translated: true,
        voteCount: 0,
      },
      {
        sid: 2,
        text: "الأصوات المحلية مهمة.",
        originalText: "Local voices matter.",
        originalLang: "en",
        translated: true,
        voteCount: 0,
      },
    ]);

    // Admin bulk translations upsert
    const trUpsertRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/admin/translations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          titleTranslations: { es: "La humanidad marca el ritmo" },
          statementTranslations: { es: { "1": "La seguridad antes que la velocidad." } },
        }),
      }),
      h.env,
      h.execCtx,
    );
    expect(trUpsertRes.status).toBe(200);
    expect(((await trUpsertRes.json()) as any).updatedStatements).toBe(1);

    // /translate cache hit for es sid=1 (does not call AI)
    const trHitRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/translate?sid=1&lang=es`),
      h.env,
      h.execCtx,
    );
    expect(trHitRes.status).toBe(200);
    expect(trHitRes.headers.get("Cache-Control")).toContain("s-maxage=300");
    expect(((await trHitRes.json()) as any)).toMatchObject({
      sid: 1,
      lang: "es",
      text: "La seguridad antes que la velocidad.",
      translated: true,
      cached: true,
    });
    expect(aiRun).not.toHaveBeenCalled();

    // /translate cache miss for ja sid=1 -> calls AI once and persists in SQLite
    const trMissRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/translate?sid=1&lang=ja`),
      h.env,
      h.execCtx,
    );
    expect(trMissRes.status).toBe(200);
    expect(trMissRes.headers.get("Cache-Control")).toContain("s-maxage=300");
    expect(((await trMissRes.json()) as any)).toMatchObject({
      sid: 1,
      lang: "ja",
      text: "AIが翻訳した意見です。",
      translated: true,
      cached: false,
    });
    expect(aiRun).toHaveBeenCalledTimes(1);

    // Second request for ja sid=1 hits persisted SQLite translation (0 more AI calls)
    const trPersistedRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/translate?sid=1&lang=ja`),
      h.env,
      h.execCtx,
    );
    expect(((await trPersistedRes.json()) as any).cached).toBe(true);
    expect(aiRun).toHaveBeenCalledTimes(1);

    // Safe fallback when AI fails (Ember + Hydrogen + Inkling + Gemma 4 all fail) / budget exhausted
    aiRun
      .mockRejectedValueOnce(new Error("AI outage"))
      .mockRejectedValueOnce(new Error("AI outage"))
      .mockRejectedValueOnce(new Error("AI outage"))
      .mockRejectedValueOnce(new Error("AI outage"));
    const trFailRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/translate?sid=1&lang=fr`),
      h.env,
      h.execCtx,
    );
    expect(trFailRes.status).toBe(200);
    expect(trFailRes.headers.get("Cache-Control")).toContain("s-maxage=60");
    expect(((await trFailRes.json()) as any)).toMatchObject({
      sid: 1,
      lang: "fr",
      text: "Safety before speed.",
      translated: false,
      cached: false,
    });
  });

  it("enforces per-pid/hashed-IP 429 rate limits, 409 duplicate rejection, separate 500/500 caps, bulk ops, stats, and synthesis refresh", async () => {
    const h = createHarness();
    const createRes = await worker.fetch(
      new Request("https://example.test/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Hardening Controls",
          seedStatements: ["Initial approved statement"],
          autoApprove: false,
        }),
      }),
      h.env,
      h.execCtx,
    );
    const { conversationId: cid, adminToken } = (await createRes.json()) as {
      conversationId: string;
      adminToken: string;
    };
    const convStub = h.convInstances.get(`conv:${cid}`)!;

    const pid1 = crypto.randomUUID();
    const submitAdmissionTokens = new Map<string, string>();
    const submit = async (pid: string, text: string, ip = "198.51.100.10") => {
      if (!submitAdmissionTokens.has(pid)) {
        submitAdmissionTokens.set(pid, await h.admit(cid, pid));
      }
      return worker.fetch(
        new Request(`https://example.test/api/conversations/${cid}/statements`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "CF-Connecting-IP": ip,
            "X-Polis-Admission": submitAdmissionTokens.get(pid)!,
          },
          body: JSON.stringify({ pid, text }),
        }),
        h.env,
        h.execCtx,
      );
    };

    // Duplicate normalized statement rejection -> 409 duplicate_statement
    const dupRes = await submit(pid1, "  initial approved statement!!  ");
    expect(dupRes.status).toBe(409);
    expect(((await dupRes.json()) as any).code).toBe("duplicate_statement");

    // 3 unique submissions per pid in 5min succeed; 4th -> 429 rate_limited
    expect((await submit(pid1, "Unique idea one")).status).toBe(200);
    expect((await submit(pid1, "Unique idea two")).status).toBe(200);
    expect((await submit(pid1, "Unique idea three")).status).toBe(200);
    const pidLimitRes = await submit(pid1, "Unique idea four");
    expect(pidLimitRes.status).toBe(429);
    expect(((await pidLimitRes.json()) as any).code).toBe("rate_limited");

    // Hashed-IP rate limit: 2 more from same IP (total 5) succeed, 6th -> 429
    expect((await submit(crypto.randomUUID(), "Unique idea five")).status).toBe(200);
    expect((await submit(crypto.randomUUID(), "Unique idea six")).status).toBe(200);
    const ipLimitRes = await submit(crypto.randomUUID(), "Unique idea seven");
    expect(ipLimitRes.status).toBe(429);
    expect(((await ipLimitRes.json()) as any).code).toBe("rate_limited");

    // Raw IP is never stored anywhere in SQLite rate_limits
    const rlRows = (convStub as any).sql().exec(`SELECT bucket_key FROM rate_limits`).toArray();
    for (const r of rlRows) {
      expect(String(r.bucket_key)).not.toContain("198.51.100.10");
    }

    // Separate caps: 500 rejected statements do NOT block pending or approved caps!
    const sql = (convStub as any).sql();
    for (let i = 0; i < 510; i++) {
      sql.exec(
        `INSERT INTO statements (text, submitter_pid, status, is_seed, created_at) VALUES (?, ?, 'rejected', 0, ?)`,
        `Rejected ${i}`,
        pid1,
        Date.now(),
      );
    }
    // New submission from clean IP & pid still succeeds despite 510 rejected rows!
    const afterRejected = await submit(crypto.randomUUID(), "Valid pending after 510 rejected", "203.0.113.99");
    expect(afterRejected.status).toBe(200);

    // Bulk moderate: approve sid=2, reject sid=3
    const bulkRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/admin/statements/bulk`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          actions: [
            { sid: 2, action: "approve" },
            { sid: 3, action: "reject" },
          ],
        }),
      }),
      h.env,
      h.execCtx,
    );
    expect(bulkRes.status).toBe(200);
    expect(((await bulkRes.json()) as any)).toMatchObject({ ok: true, updated: 2, skipped: 0 });

    // Admin overview includes stats (C-F1: rejected retention capped at 200 on moderation/rejection)
    const adminRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/admin`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      h.env,
      h.execCtx,
    );
    expect(adminRes.status).toBe(200);
    const adminData = (await adminRes.json()) as any;
    expect(adminData.stats).toMatchObject({
      approved: 2,
      pending: 4,
      rejected: 200,
      shardCount: 16,
    });
    expect(adminData.rejectedPagination).toMatchObject({
      retainedCap: 200,
      hasMore: false,
    });

    // Force synthesis refresh clears 24h AI claim and enqueues immediately
    (convStub as any).setMeta(SYNTHESIS_AI_CLAIM_KEY, JSON.stringify({ claimedAt: Date.now() }));
    const send = vi.fn().mockResolvedValue(undefined);
    h.env.SENSEMAKING_QUEUE = { send } as any;
    vi.spyOn(convStub, "getResults").mockResolvedValue({
      result: {
        computedAt: 999,
        nParticipantsTotal: 10,
        nParticipantsClustered: 10,
        nVotes: 40,
        nStatements: 3,
        inclusionThreshold: 3,
        k: 2,
        silhouette: 0.8,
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
    vi.spyOn(convStub, "publicStatements").mockResolvedValue({
      title: "T",
      description: "D",
      lang: "en",
      availableLanguages: ["en"],
      statements: [
        { sid: 1, text: "A", originalText: "A", originalLang: "en", translated: false, voteCount: 10 },
        { sid: 2, text: "B", originalText: "B", originalLang: "en", translated: false, voteCount: 10 },
        { sid: 3, text: "C", originalText: "C", originalLang: "en", translated: false, voteCount: 10 },
      ],
    });

    const refreshRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/admin/synthesis/refresh`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      h.env,
      h.execCtx,
    );
    expect(refreshRes.status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    const claimAfter = (convStub as any).getMeta(SYNTHESIS_AI_CLAIM_KEY);
    expect(claimAfter).toBe("");
  });

  it("caps pending (500) and approved (500) independently and supports GET /next with VoteShard", async () => {
    const h = createHarness();
    const createRes = await worker.fetch(
      new Request("https://example.test/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Independent Caps & Next",
          seedStatements: ["Seed A", "Seed B"],
          autoApprove: false,
        }),
      }),
      h.env,
      h.execCtx,
    );
    const { conversationId: cid, adminToken } = (await createRes.json()) as {
      conversationId: string;
      adminToken: string;
    };
    const convStub = h.convInstances.get(`conv:${cid}`)!;
    const sql = (convStub as any).sql();

    // Fill pending to 500 directly
    for (let i = 0; i < 500; i++) {
      sql.exec(
        `INSERT INTO statements (text, submitter_pid, status, is_seed, created_at) VALUES (?, ?, 'pending', 0, ?)`,
        `Pending ${i}`,
        crypto.randomUUID(),
        Date.now(),
      );
    }

    // 501st pending submission fails with statement_limit
    const overPendingPid = crypto.randomUUID();
    const overPendingAdmission = await h.admit(cid, overPendingPid);
    const overPending = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/statements`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "192.0.2.1",
          "X-Polis-Admission": overPendingAdmission,
        },
        body: JSON.stringify({ pid: overPendingPid, text: "Pending 501" }),
      }),
      h.env,
      h.execCtx,
    );
    expect(overPending.status).toBe(400);
    expect(((await overPending.json()) as any).code).toBe("statement_limit");

    // Approved bucket only has 2 -> admin addSeedStatement still succeeds!
    const addSeedRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/admin/statements`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ text: "Seed C" }),
      }),
      h.env,
      h.execCtx,
    );
    expect(addSeedRes.status).toBe(200);

    // Vote via shard on sid=1, then GET /next must not return sid=1
    const voter = crypto.randomUUID();
    const voterAdmission = await h.admit(cid, voter);
    const vr = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/votes`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Polis-Admission": voterAdmission,
        },
        body: JSON.stringify({ pid: voter, sid: 1, value: 1, skipNext: true }),
      }),
      h.env,
      h.execCtx,
    );
    expect(vr.status).toBe(200);
    const nextRes = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/next?pid=${voter}`),
      h.env,
      h.execCtx,
    );
    expect(nextRes.status).toBe(200);
    const nextData = (await nextRes.json()) as { statement: { sid: number } | null; progress: { voted: number; total: number } };
    expect(nextData.progress).toEqual({ voted: 1, total: 3 });
    expect(nextData.statement).not.toBeNull();
    expect(nextData.statement!.sid).not.toBe(1);
  });

  it("interns shard participant IDs equivalently to raw UUIDs and reuses mathCacheMemory without redundant meta reads", async () => {
    const h = createHarness();
    const createRes = await worker.fetch(
      new Request("https://example.test/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Intern & Memory Cache Test",
          seedStatements: ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"],
          autoApprove: true,
        }),
      }),
      h.env,
      h.execCtx,
    );
    const { conversationId: cid } = (await createRes.json()) as { conversationId: string };
    const convStub = h.convInstances.get(`conv:${cid}`)!;

    const pids = Array.from({ length: 12 }, () => crypto.randomUUID());
    const rawVotes: Array<{ pid: string; sid: number; value: 1 | -1 | 0 }> = [];
    for (let p = 0; p < pids.length; p++) {
      const pid = pids[p]!;
      const admission = await h.admit(cid, pid);
      for (let sid = 1; sid <= 8; sid++) {
        const value: 1 | -1 = p < 6 ? (sid <= 4 ? 1 : -1) : sid <= 4 ? -1 : 1;
        rawVotes.push({ pid, sid, value });
        const vr = await worker.fetch(
          new Request(`https://example.test/api/conversations/${cid}/votes`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Polis-Admission": admission,
            },
            body: JSON.stringify({ pid, sid, value, skipNext: true }),
          }),
          h.env,
          h.execCtx,
        );
        expect(vr.status).toBe(200);
      }
    }
    await h.flushAllShards();
    await h.runConvAlarms();

    // Baseline computation directly over raw UUID VoteRow[]
    const expected = computeMath({
      conversationId: cid,
      votes: rawVotes,
      statementIds: [1, 2, 3, 4, 5, 6, 7, 8],
      computedAt: 12345,
      previousK: null,
      includePidPoints: false,
    }).publicResult;

    // Spy on getMeta("mathCache") to verify mathCacheMemory avoids repeated SQLite reads + JSON.parse
    const getMetaSpy = vi.spyOn(convStub as any, "getMeta");

    const r1 = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/results`),
      h.env,
      h.execCtx,
    );
    expect(r1.status).toBe(200);
    const d1 = (await r1.json()) as { result: typeof expected };
    expect(d1.result.k).toBe(expected.k);
    expect(d1.result.nParticipantsClustered).toBe(expected.nParticipantsClustered);
    expect(d1.result.nVotes).toBe(expected.nVotes);
    expect(d1.result.groups.map((g) => g.size)).toEqual(expected.groups.map((g) => g.size));
    expect(d1.result.statementStats).toEqual(expected.statementStats);

    // Repeat GET /results with bypassed edge cache (Cache-Control: no-cache) -> 0 SQLite mathCache reads!
    getMetaSpy.mockClear();
    for (let i = 0; i < 5; i++) {
      const r = await worker.fetch(
        new Request(`https://example.test/api/conversations/${cid}/results`, {
          headers: { "Cache-Control": "no-cache" },
        }),
        h.env,
        h.execCtx,
      );
      expect(r.status).toBe(200);
    }
    const mathCacheReads = getMetaSpy.mock.calls.filter(([k]) => k === "mathCache");
    expect(mathCacheReads).toHaveLength(0);
  });

  it("collects ballots in shard order, whichever shard answers first", async () => {
    const h = createHarness({ VOTE_SHARD_COUNT: "4" } as Partial<Env>);
    const createRes = await worker.fetch(
      new Request("https://example.test/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Shard order", seedStatements: ["S1", "S2"], autoApprove: true }),
      }),
      h.env,
      h.execCtx,
    );
    const { conversationId: cid } = (await createRes.json()) as { conversationId: string };
    const conv = h.convInstances.get(`conv:${cid}`) as any;
    for (let p = 0; p < 40; p++) {
      const pid = `${String(p).padStart(8, "0")}-0000-4000-8000-000000000000`;
      const shardId = shardIndexForPid(pid, 4);
      const shard = h.env.VOTE_SHARD.getByName(voteShardName(cid, shardId)) as unknown as VoteShard;
      const ballot = { conversationId: cid, shardId, pid, sid: 1 + (p % 2), value: 1 as const, now: Date.now(), skipNext: true };
      expect((await shard.castVote(ballot)).ok).toBe(true);
    }
    await h.flushAllShards();
    const shards = [0, 1, 2, 3].map((i) => h.shardInstances.get(voteShardName(cid, i))!);
    const inOrder = (await Promise.all(shards.map((s) => s.dumpVotesBatch(0)))).flatMap((batch, i) =>
      batch.votes.map((v) => ({ pid: `s${i}:${v.participantSeq}`, sid: v.sid, value: v.value })),
    );
    expect(inOrder).toHaveLength(40);

    const dumps = shards.map((shard) => shard.dumpVotesBatch.bind(shard));
    const collectInReverse = (maxVotes?: number) => {
      // Each shard answers only after the next one has.
      let next: Promise<unknown> = Promise.resolve();
      for (const i of [3, 2, 1, 0]) {
        const after = next;
        let answered = () => {};
        next = new Promise<void>((resolve) => (answered = resolve));
        vi.spyOn(shards[i]!, "dumpVotesBatch").mockImplementation(async (...args) => {
          await after;
          const batch = await dumps[i]!(...args);
          answered();
          return batch;
        });
      }
      return conv.collectAllApprovedVotes(cid, new Set([1, 2]), maxVotes);
    };
    expect(await collectInReverse()).toEqual(inOrder);
    // Over the cap, 20 of 40 ballots keep the participants whose hash is below 500.
    const sampled = inOrder.filter((v) => fnv1a(v.pid) % 1000 < 500);
    expect(await collectInReverse(20)).toEqual(sampled.slice(0, 20));
  });

  it("Live Vote-Only transition: POST /admin/settings(allowSubmissions:false) purges all 31-locale caches and returns structured codes", async () => {
    const h = createHarness();
    const deleteSpy = vi.fn().mockResolvedValue(true);
    const matchSpy = vi.fn().mockResolvedValue(null);
    const putSpy = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("caches", {
      default: { delete: deleteSpy, match: matchSpy, put: putSpy },
    });

    try {
      const createRes = await worker.fetch(
        new Request("https://example.test/api/conversations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: "Live Vote-Only Test",
            seedStatements: ["Seed 1"],
            allowSubmissions: true,
            autoApprove: false,
          }),
        }),
        h.env,
        h.execCtx,
      );
      const { conversationId: cid, adminToken } = (await createRes.json()) as {
        conversationId: string;
        adminToken: string;
      };

      const toggleRes = await worker.fetch(
        new Request(`https://example.test/api/conversations/${cid}/admin/settings`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ allowSubmissions: false }),
        }),
        h.env,
        h.execCtx,
      );
      expect(toggleRes.status).toBe(200);

      const deletedUrls = deleteSpy.mock.calls.map(([req]) => (req as Request).url);
      expect(deletedUrls).toContain(`https://example.test/api/conversations/${cid}`);
      expect(deletedUrls).toContain(`https://example.test/api/conversations/${cid}/statements-public`);
      for (const loc of CANONICAL_LOCALES) {
        const enc = encodeURIComponent(loc);
        expect(deletedUrls).toContain(`https://example.test/api/conversations/${cid}?lang=${enc}`);
        expect(deletedUrls).toContain(`https://example.test/api/conversations/${cid}/statements-public?lang=${enc}`);
      }

      const subPid = crypto.randomUUID();
      const subAdmission = await h.admit(cid, subPid);
      const subDisabledRes = await worker.fetch(
        new Request(`https://example.test/api/conversations/${cid}/statements`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "CF-Connecting-IP": "198.51.100.55",
            "X-Polis-Admission": subAdmission,
          },
          body: JSON.stringify({ pid: subPid, text: "Attempt while paused" }),
        }),
        h.env,
        h.execCtx,
      );
      expect(subDisabledRes.status).toBe(400);
      expect(((await subDisabledRes.json()) as any).code).toBe("submissions_disabled");

      const closeRes = await worker.fetch(
        new Request(`https://example.test/api/conversations/${cid}/admin/settings`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ status: "closed" }),
        }),
        h.env,
        h.execCtx,
      );
      expect(closeRes.status).toBe(200);

      const closedSubRes = await worker.fetch(
        new Request(`https://example.test/api/conversations/${cid}/statements`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "CF-Connecting-IP": "198.51.100.55",
            "X-Polis-Admission": subAdmission,
          },
          body: JSON.stringify({ pid: subPid, text: "Attempt while closed" }),
        }),
        h.env,
        h.execCtx,
      );
      expect(closedSubRes.status).toBe(400);
      expect(((await closedSubRes.json()) as any).code).toBe("conversation_closed");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refreshes stale hotMetaCache automatically on POST /votes when a newly approved sid arrives", async () => {
    const h = createHarness();
    const createRes = await worker.fetch(
      new Request("https://example.test/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Hot Meta Refresh",
          seedStatements: ["Seed one"],
          autoApprove: false,
        }),
      }),
      h.env,
      h.execCtx,
    );
    const { conversationId: cid } = (await createRes.json()) as { conversationId: string };
    const convStub = h.convInstances.get(`conv:${cid}`)!;

    const pid1 = crypto.randomUUID();
    const pid2 = crypto.randomUUID();
    const pidBad = crypto.randomUUID();
    const admit1 = await h.admit(cid, pid1);
    const admit2 = await h.admit(cid, pid2);
    const admitBad = await h.admit(cid, pidBad);
    clearHotMetaCache();

    // Warm hotMetaCache with approvedSids = {1}
    const v1 = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/votes`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Polis-Admission": admit1,
        },
        body: JSON.stringify({ pid: pid1, sid: 1, value: 1, skipNext: true }),
      }),
      h.env,
      h.execCtx,
    );
    expect(v1.status).toBe(200);

    // Simulate another isolate inserting & auto-approving sid=2 in DO without clearing this isolate's hotMetaCache
    (convStub as any).sql().exec(
      `INSERT INTO statements (text, submitter_pid, status, is_seed, created_at) VALUES (?, ?, 'approved', 0, ?)`,
      "Fresh machine-approved statement",
      crypto.randomUUID(),
      Date.now(),
    );

    // Immediate vote on sid=2 succeeds 200 (cache auto-refreshes invisibly instead of 400 statement not available)
    const v2 = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/votes`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Polis-Admission": admit2,
        },
        body: JSON.stringify({ pid: pid2, sid: 2, value: 1, skipNext: true }),
      }),
      h.env,
      h.execCtx,
    );
    expect(v2.status).toBe(200);

    // Genuinely non-existent/unapproved sid=999 still rejects cleanly with 400
    const vBad = await worker.fetch(
      new Request(`https://example.test/api/conversations/${cid}/votes`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Polis-Admission": admitBad,
        },
        body: JSON.stringify({ pid: pidBad, sid: 999, value: 1, skipNext: true }),
      }),
      h.env,
      h.execCtx,
    );
    expect(vBad.status).toBe(400);
    expect(((await vBad.json()) as any).error).toBe("statement not available");
  });
});
