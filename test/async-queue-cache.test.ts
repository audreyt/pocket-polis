import { describe, expect, it, vi, beforeEach } from "vitest";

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

import worker, { type SensemakingQueueMessage } from "../src/index";
import { AI_ATTEMPT_WINDOW_MS, SYNTHESIS_AI_CLAIM_KEY } from "../src/ai-budget";
import {
  Conversation,
  SYNTHESIS_PENDING_TIMEOUT_MS,
  SYNTHESIS_PREWARM_IMMEDIATE_COUNT,
  SYNTHESIS_PREWARM_TAIL_DELAY_SECONDS,
  orderedSynthesisPrewarmLocales,
} from "../src/conversation";
import { computeMath } from "../src/math/pipeline";
import { NeuronCoordinator } from "../src/neuron-coordinator";
import { DETERMINISTIC_MODEL, SENSEMAKING_MODEL, SYNTHESIS_PRIVACY_VERSION } from "../src/sensemaking";

// In-memory mock SQLite storage for DurableObject
class MockSqlStorage {
  private meta = new Map<string, string>();
  statements: Array<{ sid: number; text: string; status: string }> = [];
  votes: Array<{ pid: string; sid: number; value: number }> = [];

  exec(query: string, ...params: unknown[]) {
    const q = query.trim();

    if (q.startsWith("CREATE TABLE")) {
      return { toArray: () => [], one: () => ({}) };
    }

    if (q.startsWith("SELECT version FROM _sql_schema_migrations")) {
      return { toArray: () => [{ version: 1 }] };
    }

    if (q.startsWith("SELECT key, value FROM meta")) {
      const arr = [...this.meta.entries()].map(([key, value]) => ({ key, value }));
      return { toArray: () => arr };
    }

    if (q.startsWith("SELECT value FROM meta WHERE key = ?")) {
      const key = String(params[0]);
      const val = this.meta.get(key);
      return {
        toArray: () => (val !== undefined ? [{ value: val }] : []),
        one: () => (val !== undefined ? { value: val } : undefined),
      };
    }

    if (q.startsWith("INSERT INTO meta") || q.startsWith("INSERT OR REPLACE INTO meta")) {
      this.meta.set(String(params[0]), String(params[1]));
      return { toArray: () => [], one: () => undefined };
    }

    if (q.startsWith("DELETE FROM meta WHERE key = ?")) {
      this.meta.delete(String(params[0]));
      return { toArray: () => [] };
    }

    if (q.includes("FROM statements") && q.includes("status = 'approved'")) {
      if (q.includes("COALESCE(SUM")) {
        const sum = this.votes.length;
        return { one: () => ({ v: sum }), toArray: () => [{ v: sum }] };
      }
      const approved = this.statements.filter((s) => s.status === "approved");
      return {
        toArray: () => approved,
        one: () => approved[0] || {},
      };
    }

    if (q.includes("FROM votes")) {
      return {
        toArray: () => this.votes,
        one: () => this.votes[0] || {},
      };
    }

    return { toArray: () => [], one: () => ({}) };
  }
}

