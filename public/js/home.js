// 首頁與實務指南的語言：套用譯文、讓站內連結跟著語言走，並依譯文長度調整首頁示意圖。
import { guideHref, homeHref, initI18n, isRtl, mountLangSwitch, normalizeLocale } from "./i18n.js";

const DEMO_ZH = { report: "/r/o56v53wbwv", vote: "/c/o56v53wbwv" };
const DEMO_EN = { report: "/r/hc4jr84mya", vote: "/c/hc4jr84mya" };

/** 首頁各連結在指定語言下的網址。示範只有中英兩場，中文以外一律用英文那場。 */
export function homeLinks(lang) {
  const chinese = lang === "zh-TW" || lang === "zh-CN";
  const demo = chinese ? DEMO_ZH : DEMO_EN;
  const query = lang === "zh-TW" ? "" : `?lang=${lang}`;
  return {
    explore: `/explore${query}`,
    guide: guideHref(lang),
    demoReport: `${demo.report}${query}`,
    demoVote: `${demo.vote}${query}`,
    otherLanguage: lang === "en" ? "/?lang=zh-TW" : "/en",
  };
}

/** 實務指南各連結在指定語言下的網址。 */
export function guideLinks(lang) {
  const home = homeHref(lang);
  return {
    home,
    create: `${home}#create`,
    demoReport: homeLinks(lang).demoReport,
    otherLanguage: lang === "en" ? "/guide?lang=zh-TW" : "/en/guide",
  };
}

/** 新討論的分享連結帶上建立者的語言，讓參與者直接看到同一種介面。 */
export function shareUrls(urls, origin, lang) {
  const query = lang === "zh-TW" ? "" : `?lang=${lang}`;
  return {
    participate: `${origin}${urls.participate}${query}`,
    report: `${origin}${urls.report}${query}`,
    admin: `${origin}${urls.admin.replace("#", `${query}#`)}`,
  };
}

const FIGURE_WIDTH = 380;

// 示意圖以中英文字長度繪製；其他語言的標籤較長時放寬底框，仍放不下就縮小字級。
function fitFigure(svg, rtl) {
  const card = svg.querySelector("#figure-common");
  const agree = card.querySelector("rect");
  for (const rect of svg.querySelectorAll("rect.pill")) {
    const text = rect.nextElementSibling;
    const width = Number(rect.getAttribute("width"));
    const needed = Math.ceil(text.getComputedTextLength()) + 12;
    if (needed <= width) continue;
    const right = Number(rect.getAttribute("x")) + width;
    const center = rect === agree ? right - needed / 2 : Number(text.getAttribute("x"));
    rect.setAttribute("width", String(needed));
    rect.setAttribute("x", String(center - needed / 2));
    text.setAttribute("x", String(center));
  }
  const [label, statement] = card.querySelectorAll("text.line");
  const space = Number(agree.getAttribute("x")) - Number(statement.getAttribute("x")) - 8;
  const length = statement.getComputedTextLength();
  if (length > space) {
    const size = Number(statement.getAttribute("font-size"));
    statement.setAttribute("font-size", (size * (space / length)).toFixed(2));
  }
  if (!rtl) return;
  // 由右至左：共識卡片左右對調
  for (const node of [label, statement, agree.nextElementSibling]) {
    node.setAttribute("x", String(FIGURE_WIDTH - Number(node.getAttribute("x"))));
  }
  agree.setAttribute("x", String(FIGURE_WIDTH - Number(agree.getAttribute("x")) - Number(agree.getAttribute("width"))));
}

/** 套用譯文、改寫站內連結並掛上語言選單；回傳實際使用的語言。 */
export async function localizePage(linksFor) {
  // /en 與 /en/guide 沒有指定 ?lang= 時固定為英文；其餘依 ?lang=、上次選擇與瀏覽器語言決定
  const requested = normalizeLocale(new URLSearchParams(location.search).get("lang"));
  const pinned = !requested && document.documentElement.lang === "en" ? "en" : undefined;
  const lang = await initI18n(pinned);
  const links = linksFor(lang);
  for (const node of document.querySelectorAll("a[data-link]")) {
    node.setAttribute("href", links[node.dataset.link]);
  }
  for (const node of document.querySelectorAll("[data-lang-only]")) {
    node.hidden = node.dataset.langOnly !== lang;
  }
  mountLangSwitch(document.getElementById("lang-switch"));
  return lang;
}

export async function startHome() {
  const lang = await localizePage(homeLinks);
  fitFigure(document.querySelector(".hero-figure svg"), isRtl(lang));
}
