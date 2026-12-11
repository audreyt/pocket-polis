import {
  api,
  applyAltBanner,
  applyCompanionBanner,
  conversationIdFromPath,
  el,
  formatNumber,
  getPid,
  isNotFoundMessage,
  isValidPendingVoteEntry,
  sanitizeLocalVotes,
  sanitizePendingVotes,
  show,
} from "./common.js";
import { applyI18n, initI18n, lang, mountLangSwitch, t } from "./i18n.js";
import { createOpinionMapController, projectLocalParticipant } from "./opinion-map.js";

const convId = conversationIdFromPath();
const pid = convId ? getPid(convId) : null;
const votesStorageKey = convId ? `polis-serverless:votes:${convId}` : null;
const queueStorageKey = convId ? `polis-serverless:pending-votes:${convId}` : null;
const admissionStorageKey = convId && pid ? `polis-serverless:admission:${convId}:${pid}` : null;
const TURNSTILE_SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const TURNSTILE_LOAD_TIMEOUT_MS = 15_000;
const ADMISSION_EXPIRY_MARGIN_MS = 60_000;

const titleNode = document.getElementById("conv-title");
const descNode = document.getElementById("conv-description");
const altBanner = document.getElementById("alt-banner");
const altLink = document.getElementById("alt-link");
const companionBanner = document.getElementById("companion-banner");
const openDataBanner = document.getElementById("open-data-banner");
const admissionSection = document.getElementById("admission-section");
const admissionMessage = document.getElementById("admission-message");
const turnstileContainer = document.getElementById("turnstile-container");
const clearLocalVotesBtn = document.getElementById("clear-local-votes");
const clearLocalVotesStatus = document.getElementById("clear-local-votes-status");
const loadError = document.getElementById("load-error");
const voteSection = document.getElementById("vote-section");
const doneSection = document.getElementById("done-section");
const submitSection = document.getElementById("submit-section");
const statementText = document.getElementById("statement-text");
const translationBar = document.getElementById("translation-bar");
const translatedFrom = document.getElementById("translated-from");
const toggleOriginalBtn = document.getElementById("toggle-original");
const progressFill = document.getElementById("progress-fill");
const progressText = document.getElementById("progress-text");
const syncStatus = document.getElementById("sync-status");
const submissionsPausedNote = document.getElementById("submissions-paused-note");
const submitMessage = document.getElementById("submit-message");
const submitButton = document.getElementById("submit-statement");
const liveMapSection = document.getElementById("live-map-section");
const liveMap = createOpinionMapController({
  mapContainer: document.getElementById("live-map-container"),
  legendContainer: document.getElementById("live-map-legend"),
  inspectorContainer: document.getElementById("live-map-inspector"),
  statusNode: document.getElementById("live-you-status"),
  downsampledNote: document.getElementById("live-map-downsampled-note"),
  getStatementsMap: () => new Map(statements.map((s) => [s.sid, s])),
  onCitationClick: null,
});
const liveSynthesisTransCache = new Map();
let currentLiveSynthesis = null;
let liveMapRefreshTimer = null;
let lastLiveMapFetchAt = 0;

function tf(key, fallbackZh, fallbackEn, vars = {}) {
  const val = t(key, vars);
  if (val !== key) return val;
  return lang === "zh-TW" || lang === "zh-CN" || lang === "zh" ? fallbackZh : fallbackEn;
}

const memStore = new Map();

function readStorageJson(key, fallback) {
  if (!key) return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return memStore.has(key) ? memStore.get(key) : fallback;
  }
}

function writeStorageJson(key, value) {
  if (!key) return;
  memStore.set(key, value);
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 隱私模式等無法持久化時使用記憶體備援 */
  }
}