describe("Async Queue & 24小時預算快取生命週期", () => {
  it("未變更之資料永久有效且 isStale 為 false", async () => {
    const ctx = {
      storage: {
        sql: new MockSqlStorage(),
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;

    const env = { AI: { run: vi.fn() } } as any;
    const conv = new Conversation(ctx, env);

    const now = 1000000;
    const dummySynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      model: SENSEMAKING_MODEL,
      generatedAt: now - 5000,
      mathRevision: 1,
      lang: "zh",
      overview: { summary: "Overview", participantContext: "", citedStatementIds: [1] },
      themes: [],
      commonGround: { summary: "CG", keyPoints: [] },
      groupPortraits: [],
      tensions: [],
      provenance: {
        generatedAt: now - 5000,
        mathRevision: 1,
        participantCount: 10,
        clusteredCount: 10,
        statementCount: 5,
        voteCount: 50,
        groupCount: 2,
      },
    };

    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "標題", description: "說明", autoApprove: true }),
    );
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "revision", "1");
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_data",
      JSON.stringify(dummySynthesis),
    );

    vi.spyOn(conv as any, "getResults").mockResolvedValue({
      result: { computedAt: 1, nParticipantsClustered: 10, groups: [{}, {}], nParticipantsTotal: 10, nVotes: 50 },
    });
    vi.spyOn(conv, "publicStatements").mockResolvedValue({
      statements: [{ sid: 1, text: "s1" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }],
    });

    const res = await conv.checkOrStartSynthesis("conv123456", now);
    expect(res.response.status).toBe("ready");
    if (res.response.status === "ready") {
      expect(res.response.isStale).toBe(false);
      expect((res.response as any).refreshPending).toBeUndefined();
    }
    expect(res.needsEnqueue).toBeUndefined();
  });

  it("資料變更但未滿 24 小時：回傳舊快取並標記 isStale: true，不重複發送佇列", async () => {
    const ctx = {
      storage: {
        sql: new MockSqlStorage(),
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;

    const env = { AI: { run: vi.fn() } } as any;
    const conv = new Conversation(ctx, env);

    const generatedAt = 1000000;
    const now = generatedAt + 2 * 60 * 60 * 1000; // 2 小時後（< 24h）

    const dummySynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      model: SENSEMAKING_MODEL,
      generatedAt,
      mathRevision: 1,
      lang: "zh",
      overview: { summary: "Overview", participantContext: "", citedStatementIds: [1] },
      themes: [],
      commonGround: { summary: "CG", keyPoints: [] },
      groupPortraits: [],
      tensions: [],
      provenance: {
        generatedAt,
        mathRevision: 1,
        participantCount: 10,
        clusteredCount: 10,
        statementCount: 5,
        voteCount: 50,
        groupCount: 2,
      },
    };

    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "標題", description: "說明", autoApprove: true }),
    );
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "revision", "2");
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_data",
      JSON.stringify(dummySynthesis),
    );

    vi.spyOn(conv as any, "getResults").mockResolvedValue({
      result: { computedAt: 2, nParticipantsClustered: 12, groups: [{}, {}], nParticipantsTotal: 12, nVotes: 60 },
    });
    vi.spyOn(conv, "publicStatements").mockResolvedValue({
      statements: [{ sid: 1, text: "s1" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }],
    });

    const res = await conv.checkOrStartSynthesis("conv123456", now);
    expect(res.response.status).toBe("ready");
    if (res.response.status === "ready") {
      expect(res.response.isStale).toBe(true);
      expect((res.response as any).refreshPending).toBeUndefined();
    }
    expect(res.needsEnqueue).toBeUndefined();
  });

  it("資料變更且已滿 24 小時：回傳舊快取標記 isStale: true, refreshPending: true，並回傳 needsEnqueue", async () => {
    const ctx = {
      storage: {
        sql: new MockSqlStorage(),
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;

    const env = { AI: { run: vi.fn() } } as any;
    const conv = new Conversation(ctx, env);

    const generatedAt = 1000000;
    const now = generatedAt + 25 * 60 * 60 * 1000; // 25 小時後（>= 24h）

    const dummySynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      model: SENSEMAKING_MODEL,
      generatedAt,
      mathRevision: 1,
      lang: "zh",
      overview: { summary: "Overview", participantContext: "", citedStatementIds: [1] },
      themes: [],
      commonGround: { summary: "CG", keyPoints: [] },
      groupPortraits: [],
      tensions: [],
      provenance: {
        generatedAt,
        mathRevision: 1,
        participantCount: 10,
        clusteredCount: 10,
        statementCount: 5,
        voteCount: 50,
        groupCount: 2,
      },
    };

    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "國防軍購討論", description: "說明", autoApprove: true }),
    );
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "revision", "2");
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_data",
      JSON.stringify(dummySynthesis),
    );

    vi.spyOn(conv as any, "getResults").mockResolvedValue({
      result: { computedAt: 2000000, nParticipantsClustered: 20, groups: [{}, {}], nParticipantsTotal: 20, nVotes: 100 },
    });
    vi.spyOn(conv, "publicStatements").mockResolvedValue({
      statements: [{ sid: 1, text: "支持國防自主" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }],
    });

    const res = await conv.checkOrStartSynthesis("conv123456", now);
    expect(res.response.status).toBe("ready");
    if (res.response.status === "ready") {
      expect(res.response.isStale).toBe(true);
      expect((res.response as any).refreshPending).toBe(true);
    }
    expect(res.needsEnqueue).toBeDefined();
    expect(res.needsEnqueue?.conversationId).toBe("conv123456");
    expect(res.needsEnqueue?.sourceRevision).toBe(2000000);
  });

  it("佇列發送失敗時透過 markSensemakingEnqueueFailed 恢復狀態，不殘留 15 分鐘 pending", async () => {
    const ctx = {
      storage: {
        sql: new MockSqlStorage(),
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;

    const conv = new Conversation(ctx, {} as any);
    const now = 5000;
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_pending",
      JSON.stringify({ jobId: "job-123", sourceRevision: 1, startedAt: now }),
    );

    // 呼叫 markSensemakingEnqueueFailed
    await conv.markSensemakingEnqueueFailed("job-123", now, "Network transport timeout");

    // 驗證 pending 被清空
    const pendingVal = ctx.storage.sql.exec("SELECT value FROM meta WHERE key = ?", "synthesis_pending").one()?.value;
    expect(pendingVal).toBeFalsy();

    // 驗證短暫傳輸失敗紀錄存在（30s 退避）
    const failureVal = ctx.storage.sql.exec("SELECT value FROM meta WHERE key = ?", "synthesis_failure").one()?.value;
    expect(failureVal).toContain("Network transport timeout");
  });
  it("enqueue 傳輸失敗時 synthesis_failure 實施 30 秒退避與暫時不可用原因，過期後自動恢復", async () => {
    const ctx = {
      storage: {
        sql: new MockSqlStorage(),
        transactionSync: (fn: () => void) => fn(),
      },
    } as unknown as DurableObjectState;

    const conv = new Conversation(ctx, {} as unknown as Env);
    const now = 5000;
    (ctx.storage.sql as any).exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "標題", description: "說明", autoApprove: true }),
    );
    (ctx.storage.sql as any).exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "id", "conv123456");
    const mathResult = {
      computedAt: 42,
      k: 2,
      nParticipantsClustered: 10,
      nParticipantsTotal: 10,
      nVotes: 50,
      statementStats: [],
      consensus: { agree: [], disagree: [] },
      groups: [
        { id: 0, label: "A", size: 5, representative: [], statementStats: [] },
        { id: 1, label: "B", size: 5, representative: [], statementStats: [] },
      ],
    };
    vi.spyOn(conv as any, "getResults").mockResolvedValue({ result: mathResult, you: null });
    vi.spyOn(conv as any, "computeResults").mockReturnValue({ result: mathResult, you: null });
    vi.spyOn(conv, "publicStatements").mockResolvedValue({
      statements: [{ sid: 1, text: "s1" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }],
    });

    (ctx.storage.sql as any).exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_pending",
      JSON.stringify({ jobId: "job-fail", sourceRevision: 42, startedAt: now }),
    );

    // 呼叫 markSensemakingEnqueueFailed（設定 retryAfter = now + 30000）
    await conv.markSensemakingEnqueueFailed("job-fail", now, "Queue enqueue transport timeout");

    // 1. 處於 30 秒退避期內（now + 5000）：回傳 unavailable、保留自訂原因與 retryAfter
    const blockedRes = await conv.checkOrStartSynthesis("conv123456", now + 5000);
    expect(blockedRes.needsEnqueue).toBeUndefined();
    expect(blockedRes.response.status).toBe("unavailable");
    if (blockedRes.response.status === "unavailable") {
      expect(blockedRes.response.reason).toBe("Queue enqueue transport timeout");
      expect(blockedRes.response.retryAfter).toBe(now + 30000);
    }

    // 2. 測試原因為空時退避預設 reason 為 "AI synthesis is temporarily unavailable."
    (ctx.storage.sql as any).exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_failure",
      JSON.stringify({ failedAt: now, retryAfter: now + 30000, reason: "" }),
    );
    const defaultReasonRes = await conv.checkOrStartSynthesis("conv123456", now + 6000);
    expect(defaultReasonRes.response.status).toBe("unavailable");
    if (defaultReasonRes.response.status === "unavailable") {
      expect(defaultReasonRes.response.reason).toBe("AI synthesis is temporarily unavailable.");
    }

    // 3. 超過 30 秒退避期（now + 30000）：退避結束，成功發起新生成任務
    const recoveredRes = await conv.checkOrStartSynthesis("conv123456", now + 30000);
    expect(recoveredRes.response.status).toBe("pending");
    expect(recoveredRes.needsEnqueue).toBeDefined();
    expect(recoveredRes.needsEnqueue?.conversationId).toBe("conv123456");
  });

  it("Queue Handler 冪等性與過期 sourceRevision 驗證", async () => {
    const ctx = {
      storage: {
        sql: new MockSqlStorage(),
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;

    const aiRun = vi.fn();
    const conv = new Conversation(ctx, { AI: { run: aiRun } } as any);

    // 目前 pending 是 jobId: "job-new", revision: 5
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_pending",
      JSON.stringify({ jobId: "job-new", sourceRevision: 5, startedAt: 1000 }),
    );

    // 舊任務嘗試執行（revision: 4 或 jobId: "job-old"）
    const resultOld = await conv.processSensemakingJob(4, "job-new", 2000);
    expect(resultOld.ok).toBe(true);
    expect(aiRun).not.toHaveBeenCalled();

    const resultOldJob = await conv.processSensemakingJob(5, "job-old", 2000);
    expect(resultOldJob.ok).toBe(true);
    expect(aiRun).not.toHaveBeenCalled();
  });

  it("進行中 refresh 任務在再次輪詢時維持 refreshPending: true，不遺失狀態", async () => {
    const ctx = {
      storage: {
        sql: new MockSqlStorage(),
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;

    const conv = new Conversation(ctx, {} as any);
    const generatedAt = 1000000;
    const now = generatedAt + 25 * 60 * 60 * 1000;

    const dummySynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      model: SENSEMAKING_MODEL,
      generatedAt,
      mathRevision: 1000,
      lang: "zh",
      overview: { summary: "Overview", participantContext: "", citedStatementIds: [1] },
      themes: [],
      commonGround: { summary: "CG", keyPoints: [] },
      groupPortraits: [],
      tensions: [],
      provenance: {
        generatedAt,
        mathRevision: 1000,
        participantCount: 10,
        clusteredCount: 10,
        statementCount: 5,
        voteCount: 50,
        groupCount: 2,
      },
    };

    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "標題", description: "說明", autoApprove: true }),
    );
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_data",
      JSON.stringify(dummySynthesis),
    );

    vi.spyOn(conv as any, "getResults").mockResolvedValue({
      result: { computedAt: 2000, nParticipantsClustered: 10, groups: [{}, {}], nParticipantsTotal: 10, nVotes: 50 },
    });
    vi.spyOn(conv, "publicStatements").mockResolvedValue({
      statements: [{ sid: 1, text: "s1" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }],
    });

    // 第一次發起：產生 needsEnqueue 與 pending 狀態
    const firstRes = await conv.checkOrStartSynthesis("conv123456", now);
    expect(firstRes.response.status).toBe("ready");
    expect(firstRes.needsEnqueue).toBeDefined();
    if (firstRes.response.status === "ready") {
      expect(firstRes.response.isStale).toBe(true);
      expect(firstRes.response.refreshPending).toBe(true);
    }

    // 第二次輪詢（同一 sourceRevision、仍在 pending timeout 內）：不得再次 enqueue
    const secondRes = await conv.checkOrStartSynthesis("conv123456", now + 3000);
    expect(secondRes.response.status).toBe("ready");
    expect(secondRes.needsEnqueue).toBeUndefined();
    if (secondRes.response.status === "ready") {
      expect(secondRes.response.isStale).toBe(true);
      expect(secondRes.response.refreshPending).toBe(true);
    }
    expect(firstRes.needsEnqueue?.jobId).toBeDefined();
    expect(firstRes.needsEnqueue?.sourceRevision).toBe(2000);
    const thirdRes = await conv.checkOrStartSynthesis("conv123456", now + 6000);
    expect(thirdRes.needsEnqueue).toBeUndefined();
    expect(thirdRes.response.status).toBe("ready");
  });

  it("same sourceRevision pending GET/check exposes needsEnqueue only once via persisted jobId", async () => {
    const ctx = {
      storage: {
        sql: new MockSqlStorage(),
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;

    const conv = new Conversation(ctx, {} as any);
    const now = 1000;
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "標題", description: "說明", autoApprove: true }),
    );
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "id", "conv123456");

    vi.spyOn(conv as any, "getResults").mockResolvedValue({
      result: { computedAt: 42, nParticipantsClustered: 10, groups: [{}, {}], nParticipantsTotal: 10, nVotes: 50 },
    });
    vi.spyOn(conv, "publicStatements").mockResolvedValue({
      statements: [{ sid: 1, text: "s1" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }],
    });

    const first = await conv.checkOrStartSynthesis("conv123456", now);
    expect(first.response.status).toBe("pending");
    expect(first.needsEnqueue).toBeDefined();
    expect(first.needsEnqueue?.jobId).toBeDefined();
    expect(first.needsEnqueue?.sourceRevision).toBe(42);
    expect(first.needsEnqueue?.conversationId).toBe("conv123456");
    if (first.response.status === "pending") {
      expect(first.response.jobId).toBe(first.needsEnqueue?.jobId);
    }

    const second = await conv.checkOrStartSynthesis("conv123456", now + 1000);
    expect(second.needsEnqueue).toBeUndefined();
    expect(second.response.status).toBe("pending");
    if (second.response.status === "pending") {
      expect(second.response.jobId).toBe(first.needsEnqueue?.jobId);
    }

    const third = await conv.checkOrStartSynthesis("conv123456", now + 2000);
    expect(third.needsEnqueue).toBeUndefined();
    if (third.response.status === "pending") {
      expect(third.response.jobId).toBe(first.needsEnqueue?.jobId);
    }
  });

  it("repeated GET /synthesis for the same revision sends the queue once", async () => {
    const ctx = {
      storage: {
        sql: new MockSqlStorage(),
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;

    const conv = new Conversation(ctx, {} as any);
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "標題", description: "說明", autoApprove: true }),
    );
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "id", "conv123456");

    vi.spyOn(conv as any, "getResults").mockResolvedValue({
      result: { computedAt: 42, nParticipantsClustered: 10, groups: [{}, {}], nParticipantsTotal: 10, nVotes: 50 },
    });
    vi.spyOn(conv, "publicStatements").mockResolvedValue({
      statements: [{ sid: 1, text: "s1" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }],
    });
    vi.spyOn(conv, "isConversation").mockResolvedValue(true);

    const send = vi.fn().mockResolvedValue(undefined);
    const env = {
      CONVERSATION: { getByName: vi.fn().mockReturnValue(conv) },
      SENSEMAKING_QUEUE: { send },
    } as any;
    const execCtx = { waitUntil: (p: Promise<unknown>) => p } as any;
    const req = new Request("https://example.com/api/conversations/conv123456/synthesis", {
      headers: { "Cache-Control": "no-cache" },
    });

    const res1 = await worker.fetch(req, env, execCtx);
    const res2 = await worker.fetch(req, env, execCtx);
    expect(send).toHaveBeenCalledTimes(1);
    const body1 = (await res1.json()) as { status: string; jobId?: string };
    const body2 = (await res2.json()) as { status: string; jobId?: string };
    expect(body1.status).toBe("pending");
    expect(body2.status).toBe("pending");
    expect(body1.jobId).toBeDefined();
    expect(body2.jobId).toBe(body1.jobId);
    expect(send.mock.calls[0]![0]).toEqual({
      conversationId: "conv123456",
      sourceRevision: 42,
      jobId: body1.jobId,
    });
  });

  it("protects SENSEMAKING_QUEUE.send on GET /synthesis with ctx.waitUntil so client aborts cannot orphan pending jobs", async () => {
    const ctx = {
      storage: {
        sql: new MockSqlStorage(),
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;
    const conv = new Conversation(ctx, {} as any);
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "標題", description: "說明", autoApprove: true }),
    );
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "id", "waituntl01");
    vi.spyOn(conv as any, "getResults").mockResolvedValue({
      result: {
        computedAt: 42,
        k: 2,
        nParticipantsClustered: 10,
        nParticipantsTotal: 10,
        nVotes: 50,
        statementStats: [],
        consensus: { agree: [], disagree: [] },
        groups: [
          { id: 0, label: "A", size: 5, representative: [], statementStats: [] },
          { id: 1, label: "B", size: 5, representative: [], statementStats: [] },
        ],
      },
      you: null,
    });
    vi.spyOn(conv, "publicStatements").mockResolvedValue({
      statements: [{ sid: 1, text: "s1" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }],
    });
    vi.spyOn(conv, "isConversation").mockResolvedValue(true);

    let sendResolved = false;
    const send = vi.fn(async () => {
      await Promise.resolve();
      sendResolved = true;
    });
    const waitUntilPromises: Array<Promise<unknown>> = [];
    const execCtx = {
      waitUntil: vi.fn((p: Promise<unknown>) => {
        waitUntilPromises.push(p);
      }),
    } as any;
    const env = {
      CONVERSATION: { getByName: vi.fn().mockReturnValue(conv) },
      SENSEMAKING_QUEUE: { send },
    } as any;

    const req = new Request("https://example.com/api/conversations/waituntl01/synthesis", {
      headers: { "Cache-Control": "no-cache" },
    });
    const res = await worker.fetch(req, env, execCtx);
    expect(res.status).toBe(200);
    expect(execCtx.waitUntil).toHaveBeenCalledTimes(1);
    await Promise.all(waitUntilPromises);
    expect(send).toHaveBeenCalledTimes(1);
    expect(sendResolved).toBe(true);
  });

  it("meta revision 未變但 math.result.computedAt 改變時（滿 24h）能正確判定 stale 並觸發 enqueue", async () => {
    const ctx = {
      storage: {
        sql: new MockSqlStorage(),
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;

    const conv = new Conversation(ctx, {} as any);
    const generatedAt = 1000000;
    const now = generatedAt + 25 * 60 * 60 * 1000;

    const dummySynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      model: SENSEMAKING_MODEL,
      generatedAt,
      mathRevision: 1000, // 舊的 math computedAt
      lang: "zh",
      overview: { summary: "Overview", participantContext: "", citedStatementIds: [1] },
      themes: [],
      commonGround: { summary: "CG", keyPoints: [] },
      groupPortraits: [],
      tensions: [],
      provenance: {
        generatedAt,
        mathRevision: 1000,
        participantCount: 10,
        clusteredCount: 10,
        statementCount: 5,
        voteCount: 50,
        groupCount: 2,
      },
    };

    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "標題", description: "說明", autoApprove: true }),
    );
    // meta 的 revision 保持 "1" 不變（例如 5 秒節流未更新）
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "revision", "1");
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_data",
      JSON.stringify(dummySynthesis),
    );

    // 但 math 重新計算產生的 computedAt 為 1005 (不同於 cached.mathRevision 1000)
    vi.spyOn(conv as any, "getResults").mockResolvedValue({
      result: { computedAt: 1005, nParticipantsClustered: 10, groups: [{}, {}], nParticipantsTotal: 10, nVotes: 50 },
    });
    vi.spyOn(conv, "publicStatements").mockResolvedValue({
      statements: [{ sid: 1, text: "s1" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }],
    });

    const res = await conv.checkOrStartSynthesis("conv123456", now);
    expect(res.response.status).toBe("ready");
    if (res.response.status === "ready") {
      expect(res.response.isStale).toBe(true);
      expect(res.response.refreshPending).toBe(true);
    }
    expect(res.needsEnqueue).toBeDefined();
    expect(res.needsEnqueue?.sourceRevision).toBe(1005);
  });

  it("SENSEMAKING_QUEUE 缺失時清理 pending 狀態並回傳 fallback，不遺留 false pending", async () => {
    const markFailedSpy = vi.fn().mockResolvedValue(undefined);
    const stubMock = {
      isConversation: vi.fn().mockResolvedValue(true),
      checkOrStartSynthesis: vi
        .fn()
        .mockResolvedValueOnce({
          response: { status: "pending", jobId: "job-missing-queue", startedAt: 1000 },
          needsEnqueue: { conversationId: "conv123456", sourceRevision: 1, jobId: "job-missing-queue" },
        })
        .mockResolvedValueOnce({
          response: { status: "unavailable", reason: "AI synthesis is temporarily unavailable." },
        }),
      markSensemakingEnqueueFailed: markFailedSpy,
    };

    const envMockWithoutQueue = {
      CONVERSATION: { getByName: vi.fn().mockReturnValue(stubMock) },
      // SENSEMAKING_QUEUE is undefined
    } as any;

    const ctx = { waitUntil: (p: Promise<unknown>) => p } as any;
    const synthReq = new Request("https://example.com/api/conversations/conv123456/synthesis");
    const res = await worker.fetch(synthReq, envMockWithoutQueue, ctx);
    expect(markFailedSpy).toHaveBeenCalledWith("job-missing-queue", expect.any(Number), expect.any(String));
    const data = (await res.json()) as any;
    expect(data.status).toBe("unavailable");
  });

  it.each([undefined, 2, 3, 4, 5, 6, 7, 8])("舊版 mathCache（schemaVersion: %s）立即重算，持久化 schemaVersion: 9 與 group statementStats 且不存 pidPoints", async (schemaVersion) => {
    const sqlStorage = new MockSqlStorage();
    sqlStorage.statements = [
      { sid: 1, text: "s1", status: "approved" },
      { sid: 2, text: "s2", status: "approved" },
      { sid: 3, text: "s3", status: "approved" },
      { sid: 4, text: "s4", status: "approved" },
    ];
    sqlStorage.votes = [
      // Group 1 participants: agree 1, 2; disagree 3, 4
      { pid: "p1", sid: 1, value: 1 }, { pid: "p1", sid: 2, value: 1 }, { pid: "p1", sid: 3, value: -1 }, { pid: "p1", sid: 4, value: -1 },
      { pid: "p2", sid: 1, value: 1 }, { pid: "p2", sid: 2, value: 1 }, { pid: "p2", sid: 3, value: -1 }, { pid: "p2", sid: 4, value: -1 },
      { pid: "p3", sid: 1, value: 1 }, { pid: "p3", sid: 2, value: 1 }, { pid: "p3", sid: 3, value: -1 }, { pid: "p3", sid: 4, value: -1 },
      // Group 2 participants: disagree 1, 2; agree 3, 4
      { pid: "p4", sid: 1, value: -1 }, { pid: "p4", sid: 2, value: -1 }, { pid: "p4", sid: 3, value: 1 }, { pid: "p4", sid: 4, value: 1 },
      { pid: "p5", sid: 1, value: -1 }, { pid: "p5", sid: 2, value: -1 }, { pid: "p5", sid: 3, value: 1 }, { pid: "p5", sid: 4, value: 1 },
      { pid: "p6", sid: 1, value: -1 }, { pid: "p6", sid: 2, value: -1 }, { pid: "p6", sid: 3, value: 1 }, { pid: "p6", sid: 4, value: 1 },
    ];

    const ctx = {
      storage: {
        sql: sqlStorage,
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;

    const conv = new Conversation(ctx, {} as any);
    const now = 1000000;

    // 包含結構完整的 version 2 快取：算法更新後亦須重算，不能只檢查欄位。
    const legacyMathCache = {
      revision: 1, schemaVersion,
      publicResult: {
        conversationId: "conv123456",
        computedAt: now - 1000,
        nVotes: 24,
        nParticipantsTotal: 6,
        nParticipantsClustered: 6,
        inclusionThreshold: 1,
        k: 2,
        groups: [
          { id: 0, label: "0", size: 3, center: [0, 0], representative: [], statementStats: [] },
          { id: 1, label: "1", size: 3, center: [1, 1], representative: [], statementStats: [] },
        ],
        consensus: { agree: [], disagree: [] },
        statementStats: [],
        points: [],
      },
      pidPoints: {},
    };

    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "id", "conv123456");
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "revision", "1");
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "mathCache", JSON.stringify(legacyMathCache));
    // mathComputedAt 距今僅 1000ms（遠小於 minInterval 30000ms）
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "mathComputedAt", String(now - 1000));

    // 執行真實 production getResults（不 mock recompute），驗證在 minInterval 內因 schema 失效而立即重算
    const results = await conv.getResults(null, now);
    expect(results).toBeDefined();
    expect(results?.result.groups.length).toBeGreaterThanOrEqual(2);
    expect(results?.result.groups[0].statementStats).toBeDefined();
    expect(results?.result.groups[0].statementStats.length).toBeGreaterThan(0);

    // 驗證 SQLite meta 中實際持久化了 schemaVersion: 9 的結構且不存 pidPoints（防止 SQLITE_TOOBIG）
    const storedRaw = sqlStorage.exec("SELECT value FROM meta WHERE key = ?", "mathCache").one()?.value;
    expect(storedRaw).toBeDefined();
    const storedCache = JSON.parse(storedRaw!);
    expect(storedCache.schemaVersion).toBe(9);
    expect(storedCache.pidPoints).toBeUndefined();
    expect(storedCache.publicResult.bridging).toBeDefined();
    expect(storedCache.publicResult.groups.every((g: any) => Array.isArray(g.statementStats) && g.statementStats.length > 0)).toBe(true);
  });

  it("schemaVersion 9 且 nParticipantsClustered >= 4 但缺 diverseTensions 欄位的舊快取立即補算一次並持久化", async () => {
    const sqlStorage = new MockSqlStorage();
    sqlStorage.statements = [
      { sid: 1, text: "s1", status: "approved" },
      { sid: 2, text: "s2", status: "approved" },
      { sid: 3, text: "s3", status: "approved" },
      { sid: 4, text: "s4", status: "approved" },
    ];
    sqlStorage.votes = [];
    for (let i = 0; i < 6; i++) {
      const pid = `p${i}`;
      const half = i < 3;
      sqlStorage.votes.push(
        { pid, sid: 1, value: half ? 1 : -1 },
        { pid, sid: 2, value: half ? -1 : 1 },
        { pid, sid: 3, value: i % 2 === 0 ? 1 : -1 },
        { pid, sid: 4, value: 1 },
      );
    }

    const ctx = {
      storage: {
        sql: sqlStorage,
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;

    const conv = new Conversation(ctx, {} as any);
    const now = 2000000;
    const prevCache = {
      schemaVersion: 9,
      revision: 1,
      publicResult: {
        computedAt: now - 1000,
        nParticipantsTotal: 6,
        nParticipantsClustered: 6,
        nVotes: 24,
        nStatements: 4,
        inclusionThreshold: 1,
        k: 2,
        silhouette: 0.8,
        points: [],
        groups: [
          { id: 0, label: "A", size: 3, center: [1, 0], representative: [], statementStats: [] },
          { id: 1, label: "B", size: 3, center: [-1, 0], representative: [], statementStats: [] },
        ],
        consensus: { agree: [], disagree: [] },
        statementStats: [],
      },
    };

    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "id", "conv7backf");
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "revision", "1");
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "mathCache", JSON.stringify(prevCache));
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "mathComputedAt", String(now - 1000));

    const first = await conv.getResults(null, now);
    expect(first).toBeDefined();
    expect(first?.result.diverseTensions).not.toBeUndefined();
    expect(first?.result.diverseTensions).not.toBeNull();
    expect(first?.result.diverseTensions?.stances.length).toBeGreaterThan(0);

    const storedRaw = sqlStorage.exec("SELECT value FROM meta WHERE key = ?", "mathCache").one()?.value;
    const storedCache = JSON.parse(storedRaw!);
    expect(storedCache.publicResult.diverseTensions).toBeDefined();
    const firstComputedAt = storedCache.publicResult.computedAt;

    // 第二次讀取不得再重算
    const second = await conv.getResults(null, now + 100);
    expect(second?.result.computedAt).toBe(firstComputedAt);
  });

  it("schemaVersion 9 且 consensus 缺 minGroupProb 欄位的舊快取立即補算一次，第二次不重算", async () => {
    const sqlStorage = new MockSqlStorage();
    sqlStorage.statements = [
      { sid: 1, text: "s1", status: "approved" },
      { sid: 2, text: "s2", status: "approved" },
      { sid: 3, text: "s3", status: "approved" },
      { sid: 4, text: "s4", status: "approved" },
    ];
    sqlStorage.votes = [];
    for (let i = 0; i < 6; i++) {
      const pid = `p${i}`;
      const half = i < 3;
      sqlStorage.votes.push(
        { pid, sid: 1, value: half ? 1 : -1 },
        { pid, sid: 2, value: half ? -1 : 1 },
        { pid, sid: 3, value: i % 2 === 0 ? 1 : -1 },
        { pid, sid: 4, value: 1 },
      );
    }

    const ctx = {
      storage: {
        sql: sqlStorage,
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;

    const conv = new Conversation(ctx, {} as any);
    const now = 3000000;
    const prevCache = {
      schemaVersion: 9,
      revision: 1,
      publicResult: {
        computedAt: now - 1000,
        nParticipantsTotal: 6,
        nParticipantsClustered: 6,
        nVotes: 24,
        nStatements: 4,
        inclusionThreshold: 1,
        k: 2,
        silhouette: 0.8,
        points: [],
        groups: [
          { id: 0, label: "A", size: 3, center: [1, 0], representative: [], statementStats: [] },
          { id: 1, label: "B", size: 3, center: [-1, 0], representative: [], statementStats: [] },
        ],
        consensus: {
          agree: [{ sid: 4, direction: "agree", prob: 0.875, probTest: 2.0, metric: 0.64 }],
          disagree: [],
        },
        diverseTensions: null,
        statementStats: [],
      },
    };

    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "id", "conv7minp");
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "revision", "1");
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "mathCache", JSON.stringify(prevCache));
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "mathComputedAt", String(now - 1000));

    const first = await conv.getResults(null, now);
    expect(first?.result.consensus.agree.length).toBeGreaterThan(0);
    expect(first?.result.consensus.agree[0]!.minGroupProb).not.toBeUndefined();
    const storedRaw = sqlStorage.exec("SELECT value FROM meta WHERE key = ?", "mathCache").one()?.value;
    const firstComputedAt = JSON.parse(storedRaw!).publicResult.computedAt;

    const second = await conv.getResults(null, now + 100);
    expect(second?.result.computedAt).toBe(firstComputedAt);
  });

  it("schemaVersion 9 且共識清單滿額但沒有同分欄位的舊快取立即補算一次，第二次不重算", async () => {
    const sids = Array.from({ length: 9 }, (_, i) => i + 1);
    const sqlStorage = new MockSqlStorage();
    sqlStorage.statements = sids.map((sid) => ({ sid, text: `s${sid}`, status: "approved" }));
    sqlStorage.votes = Array.from({ length: 6 }, (_, i) =>
      sids.map((sid) => ({ pid: `p${i}`, sid, value: sid > 3 || i < 3 ? 1 : -1 })),
    ).flat();
    const ctx = { storage: { sql: sqlStorage, transactionSync: (fn: () => void) => fn() } } as any;
    const conv = new Conversation(ctx, {} as any);
    const now = 3000000;
    const { publicResult } = computeMath({
      conversationId: "conv7ties", votes: sqlStorage.votes, statementIds: sids, computedAt: now - 1000,
    });
    const { tied: _tied, ...consensus } = publicResult.consensus;
    const prevCache = { schemaVersion: 9, revision: 1, publicResult: { ...publicResult, consensus } };
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "id", "conv7ties");
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "revision", "1");
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "mathCache", JSON.stringify(prevCache));
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "mathComputedAt", String(now - 1000));

    const first = await conv.getResults(null, now);
    expect(first?.result.consensus.agree.map((c) => c.sid)).toEqual([4, 5, 6, 7, 8]);
    expect(first?.result.consensus.tied?.agree.map((c) => c.sid)).toEqual([9]);
    const second = await conv.getResults(null, now + 100);
    expect(second?.result.computedAt).toBe(first?.result.computedAt);
  });

  it("schemaVersion 9 的 mathCache 若 diverseTensions 仍含未分群餘數不安全立場（residual 1..2），首次補算排除後持久化，第二次不重算", async () => {
    const sqlStorage = new MockSqlStorage();
    sqlStorage.statements = [
      { sid: 1, text: "s1", status: "approved" },
      { sid: 2, text: "s2", status: "approved" },
      { sid: 3, text: "s3", status: "approved" },
      { sid: 4, text: "s4", status: "approved" },
    ];
    sqlStorage.votes = [];
    for (let i = 0; i < 6; i++) {
      const pid = `p${i}`;
      const half = i < 3;
      sqlStorage.votes.push(
        { pid, sid: 1, value: half ? 1 : -1 },
        { pid, sid: 2, value: half ? -1 : 1 },
        { pid, sid: 3, value: i % 2 === 0 ? 1 : -1 },
        { pid, sid: 4, value: 1 },
      );
    }
    // 1 名只投 sid=1 的未分群投票者，使 sid=1 的未分群餘數為 1
    sqlStorage.votes.push({ pid: "unclustered-1", sid: 1, value: 1 });

    const ctx = {
      storage: {
        sql: sqlStorage,
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;

    const conv = new Conversation(ctx, {} as any);
    const now = 4000000;
    const prevCache = {
      schemaVersion: 9,
      revision: 1,
      publicResult: {
        computedAt: now - 1000,
        nParticipantsTotal: 7,
        nParticipantsClustered: 6,
        nVotes: 25,
        nStatements: 4,
        inclusionThreshold: 2,
        k: 2,
        silhouette: 0.8,
        points: [],
        groups: [
          {
            id: 0, label: "A", size: 3, center: [1, 0], representative: [],
            statementStats: [{ sid: 1, agrees: 3, disagrees: 0, passes: 0, seen: 3 }],
          },
          {
            id: 1, label: "B", size: 3, center: [-1, 0], representative: [],
            statementStats: [{ sid: 1, agrees: 0, disagrees: 3, passes: 0, seen: 3 }],
          },
        ],
        consensus: {
          agree: [{ sid: 4, direction: "agree", prob: 0.875, probTest: 2.0, metric: 0.64, minGroupProb: 0.8 }],
          disagree: [],
        },
        statementStats: [
          { sid: 1, agrees: 4, disagrees: 3, passes: 0, seen: 7 },
        ],
        diverseTensions: {
          method: "diverse-bjr-bipolar",
          targetK: 5,
          epsilon: 0.55,
          nParticipants: 6,
          minSeen: 4,
          coveredCount: 3,
          coverageRatio: 0.5,
          minPairwiseDistance: null,
          stances: [
            { sid: 1, direction: "agree", supportCount: 3, supportShare: 0.5, newlyCovered: 3, seen: 6, agrees: 3, disagrees: 3, passes: 0 },
          ],
        },
      },
    };

    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "id", "conv7divsafe");
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "revision", "1");
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "mathCache", JSON.stringify(prevCache));
    sqlStorage.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "mathComputedAt", String(now - 1000));

    const first = await conv.getResults(null, now);
    expect(first).toBeDefined();
    expect(first?.result.computedAt).toBe(now);
    const firstSids = (first?.result.diverseTensions?.stances ?? []).map((s) => s.sid);
    expect(firstSids).not.toContain(1);

    const storedRaw = sqlStorage.exec("SELECT value FROM meta WHERE key = ?", "mathCache").one()?.value;
    const storedCache = JSON.parse(storedRaw!);
    const firstComputedAt = storedCache.publicResult.computedAt;
    expect(firstComputedAt).toBe(now);

    // 第二次讀取不得再重算
    const second = await conv.getResults(null, now + 100);
    expect(second?.result.computedAt).toBe(firstComputedAt);
  });

  it("確定性 fallback (persistDeterministicReady) 僅在 mathRevision 一致時重用現有 ready 快取，revision 變更時重新生成", async () => {
    const ctx = {
      storage: {
        sql: new MockSqlStorage(),
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;

    const conv = new Conversation(ctx, {} as any);
    const now = 1000000;

    const oldSynthesis = {
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      model: DETERMINISTIC_MODEL,
      generatedAt: now - 50000,
      mathRevision: 1,
      lang: "zh",
      overview: { summary: "Revision 1 Synthesis", participantContext: "", citedStatementIds: [] },
      themes: [],
      commonGround: { summary: "", keyPoints: [] },
      groupPortraits: [],
      tensions: [],
      provenance: {
        generatedAt: now - 50000,
        mathRevision: 1,
        participantCount: 10,
        clusteredCount: 10,
        statementCount: 5,
        voteCount: 50,
        groupCount: 2,
      },
    };

    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "synthesis_data", JSON.stringify(oldSynthesis));

    const mathResult = {
      conversationId: "conv123456",
      computedAt: now,
      nVotes: 60,
      nParticipantsTotal: 12,
      nParticipantsClustered: 12,
      inclusionThreshold: 1,
      k: 2,
      groups: [
        { id: 0, label: "0", size: 6, center: [0, 0], representative: [], statementStats: [] },
        { id: 1, label: "1", size: 6, center: [1, 1], representative: [], statementStats: [] },
      ],
      consensus: { agree: [], disagree: [] },
      statementStats: [],
      points: [],
    };
    const statements = [{ sid: 1, text: "s1" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }];

    // 1. 相同 mathRevision (1)：重用現有快取
    const reused = (conv as any).persistDeterministicReady("zh", "標題", mathResult, statements, 1, now);
    expect(reused.mathRevision).toBe(1);
    expect(reused.overview.summary).toBe("Revision 1 Synthesis");

    // 2. 新 mathRevision (2)：不重用舊快取，重新生成 mathRevision 2 之確定性綜整
    const regenerated = (conv as any).persistDeterministicReady("zh", "標題", mathResult, statements, 2, now);
    expect(regenerated.mathRevision).toBe(2);
    expect(regenerated.provenance.mathRevision).toBe(2);
  });
});


