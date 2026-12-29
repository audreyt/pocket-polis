import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { homeLinks, shareUrls } from "../public/js/home.js";
import { STRINGS, applyI18n, homeHref, initI18n, normalizeLocale } from "../public/js/i18n.js";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const strings = STRINGS as Record<string, [string, string]>;
const codes = (JSON.parse(read("public/locales/index.json")) as Array<{ code: string }>).map((l) => l.code);
const homeKeys = Object.keys(strings).filter((key) => key.startsWith("h."));
const pages = { "public/index.html": 0, "public/en.html": 1 } as const;

/** 某語言的完整字典：中英文內嵌於 i18n.js，其餘讀語言檔本身，不經英文後備。 */
function dictionary(code: string): Record<string, string> {
  if (code === "zh-TW" || code === "en") {
    const index = code === "zh-TW" ? 0 : 1;
    return Object.fromEntries(Object.entries(strings).map(([key, pair]) => [key, pair[index]]));
  }
  return JSON.parse(read(`public/locales/${code}.json`));
}

const decode = (html: string) => html.replaceAll("&#10;", "\n").replaceAll("&quot;", '"').replaceAll("&amp;", "&");

/** 頁面上標了 data-i18n* 的靜態文字，連結改寫成 <a1>、<a2>⋯ 以便和譯文比對。 */
function staticTexts(html: string): Array<{ key: string; text: string }> {
  const found: Array<{ key: string; text: string }> = [];
  for (const m of html.matchAll(/<(\w+)[^>]*\sdata-i18n(?:-rich)?="([^"]+)"[^>]*>([\s\S]*?)<\/\1>/g)) {
    let n = 0;
    const text = m[3].replace(/<a [^>]*>([^<]*)<\/a>/g, (_all, inner) => `<a${++n}>${inner}</a${n}>`);
    found.push({ key: m[2], text: decode(text) });
  }
  for (const attr of ["placeholder", "content"]) {
    for (const m of html.matchAll(new RegExp(`<[^>]*\\sdata-i18n-${attr}="([^"]+)"[^>]*>`, "g"))) {
      const value = m[0].match(new RegExp(`\\s${attr}="([^"]*)"`));
      found.push({ key: m[1], text: decode(value?.[1] ?? "") });
    }
  }
  return found;
}

const anchors = (text: string) => (text.match(/<a\d>/g) ?? []).sort();

