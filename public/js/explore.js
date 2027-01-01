// not Bend: DOM and fetch adapter for the existing metadata translation endpoint.
import { api, el, formatNumber, formatTime, show } from "./common.js";
import { applyI18n, homeHref, initI18n, lang, mountLangSwitch, t } from "./i18n.js";

const listNode = document.getElementById("directory-list");
const countNode = document.getElementById("result-count");
const errorNode = document.getElementById("load-error");
const moreButton = document.getElementById("load-more");
const form = document.getElementById("filter-form");
const searchInput = document.getElementById("search-input");
const statusSelect = document.getElementById("status-select");

function currentLangQuery() {
  return lang === "zh-TW" ? "" : `?lang=${encodeURIComponent(lang)}`;
}

const state = { q: "", status: "all", cursor: null, total: 0, loading: false };

/** 同時進行的翻譯請求上限，避免一次載入整頁就塞滿後端。 */
const MAX_TRANSLATIONS = 3;
const translationJobs = new WeakMap();
const translationQueue = [];
let activeTranslations = 0;
let translationController = new AbortController();

/** 卡片接近可視範圍才翻譯；瀏覽器不支援時為 null，改為直接排入佇列。 */
const cardObserver =
  typeof IntersectionObserver === "function"
    ? new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            // 已被換掉的卡片可能還有未送達的通知，略過即可
            if (!entry.isIntersecting || !entry.target.isConnected) continue;
            cardObserver.unobserve(entry.target);
            enqueueTranslation(translationJobs.get(entry.target));
          }
        },
        { rootMargin: "200px 0px" },
      )
    : null;

function enqueueTranslation(job) {
  translationQueue.push(job);
  runTranslations();
}

function runTranslations() {
  while (activeTranslations < MAX_TRANSLATIONS && translationQueue.length > 0) {
    const job = translationQueue.shift();
    activeTranslations += 1;
    job().finally(() => {
      activeTranslations -= 1;
      runTranslations();
    });
  }
}

/** 列表整批換掉時，丟棄舊卡片尚未開始的翻譯。 */
function resetTranslations() {
  cardObserver?.disconnect();
  translationQueue.length = 0;
  translationController.abort();
  translationController = new AbortController();
}

/** 是否需要翻譯由 API 判斷；同語言、退回原文或請求失敗時，都保留原文。 */
async function translateCard(item, card, titleNode, descriptionNode) {
  try {
    const result = await api(
      `/api/conversations/${item.id}/meta/translate?lang=${encodeURIComponent(lang)}`,
      { retries: 0, signal: translationController.signal },
    );
    // 等待期間列表可能已經換過，舊卡片不必再更新
    if (result?.translated !== true || !card.isConnected) return;
    if (typeof result.title === "string" && result.title.trim()) titleNode.textContent = result.title;
    // 原本沒有描述時，保留已在地化的提示文字
    if ((item.description || "").trim() && typeof result.description === "string" && result.description.trim()) {
      descriptionNode.textContent = result.description;
    }
  } catch {
    // 翻譯只是輔助，失敗時原文仍可閱讀，不需要打擾使用者
  }
}

/** 網址是列表狀態的唯一真相：搜尋條件可以分享，上一頁也回得去。 */
function readStateFromUrl() {
  const params = new URLSearchParams(location.search);
  const status = params.get("status");
  state.q = (params.get("q") || "").slice(0, 120);
  state.status = status === "open" || status === "closed" ? status : "all";
  searchInput.value = state.q;
  statusSelect.value = state.status;
}

function writeStateToUrl() {
  const params = new URLSearchParams(location.search);
  if (state.q) params.set("q", state.q);
  else params.delete("q");
  if (state.status !== "all") params.set("status", state.status);
  else params.delete("status");
  const query = params.toString();
  history.replaceState(null, "", query ? `${location.pathname}?${query}` : location.pathname);
}

/** 列表用的計數：一行帶過就好，數字放大成統計磚會蓋過題目本身。 */
function metaItem(value, labelKey) {
  return el("span", { class: "directory-meta-item" }, [
    el("strong", { text: formatNumber(value ?? 0, lang) }),
    " ",
    t(labelKey),
  ]);
}

