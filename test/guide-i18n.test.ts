import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { guideLinks } from "../public/js/home.js";
import { STRINGS, guideHref } from "../public/js/i18n.js";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const strings = STRINGS as Record<string, [string, string]>;
const codes = (JSON.parse(read("public/locales/index.json")) as Array<{ code: string }>).map((l) => l.code);
const guideKeys = Object.keys(strings).filter((key) => key.startsWith("g."));
const pages = { "public/guide.html": 0, "public/guide-en.html": 1 } as const;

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
  for (const m of html.matchAll(/<[^>]*\sdata-i18n-content="([^"]+)"[^>]*>/g)) {
    found.push({ key: m[1], text: decode(m[0].match(/\scontent="([^"]*)"/)?.[1] ?? "") });
  }
  return found;
}

/** 譯文裡的標記（<strong>、<a1>⋯），排序後比對。 */
const tags = (text: string) => (text.match(/<\/?(?:strong|a\d)>/g) ?? []).sort();
/** 設定項目名稱：首頁表單標籤括號前的文字。 */
const optionName = (label: string) => label.split(/\s*[(（]/)[0];

describe("實務指南多語：每個語言都有每個鍵", () => {
  it("字串表有指南的鍵", () => {
    expect(codes).toHaveLength(31);
    expect(guideKeys.length).toBeGreaterThan(50);
  });

  it.each(codes)("%s 具備指南用到的每一個鍵，標記與原文一致", (code) => {
    const dict = dictionary(code);
    const used = Object.keys(pages).flatMap((page) => staticTexts(read(page)).map(({ key }) => key));
    // 簡體中文沿用正體中文的粗體位置，其餘語言比照英文
    const reference = code === "zh-TW" || code === "zh-CN" ? 0 : 1;
    for (const key of new Set([...guideKeys, ...used])) {
      expect(typeof dict[key], `${code} 缺少 ${key}`).toBe("string");
      if (key === "nav.zhName") continue;
      expect(dict[key].trim(), `${code} ${key} 是空的`).not.toBe("");
      if (!key.startsWith("g.")) continue;
      expect(tags(dict[key]), `${code} ${key}`).toEqual(tags(strings[key][reference]));
      const leftover = dict[key].replace(/<(strong|a\d)>[^<]+<\/\1>/g, "");
      expect(leftover, `${code} ${key} 有不成對或巢狀的標記`).not.toMatch(/[<>]/);
    }
  });

  it.each(codes)("%s 的設定名稱與首頁表單一致", (code) => {
    const dict = dictionary(code);
    const pairs = [
      ["g.setAutoApprove", "h.autoApprove"],
      ["g.setAllow", "h.allowSubmissions"],
      ["g.setOpenData", "h.openData"],
    ];
    if (code === "zh-TW" || code === "en") return; // 中英文原稿另有措辭，不強制
    for (const [guideKey, formKey] of pairs) {
      const bold = dict[guideKey].match(/<strong>(.*?)<\/strong>/)?.[1];
      expect(bold, `${code} ${guideKey}`).toBe(optionName(dict[formKey]));
    }
    expect(dict["g.how4"]).toContain(dict["r.diverseTensionsTitle"]);
  });

  it.each(codes)("%s 首頁不再說指南只有英文版", (code) => {
    const more = dictionary(code)["h.stepsMore"];
    const after = more.slice(more.indexOf("</a1>") + 5);
    expect(after, code).not.toMatch(/[(（]/);
  });
});

describe("實務指南多語：靜態頁面", () => {
  it.each(Object.entries(pages))("%s 的靜態文字與字串表逐字相同", (page, index) => {
    const texts = staticTexts(read(page));
    expect(texts.length).toBeGreaterThan(55);
    for (const { key, text } of texts) {
      expect(strings[key], `${page} 用了不存在的鍵 ${key}`).toBeDefined();
      expect(strings[key][index], `${page} ${key}`).toBe(text);
    }
  });

  it("字串表裡的指南鍵都有用到", () => {
    for (const page of Object.keys(pages)) {
      const used = new Set(staticTexts(read(page)).map(({ key }) => key));
      expect(guideKeys.filter((key) => !used.has(key)), page).toEqual([]);
    }
  });

  it("兩頁都載入 guide.js、語言選單與方法說明錨點", () => {
    for (const page of Object.keys(pages)) {
      const html = read(page);
      expect(html).toContain('<script type="module" src="/js/guide.js"></script>');
      expect(html).toContain('id="lang-switch"');
      expect(html).toContain('id="how-it-works"');
    }
  });

  it("中英文指南寫死的連結就是該語言會套用的連結", () => {
    for (const [page, index] of Object.entries(pages)) {
      const links = guideLinks(index === 0 ? "zh-TW" : "en") as Record<string, string>;
      const found = [...read(page).matchAll(/href="([^"]*)" data-link="(\w+)"/g)];
      expect(new Set(found.map((m) => m[2]))).toEqual(new Set(Object.keys(links)));
      for (const [, href, name] of found) expect(href, `${page} ${name}`).toBe(links[name]);
    }
  });
});

describe("實務指南多語：連結跟著語言走", () => {
  it("guideHref 對應公開路由", () => {
    expect(guideHref("zh-TW")).toBe("/guide");
    expect(guideHref("en")).toBe("/en/guide");
    expect(guideHref("ja")).toBe("/guide?lang=ja");
    expect(guideHref("zh-CN")).toBe("/guide?lang=zh-CN");
  });

  it("各語言指南連回同語言的首頁與示範", () => {
    expect(guideLinks("ar")).toEqual({
      home: "/?lang=ar",
      create: "/?lang=ar#create",
      demoReport: "/r/hc4jr84mya?lang=ar",
      otherLanguage: "/en/guide",
    });
    expect(guideLinks("zh-CN").demoReport).toBe("/r/o56v53wbwv?lang=zh-CN");
  });
});
