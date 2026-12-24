import { describe, expect, it, afterEach } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  STRINGS,
  LOCALES,
  SUPPORTED_LOCALES,
  normalizeLocale,
  isRtl,
  currentLang,
  initI18n,
  t,
  applyI18n,
  mountLangSwitch,
} from "../public/js/i18n.js";
import {
  applyAltBanner,
  parseSafeAltUrl,
  sanitizeLocalVotes,
  sanitizePendingVotes,
} from "../public/js/common.js";
import { validateI18n, EXPECTED_LOCALES, EXPECTED_RTL } from "../scripts/validate-i18n.mjs";

const origDoc = globalThis.document;
const origLoc = globalThis.location;
const origNav = globalThis.navigator;
const origFetch = globalThis.fetch;

afterEach(() => {
  if (origDoc === undefined) delete (globalThis as Record<string, unknown>).document;
  else globalThis.document = origDoc;

  if (origLoc === undefined) delete (globalThis as Record<string, unknown>).location;
  else globalThis.location = origLoc;

  if (origNav === undefined) delete (globalThis as Record<string, unknown>).navigator;
  else Object.defineProperty(globalThis, "navigator", { value: origNav, configurable: true });

  if (origFetch === undefined) delete (globalThis as Record<string, unknown>).fetch;
  else globalThis.fetch = origFetch;
});

describe("i18n pack validation", () => {
  it("passes validateI18n across all 31 canonical locales with 100% key and placeholder parity", () => {
    const res = validateI18n();
    expect(res.errors).toEqual([]);
    expect(res.ok).toBe(true);
    expect(res.localeCount).toBe(31);
    expect(SUPPORTED_LOCALES).toHaveLength(31);
    expect(LOCALES).toHaveLength(31);
    for (const code of EXPECTED_LOCALES) {
      expect(SUPPORTED_LOCALES).toContain(code);
    }
  });

  it("sets RTL strictly for ar, fa, he, ur and LTR for the other 27 locales", () => {
    for (const code of EXPECTED_LOCALES) {
      expect(isRtl(code)).toBe(EXPECTED_RTL.has(code));
    }
    expect(isRtl("ar-EG")).toBe(true);
    expect(isRtl("fa-IR")).toBe(true);
    expect(isRtl("he-IL")).toBe(true);
    expect(isRtl("ur-PK")).toBe(true);
    expect(isRtl("zh-TW")).toBe(false);
    expect(isRtl("ja")).toBe(false);
  });
});

describe("BCP-47 locale matching", () => {
  it("normalizes Chinese variants, Portuguese, legacy codes, and base tags", () => {
    expect(normalizeLocale("zh")).toBe("zh-TW");
    expect(normalizeLocale("zh-TW")).toBe("zh-TW");
    expect(normalizeLocale("zh-HK")).toBe("zh-TW");
    expect(normalizeLocale("zh-Hant")).toBe("zh-TW");
    expect(normalizeLocale("zh-Hant-HK")).toBe("zh-TW");
    expect(normalizeLocale("zh-MO")).toBe("zh-TW");

    expect(normalizeLocale("zh-CN")).toBe("zh-CN");
    expect(normalizeLocale("zh-SG")).toBe("zh-CN");
    expect(normalizeLocale("zh-Hans")).toBe("zh-CN");
    expect(normalizeLocale("zh-Hans-SG")).toBe("zh-CN");
    expect(normalizeLocale("zh_CN")).toBe("zh-CN");

    expect(normalizeLocale("pt")).toBe("pt-BR");
    expect(normalizeLocale("pt-PT")).toBe("pt-BR");
    expect(normalizeLocale("pt-BR")).toBe("pt-BR");

    expect(normalizeLocale("es-419")).toBe("es");
    expect(normalizeLocale("fr-CA")).toBe("fr");
    expect(normalizeLocale("ar-SA")).toBe("ar");
    expect(normalizeLocale("en-GB")).toBe("en");
    expect(normalizeLocale("sr-RS")).toBe("sr");
    expect(normalizeLocale("sr-Latn")).toBe("sr");
    expect(normalizeLocale("sr-Cyrl")).toBe("sr");
    expect(normalizeLocale("fil-PH")).toBe("tl");
    expect(normalizeLocale("iw")).toBe("he");
    expect(normalizeLocale("in")).toBe("id");
    expect(normalizeLocale("eo")).toBeNull();
  });

  it("currentLang respects ?lang=, navigator.languages, and /en path", () => {
    Object.defineProperty(globalThis, "location", {
      value: { search: "?lang=ar-EG", pathname: "/c/abc1234567", href: "https://polis.tw/c/abc1234567?lang=ar-EG" },
      configurable: true,
    });
    expect(currentLang()).toBe("ar");

    Object.defineProperty(globalThis, "location", {
      value: { search: "", pathname: "/en", href: "https://polis.tw/en" },
      configurable: true,
    });
    Object.defineProperty(globalThis, "navigator", {
      value: { languages: ["ca-ES"], language: "ca-ES" },
      configurable: true,
    });
    expect(currentLang()).toBe("en");

    Object.defineProperty(globalThis, "location", {
      value: { search: "", pathname: "/", href: "https://polis.tw/" },
      configurable: true,
    });
    Object.defineProperty(globalThis, "navigator", {
      value: { languages: ["sw-KE", "en-US"], language: "sw-KE" },
      configurable: true,
    });
    expect(currentLang()).toBe("sw");
  });
});

