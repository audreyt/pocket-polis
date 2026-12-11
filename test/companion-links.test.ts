import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { CANONICAL_LOCALES } from "../src/cache";
import { resolveCompanionReading } from "../src/companion-links";
import { applyCompanionBanner } from "../public/js/common.js";

class MockElement {
  tagName: string;
  className = "";
  textContent = "";
  attrs: Record<string, string> = {};
  children: Array<MockElement | string> = [];
  hidden = true;
  classList = {
    toggle: (cls: string, force?: boolean) => {
      if (cls === "hidden") {
        this.hidden = force === undefined ? !this.hidden : Boolean(force);
      }
    },
  };

  constructor(tagName: string) {
    this.tagName = tagName;
  }

  setAttribute(k: string, v: string) {
    this.attrs[k] = String(v);
  }

  getAttribute(k: string) {
    return this.attrs[k] ?? null;
  }

  replaceChildren(...nodes: Array<MockElement | string>) {
    this.children = [...nodes];
  }

  append(...nodes: Array<MockElement | string>) {
    this.children.push(...nodes);
  }
}

const origDocument = globalThis.document;

function makeExecCtx(): ExecutionContext {
  return {
    waitUntil: (p: Promise<unknown>) => {
      void p;
    },
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
}

describe("Companion Reading Links", () => {
  beforeEach(() => {
    _internal.resetEdgeSecurityState();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (origDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      globalThis.document = origDocument;
    }
    vi.restoreAllMocks();
  });

  it("provides localized note and Beyond + Noema links for all 30 canonical locales on mmjan4nhog@polis.tw", () => {
    for (const loc of CANONICAL_LOCALES) {
      const res = resolveCompanionReading("mmjan4nhog", loc, "polis.tw");
      expect(res).not.toBeNull();
      expect(res!.note).toBeTruthy();
      expect(res!.note).toContain("2026");
      expect(res!.links).toHaveLength(2);
      const [beyond, noema] = res!.links;
      expect(beyond!.url).toBe(`https://audreyt.org/beyond-the-boring-slide?lang=${encodeURIComponent(loc)}`);
      expect(noema!.url).toBe(`https://audreyt.org/noema-pace?lang=${encodeURIComponent(loc)}`);
      expect(beyond!.label.trim().length).toBeGreaterThan(0);
      expect(noema!.label.trim().length).toBeGreaterThan(0);
      expect(beyond!.label).not.toBe(noema!.label);
      if (loc === "zh-TW") {
        expect(res!.note).not.toContain("人工智能");
        expect(beyond!.label).not.toContain("人工智能");
        expect(noema!.label).not.toContain("人工智能");
      }
    }
  });

  it("returns null outside polis.tw or for other conversation IDs", () => {
    expect(resolveCompanionReading("mmjan4nhog", "en")).toBeNull();
    expect(resolveCompanionReading("mmjan4nhog", "en", "")).toBeNull();
    expect(resolveCompanionReading("mmjan4nhog", "en", "example.workers.dev")).toBeNull();
    expect(resolveCompanionReading("o56v53wbwv", "en", "polis.tw")).toBeNull();
    expect(resolveCompanionReading("MMJAN4NHOG", "zh-TW", "POLIS.TW.")).not.toBeNull();
  });

  it("applyCompanionBanner renders safe HTTPS links, strips unsafe schemes, and hides when empty", () => {
    (globalThis as unknown as { document: { createElement: (tag: string) => MockElement } }).document = {
      createElement: (tag: string) => new MockElement(tag),
    };
    const banner = new MockElement("div");

    expect(applyCompanionBanner(banner as unknown as HTMLElement, null, "https://polis.tw")).toBe(false);
    expect(banner.hidden).toBe(true);
    expect(banner.children).toHaveLength(0);

    expect(
      applyCompanionBanner(
        banner as unknown as HTMLElement,
        {
          note: "Unsafe links only",
          links: [
            { label: "XSS", url: "javascript:alert(1)" },
            { label: "Data", url: "data:text/html,<script>" },
            { label: "PlainHTTP", url: "http://audreyt.org/noema-pace" },
            { label: "ProtoRel", url: "//evil.example/foo" },
          ],
        },
        "https://polis.tw",
      ),
    ).toBe(false);
    expect(banner.hidden).toBe(true);

    expect(
      applyCompanionBanner(
        banner as unknown as HTMLElement,
        {
          note: "本場討論開放至 2026 年底 · 延伸閱讀",
          links: [
            { label: "Bad", url: "javascript:alert(1)" },
            { label: "無聊投影片之外", url: "https://audreyt.org/beyond-the-boring-slide?lang=zh-TW" },
            { label: "讓人民設定前沿 AI 的步調（Noema）", url: "https://audreyt.org/noema-pace?lang=zh-TW" },
          ],
        },
        "https://polis.tw",
      ),
    ).toBe(true);
    expect(banner.hidden).toBe(false);
    expect(banner.getAttribute("aria-label")).toBe("本場討論開放至 2026 年底 · 延伸閱讀");
    expect(banner.children).toHaveLength(2);
    const linksWrap = banner.children[1] as MockElement;
    expect(linksWrap.children).toHaveLength(2);
    const firstAnchor = linksWrap.children[0] as MockElement;
    const secondAnchor = linksWrap.children[1] as MockElement;
    expect(firstAnchor.getAttribute("href")).toBe("https://audreyt.org/beyond-the-boring-slide?lang=zh-TW");
    expect(firstAnchor.getAttribute("target")).toBe("_blank");
    expect(firstAnchor.getAttribute("rel")).toBe("noopener noreferrer");
    expect(secondAnchor.getAttribute("href")).toBe("https://audreyt.org/noema-pace?lang=zh-TW");
  });

  it("includes companionReading on GET /api/conversations/mmjan4nhog only when CANONICAL_HOST=polis.tw", async () => {
    const stub = {
      publicInfo: vi.fn().mockResolvedValue({
        id: "mmjan4nhog",
        title: "讓人類為 AI 設定步伐",
        description: "說明文字",
        lang: "zh-TW",
        status: "open",
        allowSubmissions: true,
        autoApprove: false,
        openData: true,
        altUrl: "",
        counts: { statements: 96, participants: 574, votes: 22598 },
        createdAt: 1000,
      }),
    };

    const envProd = {
      CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) },
      CANONICAL_HOST: "polis.tw",
    } as any;
    const resProd = await worker.fetch(
      new Request("https://polis.tw/api/conversations/mmjan4nhog?lang=zh-TW"),
      envProd,
      makeExecCtx(),
    );
    expect(resProd.status).toBe(200);
    const bodyProd = (await resProd.json()) as any;
    expect(bodyProd.companionReading).toEqual({
      note: "本場討論開放至 2026 年底 · 延伸閱讀",
      links: [
        { label: "無聊投影片之外", url: "https://audreyt.org/beyond-the-boring-slide?lang=zh-TW" },
        { label: "讓人民設定前沿 AI 的步調（Noema）", url: "https://audreyt.org/noema-pace?lang=zh-TW" },
      ],
    });

    const envDefault = {
      CONVERSATION: { getByName: vi.fn().mockReturnValue(stub) },
    } as any;
    const resDefault = await worker.fetch(
      new Request("https://polis.tw/api/conversations/mmjan4nhog?lang=zh-TW"),
      envDefault,
      makeExecCtx(),
    );
    expect(resDefault.status).toBe(200);
    const bodyDefault = (await resDefault.json()) as any;
    expect(bodyDefault.companionReading).toBeUndefined();
  });
});
