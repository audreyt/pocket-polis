import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class MockDurableObject {
    ctx: unknown;
    env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

import worker, { _internal } from "../src/index";
import { isSensitiveLogKey, logEvent, normalizeError, sanitizeLogFields } from "../src/log";

function makeExecCtx(): ExecutionContext {
  return {
    waitUntil: vi.fn(),
    passThroughOnException: vi.fn(),
  } as unknown as ExecutionContext;
}

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...listTsFiles(full));
    } else if (entry.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("structured IP-free observability (src/log.ts)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    _internal.resetEdgeSecurityState();
  });

  it("emits single-line structured JSON routed to console.info / warn / error", () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    logEvent("info", "security.takedown", { conversationId: "o56v53wbwv", delisted: true });
    logEvent("warn", "security.rate_limited", { scope: "vote_burst", retryAfterSec: 12 });
    logEvent("error", "queue.worker_error", { error: new TypeError("boom") });

    expect(infoSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errSpy).toHaveBeenCalledTimes(1);

    const infoLine = String(infoSpy.mock.calls[0]?.[0] ?? "");
    const warnLine = String(warnSpy.mock.calls[0]?.[0] ?? "");
    const errLine = String(errSpy.mock.calls[0]?.[0] ?? "");

    for (const line of [infoLine, warnLine, errLine]) {
      expect(line).not.toContain("\n");
    }

    const infoObj = JSON.parse(infoLine);
    expect(infoObj).toMatchObject({
      level: "info",
      event: "security.takedown",
      conversationId: "o56v53wbwv",
      delisted: true,
    });
    expect(typeof infoObj.ts).toBe("string");
    expect(Number.isNaN(Date.parse(infoObj.ts))).toBe(false);

    const warnObj = JSON.parse(warnLine);
    expect(warnObj).toMatchObject({
      level: "warn",
      event: "security.rate_limited",
      scope: "vote_burst",
      retryAfterSec: 12,
    });

    const errObj = JSON.parse(errLine);
    expect(errObj).toMatchObject({
      level: "error",
      event: "queue.worker_error",
      error: { errorName: "TypeError", errorMessage: "boom" },
    });
    expect(errLine).not.toContain("observability.test.ts");
  });

  it("strips sensitive keys recursively and redacts inline Bearer/query secrets", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const sensitive = {
      conversationId: "o56v53wbwv",
      ip: "203.0.113.42",
      clientIp: "198.51.100.7",
      "cf-connecting-ip": "2001:db8::1",
      token: "tok-super-secret-1",
      adminToken: "adm-super-secret-2",
      authorization: "Bearer top-secret-jwt",
      secret: "raw-secret-3",
      admissionSecret: "hmac-secret-4",
      pid: "11111111-2222-4333-8444-555555555555",
      nested: {
        okField: "kept",
        ip: "10.0.0.1",
        adminToken: "nested-adm-secret",
        pid: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        admissionSecret: "nested-hmac-secret",
      },
      detail: "auth failed with Bearer leaked-bearer-token at /a/o56v53wbwv?token=leaked-query-tok",
      // Envelope fields must not be clobbered
      ts: "spoofed",
      level: "info",
      event: "spoofed",
    };

    logEvent("warn", "security.audit_test", sensitive);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const raw = String(warnSpy.mock.calls[0]?.[0] ?? "");
    const parsed = JSON.parse(raw);

    expect(parsed.level).toBe("warn");
    expect(parsed.event).toBe("security.audit_test");
    expect(parsed.ts).not.toBe("spoofed");
    expect(parsed.conversationId).toBe("o56v53wbwv");
    expect(parsed.nested).toEqual({ okField: "kept" });

    for (const key of [
      "ip",
      "clientIp",
      "cf-connecting-ip",
      "token",
      "adminToken",
      "authorization",
      "secret",
      "admissionSecret",
      "pid",
    ]) {
      expect(parsed[key]).toBeUndefined();
      expect(isSensitiveLogKey(key)).toBe(true);
    }

    for (const secretVal of [
      "203.0.113.42",
      "198.51.100.7",
      "2001:db8::1",
      "tok-super-secret-1",
      "adm-super-secret-2",
      "top-secret-jwt",
      "raw-secret-3",
      "hmac-secret-4",
      "11111111-2222-4333-8444-555555555555",
      "nested-adm-secret",
      "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      "nested-hmac-secret",
      "leaked-bearer-token",
      "leaked-query-tok",
    ]) {
      expect(raw).not.toContain(secretVal);
    }

    expect(parsed.detail).toContain("Bearer [redacted]");
    expect(parsed.detail).toContain("?token=[redacted]");
  });

  it("normalizes Error instances without leaking stack frames and handles circular objects safely", () => {
    const err = new RangeError("Failed with Bearer secret-abc-123");
    err.stack = "RangeError: secret-stack\n    at secretFn (/private/path:1:1)";
    const normalized = normalizeError(err);
    expect(normalized).toEqual({
      errorName: "RangeError",
      errorMessage: "Failed with Bearer [redacted]",
    });
    expect(JSON.stringify(normalized)).not.toContain("secret-stack");
    expect(JSON.stringify(normalized)).not.toContain("secret-abc-123");

    const circular: Record<string, unknown> = { ok: 1 };
    circular.self = circular;
    const sanitized = sanitizeLogFields({ circular, big: 42n, badNum: Number.NaN });
    expect(sanitized.big).toBe("42");
    expect(sanitized.badNum).toBeNull();
    expect((sanitized.circular as Record<string, unknown>).self).toBe("[circular]");
  });

  it("emits IP-free structured audit logs on real edge security rejections", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const env = {
      CANONICAL_HOST: "polis.tw",
      CONVERSATION: { getByName: vi.fn(() => ({})) },
    } as unknown as Env;
    const secretIp = "203.0.113.99";
    const secretPid = "12345678-1234-4123-8123-123456789abc";

    // 1. security.host_rejected
    const resHost = await worker.fetch(
      new Request("https://polis-serverless-production.audreyt.workers.dev/api/health", {
        headers: { "CF-Connecting-IP": secretIp },
      }),
      env,
      makeExecCtx(),
    );
    expect(resHost.status).toBe(421);

    // 2. security.csrf_rejected
    const resCsrf = await worker.fetch(
      new Request("https://polis.tw/api/conversations/o56v53wbwv/votes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
          "CF-Connecting-IP": secretIp,
        },
        body: JSON.stringify({ pid: secretPid, sid: 1, value: 1 }),
      }),
      env,
      makeExecCtx(),
    );
    expect(resCsrf.status).toBe(403);

    // 3. security.mcp_batch_rejected
    const batch = Array.from({ length: 12 }, (_, i) => ({
      jsonrpc: "2.0",
      id: i + 1,
      method: "tools/list",
    }));
    const resBatch = await worker.fetch(
      new Request("https://polis.tw/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": secretIp,
        },
        body: JSON.stringify(batch),
      }),
      env,
      makeExecCtx(),
    );
    expect(resBatch.status).toBe(400);

    // 4. security.body_too_large
    const resLarge = await worker.fetch(
      new Request("https://polis.tw/api/conversations/o56v53wbwv/votes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": secretIp,
        },
        body: "x".repeat(20 * 1024),
      }),
      env,
      makeExecCtx(),
    );
    expect(resLarge.status).toBe(413);

    // 5. security.admission_denied
    const resAdmit = await worker.fetch(
      new Request("https://polis.tw/api/conversations/o56v53wbwv/votes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": secretIp,
        },
        body: JSON.stringify({ pid: secretPid, sid: 1, value: 1 }),
      }),
      env,
      makeExecCtx(),
    );
    expect(resAdmit.status).toBe(403);

    const emitted = warnSpy.mock.calls.map((c) => JSON.parse(String(c[0])));
    const events = emitted.map((e) => e.event);
    expect(events).toEqual([
      "security.host_rejected",
      "security.csrf_rejected",
      "security.mcp_batch_rejected",
      "security.body_too_large",
      "security.admission_denied",
    ]);

    const joined = warnSpy.mock.calls.map((c) => String(c[0])).join("\n");
    expect(joined).not.toContain(secretIp);
    expect(joined).not.toContain(secretPid);
  });

  it("enforces zero raw console.* calls outside src/log.ts and IP-free wrangler observability config", () => {
    const srcRoot = new URL("../src", import.meta.url).pathname;
    const tsFiles = listTsFiles(srcRoot);
    const offenders: string[] = [];
    for (const file of tsFiles) {
      if (file.endsWith("/log.ts") || file.endsWith("\\log.ts")) continue;
      const content = readFileSync(file, "utf8");
      if (/\bconsole\.(log|info|warn|error|debug)\s*\(/.test(content)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);

    const rawWrangler = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
    const jsonText = rawWrangler
      .split("\n")
      .filter((line) => !/^\s*\/\//.test(line))
      .join("\n");
    const wrangler = JSON.parse(jsonText);
    expect(wrangler.observability).toEqual({
      enabled: true,
      logs: {
        head_sampling_rate: 0.1,
        invocation_logs: false,
      },
    });
  });
});