describe("Per-conversation AI claim and deployment coordinator", () => {
  function convCtx() {
    const sql = new MockSqlStorage();
    const ctx = {
      storage: {
        sql,
        transactionSync: (fn: () => void) => fn(),
      },
    } as any;
    return { ctx, sql };
  }

  function makeCoordinator() {
    const { ctx } = convCtx();
    return new NeuronCoordinator(ctx, {} as Env);
  }

  function seedSynthesisReady(conv: Conversation, ctx: any, now: number) {
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "標題", description: "說明", autoApprove: true }),
    );
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "id", "conv123456");
    const mathResult = {
      computedAt: 42,
      k: 2,
      nParticipantsClustered: 10,
      nParticipantsTotal: 10,
      nVotes: 50,
      statementStats: [],
      consensus: { agree: [], disagree: [] },
      groups: [
        { id: 0, label: "A", size: 5, representative: [], statementStats: [] },
        { id: 1, label: "B", size: 5, representative: [], statementStats: [] },
      ],
    };
    vi.spyOn(conv as any, "getResults").mockResolvedValue({ result: mathResult, you: null });
    vi.spyOn(conv as any, "computeResults").mockReturnValue({ result: mathResult, you: null });
    vi.spyOn(conv, "publicStatements").mockResolvedValue({
      statements: [{ sid: 1, text: "s1" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }],
    });
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_pending",
      JSON.stringify({ jobId: "job-1", sourceRevision: 42, startedAt: now }),
    );
  }

  function topicAi() {
    return vi.fn(async (_model: string, payload: { messages: { content: string }[] }) => {
      const sys = payload.messages[0]?.content ?? "";
      if (sys.includes("mutually exclusive")) {
        return {
          response: JSON.stringify({
            topics: [
              { id: "t1", title: "Theme 1", description: "Desc 1" },
              { id: "t2", title: "Theme 2", description: "Desc 2" },
              { id: "t3", title: "Theme 3", description: "Desc 3" },
            ],
          }),
        };
      }
      if (sys.includes("precise classifier")) {
        return { response: JSON.stringify({ assignments: [] }) };
      }
      return {
        response: JSON.stringify({
          overview: { summary: "Sum", citedStatementIds: [1] },
          commonGround: { keyPoints: [] },
          groupPortraits: [],
          tensions: [],
        }),
      };
    });
  }

  it("writes synthesis_ai_claim before the first mocked ai.run", async () => {
    const { ctx } = convCtx();
    const order: string[] = [];
    const coord = makeCoordinator();
    const innerReserve = coord.reserve.bind(coord);
    coord.reserve = async (neurons: number, now: number) => {
      order.push("reserve");
      return innerReserve(neurons, now);
    };
    const responder = topicAi();
    const aiRun = vi.fn(async (model: string, payload: { messages: { content: string }[] }) => {
      const row = ctx.storage.sql.exec("SELECT value FROM meta WHERE key = ?", SYNTHESIS_AI_CLAIM_KEY).one() as
        | { value: string }
        | undefined;
      expect(row?.value).toBeTruthy();
      expect(JSON.parse(row!.value).claimedAt).toBe(1000);
      order.push("ai");
      return responder(model, payload);
    });
    const conv = new Conversation(ctx, {
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => coord },
    } as any);
    seedSynthesisReady(conv, ctx, 1000);
    await conv.processSensemakingJob(42, "job-1", 1000);
    expect(aiRun.mock.calls.length).toBeGreaterThan(0);
    expect(order[0]).toBe("reserve");
    for (let i = 0; i < order.length; i++) {
      if (order[i] === "ai") expect(order[i - 1]).toBe("reserve");
    }
  });

  it("same job retry after a claimed attempt does not call AI again", async () => {
    const { ctx } = convCtx();
    const coord = makeCoordinator();
    const aiRun = topicAi();
    const conv = new Conversation(ctx, {
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => coord },
    } as any);
    seedSynthesisReady(conv, ctx, 1000);
    await conv.processSensemakingJob(42, "job-1", 1000);
    const calls = aiRun.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_pending",
      JSON.stringify({ jobId: "job-1", sourceRevision: 42, startedAt: 1000 }),
    );
    await conv.processSensemakingJob(42, "job-1", 1500);
    expect(aiRun.mock.calls.length).toBe(calls);
  });

  it("a different job and source revision inside 24h does not call AI", async () => {
    const { ctx } = convCtx();
    const coord = makeCoordinator();
    const aiRun = topicAi();
    const conv = new Conversation(ctx, {
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => coord },
    } as any);
    seedSynthesisReady(conv, ctx, 1000);
    await conv.processSensemakingJob(42, "job-1", 1000);
    const calls = aiRun.mock.calls.length;
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_pending",
      JSON.stringify({ jobId: "job-2", sourceRevision: 99, startedAt: 2000 }),
    );
    await conv.processSensemakingJob(99, "job-2", 2000);
    expect(aiRun.mock.calls.length).toBe(calls);
  });

  it("updateSettings does not clear the AI claim window", async () => {
    const { ctx } = convCtx();
    const coord = makeCoordinator();
    const aiRun = topicAi();
    const registerConversation = vi.fn().mockResolvedValue(undefined);
    const token = "admin-token";
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    const conv = new Conversation(ctx, {
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => coord },
      CONVERSATION: { getByName: () => ({ registerConversation }) },
    } as any);
    seedSynthesisReady(conv, ctx, 1000);
    await conv.processSensemakingJob(42, "job-1", 1000);
    const claimBefore = ctx.storage.sql.exec("SELECT value FROM meta WHERE key = ?", SYNTHESIS_AI_CLAIM_KEY).one() as {
      value: string;
    };
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "adminTokenHash", hash);
    const updated = await conv.updateSettings(token, { title: "新標題" });
    expect(updated.ok).toBe(true);
    expect(registerConversation).toHaveBeenCalledOnce();
    const claimAfter = ctx.storage.sql.exec("SELECT value FROM meta WHERE key = ?", SYNTHESIS_AI_CLAIM_KEY).one() as {
      value: string;
    };
    expect(claimAfter.value).toBe(claimBefore.value);
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_pending",
      JSON.stringify({ jobId: "job-3", sourceRevision: 42, startedAt: 3000 }),
    );
    const calls = aiRun.mock.calls.length;
    await conv.processSensemakingJob(42, "job-3", 3000);
    expect(aiRun.mock.calls.length).toBe(calls);
  });

  it("a timed-out enqueued job is settled to deterministic for that revision, never re-enqueued; a new revision may enqueue once; a failed send may retry", async () => {
    const { ctx } = convCtx();
    const conv = new Conversation(ctx, {} as any);
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "標題", description: "說明", autoApprove: true }),
    );
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "id", "conv123456");
    const mathFor = (computedAt: number) => ({
      computedAt,
      k: 2,
      nParticipantsClustered: 10,
      nParticipantsTotal: 10,
      nVotes: 50,
      statementStats: [],
      consensus: { agree: [], disagree: [] },
      groups: [
        { id: 0, label: "A", size: 5, representative: [], statementStats: [] },
        { id: 1, label: "B", size: 5, representative: [], statementStats: [] },
      ],
    });
    const results = vi.spyOn(conv as any, "getResults").mockResolvedValue({ result: mathFor(42), you: null });
    vi.spyOn(conv, "publicStatements").mockResolvedValue({
      statements: [{ sid: 1, text: "s1" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }],
    });
    const MIN = 60 * 1000;
    expect(SYNTHESIS_PENDING_TIMEOUT_MS).toBe(5 * MIN);

    // 第一次：送件
    const first = await conv.checkOrStartSynthesis("conv123456", 0);
    expect(first.needsEnqueue?.sourceRevision).toBe(42);
    // 5 分鐘內：pending，不重送
    const during = await conv.checkOrStartSynthesis("conv123456", 3 * MIN);
    expect(during.response.status).toBe("pending");
    expect(during.needsEnqueue).toBeUndefined();
    // 逾時：以確定性摘要結案，不重送
    const after = await conv.checkOrStartSynthesis("conv123456", 6 * MIN);
    expect(after.needsEnqueue).toBeUndefined();
    expect(after.response.status).toBe("ready");
    if (after.response.status !== "ready") return;
    expect(after.response.generationMode).toBe("deterministic");
    expect(after.response.mathRevision).toBe(42);
    // 再問仍是同一份，永不重送
    const again = await conv.checkOrStartSynthesis("conv123456", 40 * MIN);
    expect(again.needsEnqueue).toBeUndefined();
    expect(again.response.status).toBe("ready");

    // 新 revision（資料變更 + 超過 24h 新鮮度窗）：允許送件一次
    results.mockResolvedValue({ result: mathFor(99), you: null });
    const fresh = await conv.checkOrStartSynthesis("conv123456", 25 * 60 * MIN);
    expect(fresh.needsEnqueue?.sourceRevision).toBe(99);
    // 送件失敗：解除標記，退避後可再送
    await conv.markSensemakingEnqueueFailed(fresh.needsEnqueue!.jobId, 25 * 60 * MIN, "transport");
    const blocked = await conv.checkOrStartSynthesis("conv123456", 25 * 60 * MIN + 10 * 1000);
    expect(blocked.needsEnqueue).toBeUndefined();
    const retry = await conv.checkOrStartSynthesis("conv123456", 25 * 60 * MIN + 31 * 1000);
    expect(retry.needsEnqueue?.sourceRevision).toBe(99);
  });

  it("clears orphaned synthesis_pending after 5m SYNTHESIS_PENDING_TIMEOUT_MS and enqueues fresh job when currentRevision advances", async () => {
    const { ctx } = convCtx();
    const conv = new Conversation(ctx, { SYNTHESIS_COOLDOWN_MS: "120000" } as any);
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "標題", description: "說明", autoApprove: true }),
    );
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "id", "orphaned01");
    const mathFor = (computedAt: number) => ({
      computedAt,
      k: 2,
      nParticipantsClustered: 10,
      nParticipantsTotal: 10,
      nVotes: 50,
      statementStats: [],
      consensus: { agree: [], disagree: [] },
      groups: [
        { id: 0, label: "A", size: 5, representative: [], statementStats: [] },
        { id: 1, label: "B", size: 5, representative: [], statementStats: [] },
      ],
    });
    const results = vi.spyOn(conv as any, "getResults").mockResolvedValue({ result: mathFor(42), you: null });
    vi.spyOn(conv, "publicStatements").mockResolvedValue({
      statements: [{ sid: 1, text: "s1" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }],
    });
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_data",
      JSON.stringify({
        version: "v1",
        privacyVersion: SYNTHESIS_PRIVACY_VERSION,
        status: "ready",
        generationMode: "ai",
        model: "meta/muse-ember-1.1",
        generatedAt: 1000,
        mathRevision: 42,
        lang: "zh",
        overview: { summary: "AI overview", participantContext: "10 voters", citedStatementIds: [1] },
        themes: [],
        commonGround: { summary: "CG", keyPoints: [] },
        groupPortraits: [
          { groupId: 0, groupLabel: "A", size: 5, title: "A", summary: "A", keyStances: [], citedStatementIds: [1] },
          { groupId: 1, groupLabel: "B", size: 5, title: "B", summary: "B", keyStances: [], citedStatementIds: [2] },
        ],
        tensions: [],
        provenance: {
          generatedAt: 1000,
          mathRevision: 42,
          participantCount: 10,
          clusteredCount: 10,
          statementCount: 3,
          voteCount: 50,
          groupCount: 2,
        },
      }),
    );
    const MIN = 60 * 1000;
    const tStart = 10 * MIN;
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_pending",
      JSON.stringify({ jobId: "orphaned-job", sourceRevision: 77, startedAt: tStart }),
    );
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_enqueued_revision",
      "77",
    );

    // Within 5m pending window with newer math revision: keeps reporting refreshPending without enqueueing
    results.mockResolvedValue({ result: mathFor(77), you: null });
    const stillPending = await conv.checkOrStartSynthesis("orphaned01", tStart + 4 * MIN);
    expect(stillPending.needsEnqueue).toBeUndefined();
    expect(stillPending.response).toMatchObject({ status: "ready", refreshPending: true });

    // Once 5m elapses and math revision has advanced: clears orphaned pending and immediately enqueues rev 99
    results.mockResolvedValue({ result: mathFor(99), you: null });
    const recovered = await conv.checkOrStartSynthesis("orphaned01", tStart + SYNTHESIS_PENDING_TIMEOUT_MS + 1);
    expect(recovered.needsEnqueue).toMatchObject({
      conversationId: "orphaned01",
      sourceRevision: 99,
    });
    expect(recovered.response).toMatchObject({ status: "ready", isStale: true, refreshPending: true });
    expect(recovered.needsEnqueue!.jobId).not.toBe("orphaned-job");
  });

  it("a duplicate Queue delivery of the active job while the model call is in flight is a no-op and does not replace the AI result with fallback", async () => {
    const { ctx } = convCtx();
    const coord = makeCoordinator();
    const readMeta = (key: string) =>
      (ctx.storage.sql.exec("SELECT value FROM meta WHERE key = ?", key).toArray()[0] as { value: string } | undefined)?.value ?? "";
    const inner = topicAi();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let firstCall = true;
    const aiRun = vi.fn(async (model: string, payload: any) => {
      if (firstCall) {
        firstCall = false;
        await gate; // 第一個呼叫卡在模型 await
      }
      return inner(model, payload);
    });
    const conv = new Conversation(ctx, {
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => coord },
    } as any);
    seedSynthesisReady(conv, ctx, 1000);
    const first = conv.processSensemakingJob(42, "job-1", 1000);
    await Promise.resolve();
    await Promise.resolve();
    // claim 已由第一個呼叫寫入且記錄 jobId
    expect(JSON.parse(readMeta(SYNTHESIS_AI_CLAIM_KEY)).jobId).toBe("job-1");
    // 重複投遞同一 jobId
    const dup = await conv.processSensemakingJob(42, "job-1", 1500);
    expect(dup.ok).toBe(true);
    expect(readMeta("synthesis_data")).toBe("");
    expect(JSON.parse(readMeta("synthesis_pending")).jobId).toBe("job-1");
    release();
    await first;
    const data = JSON.parse(readMeta("synthesis_data"));
    expect(data.status).toBe("ready");
    expect(data.generationMode).not.toBe("deterministic");
    expect(readMeta("synthesis_pending")).toBe("");
    // 另一個 jobId 在 claim 窗內仍走 deterministic（既有政策不變）
  });

  it("a cached synthesis generated before the k-anonymity rule is replaced with deterministic synthesis (privacy-version mismatch)", async () => {
    const { ctx } = convCtx();
    const conv = new Conversation(ctx, {} as any);
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "標題", description: "說明", autoApprove: true }),
    );
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "id", "conv123456");
    const mathResult = {
      computedAt: 42,
      k: 3,
      nParticipantsClustered: 11,
      nParticipantsTotal: 11,
      nVotes: 50,
      statementStats: [],
      consensus: { agree: [], disagree: [] },
      groups: [
        { id: 0, label: "A", size: 5, representative: [], statementStats: [] },
        { id: 1, label: "B", size: 5, representative: [], statementStats: [] },
        { id: 2, label: "C", size: 1, representative: [], statementStats: [] },
      ],
    };
    vi.spyOn(conv as any, "getResults").mockResolvedValue({ result: mathResult, you: null });
    vi.spyOn(conv, "publicStatements").mockResolvedValue({
      statements: [{ sid: 1, text: "s1" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }],
    });
    // 故意不帶 privacyVersion（舊版快取，含 overview/commonGround 任意主題描述等小群衍生 prose）
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_data",
      JSON.stringify({
        status: "ready",
        mathRevision: 42,
        generatedAt: 1000,
        overview: { summary: "legacy small-group prose", citedStatementIds: [] },
        themes: [{ id: "t1", title: "Distinctive to group C", description: "legacy", primaryStatementIds: [1], secondaryStatementIds: [], statementIds: [1] }],
        commonGround: { summary: "CG", keyPoints: [] },
        groupPortraits: [
          { groupId: 0, groupLabel: "A", size: 5, title: "", summary: "", keyStances: [], citedStatementIds: [] },
          { groupId: 2, groupLabel: "C", size: 1, title: "lone", summary: "", keyStances: [], citedStatementIds: [] },
        ],
        tensions: [
          { groupAId: 0, groupBId: 1, groupALabel: "A", groupBLabel: "B", topic: "ok", groupAPerspective: "", groupBPerspective: "", tensions: "", bridgingQuestion: "q", citedStatementIds: [1] },
          { groupAId: 1, groupBId: 2, groupALabel: "B", groupBLabel: "C", topic: "leak", groupAPerspective: "", groupBPerspective: "", tensions: "", bridgingQuestion: "q", citedStatementIds: [1] },
        ],
      }),
    );
    const { response } = await conv.checkOrStartSynthesis("conv123456", 2000);
    expect(response.status).toBe("ready");
    if (response.status !== "ready") return;
    // 舊版（無 privacyVersion）應被整體汰換為當前隱私安全版的確定性摘要，而非僅淺層過濾
    expect(response.privacyVersion).toBe(SYNTHESIS_PRIVACY_VERSION);
    expect(response.generationMode).toBe("deterministic");
    expect(response.groupPortraits.some((p) => p.groupId === 2)).toBe(false);
    expect(response.tensions.some((t) => t.topic === "leak")).toBe(false);
    // 確定性主題不含已不可報告群的 Distinctive
    expect(response.themes.some((th) => th.title.includes("Distinctive to group C"))).toBe(false);
  });

  it("updateSettings with only operational fields keeps a valid ready synthesis; title/description change invalidates it", async () => {
    const { ctx } = convCtx();
    const conv = new Conversation(ctx, {} as any);
    const token = "admin-token";
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "adminTokenHash", hash);
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "標題", description: "說明", autoApprove: true, allowSubmissions: true, openData: false, status: "open", altUrl: "" }),
    );
    const ready = JSON.stringify({ status: "ready", mathRevision: 42, overview: { summary: "x" } });
    const readMeta = (key: string) =>
      (ctx.storage.sql.exec("SELECT value FROM meta WHERE key = ?", key).toArray()[0] as { value: string } | undefined)?.value ?? "";
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "synthesis_data", ready);

    // 營運開關：openData / status / allowSubmissions 不得清掉報告
    expect((await conv.updateSettings(token, { openData: true })).ok).toBe(true);
    expect(readMeta("synthesis_data")).toBe(ready);
    expect((await conv.updateSettings(token, { status: "closed", allowSubmissions: false })).ok).toBe(true);
    expect(readMeta("synthesis_data")).toBe(ready);
    // 同值標題（no-op）也不清
    expect((await conv.updateSettings(token, { title: "標題" })).ok).toBe(true);
    expect(readMeta("synthesis_data")).toBe(ready);
    // 說明變更才失效
    expect((await conv.updateSettings(token, { description: "新說明" })).ok).toBe(true);
    expect(readMeta("synthesis_data")).toBe("");
  });

  it("a job superseded while the model call is in flight is discarded and does not clobber the newer pending state", async () => {
    const { ctx } = convCtx();
    const coord = makeCoordinator();
    const readMeta = (key: string) =>
      (ctx.storage.sql.exec("SELECT value FROM meta WHERE key = ?", key).toArray()[0] as { value: string } | undefined)?.value ?? "";
    const replacePending = () =>
      ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
        "synthesis_pending",
        JSON.stringify({ jobId: "job-newer", sourceRevision: 42, startedAt: 5000 }),
      );
    // ready 路徑：AI 呼叫期間 pending 被替換
    {
      const inner = topicAi();
      const aiRun = vi.fn(async (model: string, payload: any) => {
        replacePending();
        return inner(model, payload);
      });
      const conv = new Conversation(ctx, {
        AI: { run: aiRun },
        NEURON_COORDINATOR: { getByName: () => coord },
      } as any);
      seedSynthesisReady(conv, ctx, 1000);
      await conv.processSensemakingJob(42, "job-1", 1000);
      expect(aiRun.mock.calls.length).toBeGreaterThan(0);
      expect(readMeta("synthesis_data")).toBe("");
      expect(JSON.parse(readMeta("synthesis_pending")).jobId).toBe("job-newer");
    }
    // deterministic fallback 路徑：AI 拋錯前 pending 已被替換
    {
      const { ctx: ctx2 } = convCtx();
      const readMeta2 = (key: string) =>
        (ctx2.storage.sql.exec("SELECT value FROM meta WHERE key = ?", key).toArray()[0] as { value: string } | undefined)?.value ?? "";
      const aiRun = vi.fn(async () => {
        ctx2.storage.sql.exec(
          "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
          "synthesis_pending",
          JSON.stringify({ jobId: "job-newer", sourceRevision: 42, startedAt: 5000 }),
        );
        throw new Error("boom");
      });
      const conv = new Conversation(ctx2, {
        AI: { run: aiRun },
        NEURON_COORDINATOR: { getByName: () => makeCoordinator() },
      } as any);
      seedSynthesisReady(conv, ctx2, 1000);
      await conv.processSensemakingJob(42, "job-1", 1000);
      expect(readMeta2("synthesis_data")).toBe("");
      expect(JSON.parse(readMeta2("synthesis_pending")).jobId).toBe("job-newer");
    }
  });

  it("persisted claim survives a simulated process restart inside 24h", async () => {
    const { ctx } = convCtx();
    const aiRun = topicAi();
    const conv = new Conversation(ctx, {
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => makeCoordinator() },
    } as any);
    seedSynthesisReady(conv, ctx, 1000);
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      SYNTHESIS_AI_CLAIM_KEY,
      JSON.stringify({ claimedAt: 1000 }),
    );
    await conv.processSensemakingJob(42, "job-1", 1000 + 60_000);
    expect(aiRun).not.toHaveBeenCalled();
    const data = JSON.parse(
      (ctx.storage.sql.exec("SELECT value FROM meta WHERE key = ?", "synthesis_data").one() as { value: string }).value,
    );
    expect(data.model).toBe(DETERMINISTIC_MODEL);
    expect(data.status).toBe("ready");
  });

  it("after >=24h exactly one new AI attempt is allowed", async () => {
    const { ctx } = convCtx();
    const coord = makeCoordinator();
    const aiRun = topicAi();
    const conv = new Conversation(ctx, {
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => coord },
    } as any);
    seedSynthesisReady(conv, ctx, 1000);
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      SYNTHESIS_AI_CLAIM_KEY,
      JSON.stringify({ claimedAt: 1000 }),
    );
    const later = 1000 + AI_ATTEMPT_WINDOW_MS + 1;
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_pending",
      JSON.stringify({ jobId: "job-1", sourceRevision: 42, startedAt: later }),
    );
    await conv.processSensemakingJob(42, "job-1", later);
    expect(aiRun.mock.calls.length).toBeGreaterThan(0);
    const calls = aiRun.mock.calls.length;
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_pending",
      JSON.stringify({ jobId: "job-4", sourceRevision: 42, startedAt: later + 10 }),
    );
    await conv.processSensemakingJob(42, "job-4", later + 10);
    expect(aiRun.mock.calls.length).toBe(calls);
  });

  it("missing AI binding persists deterministic ready without unavailable", async () => {
    const { ctx } = convCtx();
    const conv = new Conversation(ctx, {} as any);
    seedSynthesisReady(conv, ctx, 1000);
    const result = await conv.processSensemakingJob(42, "job-1", 1000);
    expect(result.ok).toBe(true);
    const data = JSON.parse(
      (ctx.storage.sql.exec("SELECT value FROM meta WHERE key = ?", "synthesis_data").one() as { value: string }).value,
    );
    expect(data.status).toBe("ready");
    expect(data.model).toBe(DETERMINISTIC_MODEL);
  });

  it("missing coordinator means zero AI calls and a deterministic report", async () => {
    const { ctx } = convCtx();
    const aiRun = topicAi();
    const conv = new Conversation(ctx, { AI: { run: aiRun } } as any);
    seedSynthesisReady(conv, ctx, 1000);
    await conv.processSensemakingJob(42, "job-1", 1000);
    expect(aiRun).not.toHaveBeenCalled();
    const data = JSON.parse(
      (ctx.storage.sql.exec("SELECT value FROM meta WHERE key = ?", "synthesis_data").one() as { value: string }).value,
    );
    expect(data.model).toBe(DETERMINISTIC_MODEL);
  });

  it("malformed claim fails closed without AI", async () => {
    const { ctx } = convCtx();
    const aiRun = topicAi();
    const conv = new Conversation(ctx, {
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => makeCoordinator() },
    } as any);
    seedSynthesisReady(conv, ctx, 1000);
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", SYNTHESIS_AI_CLAIM_KEY, "{");
    await conv.processSensemakingJob(42, "job-1", 1000);
    expect(aiRun).not.toHaveBeenCalled();
  });

  it("GET/check with an in-window claim does not enqueue", async () => {
    const { ctx } = convCtx();
    const conv = new Conversation(ctx, {} as any);
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "標題", description: "說明", autoApprove: true }),
    );
    const mathResult = {
      computedAt: 42,
      k: 2,
      nParticipantsClustered: 10,
      nParticipantsTotal: 10,
      nVotes: 50,
      statementStats: [],
      consensus: { agree: [], disagree: [] },
      groups: [
        { id: 0, label: "A", size: 5, representative: [], statementStats: [] },
        { id: 1, label: "B", size: 5, representative: [], statementStats: [] },
      ],
    };
    vi.spyOn(conv as any, "getResults").mockResolvedValue({ result: mathResult, you: null });
    vi.spyOn(conv as any, "computeResults").mockReturnValue({ result: mathResult, you: null });
    vi.spyOn(conv, "publicStatements").mockResolvedValue({
      statements: [{ sid: 1, text: "s1" }, { sid: 2, text: "s2" }, { sid: 3, text: "s3" }],
    });
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      SYNTHESIS_AI_CLAIM_KEY,
      JSON.stringify({ claimedAt: 1000 }),
    );
    const res = await conv.checkOrStartSynthesis("conv123456", 2000);
    expect(res.needsEnqueue).toBeUndefined();
    expect(res.response.status).toBe("ready");
    if (res.response.status === "ready") {
      expect(res.response.model).toBe(DETERMINISTIC_MODEL);
    }
  });

  it("two conversations share the deployment-wide 9000 cap", async () => {
    const coord = makeCoordinator();
    expect(await coord.reserve(5000)).toBe(true);
    const { ctx } = convCtx();
    const aiRun = topicAi();
    const conv = new Conversation(ctx, {
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => coord },
    } as any);
    seedSynthesisReady(conv, ctx, 1000);
    await coord.reserve(4000);
    await conv.processSensemakingJob(42, "job-1", 1000);
    expect(aiRun).not.toHaveBeenCalled();
  });

  it("processSensemakingJob enqueues chunked translate_synthesis prewarm jobs in priority order skipping source locale", async () => {
    const { ctx } = convCtx();
    const coord = makeCoordinator();
    const aiRun = topicAi();
    const sendBatch = vi.fn().mockResolvedValue(undefined);
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    const conv = new Conversation(ctx, {
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => coord },
      SENSEMAKING_QUEUE: { sendBatch },
    } as any);
    seedSynthesisReady(conv, ctx, 1000);

    const res = await conv.processSensemakingJob(42, "job-1", 1000);
    expect(res).toEqual({ ok: true });

    // Source synthesis is zh (seedSynthesisReady uses Chinese title/desc) -> skips zh-TW,
    // enqueues 30 locales in 2 priority tiers: 8 immediate (no delaySeconds) + 22 delayed (delaySeconds: 10)
    expect(sendBatch).toHaveBeenCalledTimes(2);
    const immediateBatch = sendBatch.mock.calls[0]![0];
    const delayedBatch = sendBatch.mock.calls[1]![0];
    expect(immediateBatch).toHaveLength(SYNTHESIS_PREWARM_IMMEDIATE_COUNT);
    expect(delayedBatch).toHaveLength(30 - SYNTHESIS_PREWARM_IMMEDIATE_COUNT);
    for (const item of immediateBatch) {
      expect(item.delaySeconds).toBeUndefined();
      expect("delaySeconds" in item).toBe(false);
    }
    for (const item of delayedBatch) {
      expect(item.delaySeconds).toBe(SYNTHESIS_PREWARM_TAIL_DELAY_SECONDS);
    }
    const allBodies = [
      ...immediateBatch.map((m: any) => m.body),
      ...delayedBatch.map((m: any) => m.body),
    ];
    expect(allBodies).toHaveLength(30);
    expect(allBodies.map((b: any) => b.lang)).toEqual(orderedSynthesisPrewarmLocales("zh"));
    expect(immediateBatch.map((m: any) => m.body.lang)).toEqual([
      "en",
      "es",
      "fr",
      "de",
      "ja",
      "ko",
      "ar",
      "zh-CN",
    ]);
    expect(allBodies.map((b: any) => b.lang)).not.toContain("zh-TW");
    for (const body of allBodies) {
      expect(body).toEqual({
        kind: "translate_synthesis",
        conversationId: "conv123456",
        generatedAt: 1000,
        lang: body.lang,
      });
    }

    // English synthesis skips "en" and puts "zh-TW" first in the immediate 8-locale tier
    const enOrder = orderedSynthesisPrewarmLocales("en");
    expect(enOrder).toHaveLength(30);
    expect(enOrder).not.toContain("en");
    expect(enOrder.slice(0, SYNTHESIS_PREWARM_IMMEDIATE_COUNT)).toEqual([
      "zh-TW",
      "es",
      "fr",
      "de",
      "ja",
      "ko",
      "ar",
      "zh-CN",
    ]);
    expect(infoSpy).toHaveBeenCalled();

    // Fallback queue.send path also passes delaySeconds only for the 21 tail locales
    const { ctx: sendCtx } = convCtx();
    const sendCoord = makeCoordinator();
    const send = vi.fn().mockResolvedValue(undefined);
    const sendConv = new Conversation(sendCtx, {
      AI: { run: topicAi() },
      NEURON_COORDINATOR: { getByName: () => sendCoord },
      SENSEMAKING_QUEUE: { send },
    } as any);
    seedSynthesisReady(sendConv, sendCtx, 1500);
    const sendRes = await sendConv.processSensemakingJob(42, "job-1", 1500);
    expect(sendRes).toEqual({ ok: true });
    expect(send).toHaveBeenCalledTimes(30);
    for (let i = 0; i < SYNTHESIS_PREWARM_IMMEDIATE_COUNT; i++) {
      expect(send.mock.calls[i]!).toHaveLength(1);
    }
    for (let i = SYNTHESIS_PREWARM_IMMEDIATE_COUNT; i < 30; i++) {
      expect(send.mock.calls[i]![1]).toEqual({ delaySeconds: SYNTHESIS_PREWARM_TAIL_DELAY_SECONDS });
    }
  });

  it("processSensemakingJob succeeds and preserves ready synthesis even when SENSEMAKING_QUEUE.sendBatch fails", async () => {
    const { ctx } = convCtx();
    const coord = makeCoordinator();
    const aiRun = topicAi();
    const sendBatch = vi.fn().mockRejectedValue(new Error("queue temporarily unavailable"));
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const conv = new Conversation(ctx, {
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => coord },
      SENSEMAKING_QUEUE: { sendBatch },
    } as any);
    seedSynthesisReady(conv, ctx, 2000);

    const res = await conv.processSensemakingJob(42, "job-1", 2000);
    expect(res).toEqual({ ok: true });
    expect(sendBatch).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalled();

    const storedRaw = ctx.storage.sql.exec("SELECT value FROM meta WHERE key = ?", "synthesis_data").one()?.value;
    expect(storedRaw).toBeTruthy();
    expect(JSON.parse(storedRaw!).status).toBe("ready");
    expect(JSON.parse(storedRaw!).generatedAt).toBe(2000);
  });

  it("translateSynthesis rejects stale expectedGeneratedAt with 409 without invoking AI", async () => {
    const { ctx } = convCtx();
    const aiRun = vi.fn();
    const conv = new Conversation(ctx, { AI: { run: aiRun } } as any);
    ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", "id", "conv123456");
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "settings",
      JSON.stringify({ title: "Topic", description: "Desc", autoApprove: true }),
    );
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_data",
      JSON.stringify({
        version: "v1",
        privacyVersion: SYNTHESIS_PRIVACY_VERSION,
        status: "ready",
        model: SENSEMAKING_MODEL,
        generatedAt: 5000,
        mathRevision: 42,
        lang: "en",
        overview: { summary: "Overview", participantContext: "", citedStatementIds: [1] },
        themes: [],
        commonGround: { summary: "CG", keyPoints: [] },
        groupPortraits: [],
        tensions: [],
        provenance: {
          generatedAt: 5000,
          mathRevision: 42,
          participantCount: 10,
          clusteredCount: 10,
          statementCount: 5,
          voteCount: 50,
          groupCount: 2,
        },
      }),
    );

    const staleRes = await conv.translateSynthesis("es", 6000, 4999);
    expect(staleRes).toEqual({ ok: false, error: "synthesis revision mismatch", status: 409 });
    expect(aiRun).not.toHaveBeenCalled();
  });

  it("processSensemakingJob skips 30-locale prewarm when falling back to deterministic synthesis", async () => {
    const { ctx } = convCtx();
    const coord = makeCoordinator();
    const sendBatch = vi.fn().mockResolvedValue(undefined);
    const aiRun = vi.fn().mockRejectedValue(new Error("upstream AI outage"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});

    const conv = new Conversation(ctx, {
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => coord },
      SENSEMAKING_QUEUE: { sendBatch },
    } as any);
    seedSynthesisReady(conv, ctx, 3000);

    const res = await conv.processSensemakingJob(42, "job-1", 3000);
    expect(res).toEqual({ ok: true });
    expect(sendBatch).not.toHaveBeenCalled();

    const storedRaw = ctx.storage.sql.exec("SELECT value FROM meta WHERE key = ?", "synthesis_data").one()?.value;
    expect(storedRaw).toBeTruthy();
    const stored = JSON.parse(storedRaw!);
    expect(stored.status).toBe("ready");
    expect(stored.model).toBe("deterministic");
  });

  it("translateSynthesis stops multi-tier fallback before reserving budget when a newer synthesis lands mid-flight", async () => {
    const { ctx } = convCtx();
    const reserveCalls: number[] = [];
    const coord = {
      reserve: vi.fn().mockImplementation(async (neurons: number) => {
        reserveCalls.push(neurons);
        return true;
      }),
    };
    const makeSynth = (generatedAt: number) => ({
      version: "v1",
      privacyVersion: SYNTHESIS_PRIVACY_VERSION,
      status: "ready",
      model: SENSEMAKING_MODEL,
      generatedAt,
      mathRevision: 42,
      lang: "en",
      overview: { summary: "Overview text", participantContext: "Context", citedStatementIds: [1] },
      themes: [],
      commonGround: { summary: "Common ground", keyPoints: [] },
      groupPortraits: [],
      tensions: [],
      provenance: {
        generatedAt,
        mathRevision: 42,
        participantCount: 10,
        clusteredCount: 10,
        statementCount: 5,
        voteCount: 50,
        groupCount: 2,
      },
    });
    const aiRun = vi.fn().mockImplementation(async () => {
      // Simulate a newer 2-minute synthesis landing while Tier 1 is in flight and failing
      ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
        "synthesis_data",
        JSON.stringify(makeSynth(6000)),
      );
      throw new Error("tier 1 timeout");
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const conv = new Conversation(ctx, {
      AI: { run: aiRun },
      NEURON_COORDINATOR: { getByName: () => coord },
      TRANSLATION_MODEL: "meta/muse-ember-1.1",
      TRANSLATION_FALLBACK_MODEL: "google/gemini-4-hydrogen",
    } as any);
    seedSynthesisReady(conv, ctx, 5000);
    ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      "synthesis_data",
      JSON.stringify(makeSynth(5000)),
    );

    const res = await conv.translateSynthesis("es", 5500, 5000);
    expect(res).toEqual({ ok: false, error: "synthesis not ready", status: 404 });
    // Must stop immediately after Tier 1 failed: zero fallback-tier reserves or AI calls on stale rev 5000
    expect(reserveCalls).toHaveLength(1);
    expect(aiRun).toHaveBeenCalledTimes(1);
  });

});