function conversationCard(item) {
  const isOpen = item.status === "open";
  const description = (item.description || "").trim();
  const langQuery = currentLangQuery();

  const titleLink = el("a", {
    href: `/r/${item.id}${langQuery}`,
    dir: "auto",
    translate: "yes",
    text: item.title || item.id,
  });

  const header = el("div", { class: "directory-card-header" }, [
    el("h3", {}, [titleLink]),
    el("span", {
      class: `badge directory-status ${isOpen ? "open" : "closed"}`,
      text: t(isOpen ? "x.statusOpen" : "x.statusClosed"),
    }),
  ]);

  const body = el("p", {
    class: description ? "directory-description" : "directory-description muted",
    dir: "auto",
    translate: "yes",
    text: description || t("x.noDescription"),
  });

  const dateText = formatTime(item.createdAt, lang, { year: "numeric", month: "short", day: "numeric" });
  const meta = el("p", { class: "muted directory-meta" }, [
    metaItem(item.counts?.participants, "r.participants"),
    metaItem(item.counts?.votes, "r.votes"),
    metaItem(item.counts?.statements, "r.statements"),
    el("span", {
      class: "directory-meta-item",
      text: t("x.created", { date: dateText }),
    }),
  ]);

  const actions = el("div", { class: "actions directory-actions" }, [
    // 已結束的討論不再需要「加入投票」這個主要動作，只留結果頁
    isOpen &&
      el("a", { class: "button primary", href: `/c/${item.id}${langQuery}`, text: t("x.join") }),
    el("a", { class: "button", href: `/r/${item.id}${langQuery}`, text: t("x.report") }),
  ]);

  const card = el("article", { class: "card directory-card" }, [header, body, meta, actions]);
  translationJobs.set(card, () => translateCard(item, card, titleLink, body));
  return card;
}

/** 先放上原文，再安排翻譯，列表不必等翻譯完成。 */
function appendCard(item) {
  const card = conversationCard(item);
  listNode.append(card);
  if (cardObserver) cardObserver.observe(card);
  else enqueueTranslation(translationJobs.get(card));
}

function renderCount() {
  countNode.textContent = state.q
    ? t("x.totalFiltered", { n: formatNumber(state.total, lang), q: state.q })
    : t("x.total", { n: formatNumber(state.total, lang) });
}

function renderEmpty() {
  listNode.append(
    el("div", { class: "card directory-empty" }, [
      el("p", { text: t("x.empty") }),
      el("p", { class: "muted", text: t("x.emptyHint") }),
    ]),
  );
}

async function load({ append }) {
  if (state.loading) return;
  state.loading = true;
  moreButton.disabled = true;
  show(errorNode, false);
  try {
    const params = new URLSearchParams({ status: state.status });
    if (state.q) params.set("q", state.q);
    if (append && state.cursor) params.set("cursor", state.cursor);
    const page = await api(`/api/conversations?${params.toString()}`);

    if (!append) {
      resetTranslations();
      listNode.replaceChildren();
    }
    state.total = page.total ?? 0;
    state.cursor = page.nextCursor ?? null;
    for (const item of page.conversations ?? []) appendCard(item);
    if (!append && (page.conversations ?? []).length === 0) renderEmpty();
    renderCount();
    show(moreButton, state.cursor !== null);
  } catch (error) {
    errorNode.textContent = `${t("x.loadFail")}：${error.message}`;
    show(errorNode, true);
    show(moreButton, false);
  } finally {
    state.loading = false;
    moreButton.disabled = false;
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  state.q = searchInput.value.trim().slice(0, 120);
  state.status = statusSelect.value;
  state.cursor = null;
  writeStateToUrl();
  load({ append: false });
});

statusSelect.addEventListener("change", () => {
  form.requestSubmit();
});

moreButton.addEventListener("click", () => load({ append: true }));

(async () => {
  await initI18n();
  applyI18n();
  document.title = `${t("x.title")} — Pocket Polis`;
  mountLangSwitch(document.getElementById("lang-switch"));
  document.getElementById("create-link").href = `${homeHref(lang)}#create`;
  readStateFromUrl();
  await load({ append: false });
})();