function removeStorageKey(key) {
  if (!key) return;
  memStore.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

let localVotes = sanitizeLocalVotes(readStorageJson(votesStorageKey, {}));
const rawPendingQueue = readStorageJson(queueStorageKey, []);
let pendingQueue = sanitizePendingVotes(rawPendingQueue);
if (!Array.isArray(rawPendingQueue) || pendingQueue.length !== rawPendingQueue.length) {
  writeStorageJson(queueStorageKey, pendingQueue);
}

let cachedAdmission = null;
let turnstileSiteKey = null;
let turnstileScriptPromise = null;
let turnstileWidgetId = null;
let inflightAdmission = null;
let clearVotesConfirmTimer = null;
let clearVotesStatusTimer = null;

function normalizeExpiryMs(rawExpiry) {
  const num = Number(rawExpiry);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return num < 1e12 ? num * 1000 : num;
}

function readAdmissionCache() {
  const now = Date.now();
  if (cachedAdmission && cachedAdmission.token && cachedAdmission.expiresAt > now + ADMISSION_EXPIRY_MARGIN_MS) {
    return cachedAdmission;
  }
  cachedAdmission = null;
  if (!admissionStorageKey) return null;
  try {
    const raw = sessionStorage.getItem(admissionStorageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const token = typeof parsed?.token === "string" ? parsed.token.trim() : "";
    const expiresAt = normalizeExpiryMs(parsed?.expiresAt);
    if (token && expiresAt > now + ADMISSION_EXPIRY_MARGIN_MS) {
      cachedAdmission = { token, expiresAt };
      return cachedAdmission;
    }
    sessionStorage.removeItem(admissionStorageKey);
  } catch {
    /* sessionStorage unavailable or corrupted */
  }
  return null;
}

function writeAdmissionCache(token, expiresAt) {
  const expMs = normalizeExpiryMs(expiresAt) || Date.now() + 23 * 60 * 60 * 1000;
  cachedAdmission = { token, expiresAt: expMs };
  if (!admissionStorageKey) return;
  try {
    sessionStorage.setItem(admissionStorageKey, JSON.stringify(cachedAdmission));
  } catch {
    /* keep in-memory cache in private mode */
  }
}

function clearAdmissionCache() {
  cachedAdmission = null;
  if (!admissionStorageKey) return;
  try {
    sessionStorage.removeItem(admissionStorageKey);
  } catch {
    /* ignore */
  }
}

function loadTurnstileScript() {
  if (window.turnstile && typeof window.turnstile.render === "function") {
    return Promise.resolve(window.turnstile);
  }
  if (turnstileScriptPromise) return turnstileScriptPromise;
  turnstileScriptPromise = new Promise((resolve, reject) => {
    let done = false;
    let pollTimer = null;
    let loadTimer = null;
    let scriptEl = null;

    const cleanup = () => {
      if (pollTimer !== null) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (loadTimer !== null) {
        clearTimeout(loadTimer);
        loadTimer = null;
      }
    };

    const succeed = (apiObj) => {
      if (done) return;
      done = true;
      cleanup();
      resolve(apiObj);
    };

    const failLoad = (code, removeScript = false) => {
      if (done) return;
      done = true;
      cleanup();
      if (removeScript && scriptEl) {
        try {
          scriptEl.remove();
        } catch {
          /* ignore */
        }
      }
      turnstileScriptPromise = null;
      reject(new Error(code));
    };

    const waitForGlobal = () => {
      if (done) return;
      const deadline = Date.now() + 3000;
      const poll = () => {
        if (done) return;
        if (window.turnstile && typeof window.turnstile.render === "function") {
          succeed(window.turnstile);
        } else if (Date.now() >= deadline) {
          failLoad("turnstile_unavailable", true);
        } else {
          pollTimer = setTimeout(poll, 50);
        }
      };
      poll();
    };

    const existing = document.querySelector(`script[src="${TURNSTILE_SCRIPT_SRC}"]`);
    if (existing) {
      if (existing.dataset?.turnstileState === "loaded") {
        scriptEl = existing;
        waitForGlobal();
        return;
      }
      // Remove stale/failed script tags so subsequent retries can cleanly re-fetch Turnstile.
      try {
        existing.remove();
      } catch {
        /* ignore */
      }
    }

    scriptEl = el("script", { src: TURNSTILE_SCRIPT_SRC, async: "", defer: "" });
    loadTimer = setTimeout(() => {
      failLoad("turnstile_load_timeout", true);
    }, TURNSTILE_LOAD_TIMEOUT_MS);
    scriptEl.addEventListener(
      "load",
      () => {
        if (scriptEl.dataset) scriptEl.dataset.turnstileState = "loaded";
        waitForGlobal();
      },
      { once: true },
    );
    scriptEl.addEventListener(
      "error",
      () => {
        failLoad("turnstile_load_failed", true);
      },
      { once: true },
    );
    document.head.append(scriptEl);
  });
  return turnstileScriptPromise;
}

async function obtainTurnstileToken(siteKey) {
  if (!admissionSection || !turnstileContainer) {
    throw new Error("turnstile_container_missing");
  }
  let turnstile;
  try {
    turnstile = await loadTurnstileScript();
  } catch (err) {
    if (pendingQueue.length > 0 && admissionMessage) {
      admissionMessage.textContent = t("p.verifyFailed");
      admissionMessage.classList.add("error");
      show(admissionSection, true);
    }
    throw err;
  }
  if (admissionMessage) {
    admissionMessage.textContent = t("p.verifyPrompt");
    admissionMessage.classList.remove("error");
  }
  show(admissionSection, true);
  if (turnstileWidgetId !== null) {
    try {
      turnstile.remove(turnstileWidgetId);
    } catch {
      /* ignore */
    }
    turnstileWidgetId = null;
  }
  turnstileContainer.replaceChildren();
  return new Promise((resolve, reject) => {
    let settled = false;
    let localWidgetId = null;

    const failWidget = (code, msgKey = "p.verifyFailed") => {
      if (settled) return;
      settled = true;
      if (admissionMessage) {
        admissionMessage.textContent = t(msgKey);
        admissionMessage.classList.add("error");
      }
      reject(new Error(code));
    };

    const resetOrFail = (code) => {
      if (settled) return;
      if (admissionMessage) {
        admissionMessage.textContent = t("p.verifyExpired");
        admissionMessage.classList.remove("error");
      }
      const idToReset = turnstileWidgetId ?? localWidgetId;
      if (idToReset === null || typeof turnstile.reset !== "function") {
        failWidget(code, "p.verifyExpired");
        return;
      }
      try {
        turnstile.reset(idToReset);
      } catch {
        failWidget(code, "p.verifyExpired");
      }
    };

    try {
      localWidgetId = turnstile.render(turnstileContainer, {
        sitekey: siteKey,
        theme: "auto",
        callback: (tsToken) => {
          if (settled) return;
          settled = true;
          show(admissionSection, false);
          resolve(tsToken);
        },
        "error-callback": () => {
          failWidget("turnstile_failed", "p.verifyFailed");
        },
        "expired-callback": () => {
          resetOrFail("turnstile_expired");
        },
        "timeout-callback": () => {
          resetOrFail("turnstile_timeout");
        },
        "unsupported-callback": () => {
          failWidget("turnstile_unsupported", "p.verifyFailed");
        },
      });
      turnstileWidgetId = localWidgetId ?? null;
      if (turnstileWidgetId === null && !settled) {
        failWidget("turnstile_render_failed", "p.verifyFailed");
      }
    } catch {
      turnstileWidgetId = null;
      failWidget("turnstile_render_failed", "p.verifyFailed");
    }
  });
}

async function requestAdmissionFromServer(turnstileToken) {
  const body = turnstileToken ? { pid, turnstileToken } : { pid };
  const res = await api(`/api/conversations/${convId}/admit`, {
    method: "POST",
    retries: turnstileToken ? 1 : 2,
    body,
  });
  if (!res || typeof res.admissionToken !== "string" || !res.admissionToken.trim()) {
    throw new Error("invalid_admission_response");
  }
  const token = res.admissionToken.trim();
  writeAdmissionCache(token, res.expiresAt);
  if (admissionSection) show(admissionSection, false);
  return token;
}

async function ensureAdmissionToken(options = {}) {
  const { forceRefresh = false } = options;
  if (!convId || !pid) throw new Error("missing_conversation_or_pid");
  if (!forceRefresh) {
    const cached = readAdmissionCache();
    if (cached) return cached.token;
  } else {
    clearAdmissionCache();
  }
  if (inflightAdmission) return inflightAdmission;
  inflightAdmission = (async () => {
    if (turnstileSiteKey) {
      const tsToken = await obtainTurnstileToken(turnstileSiteKey);
      return await requestAdmissionFromServer(tsToken);
    }
    try {
      return await requestAdmissionFromServer(null);
    } catch (error) {
      const siteKeyFromError =
        typeof error?.data?.turnstileSiteKey === "string" && error.data.turnstileSiteKey.trim()
          ? error.data.turnstileSiteKey.trim()
          : null;
      if (error?.status === 403 && siteKeyFromError) {
        turnstileSiteKey = siteKeyFromError;
        const tsToken = await obtainTurnstileToken(turnstileSiteKey);
        return await requestAdmissionFromServer(tsToken);
      }
      throw error;
    }
  })().finally(() => {
    inflightAdmission = null;
  });
  return inflightAdmission;
}

let statements = [];
let current = null;
let showingOriginal = false;
let convOpen = false;
let flushing = false;
let retryTimer = null;
let retryFailures = 0;
let refreshTimer = null;
let submitBusy = false;
const translatedAttempted = new Set();
const metaTranslateAttempted = new Set();
const inflightTranslate = new Map();

function fail(message) {
  titleNode.textContent = t("p.loadFail");
  loadError.textContent = isNotFoundMessage(message) ? t("app.notFound") : message;
  show(loadError, true);
}

function setSyncState(state, count = 0) {
  if (!syncStatus) return;
  syncStatus.classList.remove("saved", "syncing", "retrying");
  if (state === "hidden") {
    show(syncStatus, false);
    return;
  }
  syncStatus.classList.add(state);
  if (state === "syncing") {
    syncStatus.textContent = t("p.syncSyncing", { n: formatNumber(count, lang) });
  } else if (state === "retrying") {
    syncStatus.textContent = t("p.syncRetrying");
  } else if (state === "saved") {
    syncStatus.textContent = t("p.syncSaved");
  }
  show(syncStatus, true);
}

function isVotableStatement(s) {
  return Boolean(s && Number.isInteger(s.sid) && s.sid > 0 && (!s.status || s.status === "approved"));
}

function getProgress() {
  const total = statements.length;
  let voted = 0;
  for (const s of statements) {
    if (Object.prototype.hasOwnProperty.call(localVotes, String(s.sid))) voted++;
  }
  return { voted, total };
}

function renderProgress(progress) {
  const percent = progress.total > 0 ? Math.round((progress.voted / progress.total) * 100) : 0;
  progressFill.style.width = `${percent}%`;
  progressText.textContent = t("p.progress", {
    voted: formatNumber(progress.voted, lang),
    total: formatNumber(progress.total, lang),
  });
}

function pickNextStatement() {
  const unvoted = statements.filter((s) => isVotableStatement(s) && !Object.prototype.hasOwnProperty.call(localVotes, String(s.sid)));
  if (unvoted.length === 0) return null;
  let totalWeight = 0;
  const weights = new Array(unvoted.length);
  for (let i = 0; i < unvoted.length; i++) {
    const w = 1 / (1 + (unvoted[i].voteCount || 0));
    weights[i] = w;
    totalWeight += w;
  }
  let r = Math.random() * totalWeight;
  for (let i = 0; i < unvoted.length; i++) {
    r -= weights[i];
    if (r <= 0) return unvoted[i];
  }
  return unvoted[unvoted.length - 1];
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
      titleNode.textContent = res.title;
      if (typeof res.description === "string") descNode.textContent = res.description;
      document.title = `${res.title} — Pocket Polis`;
    }
  } catch {
    /* 標題／說明翻譯失敗時保留原文顯示 */
  }
}

