import {
  api,
  applyAltBanner,
  applyCompanionBanner,
  conversationIdFromPath,
  el,
  formatNumber,
  formatTime,
  groupColor,
  isNotFoundMessage,
  show,
  statementRowAttrs,
} from "./common.js";
import { applyI18n, guideHref, initI18n, lang, mountLangSwitch, t } from "./i18n.js";
import { createOpinionMapController } from "./opinion-map.js";
import { qrSvgString } from "./qr.js";

const convId = conversationIdFromPath();
const printToggle = document.getElementById("print-mode-toggle");
const printControls = document.getElementById("print-controls");
const printQr = document.getElementById("print-qr");

let statementIndex = new Map();
let currentMathResult = null;
let currentSynthesis = null;
let activeThemeFilter = null;
let infoLoaded = false;
let presentMode = false;
let printMode = false;
let analysisWasOpen = false;
let presentStage = "map";
let presentTheme = "light";
let tensionPage = 0;
let spotlightSid = null;
const openTies = new Set();
let convTitleText = "";
const PRESENT_STAGES = ["map", "tensions", "bridging", "summary", "all"];
const reportTranslateAttempted = new Set();
const metaTranslateAttempted = new Set();
const translatedSynthesisCache = new Map();
const synthesisTranslateInFlight = new Map();
const synthesisTranslateRetryAfter = new Map();
const SYNTHESIS_TRANSLATE_RETRY_MS = 15000;
let reportTranslating = false;

const reportMap = createOpinionMapController({
  mapContainer: document.getElementById("map-container"),
  legendContainer: document.getElementById("legend"),
  inspectorContainer: document.getElementById("map-inspector"),
  downsampledNote: document.getElementById("map-downsampled-note"),
  getStatementsMap: () => statementIndex,
  onCitationClick: (sid) => jumpToStatement(sid),
  onSelectChange: () => {
    if (presentMode) updatePresentHud();
  },
  canvasClass: "map-canvas",
});

function tf(key, fallbackZh, fallbackEn, vars = {}) {
  const val = t(key, vars);
  if (val !== key) return val;
  return lang === "zh-TW" || lang === "zh-CN" || lang === "zh" ? fallbackZh : fallbackEn;
}

function setPresentMode(enabled, options = {}) {
  presentMode = Boolean(enabled);
  document.body.classList.toggle("present-mode", presentMode);
  const hud = document.getElementById("present-hud");
  if (hud) show(hud, presentMode);
  const btn = document.getElementById("present-mode-toggle");
  if (btn) {
    btn.setAttribute("aria-pressed", String(presentMode));
    btn.textContent = presentMode
      ? tf("r.exitPresentMode", "離開簡報模式", "Exit present mode")
      : tf("r.presentMode", "簡報模式", "Present mode");
  }
  if (presentMode) {
    const requestedStage = options.stage || presentStage;
    presentStage = PRESENT_STAGES.includes(requestedStage) ? requestedStage : "map";
    document.body.dataset.presentStage = presentStage;
    document.body.dataset.presentTheme = presentTheme;
    if (presentStage === "tensions" || presentStage === "bridging") {
      const deep = document.getElementById("deep-analysis");
      if (deep) deep.open = true;
    }
  } else {
    closeSpotlight();
    delete document.body.dataset.presentStage;
    delete document.body.dataset.presentTheme;
  }
  if (currentSynthesis?.tensions) {
    renderTensions(currentSynthesis.tensions);
  }
  if (currentMathResult) {
    renderBridging(currentMathResult);
    renderDiverseTensions(currentMathResult);
  }
  updatePresentHud();
  if (currentMathResult) {
    reportMap.rerenderTheme();
  }
}

function fail(message) {
  const box = document.getElementById("load-error");
  const notFound = isNotFoundMessage(message);
  box.textContent = notFound ? t("app.notFound") : message;
  show(box, true);
  show(document.getElementById("stats-row"), false);
  show(document.getElementById("map-container"), false);
  if (notFound && !infoLoaded) {
    // 討論根本不存在：別讓標題永遠卡在「載入中」
    document.getElementById("conv-title").textContent = t("r.loadFail");
    document.title = `${t("r.loadFail")} — Pocket Polis`;
  }
}

function renderPrintQr() {
  const route = printControls.querySelector("input:checked").value === "r" ? "r" : "c";
  const prefix = document.querySelector('meta[name="report-qr-url-prefix"]').content;
  const url = new URL(`${route}/${convId}`, prefix).href;
  const svg = new DOMParser().parseFromString(qrSvgString(url), "image/svg+xml").documentElement;
  printQr.querySelector(".report-print-qr-image").replaceChildren(svg);
  printQr.querySelector("strong").textContent = t(route === "r" ? "r.printQrReport" : "r.printQrVote");
  const link = printQr.querySelector("a");
  link.href = url;
  link.textContent = url;
}

function setPrintMode(enabled) {
  const analysis = document.getElementById("deep-analysis");
  if (enabled) {
    analysisWasOpen = analysis.open;
    analysis.open = true;
    renderPrintQr();
  } else {
    analysis.open = analysisWasOpen;
  }
  printMode = enabled;
  document.body.classList.toggle("report-print-mode", enabled);
  printToggle.setAttribute("aria-expanded", String(enabled));
  printControls.hidden = !enabled;
  printQr.hidden = !enabled;
  renderStatements(currentMathResult);
  renderConsensus(currentMathResult);
  renderGroups(currentMathResult);
  if (enabled) {
    window.scrollTo(0, 0);
    document.getElementById("print-exit").focus({ preventScroll: true });
  } else {
    printToggle.focus();
  }
}

function renderStats(result) {
  const row = document.getElementById("stats-row");
  row.replaceChildren();
  const items = [
    { label: t("r.participants"), value: result.nParticipantsTotal },
    { label: t("r.votes"), value: result.nVotes },
    { label: t("r.statements"), value: result.nStatements },
    { label: t("r.groups"), value: result.k },
  ];
  for (const item of items) {
    row.append(
      el("div", { class: "stat" }, [
        el("div", { class: "value", text: formatNumber(item.value, lang) }),
        el("div", { class: "label", text: item.label }),
      ]),
    );
  }
}

function renderMap(result, you) {
  reportMap.setData(result, you);
}

function smoothOrAutoScroll(target, options = { block: "center" }) {
  if (!target) return;
  const prefersReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  target.scrollIntoView({ behavior: prefersReduced ? "auto" : "smooth", ...options });
}

function jumpToStatement(sid) {
  if (presentMode) {
    openSpotlight(sid);
    return;
  }
  if (!printMode && activeThemeFilter !== null) {
    activeThemeFilter = null;
    renderThemes(currentSynthesis?.themes || []);
    renderStatements(currentMathResult);
  }
  const target = document.getElementById(`stmt-${sid}`);
  if (target) {
    smoothOrAutoScroll(target, { block: "center" });
    target.classList.add("highlight-target");
    target.focus();
    setTimeout(() => target.classList.remove("highlight-target"), 2400);
  }
}

function citationButton(sid) {
  const btn = el("button", {
    type: "button",
    class: "sid-chip",
    text: `#${sid}`,
    "aria-label": `${t("r.evidenceQuote")} #${sid}`,
  });
  btn.addEventListener("click", () => jumpToStatement(sid));
  return btn;
}

function percent(x) {
  return `${Math.round(x * 100)}%`;
}

// ---- AI 審議綜整渲染 ----
let pendingPollTimer = null;
let pollIntervalMs = 2000;

function isPendingOrRefreshing(res) {
  return Boolean(res && (res.status === "pending" || res.refreshPending === true));
}

function isOlderReadySynthesis(candidate, current) {
  return Boolean(
    candidate &&
      candidate.status === "ready" &&
      current &&
      current.status === "ready" &&
      Number.isFinite(candidate.generatedAt) &&
      Number.isFinite(current.generatedAt) &&
      candidate.generatedAt < current.generatedAt,
  );
}

/**
 * 套用新的綜整結果：先把主題篩選對齊新主題集（主題若已不存在就清除），
 * 再渲染綜整區與陳述列表，讓主題卡片與篩選後的列表永遠出自同一份綜整。
 */
function applySynthesis(res, mathResult) {
  res = cachedTranslatedSynthesis(res, lang);
  currentSynthesis = res;
  const themes = res && Array.isArray(res.themes) ? res.themes : null;
  if (activeThemeFilter !== null && !(themes && themes.some((th) => th.id === activeThemeFilter))) {
    activeThemeFilter = null;
  }
  renderAiOverview(res, mathResult);
  renderStatements(mathResult);
  if (synthesisNeedsTranslation(res, lang)) {
    translateCurrentSynthesis(res).catch(() => {});
  } else {
    setSynthesisTranslatingStatus(false);
  }
}