describe("initI18n, t(), applyI18n, and mountLangSwitch", () => {
  function makeMockDoc() {
    const elements: Array<{
      tagName: string;
      dataset: Record<string, string>;
      attrs: Record<string, string>;
      children: unknown[];
      textContent: string;
      className: string;
      value: string;
      selected: boolean;
      listeners: Record<string, Array<() => void>>;
      setAttribute(k: string, v: string): void;
      append(...nodes: unknown[]): void;
      replaceChildren(...nodes: unknown[]): void;
      addEventListener(ev: string, fn: () => void): void;
    }> = [];

    const makeEl = (tagName: string) => {
      const el = {
        tagName,
        dataset: {} as Record<string, string>,
        attrs: {} as Record<string, string>,
        children: [] as unknown[],
        textContent: "",
        className: "",
        value: "",
        selected: false,
        listeners: {} as Record<string, Array<() => void>>,
        setAttribute(k: string, v: string) {
          this.attrs[k] = v;
        },
        append(...nodes: unknown[]) {
          this.children.push(...nodes);
        },
        replaceChildren(...nodes: unknown[]) {
          this.children = [...nodes];
        },
        addEventListener(ev: string, fn: () => void) {
          this.listeners[ev] = this.listeners[ev] || [];
          this.listeners[ev].push(fn);
        },
      };
      elements.push(el);
      return el;
    };

    return {
      documentElement: { lang: "zh-Hant", dir: "ltr" },
      createElement: makeEl,
      querySelectorAll: () => [],
      getElementById: () => null,
    };
  }

  it("loads external locale JSON, sets dir=rtl for Arabic, and interpolates variables", async () => {
    const doc = makeMockDoc();
    (globalThis as Record<string, unknown>).document = doc;
    const arJson = JSON.parse(readFileSync(resolve(process.cwd(), "public/locales/ar.json"), "utf8"));
    globalThis.fetch = (async () => ({ ok: true, json: async () => arJson })) as unknown as typeof fetch;

    const active = await initI18n("ar");
    expect(active).toBe("ar");
    expect(doc.documentElement.lang).toBe("ar");
    expect(doc.documentElement.dir).toBe("rtl");
    expect(t("p.agree")).toBe(arJson["p.agree"]);
    const prog = t("p.progress", { voted: 3, total: 18 });
    expect(prog).toContain("3");
    expect(prog).toContain("18");
    expect(prog).not.toContain("{voted}");
    expect(prog).not.toContain("{total}");
  });

  it("falls back gracefully to English when locale fetch fails", async () => {
    const doc = makeMockDoc();
    (globalThis as Record<string, unknown>).document = doc;
    globalThis.fetch = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;

    const active = await initI18n("am");
    expect(active).toBe("am");
    expect(doc.documentElement.lang).toBe("am");
    expect(doc.documentElement.dir).toBe("ltr");
    expect(t("p.agree")).toBe(STRINGS["p.agree"][1]);

    // Restore to zh-TW after test
    await initI18n("zh-TW");
    applyI18n(doc as unknown as Document);
    expect(doc.documentElement.lang).toBe("zh-TW");
  });

  it("mountLangSwitch renders all 31 native autonyms in an accessible <select>", async () => {
    const doc = makeMockDoc();
    (globalThis as Record<string, unknown>).document = doc;
    await initI18n("en");
    const host = doc.createElement("span");
    mountLangSwitch(host as unknown as HTMLElement);
    expect(host.children).toHaveLength(1);
    const select = host.children[0] as ReturnType<typeof doc.createElement>;
    expect(select.tagName).toBe("select");
    expect(select.attrs["aria-label"]).toBe(STRINGS["app.switchLang"][1]);
    expect(select.children).toHaveLength(31);
    const nativeNames = (select.children as Array<ReturnType<typeof doc.createElement>>).map((o) => o.textContent);
    expect(nativeNames).toContain("臺灣華文");
    expect(nativeNames).toContain("English");
    expect(nativeNames).toContain("العربية");
    expect(nativeNames).toContain("Kiswahili");
    expect(nativeNames).toContain("አማርኛ");
    expect(nativeNames).toContain("Српски");
  });

  it("does not expand $-replacement patterns such as $& or $$ in t() interpolation (M-67)", async () => {
    const doc = makeMockDoc();
    (globalThis as Record<string, unknown>).document = doc;
    await initI18n("en");
    const payload = "$& $$ $` $' $1";
    const rendered = t("x.totalFiltered", { n: 2, q: payload });
    expect(rendered).toContain(payload);
    expect(rendered).not.toContain("{q}");

    await initI18n("zh-TW");
    const renderedZh = t("x.totalFiltered", { n: 3, q: "$&" });
    expect(renderedZh).toBe("符合「$&」的有 3 場");
  });
});

