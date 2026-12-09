import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CANONICAL_LOCALES, clearHotMetaCache, getHotMetaCacheEntry, invalidateConversationPublicCache, setHotMetaCacheEntry } from "../src/cache";
import { isGlobalMcpAdmin, MCP_TOOL_NAMES } from "../src/mcp";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("MCP authorization and surface", () => {
  it("recognizes only an exact configured bearer service token", () => {
    const env = { MCP_ADMIN_TOKEN: "local-secret" } as Env;
    expect(isGlobalMcpAdmin(new Request("https://example.test/mcp"), env)).toBe(false);
    expect(
      isGlobalMcpAdmin(
        new Request("https://example.test/mcp", { headers: { Authorization: "Bearer wrong" } }),
        env,
      ),
    ).toBe(false);
    expect(
      isGlobalMcpAdmin(
        new Request("https://example.test/mcp", { headers: { Authorization: "Bearer local-secret" } }),
        env,
      ),
    ).toBe(true);
  });

  it("does not grant global access when MCP_ADMIN_TOKEN is unset", () => {
    expect(
      isGlobalMcpAdmin(
        new Request("https://example.test/mcp", { headers: { Authorization: "Bearer anything" } }),
        {} as Env,
      ),
    ).toBe(false);
  });

  it("exposes the complete discussion lifecycle tool set", () => {
    expect(MCP_TOOL_NAMES).toHaveLength(16);
    expect(new Set(MCP_TOOL_NAMES).size).toBe(MCP_TOOL_NAMES.length);
  });

  it("invalidates base and all 30 canonical localized public cache entries after moderation/settings changes", async () => {
    const deleteEntry = vi.fn().mockResolvedValue(true);
    vi.stubGlobal("caches", { default: { delete: deleteEntry } });

    await invalidateConversationPublicCache("https://example.test", "conv123456");

    const urls = deleteEntry.mock.calls.map(([request]) => (request as Request).url);
    expect(deleteEntry).toHaveBeenCalledTimes(4 + CANONICAL_LOCALES.length * 3);
    expect(urls.slice(0, 4)).toEqual([
      "https://example.test/api/conversations/conv123456/synthesis",
      "https://example.test/api/conversations/conv123456/results",
      "https://example.test/api/conversations/conv123456/statements-public",
      "https://example.test/api/conversations/conv123456",
    ]);
    for (const loc of CANONICAL_LOCALES) {
      const encoded = encodeURIComponent(loc);
      expect(urls).toContain(`https://example.test/api/conversations/conv123456?lang=${encoded}`);
      expect(urls).toContain(`https://example.test/api/conversations/conv123456/statements-public?lang=${encoded}`);
      expect(urls).toContain(`https://example.test/api/conversations/conv123456/synthesis/translate?lang=${encoded}`);
    }
  });

  it("invalidates translatedPairs /translate keys in addition to base and 30-locale keys", async () => {
    const deleteEntry = vi.fn().mockResolvedValue(true);
    vi.stubGlobal("caches", { default: { delete: deleteEntry } });

    await invalidateConversationPublicCache("https://example.test", "conv123456", {
      langs: ["zh", "ar"],
      translatedPairs: [{ sid: 7, lang: "zh" }, { sid: 7, lang: "ar" }],
    });

    const urls = deleteEntry.mock.calls.map(([request]) => (request as Request).url);
    expect(urls).toContain("https://example.test/api/conversations/conv123456?lang=zh-TW");
    expect(urls).toContain("https://example.test/api/conversations/conv123456/statements-public?lang=ar");
    expect(urls).toContain("https://example.test/api/conversations/conv123456/translate?sid=7&lang=zh-TW");
    expect(urls).toContain("https://example.test/api/conversations/conv123456/translate?sid=7&lang=ar");
  });

  it("shares hotMetaCache invalidation and routes MCP mutations through moderation & translation parity", () => {
    const now = Date.now();
    setHotMetaCacheEntry(
      "conv123456",
      {
        id: "conv123456",
        status: "open",
        allowSubmissions: true,
        autoApprove: false,
        aiModeration: "auto",
        approvedSids: new Set([1]),
        shardCount: 16,
        dailySalt: "salt",
        originalLang: "en",
      },
      now,
    );
    expect(getHotMetaCacheEntry("conv123456", now)).toBeDefined();
    clearHotMetaCache("conv123456");
    expect(getHotMetaCacheEntry("conv123456", now)).toBeUndefined();

    const mcpSource = readFileSync(new URL("../src/mcp.ts", import.meta.url), "utf8");
    expect(mcpSource).toContain("moderateStatementWithSystemOne");
    expect(mcpSource).toContain("enqueueTranslationJobs");
    expect(mcpSource).toContain("clearHotMetaCache(conversationId)");
  });
});