function ensureCardTranslation(stmt) {
  if (!stmt || stmt.translated === true || !stmt.originalLang || stmt.originalLang === lang) return;
  const key = `${stmt.sid}:${lang}`;
  if (translatedAttempted.has(key) || inflightTranslate.has(key)) return;
  const p = api(`/api/conversations/${convId}/translate?sid=${stmt.sid}&lang=${encodeURIComponent(lang)}`, {
    retries: 1,
  })
    .then((res) => {
      translatedAttempted.add(key);
      if (res && res.translated === true && typeof res.text === "string" && res.text.trim()) {
        stmt.text = res.text.trim();
        stmt.translated = true;
        if (current && current.sid === stmt.sid) {
          showingOriginal = false;
          renderStatementCard();
        }
        liveMap.updateYou(localVotes);
      }
    })
    .catch(() => {
      translatedAttempted.add(key);
    })
    .finally(() => {
      inflightTranslate.delete(key);
      if (current && current.sid === stmt.sid) {
        renderStatementCard();
      }
    });
  inflightTranslate.set(key, p);
}

function renderStatementCard() {
  if (!current) return;
  ensureCardTranslation(current);
  const translateKey = `${current.sid}:${lang}`;
  const isTranslating = inflightTranslate.has(translateKey);
  const hasOriginal = Boolean(current.translated === true && current.originalText);
  statementText.textContent = showingOriginal && hasOriginal ? current.originalText : current.text;
  if (hasOriginal) {
    toggleOriginalBtn.textContent = showingOriginal ? t("p.showTranslation") : t("p.showOriginal");
    toggleOriginalBtn.setAttribute("aria-pressed", String(showingOriginal));
    show(toggleOriginalBtn, true);
    if (current.originalLang) {
      translatedFrom.textContent = t("p.translatedFrom", { lang: current.originalLang });
      show(translatedFrom, true);
    } else {
      show(translatedFrom, false);
    }
    show(translationBar, true);
  } else if (isTranslating) {
    show(toggleOriginalBtn, false);
    translatedFrom.textContent = tf("p.translating", "翻譯中⋯", "Translating…");
    show(translatedFrom, true);
    show(translationBar, true);
  } else {
    show(toggleOriginalBtn, true);
    show(translationBar, false);
  }
}