describe("frontend security helpers & static invariants", () => {
  it("parseSafeAltUrl rejects protocol-relative, backslash, non-https, and userinfo URLs, and flags external hosts (M-24)", () => {
    const origin = "https://polis.tw";
    expect(parseSafeAltUrl("//evil.example/phish", origin)).toBeNull();
    expect(parseSafeAltUrl("/\\evil.example/phish", origin)).toBeNull();
    expect(parseSafeAltUrl("\\evil.example", origin)).toBeNull();
    expect(parseSafeAltUrl("javascript:alert(1)", origin)).toBeNull();
    expect(parseSafeAltUrl("http://evil.example/c/1234567890", origin)).toBeNull();
    expect(parseSafeAltUrl("https://polis.tw@evil.example/c/1234567890", origin)).toBeNull();
    expect(parseSafeAltUrl("/c/abc 123", origin)).toBeNull();
    expect(parseSafeAltUrl("", origin)).toBeNull();
    expect(parseSafeAltUrl(null as unknown as string, origin)).toBeNull();

    expect(parseSafeAltUrl("/c/hc4jr84mya?lang=en", origin)).toEqual({
      href: "/c/hc4jr84mya?lang=en",
      hostname: "polis.tw",
      isExternal: false,
    });
    expect(parseSafeAltUrl("https://polis.tw/c/hc4jr84mya?lang=en", origin)).toEqual({
      href: "https://polis.tw/c/hc4jr84mya?lang=en",
      hostname: "polis.tw",
      isExternal: false,
    });
    expect(parseSafeAltUrl("https://other.example.org/c/abc1234567", origin)).toEqual({
      href: "https://other.example.org/c/abc1234567",
      hostname: "other.example.org",
      isExternal: true,
    });
  });

  it("applyAltBanner displays external hostname and hides unsafe altUrl (M-24)", async () => {
    await initI18n("en");
    const makeMockBanner = () => ({
      hidden: true,
      classList: {
        toggle(_cls: string, force: boolean) {
          banner.hidden = force;
        },
      },
    });
    const banner = makeMockBanner();
    const link = {
      href: "",
      textContent: "",
      attrs: {} as Record<string, string>,
      setAttribute(k: string, v: string) {
        this.attrs[k] = v;
      },
      removeAttribute(k: string) {
        delete this.attrs[k];
        if (k === "href") this.href = "";
      },
    };

    expect(applyAltBanner(banner as unknown as HTMLElement, link as unknown as HTMLAnchorElement, "//evil.example", "https://polis.tw")).toBe(false);
    expect(banner.hidden).toBe(true);
    expect(link.href).toBe("");

    expect(applyAltBanner(banner as unknown as HTMLElement, link as unknown as HTMLAnchorElement, "https://partner.example.org/c/abc", "https://polis.tw")).toBe(true);
    expect(banner.hidden).toBe(false);
    expect(link.href).toBe("https://partner.example.org/c/abc");
    expect(link.textContent).toContain("partner.example.org");
    expect(link.attrs.rel).toBe("noopener noreferrer");

    expect(applyAltBanner(banner as unknown as HTMLElement, link as unknown as HTMLAnchorElement, "/c/abc1234567", "https://polis.tw")).toBe(true);
    expect(banner.hidden).toBe(false);
    expect(link.href).toBe("/c/abc1234567");
    expect(link.textContent).toBe(STRINGS["app.altBanner"][1]);
    expect(link.attrs.rel).toBeUndefined();
  });

  it("sanitizePendingVotes and sanitizeLocalVotes strip null and malformed entries (M-67)", () => {
    const sanitized = sanitizePendingVotes([
      null,
      undefined,
      "bad",
      42,
      [],
      { sid: 0, value: 1, ts: 100 },
      { sid: -3, value: 1, ts: 100 },
      { sid: 1.5, value: 1, ts: 100 },
      { sid: "2", value: 1, ts: 100 },
      { sid: 2, value: 2, ts: 100 },
      { sid: 3, value: "1", ts: 100 },
      { sid: 4, value: 1, ts: 1234 },
      { sid: 5, value: -1, ts: 5678, unavailableRetries: 1 },
      { sid: 6, value: 0 },
    ]);
    expect(sanitized).toHaveLength(3);
    expect(sanitized[0]).toEqual({ sid: 4, value: 1, ts: 1234 });
    expect(sanitized[1]).toEqual({ sid: 5, value: -1, ts: 5678, unavailableRetries: 1 });
    expect(sanitized[2].sid).toBe(6);
    expect(sanitized[2].value).toBe(0);
    expect(Number.isFinite(sanitized[2].ts)).toBe(true);

    expect(sanitizePendingVotes(null)).toEqual([]);
    expect(sanitizePendingVotes({ sid: 1, value: 1 })).toEqual([]);

    expect(
      sanitizeLocalVotes({
        "1": 1,
        "2": -1,
        "3": 0,
        "0": 1,
        "-1": 1,
        "01": 1,
        bad: 1,
        "4": 2,
        "5": "1",
      }),
    ).toEqual({ "1": 1, "2": -1, "3": 0 });
  });

  it("enforces zero innerHTML, zero inline style:, zero ?token=, and required security assets", () => {
    const root = process.cwd();
    const jsDir = resolve(root, "public/js");
    for (const file of readdirSync(jsDir).filter((f) => f.endsWith(".js"))) {
      const src = readFileSync(resolve(jsDir, file), "utf8");
      expect(src, `${file} must not use innerHTML`).not.toContain("innerHTML");
      expect(
        /el\(\s*["'][a-z0-9]+["']\s*,\s*\{[^}]*\bstyle\s*:/i.test(src),
        `${file} must not pass inline style: to el()`,
      ).toBe(false);
    }

    const publicDir = resolve(root, "public");
    for (const file of readdirSync(publicDir).filter((f) => f.endsWith(".html"))) {
      const html = readFileSync(resolve(publicDir, file), "utf8");
      expect(html, `${file} must not contain inline style= attributes`).not.toMatch(/\sstyle\s*=/i);
    }

    // M-21 & M-42: admin.js strips #token synchronously before initI18n, masks admin link, uses Bearer + Blob CSVs
    const adminJs = readFileSync(resolve(root, "public/js/admin.js"), "utf8");
    const adminHtml = readFileSync(resolve(root, "public/admin.html"), "utf8");
    expect(adminJs).not.toContain("?token=");
    expect(adminHtml).not.toContain("?token=");
    expect(adminJs.indexOf("loadToken()")).toBeLessThan(adminJs.indexOf("await initI18n()"));
    expect(adminJs).toContain("history.replaceState");
    expect(adminJs).toContain("URL.createObjectURL");
    expect(adminJs).toContain("URL.revokeObjectURL");
    expect(adminJs).toContain("authHeaders()");
    expect(adminHtml).toContain('id="reveal-admin-url"');
    expect(adminHtml).toContain('id="copy-admin-url"');
    expect(adminHtml).toContain('id="cohost-access"');

    // H1, M-15, M-66: participate.js admission + Turnstile + openData banner + clear local votes
    const participateJs = readFileSync(resolve(root, "public/js/participate.js"), "utf8");
    const participateHtml = readFileSync(resolve(root, "public/participate.html"), "utf8");
    expect(participateJs).toContain("polis-serverless:admission:");
    expect(participateJs).toContain("/admit");
    expect(participateJs).toContain("X-Polis-Admission");
    expect(participateJs).toContain("admission_required");
    expect(participateJs).toContain("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit");
    expect(participateHtml).toContain('id="open-data-banner"');
    expect(participateHtml).toContain('id="clear-local-votes"');
    expect(participateHtml).toContain('id="turnstile-container"');

    // M-48 & M-50: _headers and .assetsignore
    const headersPath = resolve(root, "public/_headers");
    const ignorePath = resolve(root, "public/.assetsignore");
    expect(existsSync(headersPath)).toBe(true);
    expect(existsSync(ignorePath)).toBe(true);
    const headersTxt = readFileSync(headersPath, "utf8");
    expect(headersTxt).toContain("X-Content-Type-Options: nosniff");
    expect(headersTxt).toContain("Referrer-Policy: no-referrer");
    expect(headersTxt).toContain("X-Frame-Options: DENY");
    expect(headersTxt).toContain("Content-Security-Policy:");
    expect(headersTxt).toContain("https://challenges.cloudflare.com");
    const ignoreTxt = readFileSync(ignorePath, "utf8");
    expect(ignoreTxt).toContain("*.md");
    expect(ignoreTxt).toContain("**/*.md");
    expect(ignoreTxt).toContain("*.map");
    expect(ignoreTxt).toContain(".DS_Store");
  });
});