function schedulePendingPoll() {
  if (pendingPollTimer) return;
  pendingPollTimer = setTimeout(async () => {
    pendingPollTimer = null;
    if (document.hidden) return;
    try {
      const res = await api(`/api/conversations/${convId}/synthesis?lang=${encodeURIComponent(lang)}`, {
        cache: "no-store",
      });
      if (res) {
        if (isOlderReadySynthesis(res, currentSynthesis)) {
          if (isPendingOrRefreshing(currentSynthesis)) {
            pollIntervalMs = Math.min(15000, Math.round(pollIntervalMs * 1.5));
            schedulePendingPoll();
          } else {
            pollIntervalMs = 2000;
          }
          return;
        }
        // 輪詢可能取回不同 mathRevision 的已完成綜整（例如投票／陳述在佇列任務期間變更）：
        // 若為非 stale 的 ready 且 revision 與當前結果不一致，直接重整結果與陳述，避免用舊列表渲染新引用
        if (res.status === "ready" && !res.isStale && res.mathRevision !== currentMathResult?.computedAt) {
          try {
            await refresh({ force: true });
          } catch {
            // refresh 失敗時仍嘗試以現有狀態排程下一次輪詢
          }
          if (isPendingOrRefreshing(currentSynthesis)) {
            pollIntervalMs = Math.min(15000, Math.round(pollIntervalMs * 1.5));
            schedulePendingPoll();
          } else {
            pollIntervalMs = 2000;
          }
          return;
        }
        applySynthesis(res, currentMathResult);
        if (isPendingOrRefreshing(res)) {
          pollIntervalMs = Math.min(15000, Math.round(pollIntervalMs * 1.5));
          schedulePendingPoll();
        } else {
          pollIntervalMs = 2000;
        }
      }
    } catch {
      // Handle transient errors by rescheduling with the bound
      pollIntervalMs = Math.min(15000, Math.round(pollIntervalMs * 1.5));
      schedulePendingPoll();
    }
  }, pollIntervalMs);
}

function formatAiModelName(model) {
  const m = String(model || "").trim();
  if (!m) return "Muse Ember 1.1 Max";
  if (m.includes("muse-ember-1.1")) return "Muse Ember 1.1 Max";
  if (m.includes("gemini-4-hydrogen")) return "Gemini 4 Hydrogen";
  if (m.includes("inkling-2-small")) return "Inkling 2 Small";
  if (m.includes("gemma-4-26b")) return "Gemma 4 26B";
  return m;
}

function setModelBadge(synthesis) {
  const modelBadge = document.getElementById("ai-model-badge");
  if (!modelBadge) return;
  // 只有真正渲染了 ready 結果（模型或統計摘要）才顯示歸屬；其餘狀態一律隱藏，避免誤標 Gemma
  if (!synthesis || !synthesis.overview) {
    modelBadge.textContent = "";
    show(modelBadge, false);
    return;
  }
  modelBadge.textContent =
    synthesis.generationMode === "deterministic" || synthesis.model === "deterministic"
      ? t("r.aiModelDeterministic")
      : t("r.aiModelTag").replace("Gemma 4 26B", formatAiModelName(synthesis.model));
  show(modelBadge, true);
}

function clearSynthesisDom() {
  document.getElementById("themes-container")?.replaceChildren();
  const themeDescription = document.getElementById("theme-filter-description");
  if (themeDescription) {
    themeDescription.textContent = "";
    show(themeDescription, false);
  }
  show(document.getElementById("themes-section"), false);
  document.getElementById("common-ground-container")?.replaceChildren();
  document.getElementById("tensions-container")?.replaceChildren();
  document.getElementById("group-portraits-container")?.replaceChildren();
  if (activeThemeFilter !== null) {
    activeThemeFilter = null;
    if (currentMathResult) {
      renderStatements(currentMathResult);
    }
  }
}

function renderAiOverview(synthesis, mathResult) {
  reportMap.setSynthesis(synthesis);
  const container = document.getElementById("ai-overview-container");
  const statusBadge = document.getElementById("ai-status-badge");
  container.replaceChildren();

  if (!synthesis || synthesis.status === "unavailable") {
    clearSynthesisDom();
    setModelBadge(null);
    if (pendingPollTimer) {
      clearTimeout(pendingPollTimer);
      pendingPollTimer = null;
    }
    statusBadge.textContent = t("r.aiUnavailable");
    statusBadge.className = "badge ai-status-badge warning";
    show(statusBadge, true);
    container.append(
      el("div", { class: "card notice" }, [
        el("p", { class: "muted", text: t("r.aiUnavailable") }),
      ]),
    );
    return;
  }

  if (synthesis.status === "insufficient") {
    clearSynthesisDom();
    setModelBadge(null);
    if (pendingPollTimer) {
      clearTimeout(pendingPollTimer);
      pendingPollTimer = null;
    }
    statusBadge.textContent = t("r.aiInsufficient");
    statusBadge.className = "badge ai-status-badge info";
    show(statusBadge, true);
    container.append(
      el("div", { class: "card notice" }, [
        el("p", { class: "muted", text: t("r.aiInsufficient") }),
      ]),
    );
    return;
  }

  if (synthesis.status === "pending") {
    statusBadge.textContent = t("r.aiPending");
    statusBadge.className = "badge ai-status-badge info pulse";
    show(statusBadge, true);

    // 若先前已有快取內容，展示快取並加上更新中標記
    if (synthesis.overview && synthesis.themes) {
      setModelBadge(synthesis);
      const staleNotice = el("div", { class: "notice stale-banner" }, [
        el("p", { class: "muted", text: t("r.aiPending") }),
      ]);
      const overviewChildren = [
        el("p", { class: "lead-text", text: synthesis.overview.summary }),
      ];
      if (synthesis.overview.citedStatementIds && synthesis.overview.citedStatementIds.length > 0) {
        overviewChildren.push(
          el("div", { class: "citations-row" }, [
            el("span", { class: "muted label", text: t("r.evidenceQuote") + ":" }),
            ...synthesis.overview.citedStatementIds.map((sid) => citationButton(sid)),
          ]),
        );
      }

      const card = el("div", { class: "card ai-overview-card" }, [
        staleNotice,
        el("div", { class: "ai-overview-summary" }, overviewChildren),
        synthesis.overview.participantContext
          ? el("p", { class: "muted", text: synthesis.overview.participantContext })
          : null,
      ]);
      container.append(card);
      renderThemes(synthesis.themes);
      renderCommonGroundSynthesis(synthesis.commonGround, synthesis);
      renderTensions(synthesis.tensions);
      renderGroupPortraits(synthesis.groupPortraits, synthesis);
    } else {
      clearSynthesisDom();
      setModelBadge(null);
      container.append(
        el("div", { class: "card notice" }, [
          el("p", { class: "lead-text", text: t("r.aiPending") }),
        ]),
      );
    }

    schedulePendingPoll();
    return;
  }

  // 狀態：ready
  if (synthesis.refreshPending) {
    statusBadge.textContent = t("r.aiPending");
    statusBadge.className = "badge ai-status-badge info pulse";
    schedulePendingPoll();
  } else if (synthesis.isStale) {
    if (pendingPollTimer) {
      clearTimeout(pendingPollTimer);
      pendingPollTimer = null;
    }
    statusBadge.textContent = t("r.aiStale");
    statusBadge.className = "badge ai-status-badge warning";
  } else {
    if (pendingPollTimer) {
      clearTimeout(pendingPollTimer);
      pendingPollTimer = null;
    }
    statusBadge.textContent = t("r.aiGeneratedAt", {
      time: formatTime(synthesis.generatedAt, lang, { hour: "2-digit", minute: "2-digit" }),
    });
    statusBadge.className = "badge ai-status-badge ready";
  }
  show(statusBadge, true);

  setModelBadge(synthesis);

  const cardChildren = [];
  if (synthesis.isStale) {
    cardChildren.push(
      el("div", { class: "notice stale-banner" }, [
        el("p", { class: "muted", text: t("r.aiStaleNotice") }),
      ]),
    );
  }

  const overviewSummaryChildren = [
    el("p", { class: "lead-text", text: synthesis.overview.summary }),
  ];
  if (synthesis.overview.citedStatementIds && synthesis.overview.citedStatementIds.length > 0) {
    overviewSummaryChildren.push(
      el("div", { class: "citations-row" }, [
        el("span", { class: "muted label", text: t("r.evidenceQuote") + ":" }),
        ...synthesis.overview.citedStatementIds.map((sid) => citationButton(sid)),
      ]),
    );
  }

  cardChildren.push(el("div", { class: "ai-overview-summary" }, overviewSummaryChildren));

  if (synthesis.overview.participantContext) {
    cardChildren.push(el("p", { class: "muted", text: synthesis.overview.participantContext }));
  }

  if (synthesis.provenance) {
    cardChildren.push(
      el("p", {
        class: "muted provenance-line",
        text: t("r.provenance", {
          s: formatNumber(synthesis.provenance.statementCount, lang),
          v: formatNumber(synthesis.provenance.voteCount, lang),
          p: formatNumber(synthesis.provenance.participantCount, lang),
        }),
      }),
    );
  }

  const card = el("div", { class: "card ai-overview-card" }, cardChildren);
  container.append(card);

  renderThemes(synthesis.themes);
  renderCommonGroundSynthesis(synthesis.commonGround, synthesis);
  renderTensions(synthesis.tensions);
  renderGroupPortraits(synthesis.groupPortraits, synthesis);
}