function showNext(statement, progress) {
  renderProgress(progress);
  showingOriginal = false;
  if (statement) {
    current = statement;
    renderStatementCard();
    show(voteSection, true);
    show(doneSection, false);
  } else {
    current = null;
    show(voteSection, false);
    show(doneSection, true);
  }
}

function scheduleQueueRetry(overrideDelayMs = null) {
  if (retryTimer) return;
  const delay =
    overrideDelayMs !== null
      ? overrideDelayMs
      : Math.min(30000, 3000 * Math.pow(2, Math.max(0, retryFailures - 1))) + Math.floor(Math.random() * 500);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    flushVoteQueue();
  }, delay);
}

async function flushVoteQueue() {
  if (flushing || pendingQueue.length === 0 || !convId || !pid) return;
  flushing = true;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  let hadSync = false;
  try {
    while (pendingQueue.length > 0) {
      const item = pendingQueue[0];
      if (!isValidPendingVoteEntry(item)) {
        pendingQueue.shift();
        writeStorageJson(queueStorageKey, pendingQueue);
        continue;
      }
      if (retryFailures === 0 && !item.unavailableRetries) {
        setSyncState("syncing", pendingQueue.length);
      }
      let admissionToken;
      try {
        admissionToken = await ensureAdmissionToken();
      } catch (admitError) {
        const admitCode = String(admitError?.code || "").toLowerCase();
        if (admitError?.status === 400 && /conversation closed/i.test(String(admitError?.message || ""))) {
          refreshStatements({ force: true }).catch(() => {});
          return;
        }
        if (admitCode === "conversation_closed") {
          refreshStatements({ force: true }).catch(() => {});
          return;
        }
        retryFailures++;
        if (retryFailures >= 2) {
          setSyncState("retrying");
        }
        scheduleQueueRetry();
        return;
      }
      try {
        await api(`/api/conversations/${convId}/votes`, {
          method: "POST",
          headers: { "X-Polis-Admission": admissionToken },
          body: { pid, sid: item.sid, value: item.value, skipNext: true },
        });
        if (pendingQueue[0] && pendingQueue[0].sid === item.sid && pendingQueue[0].ts === item.ts) {
          pendingQueue.shift();
          writeStorageJson(queueStorageKey, pendingQueue);
        }
        retryFailures = 0;
        hadSync = true;
      } catch (error) {
        const msg = String(error.message || "");
        const code = String(error.code || "").toLowerCase();
        if (error.status === 403 && (code === "admission_required" || /admission/i.test(msg))) {
          clearAdmissionCache();
          if (!item.admissionRetried) {
            item.admissionRetried = true;
            try {
              await ensureAdmissionToken({ forceRefresh: true });
            } catch {
              retryFailures++;
              if (retryFailures >= 2) {
                setSyncState("retrying");
              }
              scheduleQueueRetry();
              return;
            }
            continue;
          }
          item.admissionRetried = false;
          retryFailures++;
          if (retryFailures >= 2) {
            setSyncState("retrying");
          }
          scheduleQueueRetry();
          return;
        }
        if (error.status === 400 && /statement not available/i.test(msg)) {
          item.unavailableRetries = (item.unavailableRetries || 0) + 1;
          if (item.unavailableRetries <= 2) {
            writeStorageJson(queueStorageKey, pendingQueue);
            scheduleQueueRetry(item.unavailableRetries === 1 ? 1500 : 4500);
            return;
          }
          if (pendingQueue[0] && pendingQueue[0].sid === item.sid && pendingQueue[0].ts === item.ts) {
            pendingQueue.shift();
            writeStorageJson(queueStorageKey, pendingQueue);
          }
          delete localVotes[String(item.sid)];
          writeStorageJson(votesStorageKey, localVotes);
          statements = statements.filter((s) => s.sid !== item.sid);
          const progress = getProgress();
          renderProgress(progress);
          if (current && current.sid === item.sid) {
            showNext(pickNextStatement(), progress);
          }
          refreshStatements({ force: true }).catch(() => {});
          continue;
        }
        if (error.status >= 400 && error.status < 500 && error.status !== 429) {
          // 永久性用戶端錯誤（如討論已關閉或無效 sid），移出佇列避免卡死
          if (pendingQueue[0] && pendingQueue[0].sid === item.sid && pendingQueue[0].ts === item.ts) {
            pendingQueue.shift();
            writeStorageJson(queueStorageKey, pendingQueue);
          }
          if (/conversation closed/i.test(msg)) {
            refreshStatements({ force: true }).catch(() => {});
          }
          continue;
        }
        retryFailures++;
        if (retryFailures >= 2) {
          setSyncState("retrying");
        }
        scheduleQueueRetry();
        return;
      }
    }
    if (hadSync && pendingQueue.length === 0) {
      setSyncState("saved");
      scheduleLiveMapRefresh();
    }
  } finally {
    flushing = false;
  }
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

async function resolveLocalizedSynthesis(synthesis) {
  if (!synthesis || synthesis.status !== "ready" || !synthesis.overview) return synthesis;
  if ((synthesis.lang === "en" && lang === "en") || (synthesis.lang === "zh" && lang === "zh-TW")) {
    return synthesis;
  }
  const key = `${synthesis.generatedAt}:${lang}`;
  if (liveSynthesisTransCache.has(key)) return liveSynthesisTransCache.get(key);
  try {
    const translated = await api(
      `/api/conversations/${convId}/synthesis/translate?lang=${encodeURIComponent(lang)}&rev=${encodeURIComponent(synthesis.generatedAt)}`,
      { retries: 1 },
    );
    if (translated && translated.status === "ready" && translated.translated === true) {
      liveSynthesisTransCache.set(key, translated);
      return translated;
    }
  } catch {
    /* 保留來源語言綜整 */
  }
  return synthesis;
}

async function fillLiveMapStatementTranslations(result) {
  if (!convId || !result) return;
  const sids = new Set();
  for (const c of result.consensus?.agree || []) sids.add(c.sid);
  for (const c of result.consensus?.disagree || []) sids.add(c.sid);
  for (const g of result.groups || []) {
    for (const r of (g.representative || []).slice(0, 4)) sids.add(r.sid);
  }
  for (const b of (result.bridging?.statements || []).slice(0, 4)) sids.add(b.sid);
  const bySid = new Map(statements.map((s) => [s.sid, s]));
  const targets = [...sids]
    .map((sid) => bySid.get(sid))
    .filter(
      (s) =>
        s &&
        s.translated !== true &&
        s.originalLang &&
        s.originalLang !== lang &&
        !translatedAttempted.has(`${s.sid}:${lang}`) &&
        !inflightTranslate.has(`${s.sid}:${lang}`),
    );
  if (targets.length === 0) return;
  const queue = [...targets];
  const workerCount = Math.min(2, queue.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (queue.length > 0) {
        const stmt = queue.shift();
        if (!stmt) break;
        ensureCardTranslation(stmt);
        const pending = inflightTranslate.get(`${stmt.sid}:${lang}`);
        if (pending) await pending.catch(() => {});
      }
    }),
  );
}

