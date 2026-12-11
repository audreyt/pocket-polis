import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import worker, { _internal } from "../src/index";
import {
  CANONICAL_LOCALES,
  getHotMetaCacheEntry,
  invalidateConversationPublicCache,
  sanitizeStatementInput,
  setHotMetaCacheEntry,
} from "../src/cache";
import { canonicalizeClientIp, createConversationFromInput, hashClientIpForDay } from "../src/service";

const VALID_CID = "abc1234567";
const VALID_PID = "11111111-2222-3333-4444-555555555555";
const OTHER_PID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const VALID_ADMIN_TOKEN = "0123456789abcdef0123456789abcdef";

function makeExecCtx(): ExecutionContext {
  return {
    waitUntil: (p: Promise<unknown>) => {
      void p;
    },
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
}

function makeBaseHotMeta(overrides: Record<string, unknown> = {}) {
  return {
    id: VALID_CID,
    status: "open" as const,
    allowSubmissions: true,
    autoApprove: true,
    aiModeration: "off" as const,
    approvedSids: [1, 2, 3],
    shardCount: 4,
    dailySalt: "salt-day-1",
    originalLang: "en",
    admissionSecret: "conv-secret-256-bit-hex-0123456789abcdef",
    closeGeneration: 1,
    ...overrides,
  };
}

describe("Edge HTTP Security Hardening", () => {
  beforeEach(() => {
    _internal.resetEdgeSecurityState();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // ---- 1. M-01 / H1: Admission, Turnstile, Vote Gate & Burst Limit ----
  describe("M-01 / H1: Admission token, Turnstile, vote gate, and burst rate limit", () => {
    it("exposes turnstileSiteKey on GET /conversations/:id without leaking secrets", async () => {
      const stub = {
        publicInfo: vi.fn().mockResolvedValue({
          id: VALID_CID,
          title: "Topic",
          description: "Desc",
          status: "open",
          allowSubmissions: true,
          autoApprove: true,
          openData: false,
          altUrl: "",
          counts: { statements: 1, participants: 0, votes: 0 },
          createdAt: 1000,
        }),
      };
      const env = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) },
        TURNSTILE_SITE_KEY: "0x4AAAAAAA_site_key",
        TURNSTILE_SECRET_KEY: "0x4AAAAAAA_super_secret",
        ADMISSION_SECRET: "global-hmac-secret",
      } as any;

      const res = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}`),
        env,
        makeExecCtx(),
      );
      expect(res.status).toBe(200);
      const bodyText = await res.text();
      const body = JSON.parse(bodyText);
      expect(body.turnstileSiteKey).toBe("0x4AAAAAAA_site_key");
      expect(bodyText).not.toContain("super_secret");
      expect(bodyText).not.toContain("global-hmac-secret");
      expect(body.admissionSecret).toBeUndefined();

      // When TURNSTILE_SITE_KEY is absent, returns null
      const envNoKey = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;
      const res2 = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}`),
        envNoKey,
        makeExecCtx(),
      );
      expect(((await res2.json()) as any).turnstileSiteKey).toBeNull();
    });

    it("POST /admit generates UUID if omitted, validates UUID if supplied, and delegates salted ipHash to stub.issueAdmissionToken", async () => {
      const issueAdmissionToken = vi.fn().mockImplementation(async (pid: string, _ipHash: string | null, now: number) => ({
        ok: true,
        pid,
        admissionToken: `v1.${VALID_CID}.${pid}.${Math.floor(now / 1000) + 86400}.sig`,
        expiresAt: now + 86400_000,
      }));
      const stub = {
        getHotMetadata: vi.fn().mockResolvedValue(makeBaseHotMeta()),
        issueAdmissionToken,
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;

      // Invalid UUID rejected 400
      const badRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pid: "not-a-uuid" }),
        }),
        env,
        makeExecCtx(),
      );
      expect(badRes.status).toBe(400);

      // Omitted pid generates valid UUID and hashes CF-Connecting-IP with dailySalt
      const okRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admit`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.42" },
          body: JSON.stringify({}),
        }),
        env,
        makeExecCtx(),
      );
      expect(okRes.status).toBe(200);
      const data = (await okRes.json()) as any;
      expect(data.pid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(data.turnstileRequired).toBe(false);
      expect(issueAdmissionToken).toHaveBeenCalledTimes(1);
      const passedIpHash = issueAdmissionToken.mock.calls[0]![1] as string;
      expect(passedIpHash).toHaveLength(32);
      expect(passedIpHash).not.toContain("198.51.100.42");
    });

    it("POST /admit verifies Turnstile fail-closed when TURNSTILE_SECRET_KEY is configured", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);

      const issueAdmissionToken = vi.fn().mockResolvedValue({
        ok: true,
        pid: VALID_PID,
        admissionToken: "v1.tok",
        expiresAt: Date.now() + 86400_000,
      });
      const stub = {
        getHotMetadata: vi.fn().mockResolvedValue(makeBaseHotMeta()),
        issueAdmissionToken,
      };
      const env = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) },
        TURNSTILE_SITE_KEY: "0x4AAAAAAGnsb4ftY8ZqZmb5",
        TURNSTILE_SECRET_KEY: "ts-secret-key",
      } as any;

      // Missing turnstileToken -> 403 fail-closed (and echoes turnstileSiteKey for client fallback)
      const missingRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pid: VALID_PID }),
        }),
        env,
        makeExecCtx(),
      );
      expect(missingRes.status).toBe(403);
      const missingBody = (await missingRes.json()) as any;
      expect(missingBody.code).toBe("turnstile_required");
      expect(missingBody.turnstileSiteKey).toBe("0x4AAAAAAGnsb4ftY8ZqZmb5");
      expect(issueAdmissionToken).not.toHaveBeenCalled();

      // Failed Turnstile siteverify -> 403 fail-closed
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      const failRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admit`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.5" },
          body: JSON.stringify({ pid: VALID_PID, turnstileToken: "bad-token" }),
        }),
        env,
        makeExecCtx(),
      );
      expect(failRes.status).toBe(403);
      expect(((await failRes.json()) as any).code).toBe("turnstile_failed");
      expect(issueAdmissionToken).not.toHaveBeenCalled();

      // Successful Turnstile siteverify -> 200 with turnstileRequired: true & remoteip sent
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      const okRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admit`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.5" },
          body: JSON.stringify({ pid: VALID_PID, turnstileToken: "good-token" }),
        }),
        env,
        makeExecCtx(),
      );
      expect(okRes.status).toBe(200);
      expect(((await okRes.json()) as any).turnstileRequired).toBe(true);
      expect(fetchMock).toHaveBeenLastCalledWith(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        expect.objectContaining({
          method: "POST",
          body: expect.stringContaining("remoteip=203.0.113.5"),
        }),
      );
      expect(issueAdmissionToken).toHaveBeenCalledWith(
        VALID_PID,
        expect.any(String),
        expect.any(Number),
        expect.objectContaining({ turnstileVerified: true }),
      );
    });

    it("L03-F2 regression: POST /admit checks conversation exists/is open and rate-limits per IP before siteverify, with a fetch timeout", async () => {
      const fetchMock = vi.fn(async () =>
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      vi.stubGlobal("fetch", fetchMock);
      const envFor = (stub: any) =>
        ({
          CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) },
          TURNSTILE_SECRET_KEY: "ts-secret-key",
        }) as any;
      const admitReq = (cid: string, ip: string) =>
        new Request(`https://polis.tw/api/conversations/${cid}/admit`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
          body: JSON.stringify({ pid: VALID_PID, turnstileToken: "tok" }),
        });

      // Missing conversation: 404 without ever calling siteverify
      const missingStub = {
        getHotMetadata: vi.fn().mockResolvedValue(null),
        issueAdmissionToken: vi.fn(),
      };
      const missingRes = await worker.fetch(admitReq(VALID_CID, "203.0.113.10"), envFor(missingStub), makeExecCtx());
      expect(missingRes.status).toBe(404);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(missingStub.issueAdmissionToken).not.toHaveBeenCalled();

      // Closed conversation: 400 without ever calling siteverify
      const closedStub = {
        getHotMetadata: vi.fn().mockResolvedValue(makeBaseHotMeta({ id: "def4567890", status: "closed" })),
        issueAdmissionToken: vi.fn(),
      };
      const closedRes = await worker.fetch(admitReq("def4567890", "203.0.113.10"), envFor(closedStub), makeExecCtx());
      expect(closedRes.status).toBe(400);
      expect(((await closedRes.json()) as any).error).toBe("conversation closed");
      expect(fetchMock).not.toHaveBeenCalled();
      expect(closedStub.issueAdmissionToken).not.toHaveBeenCalled();

      // Open conversation: 30 verification attempts allowed, 31st is 429 before siteverify
      const issueAdmissionToken = vi.fn().mockImplementation(async (pid: string) => ({
        ok: true,
        pid,
        admissionToken: "v1.tok",
        expiresAt: Date.now() + 86400_000,
      }));
      const openStub = {
        getHotMetadata: vi.fn().mockResolvedValue(makeBaseHotMeta({ id: "9999999999" })),
        issueAdmissionToken,
      };
      const env = envFor(openStub);
      for (let i = 0; i < 30; i++) {
        const res = await worker.fetch(admitReq("9999999999", "203.0.113.11"), env, makeExecCtx());
        expect(res.status).toBe(200);
      }
      expect(fetchMock).toHaveBeenCalledTimes(30);
      const firstInit = (fetchMock.mock.calls[0] as any)[1];
      expect(firstInit.signal).toBeInstanceOf(AbortSignal);
      const limitedRes = await worker.fetch(admitReq("9999999999", "203.0.113.11"), env, makeExecCtx());
      expect(limitedRes.status).toBe(429);
      expect(((await limitedRes.json()) as any).code).toBe("rate_limited");
      expect(fetchMock).toHaveBeenCalledTimes(30);
      expect(issueAdmissionToken).toHaveBeenCalledTimes(30);
    });

    it("X01-F3 regression: siteverify hostname must match CANONICAL_HOST when configured", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      const siteverifyRes = (body: Record<string, unknown>) =>
        new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      const issueAdmissionToken = vi.fn().mockResolvedValue({
        ok: true,
        pid: VALID_PID,
        admissionToken: "v1.tok",
        expiresAt: Date.now() + 86400_000,
      });
      const stub = {
        getHotMetadata: vi.fn().mockResolvedValue(makeBaseHotMeta()),
        issueAdmissionToken,
      };
      const admit = (ip: string) =>
        worker.fetch(
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/admit`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
            body: JSON.stringify({ pid: VALID_PID, turnstileToken: "tok" }),
          }),
          envCanonical,
          makeExecCtx(),
        );
      const envCanonical = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) },
        TURNSTILE_SECRET_KEY: "ts-secret-key",
        CANONICAL_HOST: "polis.tw",
      } as any;

      // Token solved on a foreign hostname -> 403 turnstile_failed, no admission issued
      fetchMock.mockResolvedValueOnce(siteverifyRes({ success: true, hostname: "evil.example" }));
      const evilRes = await admit("203.0.113.21");
      expect(evilRes.status).toBe(403);
      expect(((await evilRes.json()) as any).code).toBe("turnstile_failed");
      expect(issueAdmissionToken).not.toHaveBeenCalled();

      // Matching hostname (case-insensitive) -> 200
      fetchMock.mockResolvedValueOnce(siteverifyRes({ success: true, hostname: "POLIS.TW" }));
      const okRes = await admit("203.0.113.22");
      expect(okRes.status).toBe(200);
      expect(issueAdmissionToken).toHaveBeenCalledTimes(1);

      // No hostname field in the siteverify response -> behaves as before (200)
      fetchMock.mockResolvedValueOnce(siteverifyRes({ success: true }));
      const noHostRes = await admit("203.0.113.23");
      expect(noHostRes.status).toBe(200);
      expect(issueAdmissionToken).toHaveBeenCalledTimes(2);
    });

    it("POST /votes fails closed 403 on missing/forged/wrong-pid/wrong-conv/expired admission token and accepts valid HMAC token", async () => {
      const hotMeta = makeBaseHotMeta();
      const stub = {
        getHotMetadata: vi.fn().mockResolvedValue(hotMeta),
      };
      const shardCastVote = vi.fn().mockResolvedValue({ ok: true, sharded: true });
      const env = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) },
        VOTE_SHARD: { getByName: vi.fn().mockReturnValue({ castVote: shardCastVote }) },
        ADMISSION_SECRET: "env-secret-mix",
      } as any;

      const voteReq = (pid: string, headers: Record<string, string> = {}, extraBody: Record<string, unknown> = {}) =>
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/votes`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify({ pid, sid: 1, value: 1, skipNext: true, ...extraBody }),
        });

      // 1. Missing token -> 403 admission_required with 0 DO calls
      const rMissing = await worker.fetch(voteReq(VALID_PID), env, makeExecCtx());
      expect(rMissing.status).toBe(403);
      expect(await rMissing.json()).toEqual({ error: "admission required", code: "admission_required" });
      expect(stub.getHotMetadata).not.toHaveBeenCalled();

      // 2. Forged signature -> 403
      const expSec = Math.floor(Date.now() / 1000) + 3600;
      const forged = await _internal.signAdmissionToken(
        VALID_CID,
        VALID_PID,
        expSec,
        "wrong-secret",
        "env-secret-mix",
      );
      const rForged = await worker.fetch(
        voteReq(VALID_PID, { "X-Polis-Admission": forged }),
        env,
        makeExecCtx(),
      );
      expect(rForged.status).toBe(403);

      // 3. Valid token signed for VALID_PID rejected when used by OTHER_PID -> 403
      const validToken = await _internal.signAdmissionToken(
        VALID_CID,
        VALID_PID,
        expSec,
        hotMeta.admissionSecret,
        "env-secret-mix",
      );
      const rWrongPid = await worker.fetch(
        voteReq(OTHER_PID, { "X-Polis-Admission": validToken }),
        env,
        makeExecCtx(),
      );
      expect(rWrongPid.status).toBe(403);

      // 4. Expired token -> 403
      const expiredToken = await _internal.signAdmissionToken(
        VALID_CID,
        VALID_PID,
        Math.floor(Date.now() / 1000) - 60,
        hotMeta.admissionSecret,
        "env-secret-mix",
      );
      const rExpired = await worker.fetch(
        voteReq(VALID_PID, { "X-Polis-Admission": expiredToken }),
        env,
        makeExecCtx(),
      );
      expect(rExpired.status).toBe(403);

      // 5. Valid token in X-Polis-Admission header -> 200 and passes expectedCloseGeneration to VoteShard
      const rOkHeader = await worker.fetch(
        voteReq(VALID_PID, { "X-Polis-Admission": validToken }),
        env,
        makeExecCtx(),
      );
      expect(rOkHeader.status).toBe(200);
      expect(shardCastVote).toHaveBeenCalledWith(
        expect.objectContaining({
          pid: VALID_PID,
          sid: 1,
          value: 1,
          expectedCloseGeneration: 1,
        }),
      );

      // 6. Valid token in body.admissionToken -> 200
      const rOkBody = await worker.fetch(
        voteReq(VALID_PID, {}, { admissionToken: validToken }),
        env,
        makeExecCtx(),
      );
      expect(rOkBody.status).toBe(200);
    });

    it("enforces isolate per-IP vote burst rate limit on POST /votes", async () => {
      const hotMeta = makeBaseHotMeta();
      const stub = { getHotMetadata: vi.fn().mockResolvedValue(hotMeta) };
      const shardCastVote = vi.fn().mockResolvedValue({ ok: true, sharded: true });
      const env = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) },
        VOTE_SHARD: { getByName: vi.fn().mockReturnValue({ castVote: shardCastVote }) },
        VOTE_BURST_LIMIT_PER_IP: "2",
        VOTE_BURST_WINDOW_MS: "60000",
      } as any;

      const token = await _internal.signAdmissionToken(
        VALID_CID,
        VALID_PID,
        Math.floor(Date.now() / 1000) + 3600,
        hotMeta.admissionSecret,
        "",
      );
      const sendVote = () =>
        worker.fetch(
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/votes`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "CF-Connecting-IP": "198.51.100.77",
              "X-Polis-Admission": token,
            },
            body: JSON.stringify({ pid: VALID_PID, sid: 1, value: 1, skipNext: true }),
          }),
          env,
          makeExecCtx(),
        );

      expect((await sendVote()).status).toBe(200);
      expect((await sendVote()).status).toBe(200);
      const third = await sendVote();
      expect(third.status).toBe(429);
      expect(third.headers.get("Retry-After")).toBeTruthy();
      expect(((await third.json()) as any).code).toBe("rate_limited");
    });

    it("fallback /admit -> /votes round-trip works when DO lacks issueAdmissionToken", async () => {
      const hotMeta = makeBaseHotMeta({ admissionSecret: undefined });
      const stub = { getHotMetadata: vi.fn().mockResolvedValue(hotMeta) };
      const shardCastVote = vi.fn().mockResolvedValue({ ok: true, sharded: true });
      const env = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) },
        VOTE_SHARD: { getByName: vi.fn().mockReturnValue({ castVote: shardCastVote }) },
      } as any;

      const admitRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admit`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.10" },
          body: JSON.stringify({ pid: VALID_PID }),
        }),
        env,
        makeExecCtx(),
      );
      expect(admitRes.status).toBe(200);
      const { admissionToken } = (await admitRes.json()) as any;

      const voteRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/votes`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "CF-Connecting-IP": "192.0.2.10",
            "X-Polis-Admission": admissionToken,
          },
          body: JSON.stringify({ pid: VALID_PID, sid: 1, value: 1, skipNext: true }),
        }),
        env,
        makeExecCtx(),
      );
      expect(voteRes.status).toBe(200);
    });
  });

  // ---- 2. M-02 / H2 + M-34 + M-58 ----
  describe("M-02 / H2 + M-34 + M-58: Statement moderation budget, missing AI fail-closed, settingsRevision", () => {
    it("holds pending instead of falling back to autoApprove when env.AI is missing and aiModeration !== 'off' (M-34)", async () => {
      const hotMeta = makeBaseHotMeta({ aiModeration: "auto" });
      const admissionToken = await _internal.signAdmissionToken(
        VALID_CID,
        VALID_PID,
        Math.floor(Date.now() / 1000) + 3600,
        hotMeta.admissionSecret,
        "",
      );
      const submitStatement = vi.fn().mockResolvedValue({ ok: true, status: "pending", sid: 5 });
      const stub = {
        getHotMetadata: vi.fn().mockResolvedValue(hotMeta),
        precheckStatementSubmission: vi.fn().mockResolvedValue({
          ok: true,
          aiModeration: "auto",
          topic: "Topic",
          description: "Desc",
          originalLang: "en",
          approvedTexts: [],
          settingsRevision: 7,
          slotClaimed: true,
        }),
        submitStatement,
      };
      const env = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) },
        // env.AI deliberately omitted!
      } as any;

      const res = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/statements`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "CF-Connecting-IP": "198.51.100.1",
            "X-Polis-Admission": admissionToken,
          },
          body: JSON.stringify({ pid: VALID_PID, text: "Candidate statement" }),
        }),
        env,
        makeExecCtx(),
      );
      expect(res.status).toBe(200);
      expect(submitStatement).toHaveBeenCalledTimes(1);
      const aiDecision = submitStatement.mock.calls[0]![5];
      const submitOpts = submitStatement.mock.calls[0]![6];
      expect(aiDecision).toMatchObject({ decision: "pending", code: "moderation_unavailable" });
      expect(submitOpts).toEqual({ slotClaimed: true, expectedSettingsRev: 7 });
    });

    it("fails closed to pending when NEURON_COORDINATOR is absent during AI moderation (M-02)", async () => {
      const hotMeta = makeBaseHotMeta({ aiModeration: "auto" });
      const admissionToken = await _internal.signAdmissionToken(
        VALID_CID,
        VALID_PID,
        Math.floor(Date.now() / 1000) + 3600,
        hotMeta.admissionSecret,
        "",
      );
      const aiRun = vi.fn();
      const submitStatement = vi.fn().mockResolvedValue({ ok: true, status: "pending", sid: 6 });
      const stub = {
        getHotMetadata: vi.fn().mockResolvedValue(hotMeta),
        precheckStatementSubmission: vi.fn().mockResolvedValue({
          ok: true,
          aiModeration: "auto",
          topic: "Topic",
          description: "Desc",
          originalLang: "en",
          approvedTexts: [],
          settingsRevision: 3,
          slotClaimed: true,
        }),
        submitStatement,
      };
      const env = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) },
        AI: { run: aiRun },
        // NEURON_COORDINATOR deliberately omitted!
      } as any;

      const res = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/statements`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Polis-Admission": admissionToken },
          body: JSON.stringify({ pid: VALID_PID, text: "Candidate statement" }),
        }),
        env,
        makeExecCtx(),
      );
      expect(res.status).toBe(200);
      expect(aiRun).not.toHaveBeenCalled();
      expect(submitStatement.mock.calls[0]![5]).toMatchObject({
        decision: "pending",
        code: "moderation_budget_exhausted",
      });
    });

    it("createModerationBudget calls NeuronCoordinator.reserve with global neurons, conv:<id> scope, and per-poll ceiling (M-02)", async () => {
      const reserve = vi.fn().mockResolvedValue(true);
      const getByName = vi.fn().mockReturnValue({ reserve });
      const env = {
        NEURON_COORDINATOR: { getByName },
        DAILY_NEURON_CEILING: "10000",
        PER_POLL_DAILY_NEURON_CEILING: "1500",
      } as any;

      const budget = _internal.createModerationBudget(env, VALID_CID);
      expect(await budget.reserve(42)).toBe(true);
      expect(getByName).toHaveBeenCalledWith("app");
      expect(reserve).toHaveBeenCalledWith(42, `conv:${VALID_CID}`, 1500);

      // Fail closed on missing coordinator or invalid neuron value
      expect(await budget.reserve(-1)).toBe(false);
      expect(await _internal.createModerationBudget({} as any, VALID_CID).reserve(10)).toBe(false);
    });

    it("C1 regression: POST /statements requires a valid admission token before precheck/moderation", async () => {
      const hotMeta = makeBaseHotMeta({ aiModeration: "auto" });
      const getHotMetadata = vi.fn().mockResolvedValue(hotMeta);
      const precheckStatementSubmission = vi.fn().mockResolvedValue({
        ok: true,
        aiModeration: "auto",
        topic: "Topic",
        description: "Desc",
        originalLang: "en",
        approvedTexts: [],
        settingsRevision: 7,
        slotClaimed: true,
      });
      const submitStatement = vi.fn().mockResolvedValue({ ok: true, status: "pending", sid: 9 });
      const stub = { getHotMetadata, precheckStatementSubmission, submitStatement };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;

      const expSec = Math.floor(Date.now() / 1000) + 3600;
      const validToken = await _internal.signAdmissionToken(
        VALID_CID,
        VALID_PID,
        expSec,
        hotMeta.admissionSecret,
        "",
      );
      const forgedToken = await _internal.signAdmissionToken(
        VALID_CID,
        VALID_PID,
        expSec,
        "wrong-secret",
        "",
      );
      const statementReq = (headers: Record<string, string> = {}) =>
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/statements`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify({ pid: VALID_PID, text: "Candidate statement" }),
        });

      // Missing token -> 403 admission_required with no DO calls (mirrors the vote gate)
      const rMissing = await worker.fetch(statementReq(), env, makeExecCtx());
      expect(rMissing.status).toBe(403);
      expect(await rMissing.json()).toEqual({ error: "admission required", code: "admission_required" });
      expect(getHotMetadata).not.toHaveBeenCalled();
      expect(precheckStatementSubmission).not.toHaveBeenCalled();
      expect(submitStatement).not.toHaveBeenCalled();

      // Forged signature -> 403 before precheck/moderation
      const rForged = await worker.fetch(
        statementReq({ "X-Polis-Admission": forgedToken }),
        env,
        makeExecCtx(),
      );
      expect(rForged.status).toBe(403);
      expect(((await rForged.json()) as any).code).toBe("admission_required");
      expect(precheckStatementSubmission).not.toHaveBeenCalled();
      expect(submitStatement).not.toHaveBeenCalled();

      // Valid token -> proceeds to precheck and submission
      const rOk = await worker.fetch(
        statementReq({ "X-Polis-Admission": validToken }),
        env,
        makeExecCtx(),
      );
      expect(rOk.status).toBe(200);
      expect(precheckStatementSubmission).toHaveBeenCalledTimes(1);
      expect(submitStatement).toHaveBeenCalledTimes(1);
    });
  });

  // ---- 3. M-03: Canonical Host Guard ----
  describe("M-03: Canonical host guard", () => {
    it("redirects non-canonical GET page requests 301 and rejects /api/* & /mcp with 421 when CANONICAL_HOST is set", async () => {
      const env = {
        CANONICAL_HOST: "polis.tw",
        ASSETS: { fetch: vi.fn().mockResolvedValue(new Response("<html></html>", { status: 200 })) },
      } as any;

      // 1. workers.dev HTML page -> 301 to https://polis.tw/...
      const pageRes = await worker.fetch(
        new Request("https://polis-serverless.foo.workers.dev/c/abc1234567?lang=en"),
        env,
        makeExecCtx(),
      );
      expect(pageRes.status).toBe(301);
      expect(pageRes.headers.get("Location")).toBe("https://polis.tw/c/abc1234567?lang=en");

      // 2. workers.dev /api/* -> 421 Misdirected Request
      const apiRes = await worker.fetch(
        new Request("https://polis-serverless.foo.workers.dev/api/health"),
        env,
        makeExecCtx(),
      );
      expect(apiRes.status).toBe(421);

      // 3. workers.dev /mcp -> 421 Misdirected Request
      const mcpRes = await worker.fetch(
        new Request("https://polis-serverless.foo.workers.dev/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }),
        env,
        makeExecCtx(),
      );
      expect(mcpRes.status).toBe(421);

      // 4. Spoofed Host header on canonical URL -> 421
      const spoofedHost = await worker.fetch(
        new Request("https://polis.tw/api/health", {
          headers: { Host: "evil.workers.dev" },
        }),
        env,
        makeExecCtx(),
      );
      expect(spoofedHost.status).toBe(421);

      // 5. Canonical host -> 200
      const okRes = await worker.fetch(
        new Request("https://polis.tw/api/health"),
        env,
        makeExecCtx(),
      );
      expect(okRes.status).toBe(200);
    });

    it("allows any host when CANONICAL_HOST is unset", async () => {
      const res = await worker.fetch(
        new Request("https://dev-clone.workers.dev/api/health"),
        {} as any,
        makeExecCtx(),
      );
      expect(res.status).toBe(200);
    });
  });

  // ---- 4. M-04 + M-65: /mcp ingress caps & host/origin/CORS hardening ----
  describe("M-04 + M-65: /mcp body cap, batch cap, and canonical host/origin/CORS enforcement", () => {
    it("rejects POST /mcp > 256 KiB with 413 and JSON-RPC batch > 10 with 400", async () => {
      const env = {} as any;

      // > 256 KiB streaming body (no Content-Length) -> 413
      const bigBody = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: { pad: "x".repeat(270_000) } });
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const bytes = new TextEncoder().encode(bigBody);
          for (let i = 0; i < bytes.length; i += 16_384) {
            controller.enqueue(bytes.slice(i, i + 16_384));
          }
          controller.close();
        },
      });
      const bigRes = await worker.fetch(
        new Request("https://example.test/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: stream,
          // @ts-expect-error duplex required by Node undici for ReadableStream request body
          duplex: "half",
        }),
        env,
        makeExecCtx(),
      );
      expect(bigRes.status).toBe(413);

      // 11-item JSON-RPC batch -> 400
      const batch11 = Array.from({ length: 11 }, (_, i) => ({
        jsonrpc: "2.0",
        id: i + 1,
        method: "tools/list",
      }));
      const batchRes = await worker.fetch(
        new Request("https://example.test/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(batch11),
        }),
        env,
        makeExecCtx(),
      );
      expect(batchRes.status).toBe(400);

      // Non-JSON Content-Type -> 415
      const ctRes = await worker.fetch(
        new Request("https://example.test/mcp", {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: "{}",
        }),
        env,
        makeExecCtx(),
      );
      expect(ctRes.status).toBe(415);
    });

    it("X02-F5 regression: POST /mcp is rate limited per IP per JSON-RPC message with global-admin exemption", async () => {
      const env = { MCP_ADMIN_TOKEN: "mcp-admin-secret-for-test" } as any;
      const clientIp = "203.0.113.7";
      const post = async (body: string, extraHeaders: Record<string, string> = {}) => {
        return worker.fetch(
          new Request("https://example.test/mcp", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json, text/event-stream",
              "CF-Connecting-IP": clientIp,
              ...extraHeaders,
            },
            body,
          }),
          env,
          makeExecCtx(),
        );
      };
      const batchOf10 = (offset: number) =>
        JSON.stringify(
          Array.from({ length: 10 }, (_, i) => ({ jsonrpc: "2.0", id: offset + i + 1, method: "tools/list" })),
        );
      const single = JSON.stringify({ jsonrpc: "2.0", id: 999, method: "tools/list" });

      // 12 batches x 10 messages = 120 messages (the per-IP limit) all pass.
      for (let b = 0; b < 12; b++) {
        const res = await post(batchOf10(b * 10));
        expect(res.status).toBe(200);
        await res.text();
      }

      const limited = await post(single);
      expect(limited.status).toBe(429);
      const retryAfter = Number(limited.headers.get("Retry-After"));
      expect(Number.isFinite(retryAfter) && retryAfter > 0).toBe(true);
      await limited.text();

      // A different IP has its own bucket.
      const otherIp = await post(single, { "CF-Connecting-IP": "203.0.113.8" });
      expect(otherIp.status).toBe(200);
      await otherIp.text();

      // A valid global admin bearer token is exempt; an invalid one is not.
      const adminRes = await post(single, { Authorization: "Bearer mcp-admin-secret-for-test" });
      expect(adminRes.status).toBe(200);
      await adminRes.text();
      const invalidBearer = await post(single, { Authorization: "Bearer not-the-admin-token" });
      expect(invalidBearer.status).toBe(429);
      await invalidBearer.text();
    });

    it("enforces allowedOriginHostnames and disables wildcard CORS on /mcp when CANONICAL_HOST is set (M-65)", async () => {
      const env = { CANONICAL_HOST: "polis.tw" } as any;
      const initPayload = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "test", version: "1.0" },
        },
      });

      // Evil Origin -> rejected 403
      const evilRes = await worker.fetch(
        new Request("https://polis.tw/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            Origin: "https://evil.example",
          },
          body: initPayload,
        }),
        env,
        makeExecCtx(),
      );
      expect(evilRes.status).toBe(403);
      expect(evilRes.headers.get("Access-Control-Allow-Origin")).toBeNull();

      // Same-origin polis.tw with canonical Host header -> succeeds without wildcard ACAO
      const okRes = await worker.fetch(
        new Request("https://polis.tw/mcp", {
          method: "POST",
          headers: {
            Host: "polis.tw",
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            Origin: "https://polis.tw",
          },
          body: initPayload,
        }),
        env,
        makeExecCtx(),
      );
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get("Access-Control-Allow-Origin")).toBeNull();
      expect(okRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    });

    it("passes CF-Connecting-IP as clientIp in PocketPolisMcpAccess (M-06)", async () => {
      const req = new Request("https://polis.tw/mcp", {
        method: "POST",
        headers: {
          "CF-Connecting-IP": "198.51.100.55",
          Authorization: "Bearer mcp-secret-1234",
        },
      });
      const access = await _internal.buildMcpAccess(
        req,
        { MCP_ADMIN_TOKEN: "mcp-secret-1234" } as any,
        new URL(req.url),
      );
      expect(access).toEqual({
        globalAdmin: true,
        origin: "https://polis.tw",
        clientIp: "198.51.100.55",
      });
    });
  });

  // ---- 5. M-05: Creation limiter options + salted IP hash ----
  describe("M-05: createConversationFromInput passes ipHash/trusted options to creation-limiter", () => {
    it("forwards options to reserveCreation and hashes CF-Connecting-IP on POST /api/conversations", async () => {
      const reserveCreation = vi.fn().mockResolvedValue({ ok: true });
      const initConversation = vi.fn().mockResolvedValue({ ok: true });
      const env = {
        CONVERSATION: {
          getByName: vi.fn((name: string) =>
            name === "creation-limiter" ? { reserveCreation } : { initConversation },
          ),
        },
      } as any;

      const direct = await createConversationFromInput(
        env,
        { title: "Direct test" },
        { ipHash: "abcd1234", trusted: true },
      );
      expect(direct.ok).toBe(true);
      expect(reserveCreation).toHaveBeenCalledWith(expect.any(Number), {
        ipHash: "abcd1234",
        trusted: true,
      });

      reserveCreation.mockClear();
      const httpRes = await worker.fetch(
        new Request("https://polis.tw/api/conversations", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "CF-Connecting-IP": "198.51.100.9",
          },
          body: JSON.stringify({ title: "HTTP Poll" }),
        }),
        env,
        makeExecCtx(),
      );
      expect(httpRes.status).toBe(201);
      expect(reserveCreation).toHaveBeenCalledWith(expect.any(Number), {
        ipHash: expect.stringMatching(/^[0-9a-f]{32}$/),
        trusted: false,
      });
      expect(reserveCreation.mock.calls[0]![1].ipHash).not.toContain("198.51.100.9");
    });
  });

  // ---- 6. M-09: Complete cache purge & shortened translation s-maxage ----
  describe("M-09: Cache purge rev/original-lang/bulk pairs & shortened translation TTLs", () => {
    it("purges /synthesis/translate?lang=X&rev=N, original-lang /translate, and bulk translatedPairs", async () => {
      const deleteSpy = vi.fn().mockResolvedValue(true);
      vi.stubGlobal("caches", { default: { delete: deleteSpy, match: vi.fn(), put: vi.fn() } });

      await invalidateConversationPublicCache("https://polis.tw", VALID_CID, {
        langs: ["zh-TW", "ja"],
        sids: [7],
        originalLang: "fr",
        translatedPairs: [{ sid: 7, lang: "de" }],
        synthesisRev: 1700000123,
      });

      const deletedUrls = deleteSpy.mock.calls.map(([req]) => (req as Request).url);
      expect(deletedUrls).toContain(
        `https://polis.tw/api/conversations/${VALID_CID}/synthesis/translate?lang=zh-TW&rev=1700000123`,
      );
      expect(deletedUrls).toContain(
        `https://polis.tw/api/conversations/${VALID_CID}/synthesis/translate?lang=en&rev=1700000123`,
      );
      expect(deletedUrls).toContain(
        `https://polis.tw/api/conversations/${VALID_CID}/translate?sid=7&lang=fr`,
      );
      expect(deletedUrls).toContain(
        `https://polis.tw/api/conversations/${VALID_CID}/translate?sid=7&lang=de`,
      );
    });

    it("uses 300s (not 86400s) Cache-Control on /translate and /synthesis/translate", async () => {
      const stub = {
        translateStatement: vi.fn().mockResolvedValue({
          ok: true,
          result: { sid: 1, lang: "ja", text: "訳", originalText: "Orig", originalLang: "en", translated: true, cached: true },
        }),
        translateSynthesis: vi.fn().mockResolvedValue({
          ok: true,
          result: { status: "ready", generatedAt: 55555, overview: { summary: "S" }, cached: true },
        }),
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;

      const tRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/translate?sid=1&lang=ja`),
        env,
        makeExecCtx(),
      );
      expect(tRes.headers.get("Cache-Control")).toBe("public, max-age=300, s-maxage=300");

      const sRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/synthesis/translate?lang=ja&rev=55555`),
        env,
        makeExecCtx(),
      );
      expect(sRes.headers.get("Cache-Control")).toBe("public, max-age=300, s-maxage=300");

      const sUnpinnedRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/synthesis/translate?lang=ja`),
        env,
        makeExecCtx(),
      );
      expect(sUnpinnedRes.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=30");
    });
  });

  // ---- 7. M-10 + M-22 + C-F4: Streaming byte-capped readJson & shrunk caps ----
  describe("M-10 + M-22 + C-F4: Streaming body cap abort, shrunk create/translations caps, and refresh input validation", () => {
    it("aborts chunked stream immediately once maxBytes exceeded without buffering entire upload (M-22)", async () => {
      let pulls = 0;
      let cancelled = false;
      const chunk = new Uint8Array(8_192).fill(65); // 8 KiB each
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls++;
          if (pulls <= 100) {
            controller.enqueue(chunk);
          } else {
            controller.close();
          }
        },
        cancel() {
          cancelled = true;
        },
      });

      const env = { CONVERSATION: { getByName: vi.fn() } } as any;
      const res = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/statements`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: stream,
          // @ts-expect-error duplex required by Node undici
          duplex: "half",
        }),
        env,
        makeExecCtx(),
      );
      expect(res.status).toBe(413);
      expect(cancelled).toBe(true);
      // 16 KiB limit -> aborted on the 3rd 8 KiB chunk (never pulled 100 chunks)
      expect(pulls).toBeLessThanOrEqual(4);
    });

    it("caps POST /api/conversations at 128 KiB and POST /admin/translations at 256 KiB (M-10)", async () => {
      const env = { CONVERSATION: { getByName: vi.fn() } } as any;

      const overCreate = await worker.fetch(
        new Request("https://polis.tw/api/conversations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: "T", description: "x".repeat(140 * 1024) }),
        }),
        env,
        makeExecCtx(),
      );
      expect(overCreate.status).toBe(413);

      const overTrans = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admin/translations`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${VALID_ADMIN_TOKEN}`,
          },
          body: JSON.stringify({ descriptionTranslations: { en: "x".repeat(270 * 1024) } }),
        }),
        env,
        makeExecCtx(),
      );
      expect(overTrans.status).toBe(413);
    });

    it("rejects invalid JSON or empty sids array on POST /admin/translations/refresh instead of falling back to full refresh (C-F4)", async () => {
      const listSids = vi.fn().mockResolvedValue({ ok: true, sids: [1, 2] });
      const env = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue({ listSidsForTranslationRefresh: listSids }) },
      } as any;

      // Invalid JSON -> 400 (DO never called)
      const badJson = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admin/translations/refresh`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${VALID_ADMIN_TOKEN}`,
          },
          body: "{broken",
        }),
        env,
        makeExecCtx(),
      );
      expect(badJson.status).toBe(400);
      expect(listSids).not.toHaveBeenCalled();

      // Empty sids array -> 400 (DO never called)
      const emptySids = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admin/translations/refresh`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${VALID_ADMIN_TOKEN}`,
          },
          body: JSON.stringify({ sids: [] }),
        }),
        env,
        makeExecCtx(),
      );
      expect(emptySids.status).toBe(400);
      expect(listSids).not.toHaveBeenCalled();

      // Deliberately empty body -> allowed (200)
      const okEmpty = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admin/translations/refresh`, {
          method: "POST",
          headers: { Authorization: `Bearer ${VALID_ADMIN_TOKEN}` },
        }),
        env,
        makeExecCtx(),
      );
      expect(okEmpty.status).toBe(200);
      expect(listSids).toHaveBeenCalledTimes(1);
    });
  });

  // ---- 8. M-19 + M-26 + M-54: Directory cache/rate-limit, strict sid, negative translation cache ----
  describe("M-19 + M-26 + M-54: Directory keys/LRU/TTL, strict sid canonicalization, negative translation cache", () => {
    it("drops q/cursor from edge cache keys, uses isolate LRU + per-IP rate limit, and sets 15s directory TTL", async () => {
      const matchSpy = vi.fn().mockResolvedValue(null);
      const putSpy = vi.fn().mockResolvedValue(undefined);
      const deleteSpy = vi.fn().mockResolvedValue(true);
      vi.stubGlobal("caches", { default: { match: matchSpy, put: putSpy, delete: deleteSpy } });

      const listRegisteredConversations = vi.fn().mockResolvedValue({
        conversations: [],
        total: 0,
        nextCursor: null,
      });
      const bootstrapKnownConversations = vi.fn().mockResolvedValue(undefined);
      const env = {
        CONVERSATION: {
          getByName: vi.fn().mockReturnValue({
            listRegisteredConversations,
            bootstrapKnownConversations,
          }),
        },
        DIRECTORY_SEARCH_RATE_LIMIT: "2",
      } as any;

      // Canonical default browse view IS edge-cached with 15s TTL
      const defRes = await worker.fetch(
        new Request("https://polis.tw/api/conversations?status=open"),
        env,
        makeExecCtx(),
      );
      expect(defRes.status).toBe(200);
      expect(defRes.headers.get("Cache-Control")).toBe("public, max-age=15, s-maxage=15");
      expect(matchSpy).toHaveBeenCalledTimes(1);
      expect(putSpy).toHaveBeenCalledTimes(1);

      // Query with ?q= is NOT edge-cached, hits isolate LRU on repeat, and rate-limits distinct queries
      matchSpy.mockClear();
      putSpy.mockClear();
      listRegisteredConversations.mockClear();

      const q1 = await worker.fetch(
        new Request("https://polis.tw/api/conversations?q=alpha", {
          headers: { "CF-Connecting-IP": "198.51.100.3" },
        }),
        env,
        makeExecCtx(),
      );
      expect(q1.status).toBe(200);
      expect(matchSpy).not.toHaveBeenCalled();
      expect(putSpy).not.toHaveBeenCalled();
      expect(listRegisteredConversations).toHaveBeenCalledTimes(1);

      // Repeat ?q=alpha served from isolate LRU without hitting registry DO again
      const q1Repeat = await worker.fetch(
        new Request("https://polis.tw/api/conversations?q=alpha", {
          headers: { "CF-Connecting-IP": "198.51.100.3" },
        }),
        env,
        makeExecCtx(),
      );
      expect(q1Repeat.status).toBe(200);
      expect(listRegisteredConversations).toHaveBeenCalledTimes(1);

      // Second unique query succeeds, third unique query trips per-IP rate limit (429)
      const q2 = await worker.fetch(
        new Request("https://polis.tw/api/conversations?q=beta", {
          headers: { "CF-Connecting-IP": "198.51.100.3" },
        }),
        env,
        makeExecCtx(),
      );
      expect(q2.status).toBe(200);
      const q3 = await worker.fetch(
        new Request("https://polis.tw/api/conversations?q=gamma", {
          headers: { "CF-Connecting-IP": "198.51.100.3" },
        }),
        env,
        makeExecCtx(),
      );
      expect(q3.status).toBe(429);
    });

    it("rejects non-canonical sid variants on /translate (03, 3.0, +3) and negatively caches failed translation misses (M-26)", async () => {
      const matchSpy = vi.fn().mockResolvedValue(null);
      const putSpy = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("caches", { default: { match: matchSpy, put: putSpy } });

      const translateStatement = vi.fn().mockResolvedValue({
        ok: true,
        fallback: true,
        result: { sid: 3, lang: "ja", text: "Orig", originalText: "Orig", originalLang: "en", translated: false, cached: false },
      });
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue({ translateStatement }) } } as any;

      for (const badSid of ["03", "3.0", "+3", "0", "-1", "1e2"]) {
        const res = await worker.fetch(
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/translate?sid=${encodeURIComponent(badSid)}&lang=ja`),
          env,
          makeExecCtx(),
        );
        expect(res.status).toBe(400);
      }
      expect(matchSpy).not.toHaveBeenCalled();
      expect(translateStatement).not.toHaveBeenCalled();

      // First valid miss hits DO once; second hit within 30s served from isolate negative cache (0 extra DO calls)
      const r1 = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/translate?sid=3&lang=ja`),
        env,
        makeExecCtx(),
      );
      expect(r1.status).toBe(200);
      expect(translateStatement).toHaveBeenCalledTimes(1);

      const r2 = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/translate?sid=3&lang=ja`),
        env,
        makeExecCtx(),
      );
      expect(r2.status).toBe(200);
      expect(translateStatement).toHaveBeenCalledTimes(1);
    });

    it("L02-F4 regression: anonymous translate routes share a per-IP rate limit before the DO call", async () => {
      const matchSpy = vi.fn().mockResolvedValue(null);
      const putSpy = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("caches", { default: { match: matchSpy, put: putSpy } });

      const translateStatement = vi.fn().mockResolvedValue({
        ok: true,
        fallback: false,
        result: { sid: 1, lang: "ja", text: "X", originalText: "Orig", originalLang: "en", translated: true, cached: true },
      });
      const translateMeta = vi.fn().mockResolvedValue({
        ok: true,
        fallback: false,
        result: { lang: "ja", translated: true, cached: true },
      });
      const translateSynthesis = vi.fn().mockResolvedValue({
        ok: true,
        fallback: false,
        result: { status: "ready", generatedAt: 55555, translated: true, cached: true },
      });
      const stub = { translateStatement, translateMeta, translateSynthesis };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;
      const ip = "198.51.100.120";
      const translateReq = (fromIp: string) =>
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/translate?sid=1&lang=ja`, {
          headers: { "CF-Connecting-IP": fromIp },
        });

      for (let i = 0; i < 120; i++) {
        const res = await worker.fetch(translateReq(ip), env, makeExecCtx());
        expect(res.status).toBe(200);
      }
      expect(translateStatement).toHaveBeenCalledTimes(120);

      // 121st request from the same IP is throttled before the DO call
      const limitedRes = await worker.fetch(translateReq(ip), env, makeExecCtx());
      expect(limitedRes.status).toBe(429);
      expect(((await limitedRes.json()) as any).code).toBe("rate_limited");
      expect(translateStatement).toHaveBeenCalledTimes(120);

      // The same bucket covers the other anonymous translate routes
      const metaRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/meta/translate?lang=ja`, {
          headers: { "CF-Connecting-IP": ip },
        }),
        env,
        makeExecCtx(),
      );
      expect(metaRes.status).toBe(429);
      expect(translateMeta).not.toHaveBeenCalled();

      const synthRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/synthesis/translate?lang=ja`, {
          headers: { "CF-Connecting-IP": ip },
        }),
        env,
        makeExecCtx(),
      );
      expect(synthRes.status).toBe(429);
      expect(translateSynthesis).not.toHaveBeenCalled();

      // A different IP still gets through
      const otherIpRes = await worker.fetch(translateReq("198.51.100.121"), env, makeExecCtx());
      expect(otherIpRes.status).toBe(200);
      expect(translateStatement).toHaveBeenCalledTimes(121);
    });
  });

  // ---- 9. M-20: X-Participant-Id header & M-21: Remove ?token= ----
  describe("M-20 & M-21: X-Participant-Id header support and ?token= query removal", () => {
    it("accepts X-Participant-Id on GET /next and GET /results and excludes it from edge cache", async () => {
      const matchSpy = vi.fn().mockResolvedValue(null);
      const putSpy = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("caches", { default: { match: matchSpy, put: putSpy } });

      const stub = {
        nextStatement: vi.fn().mockResolvedValue({ statement: { sid: 1, text: "A" }, progress: { voted: 0, total: 1 } }),
        getResults: vi.fn().mockResolvedValue({ result: {}, you: { x: 1, y: 0, group: 0 } }),
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;

      const nextRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/next`, {
          headers: { "X-Participant-Id": VALID_PID },
        }),
        env,
        makeExecCtx(),
      );
      expect(nextRes.status).toBe(200);
      expect(stub.nextStatement).toHaveBeenCalledWith(VALID_PID, expect.any(Number));

      // Header takes precedence over ?pid=
      const resultsRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/results?pid=${OTHER_PID}`, {
          headers: { "X-Participant-Id": VALID_PID },
        }),
        env,
        makeExecCtx(),
      );
      expect(resultsRes.status).toBe(200);
      expect(resultsRes.headers.get("Cache-Control")).toContain("no-store");
      // X03-F2: a pid alone (no admission token) must not personalize /results.
      expect(stub.getResults).toHaveBeenCalledWith(null, expect.any(Number));
      expect(matchSpy).not.toHaveBeenCalled();
      expect(putSpy).not.toHaveBeenCalled();
    });

    it("X03-F2 regression: GET /results with pid but no valid admission token returns anonymous you:null", async () => {
      const hotMeta = makeBaseHotMeta();
      const getResults = vi.fn().mockImplementation(async (pid: string | null) => ({
        result: { ok: true },
        you: pid ? { x: 1, y: 0, group: 0 } : null,
      }));
      const stub = {
        getHotMetadata: vi.fn().mockResolvedValue(hotMeta),
        getResults,
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;

      const expSec = Math.floor(Date.now() / 1000) + 3600;
      const validToken = await _internal.signAdmissionToken(
        VALID_CID,
        VALID_PID,
        expSec,
        hotMeta.admissionSecret,
        "",
      );
      const forgedToken = await _internal.signAdmissionToken(
        VALID_CID,
        VALID_PID,
        expSec,
        "wrong-secret",
        "",
      );

      // No token: anonymous aggregate even though a pid was supplied
      const anonRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/results?pid=${VALID_PID}`),
        env,
        makeExecCtx(),
      );
      expect(anonRes.status).toBe(200);
      expect(anonRes.headers.get("Cache-Control")).toContain("no-store");
      expect(((await anonRes.json()) as any).you).toBeNull();
      expect(getResults).toHaveBeenCalledWith(null, expect.any(Number));
      getResults.mockClear();

      // Forged token: still anonymous
      const forgedRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/results`, {
          headers: {
            "X-Participant-Id": VALID_PID,
            "X-Polis-Admission": forgedToken,
          },
        }),
        env,
        makeExecCtx(),
      );
      expect(forgedRes.status).toBe(200);
      expect(((await forgedRes.json()) as any).you).toBeNull();
      expect(getResults).toHaveBeenCalledWith(null, expect.any(Number));
      getResults.mockClear();

      // Valid token for this pid: personal point is returned
      const okRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/results?pid=${VALID_PID}`, {
          headers: { "X-Polis-Admission": validToken },
        }),
        env,
        makeExecCtx(),
      );
      expect(okRes.status).toBe(200);
      expect(((await okRes.json()) as any).you).toEqual({ x: 1, y: 0, group: 0 });
      expect(getResults).toHaveBeenCalledWith(VALID_PID, expect.any(Number));
    });

    it("X02-F7 regression: GET /results with pid is rate limited per IP before getResults; anonymous stays unlimited", async () => {
      const getResults = vi.fn().mockImplementation(async (pid: string | null) => ({
        result: { ok: true },
        you: pid ? { x: 1, y: 0, group: 0 } : null,
      }));
      const stub = {
        getHotMetadata: vi.fn().mockResolvedValue(makeBaseHotMeta()),
        getResults,
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;
      const ip = "198.51.100.60";
      const pidReq = () =>
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/results?pid=${VALID_PID}`, {
          headers: { "CF-Connecting-IP": ip },
        });

      for (let i = 0; i < 60; i++) {
        const res = await worker.fetch(pidReq(), env, makeExecCtx());
        expect(res.status).toBe(200);
      }
      expect(getResults).toHaveBeenCalledTimes(60);

      // 61st personalized request from the same IP is throttled before the DO call
      const limitedRes = await worker.fetch(pidReq(), env, makeExecCtx());
      expect(limitedRes.status).toBe(429);
      expect(((await limitedRes.json()) as any).code).toBe("rate_limited");
      expect(getResults).toHaveBeenCalledTimes(60);

      // The X-Participant-Id header form shares the same exhausted bucket
      const headerRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/results`, {
          headers: { "CF-Connecting-IP": ip, "X-Participant-Id": VALID_PID },
        }),
        env,
        makeExecCtx(),
      );
      expect(headerRes.status).toBe(429);
      expect(getResults).toHaveBeenCalledTimes(60);

      // Anonymous /results without a pid stays unlimited
      const anonRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/results`, {
          headers: { "CF-Connecting-IP": ip },
        }),
        env,
        makeExecCtx(),
      );
      expect(anonRes.status).toBe(200);
      expect(getResults).toHaveBeenCalledTimes(61);
    });

    it("rejects ?token= query parameter fallback on admin and export routes (M-21)", async () => {
      const adminOverview = vi.fn().mockResolvedValue({ settings: {}, statements: [], stats: {} });
      const exportCommentsCsv = vi.fn().mockImplementation((token: string | null) =>
        token === VALID_ADMIN_TOKEN ? "comment-id\n" : null,
      );
      const stub = {
        adminOverview,
        exportCommentsCsv,
        publicInfo: vi.fn().mockResolvedValue({ id: VALID_CID }),
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;

      // Query ?token= must be ignored -> 401 on /admin
      const qAdmin = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admin?token=${VALID_ADMIN_TOKEN}`),
        env,
        makeExecCtx(),
      );
      expect(qAdmin.status).toBe(401);
      expect(adminOverview).not.toHaveBeenCalled();

      // Query ?token= must be ignored -> 403 on private CSV export
      const qCsv = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/export/comments.csv?token=${VALID_ADMIN_TOKEN}`),
        env,
        makeExecCtx(),
      );
      expect(qCsv.status).toBe(403);
      expect(exportCommentsCsv).toHaveBeenCalledWith(null);

      // Authorization: Bearer works -> 200
      const hCsv = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/export/comments.csv`, {
          headers: { Authorization: `Bearer ${VALID_ADMIN_TOKEN}` },
        }),
        env,
        makeExecCtx(),
      );
      expect(hCsv.status).toBe(200);
      expect(hCsv.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(hCsv.headers.get("Referrer-Policy")).toBe("no-referrer");
    });
  });

  // ---- 10. M-23: Short HOT_META_TTL_MS & cache clear even on error ----
  describe("M-23: Short 1500ms hotMetaCache TTL and forced clear on close/settings error", () => {
    it("expires hotMetaCache after 1500ms and clears cache even if updateSettings throws", async () => {
      const baseTime = 1_000_000;
      const meta = { ...makeBaseHotMeta(), approvedSids: new Set([1]) };
      setHotMetaCacheEntry(VALID_CID, meta, baseTime);
      expect(getHotMetaCacheEntry(VALID_CID, baseTime + 1499)).toBeDefined();
      expect(getHotMetaCacheEntry(VALID_CID, baseTime + 1500)).toBeUndefined();

      setHotMetaCacheEntry(VALID_CID, meta, Date.now());
      const stub = {
        updateSettings: vi.fn().mockRejectedValue(new Error("registry sync failure")),
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;

      const res = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admin/settings`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${VALID_ADMIN_TOKEN}`,
          },
          body: JSON.stringify({ status: "closed" }),
        }),
        env,
        makeExecCtx(),
      );
      expect(res.status).toBe(500);
      expect(getHotMetaCacheEntry(VALID_CID, Date.now())).toBeUndefined();
    });
  });

  // ---- 11. M-25: Content-Type + Origin / Sec-Fetch-Site ----
  describe("M-25: Content-Type: application/json and Origin / Sec-Fetch-Site checks", () => {
    it("blocks text/plain POSTs with 415, foreign Origin/cross-site with 403, and restricts Delib origin to participant routes", async () => {
      const stub = {
        getHotMetadata: vi.fn().mockResolvedValue(makeBaseHotMeta()),
        updateSettings: vi.fn().mockResolvedValue({ ok: true, settings: {} }),
        precheckStatementSubmission: vi.fn().mockResolvedValue({ ok: true, aiModeration: "off", topic: "T", description: "", originalLang: "en", approvedTexts: [] }),
        submitStatement: vi.fn().mockResolvedValue({ ok: true, status: "pending", sid: 2 }),
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;

      // text/plain -> 415
      const textPlain = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/statements`, {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: JSON.stringify({ pid: VALID_PID, text: "Hello" }),
        }),
        env,
        makeExecCtx(),
      );
      expect(textPlain.status).toBe(415);

      // Foreign Origin -> 403
      const foreignOrigin = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/statements`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
          body: JSON.stringify({ pid: VALID_PID, text: "Hello" }),
        }),
        env,
        makeExecCtx(),
      );
      expect(foreignOrigin.status).toBe(403);

      // Sec-Fetch-Site: cross-site without allowed Origin -> 403
      const crossSite = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/statements`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "cross-site" },
          body: JSON.stringify({ pid: VALID_PID, text: "Hello" }),
        }),
        env,
        makeExecCtx(),
      );
      expect(crossSite.status).toBe(403);

      // Delib Origin allowed on participant /statements (with a valid admission token)
      const delibToken = await _internal.signAdmissionToken(
        VALID_CID,
        VALID_PID,
        Math.floor(Date.now() / 1000) + 3600,
        makeBaseHotMeta().admissionSecret,
        "",
      );
      const delibStmt = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/statements`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "https://delib.mashbean.net",
            "Sec-Fetch-Site": "cross-site",
            "X-Polis-Admission": delibToken,
          },
          body: JSON.stringify({ pid: VALID_PID, text: "From Delib" }),
        }),
        env,
        makeExecCtx(),
      );
      expect(delibStmt.status).toBe(200);

      // Delib Origin BLOCKED on /admin/settings -> 403
      const delibAdmin = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admin/settings`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${VALID_ADMIN_TOKEN}`,
            Origin: "https://delib.mashbean.net",
          },
          body: JSON.stringify({ status: "closed" }),
        }),
        env,
        makeExecCtx(),
      );
      expect(delibAdmin.status).toBe(403);
    });

    it("allows POST /admit, /votes, and /statements from mobile in-app browsers with external newsletter Referer when Origin is same-origin", async () => {
      const expSec = Math.floor(Date.now() / 1000) + 3600;
      const admissionToken = await _internal.signAdmissionToken(
        VALID_CID,
        VALID_PID,
        expSec,
        "conv-secret-1",
        "",
      );
      const stub = {
        getHotMetadata: vi.fn().mockResolvedValue(makeBaseHotMeta({ admissionSecret: "conv-secret-1" })),
        issueAdmissionToken: vi.fn().mockResolvedValue({
          ok: true,
          pid: VALID_PID,
          admissionToken,
          expiresAt: expSec * 1000,
        }),
        castVote: vi.fn().mockResolvedValue({ ok: true }),
        precheckStatementSubmission: vi.fn().mockResolvedValue({
          ok: true,
          aiModeration: "off",
          topic: "T",
          description: "",
          originalLang: "en",
          approvedTexts: [],
        }),
        submitStatement: vi.fn().mockResolvedValue({ ok: true, status: "pending", sid: 2 }),
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;

      for (const referer of [
        "https://example.substack.com/p/webinar-invite",
        "https://mail.google.com/",
        "https://l.instagram.com/",
      ]) {
        const commonHeaders = {
          "Content-Type": "application/json",
          Origin: "https://polis.tw",
          "Sec-Fetch-Site": "same-origin",
          Referer: referer,
        };

        const admitRes = await worker.fetch(
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/admit`, {
            method: "POST",
            headers: commonHeaders,
            body: JSON.stringify({ pid: VALID_PID }),
          }),
          env,
          makeExecCtx(),
        );
        expect(admitRes.status).toBe(200);

        const voteRes = await worker.fetch(
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/votes`, {
            method: "POST",
            headers: { ...commonHeaders, "X-Polis-Admission": admissionToken },
            body: JSON.stringify({ pid: VALID_PID, sid: 1, value: 1, skipNext: true }),
          }),
          env,
          makeExecCtx(),
        );
        expect(voteRes.status).toBe(200);

        const stmtRes = await worker.fetch(
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/statements`, {
            method: "POST",
            headers: { ...commonHeaders, "X-Polis-Admission": admissionToken },
            body: JSON.stringify({ pid: VALID_PID, text: "From newsletter in-app browser" }),
          }),
          env,
          makeExecCtx(),
        );
        expect(stmtRes.status).toBe(200);
      }
    });
  });

  // ---- 12. M-29: GET /next isolate statement cache & rate limit ----
  describe("M-29: GET /next isolate statement cache and per-IP rate limit", () => {
    it("caches approved statements in isolate for 2s and enforces per-IP rate limit", async () => {
      const publicStatements = vi.fn().mockResolvedValue({
        statements: [
          { sid: 1, text: "S1", originalText: "S1", originalLang: "en", translated: false, voteCount: 1 },
          { sid: 2, text: "S2", originalText: "S2", originalLang: "en", translated: false, voteCount: 0 },
        ],
      });
      const stub = {
        getHotMetadata: vi.fn().mockResolvedValue(makeBaseHotMeta()),
        publicStatements,
      };
      const getParticipantVotes = vi.fn().mockResolvedValue([{ sid: 1, value: 1 }]);
      const env = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) },
        VOTE_SHARD: { getByName: vi.fn().mockReturnValue({ getParticipantVotes }) },
        NEXT_RATE_LIMIT_PER_IP: "2",
      } as any;

      const req = () =>
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/next`, {
          headers: { "X-Participant-Id": VALID_PID, "CF-Connecting-IP": "203.0.113.88" },
        });

      const r1 = await worker.fetch(req(), env, makeExecCtx());
      expect(r1.status).toBe(200);
      expect(await r1.json()).toEqual({
        statement: { sid: 2, text: "S2" },
        progress: { voted: 1, total: 2 },
      });

      const r2 = await worker.fetch(req(), env, makeExecCtx());
      expect(r2.status).toBe(200);
      // Only 1 coordinator publicStatements call served both /next requests
      expect(publicStatements).toHaveBeenCalledTimes(1);

      // 3rd request hits isolate rate limit -> 429
      const r3 = await worker.fetch(req(), env, makeExecCtx());
      expect(r3.status).toBe(429);
    });
  });

  describe("public report CORS allowlist (audreyt.org and humanity-sets-the-pace.ai)", () => {
    it("allows anonymous deck reads without opening personalized, write, or other-origin responses", () => {
      const allowedOrigins = ["https://audreyt.org", "https://humanity-sets-the-pace.ai"];
      for (const origin of allowedOrigins) {
        for (const suffix of ["", "/results", "/statements-public?lang=en", "/synthesis?lang=en", "/synthesis/translate?lang=en&rev=123"]) {
          const request = new Request(`https://polis.tw/api/conversations/${VALID_CID}${suffix}`, {
            headers: { Origin: origin },
          });
          const response = _internal.withPublicReadCors(request, new Response("{}"));
          expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
          expect(response.headers.get("Access-Control-Allow-Methods")).toBe("GET");
          expect(response.headers.get("Vary")).toContain("Origin");
        }

        const existingVary = _internal.withPublicReadCors(
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/results`, { headers: { Origin: origin } }),
          new Response("{}", { headers: { Vary: "Accept-Encoding, origin" } }),
        );
        expect(existingVary.headers.get("Vary")?.toLowerCase().split(",").map(token => token.trim())).toEqual(["accept-encoding", "origin"]);
      }

      const deniedRequests = [
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/results`, {
          headers: { Origin: "https://evil.example" },
        }),
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/results`, {
          headers: { Origin: "https://humanity-sets-the-pace.ai/" },
        }),
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/results`, {
          headers: { Origin: "http://humanity-sets-the-pace.ai" },
        }),
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/results`, {
          headers: { Origin: "https://humanity-sets-the-pace.ai.evil.example" },
        }),
        ...allowedOrigins.flatMap((origin) => [
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/results?pid=${VALID_PID}`, {
            headers: { Origin: origin },
          }),
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/results`, {
            headers: { Origin: origin, Authorization: "Bearer private" },
          }),
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/results`, {
            headers: { Origin: origin, "X-Participant-Id": VALID_PID },
          }),
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/results`, {
            headers: { Origin: origin, Cookie: "session=private" },
          }),
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/results`, {
            method: "POST",
            headers: { Origin: origin },
          }),
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/results`, {
            method: "OPTIONS",
            headers: { Origin: origin },
          }),
          new Request("https://polis.tw/api/conversations/not-valid/results", {
            headers: { Origin: origin },
          }),
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/results/extra`, {
            headers: { Origin: origin },
          }),
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/votes`, {
            headers: { Origin: origin },
          }),
        ]),
      ];
      for (const request of deniedRequests) {
        const response = _internal.withPublicReadCors(request, new Response("{}"));
        expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
      }
    });
  });

  // ---- 13. M-41 + M-49: Per-route CSP framing, Turnstile CSP, localized /c/* & /r/* cache keys ----
  describe("M-41 + M-49: Per-route CSP frame-ancestors, X-Frame-Options, Turnstile CSP, and localized page cache keys", () => {
    it("allows Delib framing only on /c/* and /r/* and enforces 'none' + DENY on /a/*, /, /en, /explore, /guide", async () => {
      const env = {
        ASSETS: { fetch: vi.fn().mockImplementation(async () => new Response("<html></html>", { status: 200 })) },
        CONVERSATION: { getByName: vi.fn().mockReturnValue({ publicInfo: vi.fn().mockResolvedValue(null) }) },
        TURNSTILE_SITE_KEY: "0x4AAAAAAA_key",
      } as any;

      // /c/* -> Delib framing + Turnstile script/frame allowed when TURNSTILE_SITE_KEY set
      const cRes = await worker.fetch(new Request(`https://polis.tw/c/${VALID_CID}`), env, makeExecCtx());
      expect(cRes.headers.get("Content-Security-Policy")).toContain("frame-ancestors https://delib.mashbean.net");
      expect(cRes.headers.get("Content-Security-Policy")).toContain("script-src 'self' https://challenges.cloudflare.com");
      expect(cRes.headers.get("Content-Security-Policy")).toContain("frame-src https://challenges.cloudflare.com");
      expect(cRes.headers.get("X-Frame-Options")).toBeNull();

      // /r/* -> Delib framing, NO Turnstile script
      const rRes = await worker.fetch(new Request(`https://polis.tw/r/${VALID_CID}`), env, makeExecCtx());
      expect(rRes.headers.get("Content-Security-Policy")).toContain("frame-ancestors https://delib.mashbean.net");
      expect(rRes.headers.get("Content-Security-Policy")).not.toContain("challenges.cloudflare.com");
      expect(rRes.headers.get("X-Frame-Options")).toBeNull();

      // /a/*, /, /en, /explore, /guide, /en/guide -> frame-ancestors 'none' + X-Frame-Options: DENY
      for (const path of [`/a/${VALID_CID}`, "/", "/en", "/explore", "/guide", "/en/guide"]) {
        const res = await worker.fetch(new Request(`https://polis.tw${path}`), env, makeExecCtx());
        expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
        expect(res.headers.get("Content-Security-Policy")).not.toContain("delib.mashbean.net");
        expect(res.headers.get("Content-Security-Policy")).not.toContain("challenges.cloudflare.com");
        expect(res.headers.get("X-Frame-Options")).toBe("DENY");
      }
    });

    it("includes canonicalized lang in /c/* and /r/* edge cache keys (M-49)", () => {
      expect(_internal.publicCacheKeyUrl(new URL(`https://polis.tw/c/${VALID_CID}?lang=zh&utm=1`))).toBe(
        `https://polis.tw/c/${VALID_CID}?lang=zh-TW`,
      );
      expect(_internal.publicCacheKeyUrl(new URL(`https://polis.tw/r/${VALID_CID}?lang=en`))).toBe(
        `https://polis.tw/r/${VALID_CID}?lang=en`,
      );
      expect(_internal.publicCacheKeyUrl(new URL(`https://polis.tw/c/${VALID_CID}?utm=1`))).toBe(
        `https://polis.tw/c/${VALID_CID}`,
      );
    });
  });

  // ---- 14. M-47 + M-48 + M-51 + M-53 ----
  describe("M-47 + M-48 + M-51 + M-53: Async try/catch 503, API security headers, pre-auth admin validation, 405 Allow", () => {
    it("catches async DO quota rejections inside handleRequest and returns bilingual 503 (M-47)", async () => {
      const stub = {
        publicInfo: vi.fn().mockRejectedValue(new Error("Exceeded allowed rows on free tier")),
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;

      const res = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}`),
        env,
        makeExecCtx(),
      );
      expect(res.status).toBe(503);
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
      const body = (await res.json()) as { error: string };
      expect(body.error).toContain("00:00 UTC");
    });

    it("validates admin token format and payload shape before DO RPC (M-51)", async () => {
      const updateSettings = vi.fn();
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue({ updateSettings }) } } as any;

      // Short / malformed bearer token -> 401 without DO RPC
      const badTok = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admin/settings`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer short" },
          body: JSON.stringify({ status: "closed" }),
        }),
        env,
        makeExecCtx(),
      );
      expect(badTok.status).toBe(401);
      expect(updateSettings).not.toHaveBeenCalled();

      // Invalid settings payload shape -> 400 without DO RPC
      const badShape = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admin/settings`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${VALID_ADMIN_TOKEN}` },
          body: JSON.stringify({ status: "deleted-invalid" }),
        }),
        env,
        makeExecCtx(),
      );
      expect(badShape.status).toBe(400);
      expect(updateSettings).not.toHaveBeenCalled();
    });

    it("enforces HTTP methods and emits Allow header on all 405 responses (M-53)", async () => {
      const env = { CONVERSATION: { getByName: vi.fn() } } as any;

      // /api/health: GET & HEAD 200, OPTIONS & POST -> 405 Allow: GET, HEAD
      expect((await worker.fetch(new Request("https://polis.tw/api/health", { method: "HEAD" }), env, makeExecCtx())).status).toBe(200);
      const optHealth = await worker.fetch(new Request("https://polis.tw/api/health", { method: "OPTIONS" }), env, makeExecCtx());
      expect(optHealth.status).toBe(405);
      expect(optHealth.headers.get("Allow")).toBe("GET, HEAD");
      expect(optHealth.headers.get("X-Content-Type-Options")).toBe("nosniff");

      // /api/conversations DELETE -> 405 Allow: GET, POST
      const delConv = await worker.fetch(new Request("https://polis.tw/api/conversations", { method: "DELETE" }), env, makeExecCtx());
      expect(delConv.status).toBe(405);
      expect(delConv.headers.get("Allow")).toBe("GET, POST");

      // Matched conversation routes with wrong method -> 405 + Allow
      const getVotes = await worker.fetch(new Request(`https://polis.tw/api/conversations/${VALID_CID}/votes`, { method: "GET" }), env, makeExecCtx());
      expect(getVotes.status).toBe(405);
      expect(getVotes.headers.get("Allow")).toBe("POST");

      const postResults = await worker.fetch(new Request(`https://polis.tw/api/conversations/${VALID_CID}/results`, { method: "POST" }), env, makeExecCtx());
      expect(postResults.status).toBe(405);
      expect(postResults.headers.get("Allow")).toBe("GET");

      // Page route with POST -> 405 Allow: GET, HEAD
      const postPage = await worker.fetch(new Request("https://polis.tw/", { method: "POST" }), env, makeExecCtx());
      expect(postPage.status).toBe(405);
      expect(postPage.headers.get("Allow")).toBe("GET, HEAD");
    });
  });

  // ---- 15. M-55: sanitizeStatementInput ----
  describe("M-55: sanitizeStatementInput strips zero-width/bidi/BOM and eliminates lone UTF-16 surrogates", () => {
    it("strips U+200B-U+200F, U+202A-U+202E, U+2060-U+206F, U+FEFF and produces well-formed UTF-16", () => {
      const dirty = "\uFEFFHello\u200B \u200Eworld\u200F \u202Eoverride\u2066iso\u2069\u2060!";
      expect(sanitizeStatementInput(dirty)).toBe("Hello world overrideiso!");

      const loneSurrogate = "Alpha\uD800Beta\uDC00Gamma";
      const cleaned = sanitizeStatementInput(loneSurrogate);
      expect(() => encodeURIComponent(cleaned)).not.toThrow();
      expect(cleaned).not.toMatch(/[\uD800-\uDFFF]/);
    });
  });

  // ---- 16. M-62: Queue consumer strict schema validation ----
  describe("M-62: Queue consumer strictly validates discriminated message envelopes", () => {
    it("acks and drops malformed messages without instantiating any DO", async () => {
      const getByName = vi.fn();
      const env = { CONVERSATION: { getByName }, CANONICAL_HOST: "polis.tw" } as any;
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const badMessages = [
        null,
        "not-an-object",
        { kind: "sensemaking", conversationId: "INVALID!", sourceRevision: 1, jobId: "j1" },
        { kind: "unknown_kind", conversationId: VALID_CID },
        { kind: "sensemaking", conversationId: VALID_CID, sourceRevision: -1, jobId: "j1" },
        { kind: "sensemaking", conversationId: VALID_CID, sourceRevision: 1, jobId: "" },
        { kind: "translate_statement", conversationId: VALID_CID, sid: 0, origin: "https://polis.tw" },
        { kind: "translate_statement", conversationId: VALID_CID, sid: 1, origin: "javascript:alert(1)" },
        { kind: "translate_statement", conversationId: VALID_CID, sid: 1, origin: "https://evil.workers.dev" },
        { kind: "translate_statement", conversationId: VALID_CID, sid: 1, origin: "https://polis.tw", force: "yes" },
        { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: 0, lang: "es" },
        { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: -5, lang: "es" },
        { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: 1.5, lang: "es" },
        { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: "1700000000000", lang: "es" },
        { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: 1700000000000, lang: "" },
        { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: 1700000000000, lang: "xx-bad" },
        { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: 1700000000000, lang: "EN_us" },
        { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: 1700000000000, lang: "es", origin: "https://evil.workers.dev" },
        { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: 1700000000000, lang: "es", origin: "javascript:alert(1)" },
      ];

      const wrapped = badMessages.map((body) => ({
        body,
        ack: vi.fn(),
        retry: vi.fn(),
      }));

      await worker.queue({ messages: wrapped } as any, env, makeExecCtx());

      expect(getByName).not.toHaveBeenCalled();
      for (const m of wrapped) {
        expect(m.ack).toHaveBeenCalledTimes(1);
        expect(m.retry).not.toHaveBeenCalled();
      }
      expect(warnSpy).toHaveBeenCalled();
    });

    it("executes valid translate_synthesis messages, purges edge cache on translated=true, and acks cleanly on fallback/error", async () => {
      const deleteSpy = vi.fn().mockResolvedValue(true);
      vi.stubGlobal("caches", { default: { delete: deleteSpy, match: vi.fn(), put: vi.fn() } });
      const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const rev = 1700001234567;
      const translateSynthesis = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          result: {
            status: "ready",
            generatedAt: rev,
            translated: true,
            translatedLang: "es",
            translationSource: "ai-ember",
            cached: false,
          },
        })
        .mockResolvedValueOnce({
          ok: true,
          fallback: true,
          result: {
            status: "ready",
            generatedAt: rev,
            translated: false,
            cached: false,
          },
        })
        .mockResolvedValueOnce({
          ok: false,
          error: "synthesis revision mismatch",
          status: 409,
        })
        .mockRejectedValueOnce(new Error("AI Gateway timeout"));

      const env = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue({ translateSynthesis }) },
        CANONICAL_HOST: "polis.tw",
      } as any;

      const messages = [
        { body: { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: rev, lang: "es" }, ack: vi.fn(), retry: vi.fn() },
        { body: { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: rev, lang: "de" }, ack: vi.fn(), retry: vi.fn() },
        { body: { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: rev, lang: "fr" }, ack: vi.fn(), retry: vi.fn() },
        { body: { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: rev, lang: "ja" }, ack: vi.fn(), retry: vi.fn() },
      ];

      await worker.queue({ messages } as any, env, makeExecCtx());

      expect(translateSynthesis).toHaveBeenCalledTimes(4);
      expect(translateSynthesis).toHaveBeenNthCalledWith(1, "es", expect.any(Number), rev);
      expect(translateSynthesis).toHaveBeenNthCalledWith(2, "de", expect.any(Number), rev);
      expect(translateSynthesis).toHaveBeenNthCalledWith(3, "fr", expect.any(Number), rev);
      expect(translateSynthesis).toHaveBeenNthCalledWith(4, "ja", expect.any(Number), rev);

      // Only the translated=true message purges edge cache keys
      const deletedUrls = deleteSpy.mock.calls.map(([req]) => (req as Request).url);
      expect(deletedUrls).toEqual([
        `https://polis.tw/api/conversations/${VALID_CID}/synthesis/translate?lang=es&rev=${rev}`,
        `https://polis.tw/api/conversations/${VALID_CID}/synthesis/translate?lang=es`,
      ]);

      // All 4 ack cleanly; none retry on provider/budget/revision errors
      for (const m of messages) {
        expect(m.ack).toHaveBeenCalledTimes(1);
        expect(m.retry).not.toHaveBeenCalled();
      }
      expect(infoSpy).toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();
    });

    it("runs sensemaking before translate_synthesis and processes translate_synthesis messages concurrently", async () => {
      const deleteSpy = vi.fn().mockResolvedValue(true);
      vi.stubGlobal("caches", { default: { delete: deleteSpy, match: vi.fn(), put: vi.fn() } });
      vi.spyOn(console, "info").mockImplementation(() => {});
      vi.spyOn(console, "warn").mockImplementation(() => {});

      const rev = 1700009999999;
      const timeline: string[] = [];
      let sensemakingFinished = false;
      let inFlight = 0;
      let maxInFlight = 0;
      const resolvers: Array<() => void> = [];

      const processSensemakingJob = vi.fn(async () => {
        timeline.push("sensemaking:start");
        await Promise.resolve();
        sensemakingFinished = true;
        timeline.push("sensemaking:end");
        return { ok: true as const };
      });

      const translateSynthesis = vi.fn(async (lang: string) => {
        // Must never begin until sensemaking in the same batch has completed
        expect(sensemakingFinished).toBe(true);
        timeline.push(`translate:start:${lang}`);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);

        // Barrier: only release once all 4 translate_synthesis calls are concurrently in flight.
        // If execution were serial, this would never advance.
        await new Promise<void>((resolve) => {
          resolvers.push(resolve);
          if (resolvers.length === 4) {
            for (const fn of resolvers) fn();
          }
        });

        inFlight -= 1;
        timeline.push(`translate:end:${lang}`);
        if (lang === "de") {
          throw new Error("simulated single-locale timeout");
        }
        return {
          ok: true as const,
          result: {
            status: "ready" as const,
            generatedAt: rev,
            translated: true,
            translatedLang: lang,
            translationSource: "ai-ember",
            cached: false,
          },
        };
      });

      const env = {
        CONVERSATION: {
          getByName: vi.fn().mockReturnValue({
            processSensemakingJob,
            translateSynthesis,
          }),
        },
        CANONICAL_HOST: "polis.tw",
      } as any;

      // Intentionally interleave sensemaking AFTER two translate_synthesis messages
      const messages = [
        { body: { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: rev, lang: "zh-TW" }, ack: vi.fn(), retry: vi.fn() },
        { body: { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: rev, lang: "es" }, ack: vi.fn(), retry: vi.fn() },
        { body: { kind: "sensemaking", conversationId: VALID_CID, sourceRevision: 42, jobId: "job-42" }, ack: vi.fn(), retry: vi.fn() },
        { body: { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: rev, lang: "de" }, ack: vi.fn(), retry: vi.fn() },
        { body: { kind: "translate_synthesis", conversationId: VALID_CID, generatedAt: rev, lang: "ja" }, ack: vi.fn(), retry: vi.fn() },
      ];

      await worker.queue({ messages } as any, env, makeExecCtx());

      expect(processSensemakingJob).toHaveBeenCalledTimes(1);
      expect(translateSynthesis).toHaveBeenCalledTimes(4);
      expect(maxInFlight).toBe(4);
      expect(timeline.slice(0, 2)).toEqual(["sensemaking:start", "sensemaking:end"]);

      // 3 succeeded with translated=true -> 2 cache deletes each = 6 deletes; failed "de" skipped cache purge
      expect(deleteSpy).toHaveBeenCalledTimes(6);

      // All 5 messages ack cleanly even though "de" threw
      for (const m of messages) {
        expect(m.ack).toHaveBeenCalledTimes(1);
        expect(m.retry).not.toHaveBeenCalled();
      }
    });
  });

  // ---- 17. C-F7: Streaming votes.csv revocation & headers ----
  describe("C-F7 + M-48: Streaming votes.csv honors exportPolicyGen revocation and emits nosniff/no-referrer", () => {
    it("aborts public streamed votes.csv if checkExportPolicyGen returns false mid-stream", async () => {
      const checkExportPolicyGen = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      const dumpLocalVotesBatch = vi.fn().mockResolvedValue({
        votes: [{ rowId: 1, pid: VALID_PID, participantSeq: 1, sid: 1, value: 1, updatedAt: 1700000000000 }],
        nextCursor: 1,
      });
      const stub = {
        prepareVotesExport: vi.fn().mockResolvedValue({
          ok: true,
          shardCount: 4,
          activeShardIds: [],
          hasLocalVotes: true,
          isAdmin: false,
          exportPolicyGen: 2,
          coarsenTimestamps: true,
        }),
        checkExportPolicyGen,
        dumpLocalVotesBatch,
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;

      const res = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/export/votes.csv`),
        env,
        makeExecCtx(),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
      await expect(res.text()).rejects.toThrow(/revoked/i);
      expect(checkExportPolicyGen).toHaveBeenCalledTimes(2);
      expect(CANONICAL_LOCALES).toHaveLength(30);
    });

    it("X03-F4: streamed votes.csv excludes votes on non-approved statements for non-admins", async () => {
      const dumpLocalVotesBatch = vi.fn().mockResolvedValue({
        votes: [
          { rowId: 1, pid: VALID_PID, participantSeq: 1, sid: 1, value: 1, updatedAt: 1700000000000 },
          { rowId: 2, pid: VALID_PID, participantSeq: 1, sid: 2, value: -1, updatedAt: 1700000001000 },
        ],
        nextCursor: null,
      });
      const stub = {
        prepareVotesExport: vi.fn().mockResolvedValue({
          ok: true,
          shardCount: 4,
          activeShardIds: [],
          hasLocalVotes: true,
          isAdmin: false,
          exportPolicyGen: 2,
          coarsenTimestamps: true,
          approvedSids: [1],
        }),
        checkExportPolicyGen: vi.fn().mockResolvedValue(true),
        dumpLocalVotesBatch,
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;
      const res = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/export/votes.csv`),
        env,
        makeExecCtx(),
      );
      expect(res.status).toBe(200);
      const sids = (await res.text()).trim().split("\n").slice(1).map((l) => l.split(",")[1]);
      expect(sids).toEqual(["1"]);
      expect(dumpLocalVotesBatch).toHaveBeenCalledWith(
        0,
        expect.any(Number),
        expect.objectContaining({ approvedSids: [1] }),
      );
    });
  });

  describe("X02-F6: GET /export/* per-IP rate limit", () => {
    it("X02-F6 regression: /export/* routes share a per-IP rate limit before any export DO call", async () => {
      const exportCommentsCsv = vi.fn().mockResolvedValue("a,b\n");
      const prepareVotesExport = vi.fn().mockResolvedValue(null);
      const stub = { exportCommentsCsv, prepareVotesExport };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;
      const ip = "198.51.100.12";
      const commentsReq = (fromIp: string) =>
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/export/comments.csv`, {
          headers: { "CF-Connecting-IP": fromIp },
        });

      for (let i = 0; i < 12; i++) {
        const res = await worker.fetch(commentsReq(ip), env, makeExecCtx());
        expect(res.status).toBe(200);
      }
      expect(exportCommentsCsv).toHaveBeenCalledTimes(12);

      // 13th export start from the same IP is throttled before the DO call
      const limitedRes = await worker.fetch(commentsReq(ip), env, makeExecCtx());
      expect(limitedRes.status).toBe(429);
      expect(((await limitedRes.json()) as any).code).toBe("rate_limited");
      expect(exportCommentsCsv).toHaveBeenCalledTimes(12);

      // votes.csv shares the same exhausted bucket and never reaches prepareVotesExport
      const votesRes = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/export/votes.csv`, {
          headers: { "CF-Connecting-IP": ip },
        }),
        env,
        makeExecCtx(),
      );
      expect(votesRes.status).toBe(429);
      expect(prepareVotesExport).not.toHaveBeenCalled();

      // A different IP still gets through
      const otherIpRes = await worker.fetch(commentsReq("198.51.100.13"), env, makeExecCtx());
      expect(otherIpRes.status).toBe(200);
      expect(exportCommentsCsv).toHaveBeenCalledTimes(13);
    });
  });

  // ---- 18. Cross-lane integration regressions (#27): M-12 Retry-After, M-23 stale_close_generation, M-09 synthesisRev ----
  describe("Cross-lane regressions (do-core parity): M-12 Retry-After, M-23 stale_close_generation retry, M-09 forceSynthesisRefresh synthesisRev", () => {
    it("converts epoch-ms retryAfter from DO cooldowns into RFC 9110 delta-seconds Retry-After header (M-12)", async () => {
      const now = Date.now();
      const stub = {
        listSidsForTranslationRefresh: vi
          .fn()
          .mockResolvedValueOnce({
            ok: false,
            error: "translation refresh cooldown active",
            code: "rate_limited",
            status: 429,
            retryAfter: now + 45_000,
          })
          .mockResolvedValueOnce({
            ok: false,
            error: "translation refresh cooldown active",
            code: "rate_limited",
            status: 429,
            retryAfter: 60,
          }),
        forceSynthesisRefresh: vi.fn().mockResolvedValue({
          ok: false,
          error: "synthesis refresh cooldown active",
          code: "rate_limited",
          status: 429,
          retryAfter: now + 180_000,
        }),
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;

      const tEpoch = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admin/translations/refresh`, {
          method: "POST",
          headers: { Authorization: `Bearer ${VALID_ADMIN_TOKEN}` },
        }),
        env,
        makeExecCtx(),
      );
      expect(tEpoch.status).toBe(429);
      const tDelta = Number(tEpoch.headers.get("Retry-After"));
      expect(tDelta).toBeGreaterThanOrEqual(40);
      expect(tDelta).toBeLessThanOrEqual(46);

      const tSec = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admin/translations/refresh`, {
          method: "POST",
          headers: { Authorization: `Bearer ${VALID_ADMIN_TOKEN}` },
        }),
        env,
        makeExecCtx(),
      );
      expect(tSec.status).toBe(429);
      expect(tSec.headers.get("Retry-After")).toBe("60");

      const sEpoch = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admin/synthesis/refresh`, {
          method: "POST",
          headers: { Authorization: `Bearer ${VALID_ADMIN_TOKEN}` },
        }),
        env,
        makeExecCtx(),
      );
      expect(sEpoch.status).toBe(429);
      const sDelta = Number(sEpoch.headers.get("Retry-After"));
      expect(sDelta).toBeGreaterThanOrEqual(175);
      expect(sDelta).toBeLessThanOrEqual(181);
    });

    it("refreshes hotMeta and retries once on VoteShard stale_close_generation (409), while rejecting rejected sid or closed poll (M-23)", async () => {
      const secret = "conv-secret-256-bit-hex-0123456789abcdef";
      const token = await _internal.signAdmissionToken(
        VALID_CID,
        VALID_PID,
        Math.floor(Date.now() / 1000) + 3600,
        secret,
        "",
      );

      // Case A: sid=3 was rejected remotely (closeGeneration 1 -> 2), vote for still-approved sid=1 succeeds after refresh+retry
      const staleMeta = makeBaseHotMeta({ admissionSecret: secret, approvedSids: [1, 2, 3], closeGeneration: 1 });
      const freshMeta = makeBaseHotMeta({ admissionSecret: secret, approvedSids: [1, 2], closeGeneration: 2 });
      const getHotMetadata = vi.fn().mockResolvedValueOnce(staleMeta).mockResolvedValueOnce(freshMeta);
      const shardCastVote = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, error: "stale close generation", code: "stale_close_generation", status: 409 })
        .mockResolvedValueOnce({ ok: true, sharded: true });
      const env = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue({ getHotMetadata }) },
        VOTE_SHARD: { getByName: vi.fn().mockReturnValue({ castVote: shardCastVote }) },
      } as any;

      const rApproved = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/votes`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Polis-Admission": token },
          body: JSON.stringify({ pid: VALID_PID, sid: 1, value: 1, skipNext: true }),
        }),
        env,
        makeExecCtx(),
      );
      expect(rApproved.status).toBe(200);
      expect(getHotMetadata).toHaveBeenCalledTimes(2);
      expect(shardCastVote).toHaveBeenCalledTimes(2);
      expect(shardCastVote.mock.calls[0]![0].expectedCloseGeneration).toBe(1);
      expect(shardCastVote.mock.calls[1]![0].expectedCloseGeneration).toBe(2);

      // Case B: stale cache thinks sid=3 is approved, shard returns 409, fresh hotMeta excludes sid=3 -> 400 statement not available without retry
      _internal.resetEdgeSecurityState();
      const getHotMetadataB = vi.fn().mockResolvedValueOnce(staleMeta).mockResolvedValueOnce(freshMeta);
      const shardCastVoteB = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, error: "stale close generation", code: "stale_close_generation", status: 409 });
      const envB = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue({ getHotMetadata: getHotMetadataB }) },
        VOTE_SHARD: { getByName: vi.fn().mockReturnValue({ castVote: shardCastVoteB }) },
      } as any;

      const rRejectedSid = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/votes`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Polis-Admission": token },
          body: JSON.stringify({ pid: VALID_PID, sid: 3, value: 1, skipNext: true }),
        }),
        envB,
        makeExecCtx(),
      );
      expect(rRejectedSid.status).toBe(400);
      expect(((await rRejectedSid.json()) as any).error).toBe("statement not available");
      expect(shardCastVoteB).toHaveBeenCalledTimes(1);

      // Case C: poll closed remotely -> 409 triggers refresh -> 400 conversation closed without retry
      _internal.resetEdgeSecurityState();
      const closedMeta = makeBaseHotMeta({ admissionSecret: secret, status: "closed", closeGeneration: 3 });
      const getHotMetadataC = vi.fn().mockResolvedValueOnce(staleMeta).mockResolvedValueOnce(closedMeta);
      const shardCastVoteC = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, error: "stale close generation", code: "stale_close_generation", status: 409 });
      const envC = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue({ getHotMetadata: getHotMetadataC }) },
        VOTE_SHARD: { getByName: vi.fn().mockReturnValue({ castVote: shardCastVoteC }) },
      } as any;

      const rClosed = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/votes`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Polis-Admission": token },
          body: JSON.stringify({ pid: VALID_PID, sid: 1, value: 1, skipNext: true }),
        }),
        envC,
        makeExecCtx(),
      );
      expect(rClosed.status).toBe(400);
      expect(((await rClosed.json()) as any).error).toBe("conversation closed");
      expect(shardCastVoteC).toHaveBeenCalledTimes(1);
    });

    it("purges explicit synthesisRev cache keys returned by forceSynthesisRefresh cross-isolate (M-09)", async () => {
      const deleteSpy = vi.fn().mockResolvedValue(true);
      vi.stubGlobal("caches", { default: { delete: deleteSpy, match: vi.fn(), put: vi.fn() } });

      const stub = {
        forceSynthesisRefresh: vi.fn().mockResolvedValue({
          ok: true,
          response: { status: "pending", jobId: "job-99", startedAt: Date.now() },
          synthesisRev: 1700009999,
        }),
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;

      const res = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/admin/synthesis/refresh`, {
          method: "POST",
          headers: { Authorization: `Bearer ${VALID_ADMIN_TOKEN}` },
        }),
        env,
        makeExecCtx(),
      );
      expect(res.status).toBe(200);
      const deletedUrls = deleteSpy.mock.calls.map(([req]) => (req as Request).url);
      expect(deletedUrls).toContain(
        `https://polis.tw/api/conversations/${VALID_CID}/synthesis/translate?lang=en&rev=1700009999`,
      );
      expect(deletedUrls).toContain(
        `https://polis.tw/api/conversations/${VALID_CID}/synthesis/translate?lang=zh-TW&rev=1700009999`,
      );
    });

    it("caches /meta/translate canonically, negative-caches fallback, and purges localized page/info cache on fresh translation", async () => {
      expect(
        _internal.publicCacheKeyUrl(
          new URL(`https://polis.tw/api/conversations/${VALID_CID}/meta/translate?lang=EN_us`),
        ),
      ).toBe(`https://polis.tw/api/conversations/${VALID_CID}/meta/translate?lang=en`);
      expect(
        _internal.publicCacheKeyUrl(
          new URL(`https://polis.tw/api/conversations/${VALID_CID}/meta/translate`),
        ),
      ).toBeNull();

      const deleteSpy = vi.fn().mockResolvedValue(true);
      vi.stubGlobal("caches", { default: { delete: deleteSpy, match: vi.fn().mockResolvedValue(undefined), put: vi.fn().mockResolvedValue(undefined) } });

      const translateMeta = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          fallback: true,
          result: {
            lang: "en",
            originalLang: "zh-TW",
            title: "原文標題",
            description: "原文說明",
            originalTitle: "原文標題",
            originalDescription: "原文說明",
            translated: false,
            cached: false,
          },
        })
        .mockResolvedValueOnce({
          ok: true,
          result: {
            lang: "ja",
            originalLang: "zh-TW",
            title: "日本語タイトル",
            description: "日本語の説明",
            originalTitle: "原文標題",
            originalDescription: "原文說明",
            translated: true,
            cached: false,
          },
        });
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue({ translateMeta }) } } as any;

      // Bad lang -> 400 without DO RPC
      const badLang = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/meta/translate?lang=xx-INVALID`),
        env,
        makeExecCtx(),
      );
      expect(badLang.status).toBe(400);
      expect(translateMeta).not.toHaveBeenCalled();

      // Fallback is negative-cached for 30s
      const r1 = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/meta/translate?lang=en`),
        env,
        makeExecCtx(),
      );
      expect(r1.status).toBe(200);
      expect(translateMeta).toHaveBeenCalledTimes(1);

      const r2 = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/meta/translate?lang=en`),
        env,
        makeExecCtx(),
      );
      expect(r2.status).toBe(200);
      expect(translateMeta).toHaveBeenCalledTimes(1);

      // Fresh non-cached translation purges localized info and report/participate pages
      const rJa = await worker.fetch(
        new Request(`https://polis.tw/api/conversations/${VALID_CID}/meta/translate?lang=ja`),
        env,
        makeExecCtx(),
      );
      expect(rJa.status).toBe(200);
      const deletedUrls = deleteSpy.mock.calls.map(([req]) => (req as Request).url);
      expect(deletedUrls).toContain(`https://polis.tw/api/conversations/${VALID_CID}?lang=ja`);
      expect(deletedUrls).toContain(`https://polis.tw/r/${VALID_CID}?lang=ja`);
      expect(deletedUrls).toContain(`https://polis.tw/c/${VALID_CID}?lang=ja`);
    });
  });

  describe("General lowercase page-route redirect rule", () => {
    it("301-redirects uppercase/mixed-case page paths to canonical lowercase while preserving query strings", async () => {
      const env = {
        CONVERSATION: { getByName: vi.fn() },
        ASSETS: { fetch: vi.fn() },
      } as any;

      const cases: Array<{ url: string; method?: string; location: string; cacheControl: string }> = [
        {
          url: "https://polis.tw/C/MMJAN4NHOG",
          location: "/c/mmjan4nhog",
          cacheControl: "public, max-age=300",
        },
        {
          url: "https://polis.tw/c/MMJAN4NHOG?lang=zh-TW",
          location: "/c/mmjan4nhog?lang=zh-TW",
          cacheControl: "public, max-age=300",
        },
        {
          url: "https://polis.tw/R/MMJAN4NHOG?present=1",
          location: "/r/mmjan4nhog?present=1",
          cacheControl: "public, max-age=300",
        },
        {
          url: "https://polis.tw/A/MMJAN4NHOG",
          location: "/a/mmjan4nhog",
          cacheControl: "no-store, no-cache, must-revalidate",
        },
        {
          url: "https://polis.tw/EN",
          location: "/en",
          cacheControl: "public, max-age=300",
        },
        {
          url: "https://polis.tw/EXPLORE",
          location: "/explore",
          cacheControl: "public, max-age=300",
        },
        {
          url: "https://polis.tw/GUIDE",
          location: "/guide",
          cacheControl: "public, max-age=300",
        },
        {
          url: "https://polis.tw/EN/GUIDE",
          location: "/en/guide",
          cacheControl: "public, max-age=300",
        },
        {
          url: "https://polis.tw/C/MMJAN4NHOG",
          method: "HEAD",
          location: "/c/mmjan4nhog",
          cacheControl: "public, max-age=300",
        },
      ];

      for (const tc of cases) {
        const res = await worker.fetch(
          new Request(tc.url, { method: tc.method ?? "GET" }),
          env,
          makeExecCtx(),
        );
        expect(res.status).toBe(301);
        expect(res.headers.get("Location")).toBe(tc.location);
        expect(res.headers.get("Cache-Control")).toBe(tc.cacheControl);
        expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
        expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
      }

      expect(env.ASSETS.fetch).not.toHaveBeenCalled();
      expect(env.CONVERSATION.getByName).not.toHaveBeenCalled();
    });

    it("combines canonical host and lowercase page redirect into one 301 hop and preserves 405/404 for non-page routes", async () => {
      const env = {
        CANONICAL_HOST: "polis.tw",
        CONVERSATION: { getByName: vi.fn() },
        ASSETS: { fetch: vi.fn() },
      } as any;

      const hostAndCase = await worker.fetch(
        new Request("https://www.polis.tw/C/MMJAN4NHOG?lang=zh-TW"),
        env,
        makeExecCtx(),
      );
      expect(hostAndCase.status).toBe(301);
      expect(hostAndCase.headers.get("Location")).toBe("https://polis.tw/c/mmjan4nhog?lang=zh-TW");

      const postUpper = await worker.fetch(
        new Request("https://polis.tw/C/MMJAN4NHOG", { method: "POST" }),
        env,
        makeExecCtx(),
      );
      expect(postUpper.status).toBe(405);

      for (const badUrl of [
        "https://polis.tw/C/INVALID",
        "https://polis.tw/WP-CONFIG.PHP",
        "https://polis.tw/api/conversations/MMJAN4NHOG",
      ]) {
        const res = await worker.fetch(new Request(badUrl), env, makeExecCtx());
        expect(res.status).toBe(404);
      }
    });
  });

  // ---- A4: X02-F4 IPv6 /64 canonicalization, L01-F1 cache bypass, L10-F3 description sanitizer ----
  describe("A4 security regressions (X02-F4, L01-F1, L10-F3)", () => {
    it("X02-F4: canonicalizeClientIp maps IPv6 /64 and IPv4-mapped addresses", () => {
      expect(canonicalizeClientIp("2001:db8:85a3:8d3:1319:8a2e:370:7348")).toBe("2001:db8:85a3:8d3::/64");
      expect(canonicalizeClientIp("2001:0DB8:85a3:08d3:0000:0000:0000:0001")).toBe("2001:db8:85a3:8d3::/64");
      expect(canonicalizeClientIp("2001:db8::1")).toBe("2001:db8:0:0::/64");
      expect(canonicalizeClientIp("::1")).toBe("0:0:0:0::/64");
      expect(canonicalizeClientIp("::ffff:192.0.2.1")).toBe("192.0.2.1");
      expect(canonicalizeClientIp("192.0.2.1")).toBe("192.0.2.1");
      expect(canonicalizeClientIp("  not-an-ip  ")).toBe("not-an-ip");
      expect(canonicalizeClientIp("fe80::1%eth0")).toBe("fe80::1%eth0");
    });

    it("X02-F4: hashClientIpForDay and admit share one IPv6 /64 bucket", async () => {
      const a = await hashClientIpForDay("2001:db8:85a3:8d3:1319:8a2e:370:7348", "salt", Date.UTC(2026, 11, 11));
      const b = await hashClientIpForDay("2001:db8:85a3:8d3:ffff:ffff:ffff:ffff", "salt", Date.UTC(2026, 11, 11));
      const other64 = await hashClientIpForDay("2001:db8:85a3:8d4::1", "salt", Date.UTC(2026, 11, 11));
      const mapped = await hashClientIpForDay("::ffff:192.0.2.1", "salt", Date.UTC(2026, 11, 11));
      const plain = await hashClientIpForDay("192.0.2.1", "salt", Date.UTC(2026, 11, 11));
      expect(a).toBe(b);
      expect(a).not.toBe(other64);
      expect(mapped).toBe(plain);

      const issueAdmissionToken = vi.fn().mockImplementation(async (pid: string, _h: string | null, now: number) => ({
        ok: true,
        pid,
        admissionToken: "v1.tok",
        expiresAt: now + 86_400_000,
      }));
      const stub = { getHotMetadata: vi.fn().mockResolvedValue(makeBaseHotMeta()), issueAdmissionToken };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;
      const admit = (ip: string) =>
        worker.fetch(
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/admit`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
            body: JSON.stringify({}),
          }),
          env,
          makeExecCtx(),
        );
      expect((await admit("2001:db8:85a3:8d3::1")).status).toBe(200);
      expect((await admit("2001:db8:85a3:8d3:ffff::99")).status).toBe(200);
      expect((await admit("2001:db8:85a3:8d4::1")).status).toBe(200);
      expect((await admit("::ffff:192.0.2.7")).status).toBe(200);
      expect((await admit("192.0.2.7")).status).toBe(200);
      const hashes = issueAdmissionToken.mock.calls.map((c) => c[1]);
      expect(hashes[0]).toBe(hashes[1]);
      expect(hashes[0]).not.toBe(hashes[2]);
      expect(hashes[3]).toBe(hashes[4]);
    });

    it("X02-F4: isolate /next limit is shared across one IPv6 /64", async () => {
      const stub = {};
      const env = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) },
        NEXT_RATE_LIMIT_PER_IP: "2",
      } as any;
      const next = (ip: string) =>
        worker.fetch(
          new Request(`https://polis.tw/api/conversations/${VALID_CID}/next`, {
            headers: { "CF-Connecting-IP": ip },
          }),
          env,
          makeExecCtx(),
        );
      // Rate limit is charged before pid validation, so allowed requests answer 400.
      expect((await next("2001:db8::1")).status).toBe(400);
      expect((await next("2001:db8::2")).status).toBe(400);
      expect((await next("2001:db8:0:0:ffff::1")).status).toBe(429);
      expect((await next("2001:db8:0:1::1")).status).toBe(400);
      expect((await next("::ffff:192.0.2.9")).status).toBe(400);
      expect((await next("::ffff:192.0.2.9")).status).toBe(400);
      expect((await next("192.0.2.9")).status).toBe(429);
    });

    it("L01-F1: pid on routes that do not use a pid is served from edge cache", async () => {
      const cacheMatch = vi.fn().mockImplementation(async () =>
        new Response(JSON.stringify({ cached: true }), { status: 200, headers: { "Content-Type": "application/json" } }),
      );
      const cachePut = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("caches", { default: { match: cacheMatch, put: cachePut } });
      const stub = { publicInfo: vi.fn(), getResults: vi.fn() };
      const env = {
        CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) },
        ASSETS: { fetch: vi.fn() },
      } as any;

      const urls = [
        `https://polis.tw/c/${VALID_CID}?pid=junk`,
        `https://polis.tw/c/${VALID_CID}?pid=${VALID_PID}`,
        `https://polis.tw/api/conversations/${VALID_CID}?pid=${VALID_PID}`,
        `https://polis.tw/api/conversations/${VALID_CID}/results?pid=junk`,
      ];
      for (const url of urls) {
        cacheMatch.mockClear();
        const res = await worker.fetch(new Request(url), env, makeExecCtx());
        expect(await res.json()).toEqual({ cached: true });
        expect(cacheMatch).toHaveBeenCalledTimes(1);
      }
      cacheMatch.mockClear();
      const headerRes = await worker.fetch(
        new Request(`https://polis.tw/c/${VALID_CID}`, { headers: { "X-Participant-Id": "junk" } }),
        env,
        makeExecCtx(),
      );
      expect(await headerRes.json()).toEqual({ cached: true });
      expect(cacheMatch).toHaveBeenCalledTimes(1);
      expect(stub.publicInfo).not.toHaveBeenCalled();
      expect(stub.getResults).not.toHaveBeenCalled();
    });

    it("L01-F1: canonical rev is the only rev kept in the synthesis/translate cache key", () => {
      const base = `https://polis.tw/api/conversations/${VALID_CID}/synthesis/translate`;
      expect(_internal.publicCacheKeyUrl(new URL(`${base}?lang=en&rev=123`))).toBe(`${base}?lang=en&rev=123`);
      expect(_internal.publicCacheKeyUrl(new URL(`${base}?lang=en&rev=1234567890123`))).toBe(
        `${base}?lang=en&rev=1234567890123`,
      );
      for (const rev of ["0", "0123", "12345678901234", "abc", "12a3", ""]) {
        expect(_internal.publicCacheKeyUrl(new URL(`${base}?lang=en&rev=${rev}`))).toBe(`${base}?lang=en`);
      }
    });

    it("L01-F1: synthesis/translate with a non-current rev is no-store", async () => {
      const stub = {
        translateSynthesis: vi.fn().mockResolvedValue({
          ok: true,
          result: { status: "ready", generatedAt: 55555, overview: { summary: "S" }, cached: true, translated: false },
        }),
      };
      const env = { CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) } } as any;
      const get = (suffix: string) =>
        worker.fetch(new Request(`https://polis.tw/api/conversations/${VALID_CID}/synthesis/translate${suffix}`), env, makeExecCtx());

      expect(((await get("?lang=ja&rev=55555")).headers.get("Cache-Control"))).toBe("public, max-age=300, s-maxage=300");
      expect(((await get("?lang=ja")).headers.get("Cache-Control"))).toBe("public, max-age=0, s-maxage=30");
      expect(((await get("?lang=ja&rev=99999")).headers.get("Cache-Control"))).toBe("no-store");
      expect(((await get("?lang=ja&rev=abc")).headers.get("Cache-Control"))).toBe("no-store");
    });

    it("L10-F3: creation description and meta translations are sanitized, keeping line breaks in descriptions", async () => {
      const reserveCreation = vi.fn().mockResolvedValue({ ok: true });
      const initConversation = vi.fn().mockResolvedValue({ ok: true });
      const env = {
        CONVERSATION: {
          getByName: vi.fn((name: string) => (name === "creation-limiter" ? { reserveCreation } : { initConversation })),
        },
      } as any;

      const result = await createConversationFromInput(env, {
        title: "Poll",
        description: "First\u202Eline\u200B\nSecond\u0001 line",
        titleTranslations: { en: "Ti\u202Etle\u200B\nMore" },
        descriptionTranslations: { en: "Desc\u2060ription\nline\u202E2" },
      });
      expect(result.ok).toBe(true);
      const settings = initConversation.mock.calls[0]![1] as any;
      const translations = initConversation.mock.calls[0]![5] as any;
      expect(settings.description).toBe("Firstline\nSecond line");
      expect(translations.titleTranslations.en).toBe("Title More");
      expect(translations.descriptionTranslations.en).toBe("Description\nline2");
    });

    it("L10-F3 sanitizer drift: preserveLineBreaks path strips U+061C, U+180E and tag-block chars, keeping line breaks", async () => {
      const reserveCreation = vi.fn().mockResolvedValue({ ok: true });
      const initConversation = vi.fn().mockResolvedValue({ ok: true });
      const env = {
        CONVERSATION: {
          getByName: vi.fn((name: string) => (name === "creation-limiter" ? { reserveCreation } : { initConversation })),
        },
      } as any;

      const result = await createConversationFromInput(env, {
        title: "Poll",
        description: "First\u061Ctag\u{E0061}line\nSecond\u180E\u{E0100} line",
      });
      expect(result.ok).toBe(true);
      const settings = initConversation.mock.calls[0]![1] as any;
      expect(settings.description).toBe("Firsttagline\nSecond line");
      expect(sanitizeStatementInput("A\u061C\u{E0061}B\nC\u180E", { preserveLineBreaks: true })).toBe("AB\nC");
    });
  });
});