function renderThemes(themes) {
  const section = document.getElementById("themes-section");
  const container = document.getElementById("themes-container");
  const description = document.getElementById("theme-filter-description");
  container.replaceChildren();
  description.textContent = "";
  show(description, false);

  if (!themes || themes.length === 0) {
    show(section, false);
    return;
  }
  show(section, true);

  const filters = el("div", { class: "theme-filter-list", role: "group", "aria-label": t("r.themesTitle") });
  const allButton = el("button", {
    type: "button",
    class: `theme-filter-chip ${activeThemeFilter === null ? "active" : ""}`,
    text: t("r.allThemes"),
    "aria-pressed": activeThemeFilter === null ? "true" : "false",
  });
  allButton.addEventListener("click", () => {
    activeThemeFilter = null;
    renderThemes(themes);
    renderStatements(currentMathResult);
  });
  filters.append(allButton);

  for (const th of themes) {
    const isSelected = activeThemeFilter === th.id;
    // 依 de-duplicated union 計算總數；詳細內容留在清單，不讓主題目錄搶走地圖主流程。
    const unionSids = th.statementIds && th.statementIds.length > 0
      ? th.statementIds
      : [...new Set([...th.primaryStatementIds, ...(th.secondaryStatementIds || [])])];

    const totalCount = unionSids.length;
    const filterBtn = el("button", {
      type: "button",
      class: `theme-filter-chip ${isSelected ? "active" : ""}`,
      "aria-pressed": isSelected ? "true" : "false",
      title: th.description,
    }, [
      el("span", { text: th.title }),
      el("span", { class: "badge count-badge", text: t("r.themeStatements", { n: formatNumber(totalCount, lang) }) }),
    ]);

    filterBtn.addEventListener("click", () => {
      activeThemeFilter = activeThemeFilter === th.id ? null : th.id;
      renderThemes(themes);
      renderStatements(currentMathResult);
      if (activeThemeFilter !== null) {
        smoothOrAutoScroll(document.getElementById("all-statements-section"));
      }
    });
    filters.append(filterBtn);

    if (isSelected && th.description) {
      description.textContent = th.description;
      show(description, true);
    }
  }

  container.append(filters);
}

function renderCommonGroundSynthesis(cg, synthesis = currentSynthesis) {
  const container = document.getElementById("common-ground-container");
  container.replaceChildren();
  if (!cg) return;

  const card = el("div", { class: "card common-ground-card" });
  if (cg.summary) {
    card.append(el("p", { class: "cg-summary lead-text", text: cg.summary }));
  }

  if (cg.keyPoints && cg.keyPoints.length > 0) {
    const list = el("div", { class: "cg-points-list" });
    for (const kp of cg.keyPoints) {
      const dir = kp.direction || "agree";
      const tagText = dir === "disagree" ? t("r.mostlyDisagree") : t("r.mostlyAgree");
      const dirTag = el("span", { class: `tag ${dir}`, text: tagText });
      const primarySid =
        Array.isArray(kp.citedStatementIds) && kp.citedStatementIds.length === 1
          ? kp.citedStatementIds[0]
          : null;
      const primaryStmt = primarySid ? statementIndex.get(primarySid) : null;
      const useFullPrimaryTitle =
        Boolean(primaryStmt?.text) &&
        (synthesis?.generationMode === "deterministic" ||
          (Boolean(kp.title) &&
            primaryStmt.text.length > kp.title.length &&
            primaryStmt.text.startsWith(kp.title)));
      const pointTitle = useFullPrimaryTitle ? primaryStmt.text : kp.title;
      const header = el("div", { class: "cg-point-header" }, [
        el("h4", { dir: "auto", text: pointTitle }),
        dirTag,
      ]);
      const item = el("div", { class: "cg-point-item" }, [
        header,
        el("p", { text: kp.description }),
        kp.citedStatementIds && kp.citedStatementIds.length > 0
          ? el("div", { class: "citations-row" }, [
              el("span", { class: "muted label", text: t("r.evidenceQuote") + ":" }),
              ...kp.citedStatementIds.map((sid) => citationButton(sid)),
            ])
          : null,
      ]);
      list.append(item);
    }
    card.append(list);
  }

  container.append(card);
}

function perspectiveLabel(label, color) {
  const node = el("strong", { text: t("r.groupPerspective", { label }) });
  node.style.color = color;
  return node;
}

function renderTensions(tensions) {
  const container = document.getElementById("tensions-container");
  const pager = document.getElementById("tensions-pager");
  container.replaceChildren();
  if (pager) {
    pager.replaceChildren();
    show(pager, false);
  }

  if (!tensions || tensions.length === 0) {
    container.append(el("p", { class: "muted card", text: t("r.tensionsEmpty") }));
    return;
  }

  let items = tensions;
  const pageSize = 2;
  if (presentMode && tensions.length > pageSize) {
    const totalPages = Math.ceil(tensions.length / pageSize);
    if (tensionPage >= totalPages) tensionPage = Math.max(0, totalPages - 1);
    const start = tensionPage * pageSize;
    items = tensions.slice(start, start + pageSize);
    if (pager) {
      const prevBtn = el(
        "button",
        { type: "button", class: "present-btn" },
        [el("span", { class: "rtl-flip", "aria-hidden": "true", text: "←" }), " ", t("r.presentPrev")],
      );
      prevBtn.disabled = tensionPage === 0;
      prevBtn.addEventListener("click", () => {
        if (tensionPage > 0) {
          tensionPage--;
          renderTensions(currentSynthesis?.tensions || []);
          updatePresentHud();
        }
      });
      const nextBtn = el(
        "button",
        { type: "button", class: "present-btn" },
        [t("r.presentNext"), " ", el("span", { class: "rtl-flip", "aria-hidden": "true", text: "→" })],
      );
      nextBtn.disabled = tensionPage >= totalPages - 1;
      nextBtn.addEventListener("click", () => {
        if (tensionPage < totalPages - 1) {
          tensionPage++;
          renderTensions(currentSynthesis?.tensions || []);
          updatePresentHud();
        }
      });
      const label = el("span", {
        class: "pager-status",
        text: t("r.tensionsPage", {
          page: formatNumber(tensionPage + 1, lang),
          total: formatNumber(totalPages, lang),
        }),
      });
      pager.append(prevBtn, label, nextBtn);
      show(pager, true);
    }
  }

  for (const tn of items) {
    const colorA = groupColor(tn.groupAId);
    const colorB = groupColor(tn.groupBId);

    const card = el("div", { class: "card tension-card" }, [
      el("h4", { class: "tension-topic", text: tn.topic }),
      tn.groupAPerspective || tn.groupBPerspective
        ? el("div", { class: "tension-perspectives" }, [
            tn.groupAPerspective
              ? el("div", { class: "perspective-box group-a" }, [
                  perspectiveLabel(tn.groupALabel, colorA),
                  el("span", { text: tn.groupAPerspective }),
                ])
              : null,
            tn.groupBPerspective
              ? el("div", { class: "perspective-box group-b" }, [
                  perspectiveLabel(tn.groupBLabel, colorB),
                  el("span", { text: tn.groupBPerspective }),
                ])
              : null,
          ])
        : null,
      tn.tensions ? el("p", { class: "tension-explanation", text: tn.tensions }) : null,
      tn.bridgingQuestion
        ? el("div", { class: "bridging-question-box" }, [
            el("span", { class: "bq-badge", text: "✦" }),
            el("div", { class: "bq-content" }, [
              el("strong", { text: t("r.bridgingQuestionLabel") }),
              el("span", { text: tn.bridgingQuestion }),
            ]),
          ])
        : null,
      renderTensionCitations(tn),
    ]);
    container.append(card);
  }
}

