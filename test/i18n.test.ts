import { describe, expect, it, afterEach } from "vitest";
import { readFileSync } from "node:fs";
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
  it("passes validateI18n across all 30 canonical locales with 100% key and placeholder parity", () => {
    const res = validateI18n();
    expect(res.errors).toEqual([]);
    expect(res.ok).toBe(true);
    expect(res.localeCount).toBe(30);
    expect(SUPPORTED_LOCALES).toHaveLength(30);
    expect(LOCALES).toHaveLength(30);
    for (const code of EXPECTED_LOCALES) {
      expect(SUPPORTED_LOCALES).toContain(code);
    }
  });

  it("sets RTL strictly for ar, fa, he, ur and LTR for the other 26 locales", () => {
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

  it("mountLangSwitch renders all 30 native autonyms in an accessible <select>", async () => {
    const doc = makeMockDoc();
    (globalThis as Record<string, unknown>).document = doc;
    await initI18n("en");
    const host = doc.createElement("span");
    mountLangSwitch(host as unknown as HTMLElement);
    expect(host.children).toHaveLength(1);
    const select = host.children[0] as ReturnType<typeof doc.createElement>;
    expect(select.tagName).toBe("select");
    expect(select.attrs["aria-label"]).toBe(STRINGS["app.switchLang"][1]);
    expect(select.children).toHaveLength(30);
    const nativeNames = (select.children as Array<ReturnType<typeof doc.createElement>>).map((o) => o.textContent);
    expect(nativeNames).toContain("繁體中文");
    expect(nativeNames).toContain("English");
    expect(nativeNames).toContain("العربية");
    expect(nativeNames).toContain("Kiswahili");
    expect(nativeNames).toContain("አማርኛ");
  });
});