async function refreshLiveMap(options = {}) {
  if (!convId || !liveMapSection) return;
  lastLiveMapFetchAt = Date.now();
  const fetchOptions = { retries: 1, cache: "no-store" };
  const [resultsRes, synthesisRes] = await Promise.allSettled([
    api(`/api/conversations/${convId}/results`, fetchOptions),
    api(`/api/conversations/${convId}/synthesis?lang=${encodeURIComponent(lang)}`, fetchOptions),
  ]);
  if (resultsRes.status === "fulfilled" && resultsRes.value?.result) {
    const { result, you: serverYou } = resultsRes.value;
    const projectedYou =
      projectLocalParticipant(localVotes, result.pcaModel, 1, result.inclusionThreshold) ||
      serverYou ||
      null;
    show(liveMapSection, true);
    liveMap.setData(result, projectedYou);
    fillLiveMapStatementTranslations(result).catch(() => {});
  }
  if (synthesisRes.status === "fulfilled" && synthesisRes.value) {
    if (!isOlderReadySynthesis(synthesisRes.value, currentLiveSynthesis)) {
      const resolved = await resolveLocalizedSynthesis(synthesisRes.value);
      if (!isOlderReadySynthesis(resolved, currentLiveSynthesis)) {
        currentLiveSynthesis = resolved;
        liveMap.setSynthesis(resolved);
      }
    }
  }
}