function renderTensionCitations(tn) {
  if (!tn.citedStatementIds || tn.citedStatementIds.length === 0) return null;
  // Avoid overlaying re-clustered group percentages onto stale synthesis snapshots
  // whose cluster IDs/letters (e.g. B vs C) may have shifted since generation.
  const isMathAligned =
    !currentSynthesis?.isStale &&
    (typeof currentSynthesis?.mathRevision !== "number" ||
      typeof currentMathResult?.computedAt !== "number" ||
      currentSynthesis.mathRevision === currentMathResult.computedAt);
  const groupA = currentMathResult?.groups.find((g) => g.id === tn.groupAId);
  const groupB = currentMathResult?.groups.find((g) => g.id === tn.groupBId);
  const colorA = groupColor(tn.groupAId);
  const colorB = groupColor(tn.groupBId);

  const statMap = new Map((currentMathResult?.statementStats || []).map((s) => [s.sid, s]));
  const rows = [];
  for (const sid of tn.citedStatementIds) {
    const statA = groupA?.statementStats?.find((s) => s.sid === sid);
    const statB = groupB?.statementStats?.find((s) => s.sid === sid);
    const globalStat = statMap.get(sid);

    const chip = citationButton(sid);
    const nodes = [chip];

    if (isMathAligned && statA && statA.seen > 0 && statB && statB.seen > 0) {
      const aPct = Math.round((statA.agrees / statA.seen) * 100);
      const bPct = Math.round((statB.agrees / statB.seen) * 100);
      const labelA = tn.groupALabel;
      const labelB = tn.groupBLabel;

      const pillA = el("span", {
        class: "group-stat-pill",
        text: `${labelA}: ${aPct}% ${t("r.agreeWord")}`,
      });
      pillA.style.color = colorA;

      const pillB = el("span", {
        class: "group-stat-pill",
        text: `${labelB}: ${bPct}% ${t("r.agreeWord")}`,
      });
      pillB.style.color = colorB;

      const comp = el("span", { class: "tension-stat-compare muted" }, [
        pillA,
        el("span", { class: "vs-divider", text: " · " }),
        pillB,
      ]);
      nodes.push(comp);
    }

    if (presentMode && globalStat && globalStat.seen > 0) {
      nodes.push(
        el("span", {
          class: "tally-chip",
          text: t("r.tallyShort", {
            a: formatNumber(globalStat.agrees ?? 0, lang),
            d: formatNumber(globalStat.disagrees ?? 0, lang),
            p: formatNumber(globalStat.passes ?? 0, lang),
            n: formatNumber(globalStat.seen, lang),
          }),
        }),
      );
    }

    const row = el("div", { class: "tension-citation-item" }, nodes);
    if (presentMode) {
      row.classList.add("is-clickable");
      row.addEventListener("click", (event) => {
        if (event.target.closest("button")) return;
        jumpToStatement(sid);
      });
    }
    rows.push(row);
  }

  return el("div", { class: "tension-citations-list citations-row" }, [
    el("span", { class: "muted label", text: t("r.evidenceQuote") + ":" }),
    ...rows,
  ]);
}

function renderGroupPortraits(portraits, synthesis = currentSynthesis) {
  const container = document.getElementById("group-portraits-container");
  container.replaceChildren();

  if (!portraits || portraits.length === 0) return;

  const grid = el("div", { class: "portraits-grid" });
  for (const p of portraits) {
    const color = groupColor(p.groupId);
    const card = el("div", { class: "card portrait-card" });
    card.style.borderTop = `4px solid ${color}`;

    const title = el("h4", {
      text: `${t("r.groupLabel", { label: p.groupLabel, size: formatNumber(p.size, lang) })} · ${p.title}`,
    });
    title.style.color = color;
    card.append(title);

    if (p.summary) {
      card.append(el("p", { class: "portrait-summary", text: p.summary }));
    }

    if (p.keyStances && p.keyStances.length > 0) {
      const stancesList = el("div", { class: "portrait-stances" });
      for (const st of p.keyStances) {
        const stmt = statementIndex.get(st.sid);
        const useFullStanceText =
          Boolean(stmt?.text) &&
          (synthesis?.generationMode === "deterministic" ||
            (Boolean(st.summary) &&
              stmt.text.length > st.summary.length &&
              stmt.text.startsWith(st.summary)));
        const stanceSummary = useFullStanceText ? stmt.text : st.summary;
        const row = el("div", { class: "stance-item" }, [
          citationButton(st.sid),
          el("span", {
            class: `tag ${st.stance}`,
            text: st.stance === "agree" ? t("r.agreeWord") : t("r.disagreeWord"),
          }),
          stanceSummary ? el("span", { class: "stance-desc", dir: "auto", text: stanceSummary }) : null,
        ]);
        stancesList.append(row);
      }
      card.append(stancesList);
    }
    grid.append(card);
  }
  container.append(grid);
}

/** 清單與其後的同分意見；展開狀態記在 openTies，定時更新重繪時不會收合。 */
function shortListNodes(key, shown, tied, toLine) {
  const nodes = shown.map(toLine).filter(Boolean);
  const more = (tied || []).map(toLine).filter(Boolean);
  if (more.length > 0) {
    const details = el("details", { class: "tied-more" }, [
      el("summary", { text: t("r.tiedMore", { n: formatNumber(more.length, lang) }) }),
      el("p", { class: "muted", text: t("r.tiedHint") }),
      ...more,
    ]);
    details.open = printMode || openTies.has(key);
    details.addEventListener("toggle", () => {
      if (printMode || !details.isConnected) return;
      if (details.open) openTies.add(key);
      else openTies.delete(key);
    });
    nodes.push(details);
  }
  return nodes;
}

function renderConsensus(result) {
  const container = document.getElementById("consensus-container");
  container.replaceChildren();
  const { agree, disagree, tied } = result.consensus;
  if (agree.length + disagree.length === 0) {
    container.append(el("p", { class: "muted", text: t("r.consensusEmpty") }));
    return;
  }
  const lineWith = (cls, tag) => (c) =>
    statementLine(c.sid, [el("span", { class: `tag ${cls}`, text: `${tag} ${percent(c.prob)}` })]);
  container.append(
    ...shortListNodes("agree", agree, tied?.agree, lineWith("agree", t("r.mostlyAgree"))),
    ...shortListNodes("disagree", disagree, tied?.disagree, lineWith("disagree", t("r.mostlyDisagree"))),
  );
}

function renderBridging(result) {
  const container = document.getElementById("bridging-container");
  if (!container) return;
  container.replaceChildren();
  const bridging = result.bridging;
  if (!bridging || bridging.statements.length === 0) {
    container.append(el("p", { class: "muted", text: t("r.bridgingEmpty") }));
    return;
  }
  const statMap = new Map((result.statementStats || []).map((s) => [s.sid, s]));
  for (const s of bridging.statements.slice(0, 8)) {
    const score = (s.score >= 0 ? "+" : "") + s.score.toFixed(2);
    const stat = statMap.get(s.sid);
    const tallyNode = stat && stat.seen > 0
      ? el("span", {
          class: "tally-chip",
          text: t("r.tallyShort", {
            a: formatNumber(stat.agrees, lang),
            d: formatNumber(stat.disagrees, lang),
            p: formatNumber(stat.passes, lang),
            n: formatNumber(stat.seen, lang),
          }),
        })
      : null;
    const line = statementLine(s.sid, [
      el("span", { class: `tag ${s.score >= 0 ? "agree" : "disagree"}`, text: t("r.bridgingScore", { score }) }),
      el("span", { class: "tag pending", text: t("r.bridgingPolarity", { polarity: Math.round(s.polarity * 100) }) }),
      tallyNode,
    ]);
    if (line) {
      if (presentMode) {
        line.classList.add("is-clickable");
        line.addEventListener("click", (event) => {
          if (event.target.closest("button")) return;
          jumpToStatement(s.sid);
        });
      }
      container.append(line);
    }
  }
}