describe("Workers Cache 策略與標頭排除矩陣", () => {
  let cacheMatchSpy: any;
  let cachePutSpy: any;

  beforeEach(() => {
    cacheMatchSpy = vi.fn().mockResolvedValue(null);
    cachePutSpy = vi.fn().mockResolvedValue(undefined);
    (globalThis as any).caches = {
      default: {
        match: cacheMatchSpy,
        put: cachePutSpy,
      },
    };
  });

  it("公開 GET 請求觸發快取 match 與 put，且正則化快取鍵值移除所有 query", async () => {
    const stubMock = {
      isConversation: vi.fn().mockResolvedValue(true),
      publicInfo: vi.fn().mockResolvedValue({ id: "testconv01", title: "Title" }),
      publicStatements: vi.fn().mockResolvedValue({ statements: [] }),
      getResults: vi.fn().mockResolvedValue({ result: { nParticipantsClustered: 5 } }),
      checkOrStartSynthesis: vi.fn().mockResolvedValue({
        response: { status: "ready", isStale: false, generatedAt: 1000 },
      }),
    };

    const envMock = {
      CONVERSATION: { getByName: vi.fn().mockReturnValue(stubMock) },
      ASSETS: { fetch: vi.fn().mockResolvedValue(new Response("<html></html>", { status: 200 })) },
    } as any;

    const ctx = { waitUntil: (p: Promise<unknown>) => p } as any;

    // 1. 公開 Info -> 觸發快取 match & put（瀏覽器 max-age=0，邊緣 s-maxage=10）
    const infoReq = new Request("https://example.com/api/conversations/testconv01");
    const infoRes = await worker.fetch(infoReq, envMock, ctx);
    expect(infoRes.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=10");
    expect(cacheMatchSpy).toHaveBeenCalled();
    expect(cachePutSpy).toHaveBeenCalled();

    cacheMatchSpy.mockClear();
    cachePutSpy.mockClear();

    // 2. /synthesis 帶有任意 query 參數 (例如 ?lang=en&ref=share) -> 快取 key 移除所有 query
    const synthReq = new Request("https://example.com/api/conversations/testconv01/synthesis?lang=en&ref=share");
    const synthRes = await worker.fetch(synthReq, envMock, ctx);
    expect(synthRes.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=30");

    const matchedReq = cacheMatchSpy.mock.calls[0][0] as Request;
    expect(matchedReq.url).toBe("https://example.com/api/conversations/testconv01/synthesis");
    expect(matchedReq.url).not.toContain("?");
  });

  it("快取命中 (cache hit) 時直接回傳快取，完全不呼叫 DO", async () => {
    const cachedResponse = new Response(JSON.stringify({ cached: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
    cacheMatchSpy.mockResolvedValueOnce(cachedResponse);

    const stubMock = {
      isConversation: vi.fn(),
      publicInfo: vi.fn(),
    };
    const envMock = {
      CONVERSATION: { getByName: vi.fn().mockReturnValue(stubMock) },
    } as any;
    const ctx = { waitUntil: (p: Promise<unknown>) => p } as any;

    const req = new Request("https://example.com/api/conversations/testconv01");
    const res = await worker.fetch(req, envMock, ctx);
    const data = await res.json();
    expect(data).toEqual({ cached: true });
    expect(stubMock.isConversation).not.toHaveBeenCalled();
    expect(stubMock.publicInfo).not.toHaveBeenCalled();
  });

  it("M-19/M-26: Request 帶有 Cache-Control: no-cache 或 Pragma: no-cache 不得繞過公開邊緣快取直打 DO", async () => {
    const cachedResponse = new Response(JSON.stringify({ id: "testconv01", title: "Cached Title" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
    cacheMatchSpy.mockResolvedValueOnce(cachedResponse);

    const stubMock = {
      isConversation: vi.fn().mockResolvedValue(true),
      publicInfo: vi.fn().mockResolvedValue({ id: "testconv01", title: "Fresh Title" }),
    };
    const envMock = {
      CONVERSATION: { getByName: vi.fn().mockReturnValue(stubMock) },
    } as any;
    const ctx = { waitUntil: (p: Promise<unknown>) => p } as any;

    const req = new Request("https://example.com/api/conversations/testconv01", {
      headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
    });
    const res = await worker.fetch(req, envMock, ctx);
    expect(res.status).toBe(200);
    expect(cacheMatchSpy).toHaveBeenCalledTimes(1);
    const matchedReq = cacheMatchSpy.mock.calls[0][0] as Request;
    expect(matchedReq.headers.get("Cache-Control")).toBeNull();
    expect(matchedReq.headers.get("Pragma")).toBeNull();
    expect(stubMock.publicInfo).not.toHaveBeenCalled();
  });

  it("未在白名單之路徑（例如未知端點）絕不呼叫 Cache API", async () => {
    const envMock = {} as any;
    const ctx = { waitUntil: (p: Promise<unknown>) => p } as any;

    const unknownReq = new Request("https://example.com/api/unknown-endpoint");
    await worker.fetch(unknownReq, envMock, ctx);
    expect(cacheMatchSpy).not.toHaveBeenCalled();
    expect(cachePutSpy).not.toHaveBeenCalled();
  });

  it("非 200 回應（例如 404 或 400）絕不寫入快取 (no cache.put)", async () => {
    const envMock = {
      ASSETS: { fetch: vi.fn().mockResolvedValue(new Response("Not found", { status: 404 })) },
    } as any;
    const ctx = { waitUntil: (p: Promise<unknown>) => p } as any;

    // 404 請求
    const req404 = new Request("https://example.com/c/notanactualid123");
    const res404 = await worker.fetch(req404, envMock, ctx);
    expect(res404.status).toBe(404);
    expect(cachePutSpy).not.toHaveBeenCalled();
  });

  it("敏感、個人化、管理頁面、HEAD 請求及非 200 回應嚴格排除於快取之外", async () => {
    const stubMock = {
      isConversation: vi.fn().mockResolvedValue(true),
      getResults: vi.fn().mockResolvedValue({ result: { nParticipantsClustered: 5 } }),
      nextStatement: vi.fn().mockResolvedValue({ statement: null }),
      castVote: vi.fn().mockResolvedValue({ ok: true }),
      exportVotesCsv: vi.fn().mockResolvedValue("participant,vote\n"),
      adminOverview: vi.fn().mockResolvedValue({ settings: {} }),
    };

    const envMock = {
      CONVERSATION: { getByName: vi.fn().mockReturnValue(stubMock) },
      ASSETS: { fetch: vi.fn().mockResolvedValue(new Response("<html></html>", { status: 200 })) },
    } as any;

    const ctx = { waitUntil: (p: Promise<unknown>) => p } as any;

    // 1. 個人化 Results (with pid) -> no match, no put
    cacheMatchSpy.mockClear();
    cachePutSpy.mockClear();
    const pidReq = new Request(
      "https://example.com/api/conversations/testconv01/results?pid=00000000-0000-0000-0000-000000000001",
    );
    const pidRes = await worker.fetch(pidReq, envMock, ctx);
    expect(pidRes.headers.get("Cache-Control")).toContain("no-store");
    expect(cacheMatchSpy).not.toHaveBeenCalled();
    expect(cachePutSpy).not.toHaveBeenCalled();

    // 2. 帶 Authorization -> no match, no put
    cacheMatchSpy.mockClear();
    cachePutSpy.mockClear();
    const authReq = new Request("https://example.com/api/conversations/testconv01/admin", {
      headers: { Authorization: "Bearer 00000000000000000000000000000000" },
    });
    await worker.fetch(authReq, envMock, ctx);
    expect(cacheMatchSpy).not.toHaveBeenCalled();
    expect(cachePutSpy).not.toHaveBeenCalled();

    // 3. 管理頁面 /a/testconv01 -> no match, no put
    cacheMatchSpy.mockClear();
    cachePutSpy.mockClear();
    const adminPageReq = new Request("https://example.com/a/testconv01");
    await worker.fetch(adminPageReq, envMock, ctx);
    expect(cacheMatchSpy).not.toHaveBeenCalled();
    expect(cachePutSpy).not.toHaveBeenCalled();

    // 4. 資料匯出 /export/votes.csv -> no match, no put
    cacheMatchSpy.mockClear();
    cachePutSpy.mockClear();
    const exportReq = new Request("https://example.com/api/conversations/testconv01/export/votes.csv");
    await worker.fetch(exportReq, envMock, ctx);
    expect(cacheMatchSpy).not.toHaveBeenCalled();
    expect(cachePutSpy).not.toHaveBeenCalled();

    // 5. POST /votes -> no match, no put
    cacheMatchSpy.mockClear();
    cachePutSpy.mockClear();
    const voteReq = new Request("https://example.com/api/conversations/testconv01/votes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pid: "00000000-0000-0000-0000-000000000001", sid: 1, value: 1 }),
    });
    await worker.fetch(voteReq, envMock, ctx);
    expect(cacheMatchSpy).not.toHaveBeenCalled();
    expect(cachePutSpy).not.toHaveBeenCalled();

    // 6. HEAD 請求 -> no match, no put
    cacheMatchSpy.mockClear();
    cachePutSpy.mockClear();
    const headReq = new Request("https://example.com/api/conversations/testconv01", { method: "HEAD" });
    await worker.fetch(headReq, envMock, ctx);
    expect(cacheMatchSpy).not.toHaveBeenCalled();
    expect(cachePutSpy).not.toHaveBeenCalled();
  });

  it("M-19/M-26: Request 帶有大小寫混合之 Cache-Control (No-Cache, NO-STORE, max-age=0) 均走乾淨快取鍵值且不被用戶端繞過", async () => {
    const stubMock = {
      isConversation: vi.fn().mockResolvedValue(true),
      publicInfo: vi.fn().mockResolvedValue({ id: "testconv01", title: "Fresh Title" }),
    };
    const envMock = {
      CONVERSATION: { getByName: vi.fn().mockReturnValue(stubMock) },
    } as any;
    const ctx = { waitUntil: (p: Promise<unknown>) => p } as any;

    for (const headerVal of ["No-Cache", "NO-STORE", "Max-Age=0", "no-cache, no-store"]) {
      cacheMatchSpy.mockClear();
      cachePutSpy.mockClear();
      stubMock.publicInfo.mockClear();

      const req = new Request("https://example.com/api/conversations/testconv01", {
        headers: { "Cache-Control": headerVal, Pragma: "no-cache" },
      });
      const res = await worker.fetch(req, envMock, ctx);
      expect(res.status).toBe(200);
      expect(cacheMatchSpy).toHaveBeenCalledTimes(1);
      const matchedReq = cacheMatchSpy.mock.calls[0][0] as Request;
      expect(matchedReq.url).toBe("https://example.com/api/conversations/testconv01");
      expect(matchedReq.headers.get("Cache-Control")).toBeNull();
      expect(matchedReq.headers.get("Pragma")).toBeNull();
      expect(cachePutSpy).toHaveBeenCalledTimes(1);
      expect(stubMock.publicInfo).toHaveBeenCalledTimes(1);
    }
  });

  it("公開多語系路徑正規化保留 canonical ?lang=，但去除任意雜訊參數", async () => {
    const stubMock = {
      publicInfo: vi.fn().mockResolvedValue({ id: "testconv01", title: "Title" }),
      publicStatements: vi.fn().mockResolvedValue({ statements: [], title: "T", description: "D", lang: "ar", availableLanguages: ["en", "ar"] }),
      translateStatement: vi.fn().mockResolvedValue({
        ok: true,
        result: { sid: 1, lang: "es", text: "Hola", originalText: "Hello", originalLang: "en", translated: true, cached: true },
      }),
    };
    const envMock = {
      CONVERSATION: { getByName: vi.fn().mockReturnValue(stubMock) },
    } as any;
    const ctx = { waitUntil: (p: Promise<unknown>) => p } as any;

    await worker.fetch(new Request("https://example.com/api/conversations/testconv01?lang=zh&utm_source=x"), envMock, ctx);
    expect((cacheMatchSpy.mock.calls[0][0] as Request).url).toBe(
      "https://example.com/api/conversations/testconv01?lang=zh-TW",
    );
    expect(stubMock.publicInfo).toHaveBeenCalledWith("zh-TW");

    cacheMatchSpy.mockClear();
    await worker.fetch(new Request("https://example.com/api/conversations/testconv01/statements-public?lang=ar&foo=bar"), envMock, ctx);
    expect((cacheMatchSpy.mock.calls[0][0] as Request).url).toBe(
      "https://example.com/api/conversations/testconv01/statements-public?lang=ar",
    );
    expect(stubMock.publicStatements).toHaveBeenCalledWith("ar");

    cacheMatchSpy.mockClear();
    await worker.fetch(new Request("https://example.com/api/conversations/testconv01/translate?sid=1&lang=es-419&noise=1"), envMock, ctx);
    expect((cacheMatchSpy.mock.calls[0][0] as Request).url).toBe(
      "https://example.com/api/conversations/testconv01/translate?sid=1&lang=es",
    );
    expect(stubMock.translateStatement).toHaveBeenCalledWith(1, "es", expect.any(Number));
  });

  it("即時審議公開 JSON 端點回傳 max-age=0 + s-maxage=N（無 SWR）並仍寫入邊緣快取", async () => {
    let synthPayload: Record<string, unknown> = { status: "ready", isStale: false, generatedAt: 1000 };
    const stubMock = {
      publicInfo: vi.fn().mockResolvedValue({ id: "testconv01", title: "Title" }),
      publicStatements: vi.fn().mockResolvedValue({ statements: [] }),
      getResults: vi.fn().mockResolvedValue({ result: { nParticipantsClustered: 5 } }),
      checkOrStartSynthesis: vi.fn().mockImplementation(async () => ({ response: synthPayload })),
    };
    const envMock = {
      CONVERSATION: { getByName: vi.fn().mockReturnValue(stubMock) },
    } as any;
    const ctx = { waitUntil: (p: Promise<unknown>) => p } as any;

    const checks: Array<{ path: string; expected: string; setup?: () => void }> = [
      { path: "/api/conversations/testconv01", expected: "public, max-age=0, s-maxage=10" },
      { path: "/api/conversations/testconv01/statements-public", expected: "public, max-age=0, s-maxage=30" },
      { path: "/api/conversations/testconv01/results", expected: "public, max-age=0, s-maxage=15" },
      {
        path: "/api/conversations/testconv01/synthesis",
        expected: "public, max-age=0, s-maxage=30",
        setup: () => {
          synthPayload = { status: "ready", isStale: false, generatedAt: 1000 };
        },
      },
      {
        path: "/api/conversations/testconv01/synthesis",
        expected: "public, max-age=0, s-maxage=3",
        setup: () => {
          synthPayload = { status: "ready", isStale: true, refreshPending: true, generatedAt: 1000 };
        },
      },
      {
        path: "/api/conversations/testconv01/synthesis",
        expected: "public, max-age=0, s-maxage=3",
        setup: () => {
          synthPayload = { status: "pending" };
        },
      },
      {
        path: "/api/conversations/testconv01/synthesis",
        expected: "public, max-age=0, s-maxage=60",
        setup: () => {
          synthPayload = { status: "insufficient", reason: "Not enough votes" };
        },
      },
    ];

    for (const c of checks) {
      c.setup?.();
      cacheMatchSpy.mockClear();
      cachePutSpy.mockClear();
      const res = await worker.fetch(new Request(`https://example.com${c.path}`), envMock, ctx);
      expect(res.status).toBe(200);
      const cc = res.headers.get("Cache-Control");
      expect(cc).toBe(c.expected);
      expect(cc).not.toContain("stale-while-revalidate");
      expect(cacheMatchSpy).toHaveBeenCalledTimes(1);
      expect(cachePutSpy).toHaveBeenCalledTimes(1);
    }
  });

  it("邊緣快取 HIT 還原原始 Cache-Control（抵抗 Cloudflare zone 預設 4 小時 max-age=14400 覆寫）且不外洩內部標頭", async () => {
    const stubMock = {
      getResults: vi.fn().mockResolvedValue({ result: { nParticipantsClustered: 12 } }),
    };
    const envMock = {
      CONVERSATION: { getByName: vi.fn().mockReturnValue(stubMock) },
    } as any;
    const ctx = { waitUntil: (p: Promise<unknown>) => p } as any;

    // 1. MISS: Worker stores original Cache-Control in X-Pocket-Polis-CC inside cache.put copy,
    // while client response does not expose X-Pocket-Polis-CC
    const missRes = await worker.fetch(new Request("https://example.com/api/conversations/testconv01/results"), envMock, ctx);
    expect(missRes.status).toBe(200);
    expect(missRes.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=15");
    expect(missRes.headers.get("X-Pocket-Polis-CC")).toBeNull();
    expect(cachePutSpy).toHaveBeenCalledTimes(1);

    const storedCopy = cachePutSpy.mock.calls[0][1] as Response;
    expect(storedCopy.headers.get("X-Pocket-Polis-CC")).toBe("public, max-age=0, s-maxage=15");

    // 2. HIT: Simulate Cloudflare Cache API rewriting max-age=0 -> max-age=14400 while preserving X-Pocket-Polis-CC
    const cfInflatedHit = new Response(await storedCopy.text(), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=14400, s-maxage=15",
        "CF-Cache-Status": "HIT",
        Age: "4",
        "X-Pocket-Polis-CC": storedCopy.headers.get("X-Pocket-Polis-CC")!,
      },
    });
    cacheMatchSpy.mockResolvedValueOnce(cfInflatedHit);

    const hitRes = await worker.fetch(new Request("https://example.com/api/conversations/testconv01/results"), envMock, ctx);
    expect(hitRes.status).toBe(200);
    expect(hitRes.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=15");
    expect(hitRes.headers.get("X-Pocket-Polis-CC")).toBeNull();
    expect(hitRes.headers.get("CF-Cache-Status")).toBe("HIT");
    expect(hitRes.headers.get("Age")).toBe("4");
    expect(stubMock.getResults).toHaveBeenCalledTimes(1);

    // 3. Legacy pre-deploy HIT without X-Pocket-Polis-CC whose max-age was inflated above s-maxage -> clamped to max-age=0
    const legacyInflatedHit = new Response(JSON.stringify({ result: { nParticipantsClustered: 12 } }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=14400, s-maxage=300",
        "CF-Cache-Status": "HIT",
      },
    });
    cacheMatchSpy.mockResolvedValueOnce(legacyInflatedHit);

    const legacyHitRes = await worker.fetch(new Request("https://example.com/api/conversations/testconv01/synthesis"), envMock, ctx);
    expect(legacyHitRes.status).toBe(200);
    expect(legacyHitRes.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=300");
  });
});