function scheduleLiveMapRefresh() {
  if (liveMapRefreshTimer) return;
  const elapsed = Date.now() - lastLiveMapFetchAt;
  const delay = Math.max(5000, 15000 - elapsed);
  liveMapRefreshTimer = setTimeout(() => {
    liveMapRefreshTimer = null;
    if (!document.hidden) refreshLiveMap().catch(() => {});
  }, delay);
}

function applyConversationState(info) {
  if (!info) return;
  if (openDataBanner && typeof info.openData === "boolean") {
    show(openDataBanner, info.openData);
  }
  if (Object.prototype.hasOwnProperty.call(info, "turnstileSiteKey")) {
    turnstileSiteKey =
      typeof info.turnstileSiteKey === "string" && info.turnstileSiteKey.trim()
        ? info.turnstileSiteKey.trim()
        : null;
  }
  if (Object.prototype.hasOwnProperty.call(info, "altUrl")) {
    applyAltBanner(altBanner, altLink, info.altUrl);
  }
  if (Object.prototype.hasOwnProperty.call(info, "companionReading")) {
    applyCompanionBanner(companionBanner, info.companionReading);
  }
  const isOpen = info.status === "open";
  const wasOpen = convOpen;
  convOpen = isOpen;
  if (!isOpen) {
    show(document.getElementById("closed-note"), true);
    show(voteSection, false);
    show(doneSection, true);
    show(submitSection, false);
    if (submissionsPausedNote) show(submissionsPausedNote, false);
    return;
  }
  show(document.getElementById("closed-note"), false);
  if (info.allowSubmissions) {
    show(submitSection, true);
    if (submissionsPausedNote) show(submissionsPausedNote, false);
  } else {
    show(submitSection, false);
    if (submissionsPausedNote) {
      submissionsPausedNote.textContent = tf(
        "p.submissionsPaused",
        "現場投票進行中，暫停新增意見；你可以繼續對所有意見投票。",
        "New statement submissions are paused during the live session — you can keep voting on all statements.",
      );
      show(submissionsPausedNote, true);
    }
  }
  if (!wasOpen && isOpen && !current) {
    showNext(pickNextStatement(), getProgress());
  }
}