function buildDiverseTensionsCard(result) {
  const dt = result?.diverseTensions;
  if (!dt || !Array.isArray(dt.stances) || dt.stances.length === 0) return null;

  const pct = Math.round((dt.coverageRatio || 0) * 100);
  const header = el("div", { class: "diverse-tensions-header" }, [
    el("h3", {
      text: tf("r.diverseTensionsTitle", "多元張力光譜", "Diverse tension spectrum"),
    }),
    el("span", {
      class: "badge diverse-coverage-badge",
      text: tf(
        "r.diverseTensionsCoverage",
        "精選 {count} 則立場 · 涵蓋 {pct}%（{covered}／{total} 人）",
        "{count} stances · covers {pct}% ({covered}/{total} placed)",
        {
          count: formatNumber(dt.stances.length, lang),
          pct: formatNumber(pct, lang),
          covered: formatNumber(dt.coveredCount, lang),
          total: formatNumber(dt.nParticipants, lang),
        },
      ),
    }),
  ]);

  const hint = el("p", {
    class: "muted",
    text: tf(
      "r.diverseTensionsHint",
      "不依賴分群切塊，以 DiverseBJR (arXiv:2602.15439) 挑出互不重複的分歧立場，與跨群共識互補。",
      "Selected directly from contested statements via DiverseBJR (arXiv:2602.15439) without cluster slicing, complementing uncommon ground.",
    ),
  });

  const globalStatMap = new Map((result.statementStats || []).map((s) => [s.sid, s]));
  const list = el("div", { class: "diverse-stance-list" });
  dt.stances.forEach((stance, idx) => {
    const stmt = statementIndex.get(stance.sid);
    const [bodyNode, toggleBtn] = buildStatementTextNode(stmt, `#${stance.sid}`);
    const stat = globalStatMap.get(stance.sid) || stance;
    const seen = Math.max(1, stat.seen || 1);
    const dirVotes = stance.direction === "agree" ? stat.agrees : stat.disagrees;
    const dirPct = Math.round((dirVotes / seen) * 100);
    const dirTagText =
      stance.direction === "agree"
        ? tf("r.stanceAgree", "同意立場 · {pct}%", "Agree stance · {pct}%", { pct: formatNumber(dirPct, lang) })
        : tf("r.stanceDisagree", "不同意立場 · {pct}%", "Disagree stance · {pct}%", { pct: formatNumber(dirPct, lang) });

    const bar = el("div", { class: "vote-bar" });
    for (const [cls, n] of [
      ["agree", stat.agrees],
      ["disagree", stat.disagrees],
      ["pass", stat.passes],
    ]) {
      const seg = el("div", { class: cls });
      seg.style.width = `${(n / seen) * 100}%`;
      bar.append(seg);
    }

    const tallyText = t("r.tallyShort", {
      a: formatNumber(stat.agrees, lang),
      d: formatNumber(stat.disagrees, lang),
      p: formatNumber(stat.passes, lang),
      n: formatNumber(stat.seen, lang),
    });

    const row = el("div", { class: `diverse-stance-row stance-${stance.direction}` }, [
      el("span", { class: "diverse-stance-rank", text: String(idx + 1) }),
      el("div", { class: "text" }, [
        el("div", { class: "diverse-stance-top" }, [
          citationButton(stance.sid),
          el("span", { class: `tag ${stance.direction}`, text: dirTagText }),
          el("span", { class: "tally-chip", text: tallyText }),
          toggleBtn,
        ]),
        bodyNode,
        bar,
      ]),
    ]);
    if (presentMode) {
      row.classList.add("is-clickable");
      row.addEventListener("click", (event) => {
        if (event.target.closest("button")) return;
        jumpToStatement(stance.sid);
      });
    }
    list.append(row);
  });

  return el("div", { class: "card diverse-tensions-card" }, [header, hint, list]);
}

function renderDiverseTensions(result) {
  const container = document.getElementById("diverse-tensions-present");
  if (!container) return;
  container.replaceChildren();
  const card = buildDiverseTensionsCard(result);
  if (card) container.append(card);
}

function renderGroups(result) {
  const container = document.getElementById("groups-container");
  container.replaceChildren();
  if (result.k < 2) {
    container.append(el("p", { class: "muted card", text: t(result.k === 1 ? "r.singleGroup" : "r.groupsEmpty") }));
    return;
  }
  for (const g of result.groups) {
    const card = el("div", { class: "card" });
    const heading = el("h3", { text: t("r.groupLabel", { label: g.label, size: formatNumber(g.size, lang) }) });
    heading.style.marginTop = "0";
    heading.style.color = groupColor(g.id);
    card.append(heading);
    if (g.statsRedacted) {
      card.append(el("p", { class: "muted", text: t("r.groupTooSmall") }));
    } else if (g.representative.length === 0) {
      card.append(el("p", { class: "muted", text: t("r.groupNone") }));
    }
    const repLine = (r) => {
      const dirText = r.direction === "agree" ? t("r.agreeWord") : t("r.disagreeWord");
      return statementLine(r.sid, [
        el("span", {
          class: `tag ${r.direction}`,
          text: t("r.repLine", { p: Math.round(r.prob * 100), dir: dirText, x: r.repness.toFixed(1) }),
        }),
      ]);
    };
    card.append(...shortListNodes(`group-${g.id}`, g.representative, g.representativeTied, repLine));
    container.append(card);
  }
}

function buildStatementTextNode(stat, fallbackText, className = "") {
  const text = stat ? stat.text : fallbackText;
  const attrs = className ? { class: className, dir: "auto", text } : { dir: "auto", text };
  const bodyNode = el("div", attrs);
  if (!stat || stat.translated !== true || !stat.originalText) {
    return [bodyNode, null];
  }
  let showingOriginal = false;
  const noticeTitle = stat.originalLang
    ? t("r.translatedNotice", { lang: stat.originalLang })
    : t("r.translatedNotice");
  const toggleBtn = el("button", {
    type: "button",
    class: "pill-toggle inline-toggle",
    text: t("r.showOriginal"),
    title: noticeTitle,
    "aria-pressed": "false",
  });
  toggleBtn.addEventListener("click", () => {
    showingOriginal = !showingOriginal;
    bodyNode.textContent = showingOriginal ? stat.originalText : stat.text;
    toggleBtn.textContent = showingOriginal ? t("r.showTranslation") : t("r.showOriginal");
    toggleBtn.setAttribute("aria-pressed", String(showingOriginal));
  });
  return [bodyNode, toggleBtn];
}

function statementLine(sid, extraNodes) {
  const stat = statementIndex.get(sid);
  if (!stat) return null;
  const [bodyNode, toggleBtn] = buildStatementTextNode(stat, `#${sid}`);
  return el("div", statementRowAttrs(sid, { canonical: false }), [
    citationButton(sid),
    el("div", { class: "text" }, [bodyNode, el("div", { class: "statement-meta-row" }, [...extraNodes, toggleBtn])]),
  ]);
}

function renderStatements(result) {
  if (!result) return;
  const container = document.getElementById("statements-container");
  const clearBtn = document.getElementById("clear-theme-filter");
  container.replaceChildren();

  let stats = [...result.statementStats].sort((a, b) => b.agrees - a.agrees);

  if (!printMode && activeThemeFilter !== null && currentSynthesis && currentSynthesis.themes) {
    const activeTheme = currentSynthesis.themes.find((th) => th.id === activeThemeFilter);
    if (activeTheme) {
      const unionSids = activeTheme.statementIds && activeTheme.statementIds.length > 0
        ? activeTheme.statementIds
        : [...new Set([...activeTheme.primaryStatementIds, ...(activeTheme.secondaryStatementIds || [])])];
      const sids = new Set(unionSids);
      stats = stats.filter((s) => sids.has(s.sid));
      show(clearBtn, true);
    } else {
      show(clearBtn, false);
    }
  } else {
    show(clearBtn, false);
  }

  if (stats.length === 0) {
    container.append(el("p", { class: "muted", text: t("r.allEmpty") }));
    return;
  }

  for (const s of stats) {
    const total = Math.max(s.seen, 1);
    const bar = el("div", { class: "vote-bar" });
    for (const [cls, n] of [
      ["agree", s.agrees],
      ["disagree", s.disagrees],
      ["pass", s.passes],
    ]) {
      const seg = el("div", { class: cls });
      seg.style.width = `${(n / total) * 100}%`;
      bar.append(seg);
    }
    const stat = statementIndex.get(s.sid);
    const [bodyNode, toggleBtn] = buildStatementTextNode(stat, `#${s.sid}`, "statement-body");
    container.append(
      el("div", statementRowAttrs(s.sid, { canonical: true }), [
        citationButton(s.sid),
        el("div", { class: "text" }, [
          bodyNode,
          bar,
          el("div", { class: "statement-meta-row" }, [
            el("div", {
              class: "muted counts-line",
              text: t("r.counts", {
                a: formatNumber(s.agrees, lang),
                d: formatNumber(s.disagrees, lang),
                p: formatNumber(s.passes, lang),
                ap: Math.round((s.agrees / total) * 100),
                dp: Math.round((s.disagrees / total) * 100),
              }),
            }),
            toggleBtn,
          ]),
        ]),
      ]),
    );
  }
}

async function loadStatementTexts(fetchOptions = {}) {
  const data = await api(
    `/api/conversations/${convId}/statements-public?lang=${encodeURIComponent(lang)}`,
    { cache: "no-store", ...fetchOptions },
  );
  statementIndex = new Map((data.statements || []).map((s) => [s.sid, s]));
}