describe("首頁多語：每個語言都有每個新鍵", () => {
  it("index.json 列出的語言全數涵蓋", () => {
    expect(codes).toHaveLength(31);
    expect(homeKeys.length).toBeGreaterThan(80);
  });

  it.each(codes)("%s 具備首頁用到的每一個鍵", (code) => {
    const dict = dictionary(code);
    const used = Object.keys(pages).flatMap((page) => staticTexts(read(page)).map(({ key }) => key));
    for (const key of new Set([...homeKeys, ...used])) {
      expect(typeof dict[key], `${code} 缺少 ${key}`).toBe("string");
      if (key !== "nav.zhName") expect(dict[key].trim(), `${code} ${key} 是空的`).not.toBe("");
    }
  });

  it.each(codes)("%s 的連結與標記和頁面一致", (code) => {
    const dict = dictionary(code);
    for (const key of homeKeys) {
      expect(anchors(dict[key]), `${code} ${key}`).toEqual(anchors(strings[key][1]));
      const leftover = dict[key].replace(/<(strong|code|a\d)>[^<]+<\/\1>/g, "");
      expect(leftover, `${code} ${key} 有不成對的標記`).not.toMatch(/[<>]/);
    }
  });

  it.each(codes)("%s 沿用該語言既有的用詞", (code) => {
    const dict = dictionary(code);
    // 議題列表頁教人展開哪一段、勾選哪一項，名稱必須和首頁表單上的一樣
    expect(dict["x.emptyHint"]).toContain(dict["h.settings"]);
    const option = dict["h.openData"].split(/\s*[(（]/)[0];
    expect(dict["x.emptyHint"]).toContain(option);
    expect(dict["h.faqTopicsA"]).toContain(option);
    expect(dict["h.faqIdentityA"]).toContain(dict["p.clearLocalVotes"]);
    for (const key of ["h.openData", "h.faqTopicsA", "h.faqRulesA", "h.footerLinks"]) {
      expect(dict[key], `${code} ${key}`).toContain(`<a1>${dict["x.navLink"]}</a1>`);
    }
    expect(dict["h.createdParticipate"]).toContain(dict["a.participateLink"]);
    expect(dict["h.createdReport"]).toContain(dict["a.reportLink"]);
  });
});

describe("首頁多語：靜態頁面", () => {
  it.each(Object.entries(pages))("%s 的靜態文字與字串表逐字相同", (page, index) => {
    const texts = staticTexts(read(page));
    expect(texts.length).toBeGreaterThan(90);
    for (const { key, text } of texts) {
      expect(strings[key], `${page} 用了不存在的鍵 ${key}`).toBeDefined();
      expect(strings[key][index], `${page} ${key}`).toBe(text);
    }
  });

  it("字串表裡的首頁鍵都有用到", () => {
    const used = new Set(staticTexts(read("public/index.html")).map(({ key }) => key));
    expect(homeKeys.filter((key) => !used.has(key))).toEqual(["h.createFail"]);
  });
});

describe("首頁多語：連結跟著語言走", () => {
  it("新討論的三個連結以建立者的語言開啟，管理金鑰仍留在 # 之後", () => {
    const urls = { participate: "/c/abc1234567", report: "/r/abc1234567", admin: "/a/abc1234567#token=k" };
    for (const code of codes) {
      const share = shareUrls(urls, "https://polis.tw", code);
      if (code === "zh-TW") {
        expect(share.participate).toBe("https://polis.tw/c/abc1234567");
        continue;
      }
      for (const link of Object.values(share)) {
        expect(normalizeLocale(new URL(link).searchParams.get("lang"))).toBe(code);
      }
      expect(new URL(share.admin).hash).toBe("#token=k");
    }
    expect(shareUrls(urls, "https://polis.tw", "ja")).toEqual({
      participate: "https://polis.tw/c/abc1234567?lang=ja",
      report: "https://polis.tw/r/abc1234567?lang=ja",
      admin: "https://polis.tw/a/abc1234567?lang=ja#token=k",
    });
  });

  it("中英文首頁寫死的連結就是該語言會套用的連結", () => {
    for (const [page, index] of Object.entries(pages)) {
      const links = homeLinks(index === 0 ? "zh-TW" : "en") as Record<string, string>;
      const found = [...read(page).matchAll(/href="([^"]*)" data-link="(\w+)"/g)];
      expect(new Set(found.map((m) => m[2]))).toEqual(new Set(Object.keys(links)));
      for (const [, href, name] of found) expect(href, `${page} ${name}`).toBe(links[name]);
    }
  });

  it("回首頁的連結維持語言", () => {
    expect(homeHref("zh-TW")).toBe("/");
    expect(homeHref("en")).toBe("/en");
    expect(homeHref("ar")).toBe("/?lang=ar");
  });
});

describe("含連結的譯文", () => {
  const origDoc = globalThis.document;
  afterEach(async () => {
    globalThis.document = origDoc;
    await initI18n("zh-TW");
  });

  it("沿用頁面既有的連結節點，重複套用也不會弄丟", async () => {
    const link = { textContent: "舊", href: "/explore" };
    const node = {
      dataset: { i18nRich: "h.openData" },
      children: [] as unknown[],
      querySelectorAll: () => [link],
      replaceChildren(...nodes: unknown[]) {
        this.children = nodes;
      },
    };
    const doc = {
      documentElement: { lang: "", dir: "" },
      querySelectorAll: (selector: string) => (selector === "[data-i18n-rich]" ? [node] : []),
      getElementById: () => null,
    };
    (globalThis as Record<string, unknown>).document = doc;
    await initI18n("en");
    applyI18n(doc as unknown as Document);
    expect(node.children).toHaveLength(3);
    expect(node.children[1]).toBe(link);
    expect(link).toEqual({ textContent: "Community topics", href: "/explore" });
  });
});