async function refreshStatements(options = {}) {
  const fetchOptions = { cache: "no-store" };
  const [info, data] = await Promise.all([
    api(`/api/conversations/${convId}?lang=${encodeURIComponent(lang)}`, fetchOptions),
    api(`/api/conversations/${convId}/statements-public?lang=${encodeURIComponent(lang)}`, fetchOptions),
  ]);
  statements = Array.isArray(data?.statements) ? data.statements.filter(isVotableStatement) : [];
  applyConversationState(info);
  const progress = getProgress();
  renderProgress(progress);
  if (convOpen && (!current || !statements.some((s) => s.sid === current.sid))) {
    showNext(pickNextStatement(), progress);
  }
  liveMap.updateYou(localVotes);
  refreshLiveMap({ force: options.force }).catch(() => {});
  return data;
}

function scheduleStatementsRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  const delay = 45000 + Math.floor(Math.random() * 15000);
  refreshTimer = setTimeout(async () => {
    refreshTimer = null;
    if (!document.hidden && convOpen) {
      await refreshStatements().catch(() => {});
    }
    scheduleStatementsRefresh();
  }, delay);
}

toggleOriginalBtn?.addEventListener("click", () => {
  if (!current || !current.originalText) return;
  showingOriginal = !showingOriginal;
  renderStatementCard();
});

document.querySelector(".vote-buttons").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-vote]");
  if (!button || !current || !convOpen) return;
  const sid = current.sid;
  const value = Number(button.dataset.vote);

  localVotes[String(sid)] = value;
  writeStorageJson(votesStorageKey, localVotes);
  current.voteCount = (current.voteCount || 0) + 1;

  pendingQueue = pendingQueue.filter((item) => item.sid !== sid);
  pendingQueue.push({ sid, value, ts: Date.now() });
  writeStorageJson(queueStorageKey, pendingQueue);

  showNext(pickNextStatement(), getProgress());
  liveMap.updateYou(localVotes);
  flushVoteQueue();
});

document.getElementById("check-again").addEventListener("click", () => {
  refreshStatements({ force: true }).catch((e) => fail(e.message));
});

function resetClearVotesConfirm() {
  if (clearVotesConfirmTimer) {
    clearTimeout(clearVotesConfirmTimer);
    clearVotesConfirmTimer = null;
  }
  if (!clearLocalVotesBtn) return;
  clearLocalVotesBtn.dataset.confirming = "false";
  clearLocalVotesBtn.classList.remove("confirming");
  clearLocalVotesBtn.setAttribute("aria-pressed", "false");
  clearLocalVotesBtn.textContent = t("p.clearLocalVotes");
}

clearLocalVotesBtn?.addEventListener("click", () => {
  if (clearLocalVotesBtn.dataset.confirming !== "true") {
    clearLocalVotesBtn.dataset.confirming = "true";
    clearLocalVotesBtn.classList.add("confirming");
    clearLocalVotesBtn.setAttribute("aria-pressed", "true");
    clearLocalVotesBtn.textContent = t("p.clearLocalVotesConfirm");
    if (clearVotesConfirmTimer) clearTimeout(clearVotesConfirmTimer);
    clearVotesConfirmTimer = setTimeout(resetClearVotesConfirm, 5000);
    return;
  }
  resetClearVotesConfirm();
  localVotes = {};
  pendingQueue = [];
  removeStorageKey(votesStorageKey);
  removeStorageKey(queueStorageKey);
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  retryFailures = 0;
  setSyncState("hidden");
  const progress = getProgress();
  renderProgress(progress);
  if (convOpen) {
    showNext(pickNextStatement(), progress);
  }
  liveMap.updateYou(localVotes);
  if (clearLocalVotesStatus) {
    clearLocalVotesStatus.textContent = t("p.clearLocalVotesDone");
    show(clearLocalVotesStatus, true);
    if (clearVotesStatusTimer) clearTimeout(clearVotesStatusTimer);
    clearVotesStatusTimer = setTimeout(() => {
      show(clearLocalVotesStatus, false);
    }, 4000);
  }
});