async function fillMissingStatementTranslations() {
  if (reportTranslating || !convId) return;
  const targets = Array.from(statementIndex.values()).filter(
    (s) =>
      s &&
      s.translated !== true &&
      s.originalLang &&
      s.originalLang !== lang &&
      !reportTranslateAttempted.has(`${s.sid}:${lang}`),
  );
  if (targets.length === 0) return;
  reportTranslating = true;
  let updated = 0;
  try {
    const queue = [...targets];
    const workerCount = Math.min(4, queue.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (queue.length > 0) {
          const item = queue.shift();
          if (!item) break;
          const key = `${item.sid}:${lang}`;
          reportTranslateAttempted.add(key);
          try {
            const res = await api(
              `/api/conversations/${convId}/translate?sid=${item.sid}&lang=${encodeURIComponent(lang)}`,
              { retries: 1 },
            );
            if (res && res.translated === true && typeof res.text === "string" && res.text.trim()) {
              item.text = res.text.trim();
              item.translated = true;
              updated++;
            }
          } catch {
            /* 翻譯失敗時保留原文顯示 */
          }
        }
      }),
    );
    if (updated > 0 && currentMathResult) {
      renderMap(currentMathResult, null);
      renderConsensus(currentMathResult);
      renderBridging(currentMathResult);
      renderDiverseTensions(currentMathResult);
      renderGroups(currentMathResult);
      renderStatements(currentMathResult);
      if (currentSynthesis && currentSynthesis.status === "ready") {
        renderCommonGroundSynthesis(currentSynthesis.commonGround, currentSynthesis);
        renderGroupPortraits(currentSynthesis.groupPortraits, currentSynthesis);
      }
      if (spotlightSid !== null) {
        renderSpotlight();
      }
    }
  } finally {
    reportTranslating = false;
  }
}

function applyConversationMeta(title, description) {
  if (typeof title === "string" && title.trim()) {
    convTitleText = title;
    document.getElementById("conv-title").textContent = title;
    document.title = `${title} · ${t("r.title")} — Pocket Polis`;
  }
  if (typeof description === "string") {
    document.getElementById("conv-description").textContent = description;
  }
  updatePresentHud();
}

function metaNeedsTranslation(info) {
  if (!info || !info.originalLang || info.originalLang === lang) return false;
  if (info.metaTranslated === true) return false;
  if (info.metaTranslated === false) return true;
  const titleUntranslated = Boolean(info.originalTitle && info.title === info.originalTitle);
  const descUntranslated = Boolean(info.originalDescription && info.description === info.originalDescription);
  return titleUntranslated || descUntranslated;
}

async function ensureMetaTranslation(info) {
  if (!convId || !metaNeedsTranslation(info)) return;
  const key = `${convId}:${lang}`;
  if (metaTranslateAttempted.has(key)) return;
  metaTranslateAttempted.add(key);
  try {
    const res = await api(
      `/api/conversations/${convId}/meta/translate?lang=${encodeURIComponent(lang)}`,
      { retries: 1 },
    );
    if (res && res.translated === true && typeof res.title === "string" && res.title.trim()) {
      applyConversationMeta(res.title, typeof res.description === "string" ? res.description : info.description);
    }
  } catch {
    /* 標題／說明翻譯失敗時保留原文顯示 */
  }
}

function synthesisNeedsTranslation(synthesis, targetLang) {
  if (!synthesis || synthesis.status !== "ready" || !synthesis.overview) return false;
  if ((synthesis.lang === "en" && targetLang === "en") || (synthesis.lang === "zh" && targetLang === "zh-TW")) {
    return false;
  }
  return synthesis.translatedLang !== targetLang;
}

function cachedTranslatedSynthesis(synthesis, targetLang) {
  if (!synthesisNeedsTranslation(synthesis, targetLang)) return synthesis;
  return translatedSynthesisCache.get(`${synthesis.generatedAt}:${targetLang}`) || synthesis;
}

function setSynthesisTranslatingStatus(active) {
  const row = document.getElementById("ai-badge-row");
  if (!row) return;
  let badge = document.getElementById("ai-translating-badge");
  if (active) {
    if (!badge) {
      badge = el("span", {
        class: "badge ai-status-badge info pulse",
        id: "ai-translating-badge",
        role: "status",
      });
      row.append(badge);
    }
    badge.textContent = t("r.translatingSummary");
    show(badge, true);
  } else if (badge) {
    badge.textContent = "";
    show(badge, false);
  }
}

async function translateCurrentSynthesis(baseSynthesis) {
  if (!convId || !synthesisNeedsTranslation(baseSynthesis, lang)) {
    setSynthesisTranslatingStatus(false);
    return;
  }
  const key = `${baseSynthesis.generatedAt}:${lang}`;
  if (translatedSynthesisCache.has(key)) {
    setSynthesisTranslatingStatus(false);
    return;
  }
  const existing = synthesisTranslateInFlight.get(key);
  if (existing) {
    setSynthesisTranslatingStatus(true);
    return existing;
  }
  const retryAfter = synthesisTranslateRetryAfter.get(key) || 0;
  if (Date.now() < retryAfter) {
    setSynthesisTranslatingStatus(false);
    return;
  }
  setSynthesisTranslatingStatus(true);
  const task = (async () => {
    try {
      const res = await api(
        `/api/conversations/${convId}/synthesis/translate?lang=${encodeURIComponent(lang)}&rev=${encodeURIComponent(baseSynthesis.generatedAt)}`,
        { retries: 1 },
      );
      if (res && res.status === "ready" && res.translated === true) {
        synthesisTranslateRetryAfter.delete(key);
        const merged = {
          ...res,
          isStale: baseSynthesis.isStale,
          ...(baseSynthesis.refreshPending ? { refreshPending: true } : {}),
        };
        translatedSynthesisCache.set(key, merged);
        synthesisTranslateInFlight.delete(key);
        if (currentSynthesis?.generatedAt === baseSynthesis.generatedAt) {
          applySynthesis(merged, currentMathResult);
        }
        return;
      }
      synthesisTranslateRetryAfter.set(key, Date.now() + SYNTHESIS_TRANSLATE_RETRY_MS);
    } catch {
      /* 綜整翻譯失敗時保留原文顯示，短暫退避後允許重試 */
      synthesisTranslateRetryAfter.set(key, Date.now() + SYNTHESIS_TRANSLATE_RETRY_MS);
    } finally {
      synthesisTranslateInFlight.delete(key);
      const activeKey =
        currentSynthesis && synthesisNeedsTranslation(currentSynthesis, lang)
          ? `${currentSynthesis.generatedAt}:${lang}`
          : null;
      setSynthesisTranslatingStatus(Boolean(activeKey && synthesisTranslateInFlight.has(activeKey)));
    }
  })();
  synthesisTranslateInFlight.set(key, task);
  return task;
}

async function refresh(options = {}) {
  if (options.force) {
    synthesisTranslateRetryAfter.clear();
  }
  const fetchOptions = options.force
    ? { cache: "no-store", headers: { "Cache-Control": "no-cache" } }
    : { cache: "no-store" };

  if (!infoLoaded) {
    const info = await api(`/api/conversations/${convId}?lang=${encodeURIComponent(lang)}`, fetchOptions);
    applyConversationMeta(info.title, info.description);
    ensureMetaTranslation(info).catch(() => {});
    document.getElementById("participate-link").href = `/c/${convId}`;
    applyAltBanner(document.getElementById("alt-banner"), document.getElementById("alt-link"), info.altUrl);
    applyCompanionBanner(document.getElementById("companion-banner"), info.companionReading);
    // 主持人開啟「公開資料下載」時才出現 comments.csv 入口（伺服器端另有把關）
    if (info.openData) {
      document.getElementById("export-comments").href = `/api/conversations/${convId}/export/comments.csv`;
      document.getElementById("export-tttc").href = `/api/conversations/${convId}/export/tttc.csv`;
      document.getElementById("export-statements").href = `/api/conversations/${convId}/export/statements.csv`;
      document.getElementById("export-votes").href = `/api/conversations/${convId}/export/votes.csv`;
      show(document.getElementById("export-section"), true);
    }
    infoLoaded = true;
  }

  const [resultsRes, synthesisRes, statementsRes] = await Promise.allSettled([
    api(`/api/conversations/${convId}/results`, fetchOptions),
    api(`/api/conversations/${convId}/synthesis?lang=${encodeURIComponent(lang)}`, fetchOptions),
    statementIndex.size === 0
      ? loadStatementTexts(fetchOptions)
      : Promise.resolve(),
  ]);

  if (resultsRes.status === "rejected") {
    throw resultsRes.reason;
  }

  // /r/ 是共享視圖：不帶 pid、不做本地投影，確保每位閱覽者都讀到同一份公開 /results 載荷。
  const { result } = resultsRes.value;
  currentMathResult = result;

  if (statementsRes.status === "rejected" || result.statementStats.some((s) => !statementIndex.has(s.sid))) {
    await loadStatementTexts(fetchOptions);
  }

  renderStats(result);
  renderMap(result, null);
  renderConsensus(result);
  renderBridging(result);
  renderDiverseTensions(result);
  renderGroups(result);

  // applySynthesis 會在對齊主題篩選後渲染陳述列表；不在此先渲染，避免列表用舊綜整、卡片用新綜整
  if (synthesisRes.status === "fulfilled" && synthesisRes.value) {
    if (isOlderReadySynthesis(synthesisRes.value, currentSynthesis)) {
      applySynthesis(currentSynthesis, result);
    } else {
      applySynthesis(synthesisRes.value, result);
    }
  } else {
    applySynthesis({ status: "unavailable" }, result);
  }
  fillMissingStatementTranslations().catch(() => {});

  document.getElementById("computed-at").textContent = t("r.computedAt", {
    time: formatTime(result.computedAt, lang, { dateStyle: "short", timeStyle: "short" }),
    n: formatNumber(result.nParticipantsClustered, lang),
    m: formatNumber(result.inclusionThreshold, lang),
  });
  updatePresentHud();
  if (spotlightSid !== null) {
    renderSpotlight();
  }
  printToggle.disabled = false;
}

