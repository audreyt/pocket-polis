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
import { directoryCacheKeySuffix, parseDirectoryQuery } from "../src/service";

class TestSqliteAdapter {
  db = new DatabaseSync(":memory:");
  exec(query: string, ...params: unknown[]) {
    const stmt = this.db.prepare(query);
    const bindParams = params.map((p) => (p === undefined ? null : p));
    const trimmed = query.trim().toUpperCase();
    const returnsRows = trimmed.startsWith("SELECT") || trimmed.startsWith("WITH") || /\bRETURNING\b/i.test(query);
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

const parse = (query: string) => parseDirectoryQuery(new URLSearchParams(query));

describe("公開議題列表的查詢參數", () => {
  it("空查詢給安全的預設值", () => {
    expect(parse("")).toEqual({ status: "all", query: "", limit: 24, cursor: undefined });
  });

  it("接受 status、q、limit 與 cursor", () => {
    expect(parse("status=open&q=%E4%BA%A4%E9%80%9A&limit=10&cursor=48")).toEqual({
      status: "open",
      query: "交通",
      limit: 10,
      cursor: "48",
    });
  });

  it("壞參數退回預設，而不是回報錯誤", () => {
    // 這個端點會被人手貼網址，一個 typo 不該讓整頁掛掉
    expect(parse("status=deleted").status).toBe("all");
    expect(parse("limit=0").limit).toBe(24);
    expect(parse("limit=-5").limit).toBe(24);
    expect(parse("limit=abc").limit).toBe(24);
    expect(parse("cursor=%27%20OR%201%3D1").cursor).toBeUndefined();
    expect(parse("cursor=-1").cursor).toBeUndefined();
  });

  it("limit 有上限，避免一次拉走整份 registry", () => {
    expect(parse("limit=500").limit).toBe(50);
  });

  it("查詢字串截斷在 120 字元", () => {
    expect(parse(`q=${"a".repeat(200)}`).query).toHaveLength(120);
  });
});

describe("議題列表的邊緣快取鍵值", () => {
  it("不同查詢條件不共用快取", () => {
    expect(directoryCacheKeySuffix(parse("status=open"))).not.toBe(
      directoryCacheKeySuffix(parse("status=closed")),
    );
    expect(directoryCacheKeySuffix(parse("cursor=24"))).not.toBe(
      directoryCacheKeySuffix(parse("")),
    );
  });

  it("參數順序與雜訊參數不會讓快取分裂", () => {
    expect(directoryCacheKeySuffix(parse("limit=10&status=open"))).toBe(
      directoryCacheKeySuffix(parse("status=open&utm_source=x&limit=10")),
    );
  });

  it("空白查詢與沒有查詢視為同一份快取", () => {
    expect(directoryCacheKeySuffix(parse("q=%20%20"))).toBe(directoryCacheKeySuffix(parse("")));
  });
});

describe("M-56 & M-07: registry search UTF-8 > 44 bytes and uninitialized read safety", () => {
  it("handles CJK (>= 17 chars, > 50 UTF-8 bytes) and long ASCII queries in JS without SQLite LIKE errors", async () => {
    const adapter = new TestSqliteAdapter();
    const ctx = {
      storage: {
        sql: adapter,
        transactionSync: <T>(fn: () => T): T => fn(),
      },
    } as any;
    const registry = new Conversation(ctx, {} as Env);

    // Uninitialized registry returns empty without creating any tables (M-07)
    const empty = await registry.listRegisteredConversations({ includePrivate: false, limit: 20 });
    expect(empty).toEqual({ conversations: [], total: 0, nextCursor: null });
    const tablesBefore = adapter.exec(`SELECT name FROM sqlite_master WHERE type='table'`).toArray();
    expect(tablesBefore).toHaveLength(0);

    const longCjkTitle = "台灣公共政策數位審議平台人工智慧治理與公民參與共識討論場次";
    const longAsciiDesc = "A very long deliberation description discussing climate adaptation infrastructure across coastal municipalities";

    await registry.registerConversation(
      {
        id: "cjkconv001",
        title: longCjkTitle,
        description: "中文說明",
        status: "open",
        allowSubmissions: true,
        autoApprove: true,
        openData: true,
        altUrl: "",
        counts: { statements: 3, participants: 5, votes: 15 },
        createdAt: 1000,
      },
      1000,
    );
    await registry.registerConversation(
      {
        id: "ascconv002",
        title: "Coastal Resilience",
        description: longAsciiDesc,
        status: "open",
        allowSubmissions: true,
        autoApprove: true,
        openData: true,
        altUrl: "",
        counts: { statements: 2, participants: 4, votes: 8 },
        createdAt: 2000,
      },
      2000,
    );

    const execSpy = vi.spyOn(adapter, "exec");

    // 20 CJK chars = 60 UTF-8 bytes (> 44 bytes) -> JS filter path, never executes LIKE
    const cjkQuery = "公共政策數位審議平台人工智慧治理與公民參與";
    const cjkRes = await registry.listRegisteredConversations({
      includePrivate: false,
      query: cjkQuery,
      limit: 10,
    });
    expect(cjkRes.total).toBe(1);
    expect(cjkRes.conversations[0]!.id).toBe("cjkconv001");
    expect(execSpy.mock.calls.some(([q]) => String(q).includes("LIKE"))).toBe(false);

    // 60 ASCII bytes (> 44 bytes) -> case-insensitive JS filter path
    execSpy.mockClear();
    const asciiRes = await registry.listRegisteredConversations({
      includePrivate: false,
      query: "DELIBERATION DESCRIPTION DISCUSSING CLIMATE ADAPTATION INFRASTRUCTURE",
      limit: 10,
    });
    expect(asciiRes.total).toBe(1);
    expect(asciiRes.conversations[0]!.id).toBe("ascconv002");
    expect(execSpy.mock.calls.some(([q]) => String(q).includes("LIKE"))).toBe(false);
  });
});