submitButton.addEventListener("click", async () => {
  const textarea = document.getElementById("new-statement");
  const text = textarea.value.trim();
  if (!text || submitBusy) return;
  submitBusy = true;
  submitButton.disabled = true;
  try {
    let admissionToken = await ensureAdmissionToken();
    const postStatement = (token) =>
      api(`/api/conversations/${convId}/statements`, {
        method: "POST",
        retries: 0,
        headers: { "X-Polis-Admission": token },
        body: { pid, text, lang },
      });
    let result;
    try {
      result = await postStatement(admissionToken);
    } catch (submitErr) {
      const submitCode = String(submitErr?.code || "").toLowerCase();
      if (submitErr?.status === 403 && (submitCode === "admission_required" || /admission/i.test(String(submitErr?.message || "")))) {
        clearAdmissionCache();
        admissionToken = await ensureAdmissionToken({ forceRefresh: true });
        result = await postStatement(admissionToken);
      } else {
        throw submitErr;
      }
    }
    textarea.value = "";
    submitMessage.textContent = result.status === "approved" ? t("p.submitApproved") : t("p.submitPending");
    show(submitMessage, true);
    if (result.status === "approved" && Number.isInteger(result.sid) && result.sid > 0) {
      if (!statements.some((s) => s.sid === result.sid)) {
        statements.push({
          sid: result.sid,
          text,
          originalText: text,
          originalLang: result.originalLang || lang,
          translated: false,
          voteCount: 0,
        });
      }
      const progress = getProgress();
      renderProgress(progress);
      if (!current) showNext(pickNextStatement(), progress);
      refreshStatements({ force: true }).catch(() => {});
    }
  } catch (error) {
    const code = String(error.code || "").toLowerCase();
    if (code === "submissions_disabled" || /submissions.*disabled/i.test(error.message)) {
      applyConversationState({ status: "open", allowSubmissions: false });
      show(submitMessage, false);
      return;
    }
    if (code === "conversation_closed") {
      applyConversationState({ status: "closed", allowSubmissions: false });
      show(submitMessage, false);
      return;
    }
    if (error.status === 429 || code === "rate_limited" || /rate.?limit|too many/i.test(error.message)) {
      submitMessage.textContent = t("p.rateLimited");
    } else if (
      error.status === 409 ||
      code === "duplicate_statement" ||
      /duplicate|already exists|similar/i.test(error.message)
    ) {
      submitMessage.textContent = t("p.duplicateStatement");
    } else if (code === "moderation_unsafe") {
      submitMessage.textContent = tf(
        "p.modUnsafe",
        "此意見可能違反友善與安全準則，無法公開。",
        "This statement could not be published because it may violate civility or safety guidelines.",
      );
    } else if (code === "moderation_pii_or_promo") {
      submitMessage.textContent = tf(
        "p.modPiiPromo",
        "此意見疑似包含個人聯絡資訊、連結或廣告內容，無法公開。",
        "This statement could not be published because it appears to contain personal contact info, links, or promotional content.",
      );
    } else if (code === "moderation_off_topic") {
      submitMessage.textContent = tf(
        "p.modOffTopic",
        "此意見似乎與本場審議主題無關，無法公開。",
        "This statement could not be published because it appears off-topic for this deliberation.",
      );
    } else if (code === "moderation_unclear_claim") {
      submitMessage.textContent = tf(
        "p.modUnclear",
        "請提出一句清晰明確、他人能選擇同意或不同意的主張。",
        "Please write a single clear statement that others can Agree or Disagree with.",
      );
    } else {
      submitMessage.textContent = t("p.submitFail", {
        msg: isNotFoundMessage(error.message) ? t("app.notFound") : error.message,
      });
    }
    show(submitMessage, true);
  } finally {
    submitBusy = false;
    submitButton.disabled = false;
  }
});

window.addEventListener("online", () => {
  if (pendingQueue.length > 0) flushVoteQueue();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    if (pendingQueue.length > 0) flushVoteQueue();
  }
});

window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", () => {
  liveMap.rerenderTheme();
});

(async () => {
  await initI18n();
  applyI18n();
  mountLangSwitch(document.getElementById("lang-switch"));

  if (!convId) return fail(t("app.badUrl"));
  try {
    const [info, statementsData] = await Promise.all([
      api(`/api/conversations/${convId}?lang=${encodeURIComponent(lang)}`, { cache: "no-store" }),
      api(`/api/conversations/${convId}/statements-public?lang=${encodeURIComponent(lang)}`, { cache: "no-store" }),
    ]);

    titleNode.textContent = info.title;
    descNode.textContent = info.description;
    document.title = `${info.title} — Pocket Polis`;
    ensureMetaTranslation(info).catch(() => {});
    applyAltBanner(altBanner, altLink, info.altUrl);
    applyCompanionBanner(companionBanner, info.companionReading);
    const reportUrl = `/r/${convId}`;
    document.getElementById("report-link").href = reportUrl;
    document.getElementById("footer-report").href = reportUrl;
    const liveMapReportLink = document.getElementById("live-map-report-link");
    if (liveMapReportLink) liveMapReportLink.href = reportUrl;

    statements = Array.isArray(statementsData?.statements) ? statementsData.statements.filter(isVotableStatement) : [];
    applyConversationState(info);

    if (convOpen) {
      showNext(pickNextStatement(), getProgress());
      scheduleStatementsRefresh();
      if (pendingQueue.length > 0) {
        flushVoteQueue();
      } else if (!readAdmissionCache() && (current || !turnstileSiteKey)) {
        ensureAdmissionToken().catch(() => {});
      }
    }
    refreshLiveMap().catch(() => {});
  } catch (error) {
    fail(error.message);
  }
})();