document.getElementById("clear-theme-filter")?.addEventListener("click", () => {
  activeThemeFilter = null;
  renderThemes(currentSynthesis?.themes || []);
  renderStatements(currentMathResult);
});

document.getElementById("refresh").addEventListener("click", () => refresh({ force: true }).catch((e) => fail(e.message)));

function stageUrlSync() {
  try {
    const url = new URL(location.href);
    if (presentMode) {
      url.searchParams.set("present", "1");
      if (presentStage !== "map") url.searchParams.set("stage", presentStage);
      else url.searchParams.delete("stage");
    } else {
      url.searchParams.delete("present");
      url.searchParams.delete("stage");
    }
    history.replaceState(null, "", url.toString());
  } catch {
    /* ignore */
  }
}

function buildPresenterSteps() {
  const steps = [{ stage: "map", groupId: null, label: tf("m.uncommonGround", "罕見共識", "Uncommon ground") }];
  const groups = currentMathResult?.groups || [];
  for (const g of groups) {
    steps.push({
      stage: "map",
      groupId: g.id,
      label: t("r.groupChip", { label: g.label, size: formatNumber(g.size, lang) }),
    });
  }
  const tCount = currentSynthesis?.tensions?.length || 0;
  const tPages = tCount > 2 ? Math.ceil(tCount / 2) : 1;
  for (let p = 0; p < tPages; p++) {
    steps.push({
      stage: "tensions",
      page: p,
      label: tPages > 1 ? `${t("r.stageTensions")} ${p + 1}/${tPages}` : t("r.stageTensions"),
    });
  }
  steps.push({ stage: "bridging", label: t("r.stageBridging") });
  steps.push({ stage: "summary", label: t("r.stageSummary") });
  return steps;
}

function findCurrentStepIndex(steps) {
  if (presentStage === "map") {
    const gid = reportMap.getSelectedGroupId();
    const idx = steps.findIndex((s) => s.stage === "map" && s.groupId === gid);
    return idx >= 0 ? idx : 0;
  }
  if (presentStage === "tensions") {
    const idx = steps.findIndex((s) => s.stage === "tensions" && s.page === tensionPage);
    return idx >= 0 ? idx : steps.findIndex((s) => s.stage === "tensions");
  }
  return steps.findIndex((s) => s.stage === presentStage);
}

function setPresentStage(nextStage, opts = {}) {
  const stage = PRESENT_STAGES.includes(nextStage) ? nextStage : "map";
  const stageChanged = stage !== presentStage;
  presentStage = stage;
  if (stage === "tensions" && (stageChanged || typeof opts.page === "number")) {
    tensionPage = typeof opts.page === "number" ? Math.max(0, opts.page) : 0;
  }
  if (presentMode) {
    document.body.dataset.presentStage = presentStage;
    if (presentStage === "tensions" || presentStage === "bridging") {
      const deep = document.getElementById("deep-analysis");
      if (deep) deep.open = true;
    }
  }
  if (presentStage === "tensions") {
    if (currentMathResult) renderDiverseTensions(currentMathResult);
    if (currentSynthesis?.tensions) renderTensions(currentSynthesis.tensions);
  }
  stageUrlSync();
  updatePresentHud();
  window.scrollTo({ top: 0, behavior: "auto" });
}

function setPresentTheme(theme) {
  presentTheme = theme === "dark" ? "dark" : "light";
  if (presentMode) {
    document.body.dataset.presentTheme = presentTheme;
  }
  const toggleBtn = document.getElementById("present-theme-toggle");
  if (toggleBtn) {
    toggleBtn.textContent = presentTheme === "dark" ? t("r.presentLight") : t("r.presentDark");
  }
  if (currentMathResult) {
    reportMap.rerenderTheme();
  }
}

function stepPresenter(delta) {
  const steps = buildPresenterSteps();
  if (steps.length === 0) return;
  let cur = findCurrentStepIndex(steps);
  if (cur < 0) cur = delta > 0 ? -1 : 0;
  const nextIdx = Math.max(0, Math.min(steps.length - 1, cur + delta));
  const step = steps[nextIdx];
  if (!step) return;
  if (step.stage === "map") {
    if (presentStage !== "map") setPresentStage("map");
    reportMap.selectGroup(step.groupId);
  } else if (step.stage === "tensions") {
    setPresentStage("tensions", { page: step.page ?? 0 });
  } else {
    setPresentStage(step.stage);
  }
}

function updatePresentHud() {
  const titleEl = document.getElementById("present-title");
  if (titleEl && convTitleText) titleEl.textContent = convTitleText;
  const kpisEl = document.getElementById("present-kpis");
  if (kpisEl && currentMathResult) {
    const clusteredNote =
      currentMathResult.nParticipantsClustered > 0 &&
      currentMathResult.nParticipantsClustered < currentMathResult.nParticipantsTotal
        ? ` (${t("r.onMap", { n: formatNumber(currentMathResult.nParticipantsClustered, lang) })})`
        : "";
    kpisEl.textContent = [
      `${formatNumber(currentMathResult.nParticipantsTotal, lang)} ${t("r.participants")}${clusteredNote}`,
      `${formatNumber(currentMathResult.nVotes, lang)} ${t("r.votes")}`,
      `${formatNumber(currentMathResult.nStatements, lang)} ${t("r.statements")}`,
      `${formatNumber(currentMathResult.k, lang)} ${t("r.groups")}`,
    ].join(" · ");
  }
  for (const pill of document.querySelectorAll(".stage-pill")) {
    const s = pill.getAttribute("data-stage");
    const active = s === presentStage;
    pill.classList.toggle("active", active);
    pill.setAttribute("aria-selected", String(active));
  }
  const steps = buildPresenterSteps();
  const curIdx = findCurrentStepIndex(steps);
  const stepLabel = document.getElementById("present-step-label");
  if (stepLabel) {
    stepLabel.textContent = curIdx >= 0 ? `${steps[curIdx].label} (${curIdx + 1}/${steps.length})` : t("r.stageAll");
  }
  const prevBtn = document.getElementById("present-prev");
  const nextBtn = document.getElementById("present-next");
  if (prevBtn) prevBtn.disabled = curIdx <= 0;
  if (nextBtn) nextBtn.disabled = curIdx >= steps.length - 1;

  const themeBtn = document.getElementById("present-theme-toggle");
  if (themeBtn) {
    themeBtn.textContent = presentTheme === "dark" ? t("r.presentLight") : t("r.presentDark");
  }
}

function renderSpotlight() {
  const modal = document.getElementById("statement-spotlight");
  if (!modal) return;
  if (spotlightSid === null || !currentMathResult) {
    modal.replaceChildren();
    show(modal, false);
    return;
  }
  const allStats = (currentMathResult.statementStats || []).slice().sort((a, b) => a.sid - b.sid);
  const stat = allStats.find((s) => s.sid === spotlightSid);
  const st = statementIndex.get(spotlightSid);
  if (!stat && !st) {
    spotlightSid = null;
    modal.replaceChildren();
    show(modal, false);
    return;
  }
  const curIdx = allStats.findIndex((s) => s.sid === spotlightSid);
  const total = Math.max(stat?.seen ?? 0, 1);
  const agrees = stat?.agrees ?? 0;
  const disagrees = stat?.disagrees ?? 0;
  const passes = stat?.passes ?? 0;
  const seen = stat?.seen ?? 0;

  const [quoteNode, transToggle] = buildStatementTextNode(st, `#${spotlightSid}`, "spotlight-quote");
  quoteNode.id = "spotlight-quote";

  const bar = el("div", { class: "spotlight-bar vote-bar" });
  for (const [cls, n] of [
    ["agree", agrees],
    ["disagree", disagrees],
    ["pass", passes],
  ]) {
    const seg = el("div", { class: cls });
    seg.style.width = `${(n / total) * 100}%`;
    bar.append(seg);
  }

  const prevStmtBtn = el(
    "button",
    { type: "button", class: "present-btn" },
    [el("span", { class: "rtl-flip", "aria-hidden": "true", text: "←" }), " ", t("r.presentPrev")],
  );
  prevStmtBtn.disabled = curIdx <= 0;
  prevStmtBtn.addEventListener("click", () => {
    if (curIdx > 0) openSpotlight(allStats[curIdx - 1].sid);
  });

  const nextStmtBtn = el(
    "button",
    { type: "button", class: "present-btn" },
    [t("r.presentNext"), " ", el("span", { class: "rtl-flip", "aria-hidden": "true", text: "→" })],
  );
  nextStmtBtn.disabled = curIdx < 0 || curIdx >= allStats.length - 1;
  nextStmtBtn.addEventListener("click", () => {
    if (curIdx >= 0 && curIdx < allStats.length - 1) openSpotlight(allStats[curIdx + 1].sid);
  });

  const closeBtn = el("button", { type: "button", class: "present-btn spotlight-close", text: `${t("r.spotlightClose")} (Esc)` });
  closeBtn.addEventListener("click", closeSpotlight);

  const header = el("div", { class: "spotlight-header" }, [
    el("div", { class: "spotlight-id-row" }, [
      el("span", { class: "sid-chip", text: `#${spotlightSid}` }),
      transToggle,
    ]),
    el("div", { class: "spotlight-nav" }, [prevStmtBtn, nextStmtBtn, closeBtn]),
  ]);

  const countsRow = el("div", { class: "spotlight-counts-row" }, [
    el("span", {
      class: "spotlight-counts-main",
      text: t("r.counts", {
        a: formatNumber(agrees, lang),
        d: formatNumber(disagrees, lang),
        p: formatNumber(passes, lang),
        ap: Math.round((agrees / total) * 100),
        dp: Math.round((disagrees / total) * 100),
      }),
    }),
    el("span", { class: "spotlight-total", text: t("r.votesTotal", { n: formatNumber(seen, lang) }) }),
  ]);

  const groupNodes = [];
  for (const g of currentMathResult.groups || []) {
    if (g.statsRedacted || !Array.isArray(g.statementStats)) continue;
    const gs = g.statementStats.find((x) => x.sid === spotlightSid);
    if (!gs || gs.seen <= 0) continue;
    const dot = el("span", { class: "dot" });
    dot.style.backgroundColor = groupColor(g.id);
    const card = el("div", { class: "spotlight-group-chip" }, [
      el("span", { class: "spotlight-group-head" }, [
        dot,
        el("strong", { text: t("r.groupChip", { label: g.label, size: formatNumber(g.size, lang) }) }),
      ]),
      el("span", {
        class: "tally-chip",
        text: t("r.tallyShort", {
          a: formatNumber(gs.agrees, lang),
          d: formatNumber(gs.disagrees, lang),
          p: formatNumber(gs.passes, lang),
          n: formatNumber(gs.seen, lang),
        }),
      }),
    ]);
    groupNodes.push(card);
  }

  const cardChildren = [header, quoteNode, bar, countsRow];
  if (groupNodes.length > 0) {
    cardChildren.push(el("div", { class: "spotlight-groups" }, groupNodes));
  }

  const dialogCard = el("div", { class: "card spotlight-card" }, cardChildren);
  modal.replaceChildren(dialogCard);
  show(modal, true);
  closeBtn.focus();
}

function openSpotlight(sid) {
  spotlightSid = Number(sid);
  renderSpotlight();
}

function closeSpotlight() {
  if (spotlightSid === null) return;
  spotlightSid = null;
  renderSpotlight();
}

printToggle.addEventListener("click", () => setPrintMode(true));
document.getElementById("print-exit").addEventListener("click", () => setPrintMode(false));
printControls.addEventListener("change", renderPrintQr);
document.getElementById("print-report").addEventListener("click", () => window.print());

document.getElementById("present-mode-toggle")?.addEventListener("click", () => {
  setPresentMode(!presentMode);
  stageUrlSync();
});

document.getElementById("present-exit")?.addEventListener("click", () => {
  setPresentMode(false);
  stageUrlSync();
});

document.getElementById("present-refresh")?.addEventListener("click", () => {
  refresh({ force: true }).catch((e) => fail(e.message));
});

document.getElementById("present-theme-toggle")?.addEventListener("click", () => {
  setPresentTheme(presentTheme === "dark" ? "light" : "dark");
});

document.getElementById("present-prev")?.addEventListener("click", () => stepPresenter(-1));
document.getElementById("present-next")?.addEventListener("click", () => stepPresenter(1));

for (const stageBtn of document.querySelectorAll(".stage-pill")) {
  stageBtn.addEventListener("click", () => {
    const s = stageBtn.getAttribute("data-stage");
    if (s) setPresentStage(s);
  });
}

document.getElementById("statement-spotlight")?.addEventListener("click", (event) => {
  if (event.target.id === "statement-spotlight") {
    closeSpotlight();
  }
});

document.addEventListener("keydown", (event) => {
  if (!presentMode) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const tag = event.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

  if (spotlightSid !== null) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeSpotlight();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const allStats = (currentMathResult?.statementStats || []).slice().sort((a, b) => a.sid - b.sid);
      const idx = allStats.findIndex((s) => s.sid === spotlightSid);
      if (idx >= 0) {
        const nextIdx = event.key === "ArrowRight" ? idx + 1 : idx - 1;
        if (nextIdx >= 0 && nextIdx < allStats.length) openSpotlight(allStats[nextIdx].sid);
      }
    }
    return;
  }

  if (event.key === "ArrowRight" || event.key === "PageDown") {
    event.preventDefault();
    stepPresenter(1);
  } else if (event.key === "ArrowLeft" || event.key === "PageUp") {
    event.preventDefault();
    stepPresenter(-1);
  } else if (event.key >= "1" && event.key <= "5") {
    event.preventDefault();
    setPresentStage(PRESENT_STAGES[Number(event.key) - 1]);
  } else if (event.key === "0" || event.key === "u" || event.key === "U") {
    event.preventDefault();
    if (presentStage !== "map") setPresentStage("map");
    reportMap.selectGroup(null);
  } else if (/^[a-eA-E]$/.test(event.key)) {
    const gIds = reportMap.getGroupIds();
    const gIdx = event.key.toUpperCase().charCodeAt(0) - 65;
    if (gIdx >= 0 && gIdx < gIds.length) {
      event.preventDefault();
      if (presentStage !== "map") setPresentStage("map");
      reportMap.selectGroup(gIds[gIdx]);
    }
  } else if (event.key === "t" || event.key === "T") {
    event.preventDefault();
    setPresentTheme(presentTheme === "dark" ? "light" : "dark");
  } else if (event.key === "r" || event.key === "R") {
    event.preventDefault();
    refresh({ force: true }).catch((e) => fail(e.message));
  } else if (event.key === "Escape") {
    event.preventDefault();
    if (presentStage !== "map") setPresentStage("map");
    reportMap.selectGroup(null);
  }
});

window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", () => {
  reportMap.rerenderTheme();
});

(async () => {
  await initI18n();
  applyI18n();
  const params = new URLSearchParams(location.search);
  const initialStage = params.get("stage") || "map";
  const initialTheme = params.get("theme") === "dark" ? "dark" : "light";
  presentTheme = initialTheme;
  setPresentMode(params.get("present") === "1", { stage: initialStage });
  mountLangSwitch(document.getElementById("lang-switch"));

  const methodLink = document.getElementById("method-link");
  if (methodLink) methodLink.href = `${guideHref(lang)}#how-it-works`;

  if (!convId) return fail(t("app.badUrl"));
  try {
    await refresh();
    setInterval(() => {
      if (!document.hidden) refresh().catch(() => {});
    }, 30000);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) refresh().catch(() => {});
    });
  } catch (error) {
    fail(error.message);
  }
})();
