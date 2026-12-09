import { api, conversationIdFromPath, copyText, el, formatNumber, formatTime, isNotFoundMessage, show } from "./common.js";
import { applyI18n, initI18n, lang, mountLangSwitch, t } from "./i18n.js";
import { encodeQrMatrix, qrSvgPath, qrSvgString } from "./qr.js";

const convId = conversationIdFromPath();
const storageKey = convId ? `polis-serverless:admin:${convId}` : null;

function extractToken(raw) {
  const match = String(raw).match(/[0-9a-f]{32}/);
  return match ? match[0] : null;
}

function loadToken() {
  const rawHash = location.hash || "";
  const fromHash = extractToken(rawHash);
  if (fromHash || /token=/i.test(rawHash)) {
    // 在載入多語系前同步把 #token=... 從網址列移除，避免螢幕分享或截圖外洩
    history.replaceState(null, "", location.pathname + location.search);
  }
  if (fromHash) {
    if (storageKey) {
      try {
        sessionStorage.setItem(storageKey, fromHash);
      } catch {
        /* 無法保存則僅用於本次 */
      }
    }
    return fromHash;
  }
  if (!storageKey) return null;
  try {
    return sessionStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

// 同步於模組啟動時即剝除網址列金鑰（早於任何 await initI18n）
let token = convId ? loadToken() : null;

const panel = document.getElementById("panel");
const tokenSection = document.getElementById("token-section");
const loadError = document.getElementById("load-error");
const statsBar = document.getElementById("admin-stats-bar");
const searchInput = document.getElementById("statement-search");
const autoRefreshToggle = document.getElementById("auto-refresh-toggle");
const regenBtn = document.getElementById("regen-synthesis");
const regenMessage = document.getElementById("regen-message");
const bulkToolbar = document.getElementById("bulk-toolbar");
const selectAllCheckbox = document.getElementById("select-all-pending");
const bulkApproveBtn = document.getElementById("bulk-approve");
const bulkRejectBtn = document.getElementById("bulk-reject");
const qrPreview = document.getElementById("qr-preview");
const downloadQrBtn = document.getElementById("download-qr");
const liveVoteOnlyBtn = document.getElementById("live-vote-only-btn");
const cohostAccessDetails = document.getElementById("cohost-access");
const revealAdminUrlBtn = document.getElementById("reveal-admin-url");
const copyAdminUrlBtn = document.getElementById("copy-admin-url");

const SVG_NS = "http://www.w3.org/2000/svg";
let lastQrUrl = "";

function tf(key, fallbackZh, fallbackEn, vars = {}) {
  const val = t(key, vars);
  if (val !== key) return val;
  return lang === "zh-TW" || lang === "zh-CN" || lang === "zh" ? fallbackZh : fallbackEn;
}

function renderShareQr(url) {
  if (!qrPreview || !url || url === lastQrUrl) return;
  lastQrUrl = url;
  qrPreview.replaceChildren();
  try {
    const { size, modules } = encodeQrMatrix(url);
    const quiet = 4;
    const total = size + quiet * 2;
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${total} ${total}`);
    svg.setAttribute("shape-rendering", "crispEdges");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", url);
    svg.setAttribute("class", "qr-svg");
    const bg = document.createElementNS(SVG_NS, "rect");
    bg.setAttribute("width", String(total));
    bg.setAttribute("height", String(total));
    bg.setAttribute("fill", "#ffffff");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", qrSvgPath(modules, quiet));
    path.setAttribute("fill", "#101828");
    svg.append(bg, path);
    qrPreview.append(svg);
  } catch {
    /* URL too long for QR */
  }
}

function syncLiveVoteOnlyButton(allowSubmissions) {
  if (!liveVoteOnlyBtn) return;
  liveVoteOnlyBtn.textContent = allowSubmissions
    ? tf("a.liveVoteOnlyOn", "切換為現場純投票模式", "Switch to Live Vote-Only Mode")
    : tf("a.liveVoteOnlyOff", "恢復開放參與者提出意見", "Resume Participant Submissions");
  liveVoteOnlyBtn.classList.toggle("primary", Boolean(allowSubmissions));
}

let latestOverview = null;
let searchQuery = "";
let selectedSids = new Set();
let focusedPendingSid = null;
let autoRefreshTimer = null;
let adminUrlRevealed = false;

function fail(message) {
  loadError.textContent = isNotFoundMessage(message) ? t("app.notFound") : message;
  show(loadError, true);
}

function getFullAdminUrl() {
  return convId && token ? `${location.origin}/a/${convId}#token=${token}` : "";
}

function getMaskedAdminUrl() {
  return convId ? `${location.origin}/a/${convId}#token=${"•".repeat(32)}` : "";
}

function renderAdminUrlDisplay() {
  const codeEl = document.getElementById("admin-url");
  if (codeEl) {
    codeEl.textContent = adminUrlRevealed ? getFullAdminUrl() : getMaskedAdminUrl();
    codeEl.classList.toggle("admin-url-masked", !adminUrlRevealed);
  }
  if (revealAdminUrlBtn) {
    revealAdminUrlBtn.setAttribute("aria-pressed", String(adminUrlRevealed));
    revealAdminUrlBtn.textContent = adminUrlRevealed ? t("a.hideAdminLink") : t("a.revealAdminLink");
  }
}

async function downloadAdminCsv(endpointName, filename, button) {
  if (!convId || !token) return;
  if (button) button.disabled = true;
  show(loadError, false);
  let objectUrl = null;
  try {
    const response = await fetch(`/api/conversations/${convId}/export/${endpointName}`, {
      method: "GET",
      headers: authHeaders(),
      cache: "no-store",
    });
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const errData = await response.json();
        if (errData && errData.error) message = errData.error;
      } catch {
        /* non-JSON response */
      }
      throw new Error(message);
    }
    const blob = await response.blob();
    objectUrl = URL.createObjectURL(blob);
    const link = el("a", { href: objectUrl, download: filename, class: "hidden" });
    document.body.append(link);
    link.click();
    link.remove();
    const urlToRevoke = objectUrl;
    objectUrl = null;
    setTimeout(() => URL.revokeObjectURL(urlToRevoke), 1000);
  } catch (error) {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
    fail(t("a.actionFail", { msg: error.message }));
  } finally {
    if (button) button.disabled = false;
  }
}

const authHeaders = () => ({ Authorization: `Bearer ${token}` });

function normalizeText(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, " ")
    .trim();
}

function bigrams(str) {
  const compact = str.replace(/\s+/g, "");
  const set = new Set();
  for (let i = 0; i < compact.length - 1; i++) {
    set.add(compact.slice(i, i + 2));
  }
  return set;
}

const MODERATION_LABELS = {
  moderation_passed: ["AI: pass", "badge ai-status-badge ready"],
  moderation_borderline: ["AI: borderline", "badge warning-badge"],
  moderation_unsafe: ["AI: unsafe", "badge warning-badge"],
  moderation_pii_or_promo: ["AI: PII/promo", "badge warning-badge"],
  moderation_off_topic: ["AI: off-topic", "badge warning-badge"],
  moderation_unclear_claim: ["AI: unclear", "badge warning-badge"],
  duplicate_statement: ["AI: duplicate", "badge warning-badge"],
  moderation_unavailable: ["AI: skipped", "badge ai-status-badge info"],
};

function buildModerationBadge(moderationNote) {
  if (!moderationNote || typeof moderationNote !== "string") return null;
  try {
    const parsed = JSON.parse(moderationNote);
    const code = parsed?.code;
    if (!code || !MODERATION_LABELS[code]) return null;
    const [text, cls] = MODERATION_LABELS[code];
    return el("span", { class: cls, text });
  } catch {
    return null;
  }
}

function isNearDuplicate(pendingText, approvedEntries) {
  const norm = normalizeText(pendingText);
  if (!norm) return false;
  const normBigrams = bigrams(norm);
  for (const app of approvedEntries) {
    if (norm === app.norm) return true;
    if (norm.length >= 12 && app.norm.length >= 12 && (app.norm.includes(norm) || norm.includes(app.norm))) {
      return true;
    }
    if (normBigrams.size >= 4 && app.bigrams.size >= 4) {
      let overlap = 0;
      for (const bg of normBigrams) {
        if (app.bigrams.has(bg)) overlap++;
      }
      const union = normBigrams.size + app.bigrams.size - overlap;
      if (union > 0 && overlap / union >= 0.72) return true;
    }
  }
  return false;
}

function renderStatsBar(overview) {
  if (!statsBar) return;
  statsBar.replaceChildren();
  const statements = overview.statements || [];
  const stats = overview.stats || {
    participants: null,
    votes: null,
    approved: statements.filter((s) => s.status === "approved").length,
    pending: statements.filter((s) => s.status === "pending").length,
    rejected: statements.filter((s) => s.status === "rejected").length,
    shardCount: null,
    mathComputedAt: null,
    synthesisStatus: null,
  };

  const items = [
    { label: t("a.statsParticipants"), value: stats.participants !== null && stats.participants !== undefined ? formatNumber(stats.participants, lang) : "—" },
    { label: t("a.statsVotes"), value: stats.votes !== null && stats.votes !== undefined ? formatNumber(stats.votes, lang) : "—" },
    { label: t("a.statsApproved"), value: formatNumber(stats.approved ?? 0, lang) },
    { label: t("a.statsPending"), value: formatNumber(stats.pending ?? 0, lang) },
    { label: t("a.statsRejected"), value: formatNumber(stats.rejected ?? 0, lang) },
    { label: t("a.statsShards"), value: stats.shardCount !== null && stats.shardCount !== undefined ? formatNumber(stats.shardCount, lang) : "—" },
    {
      label: t("a.statsMathAt"),
      value: stats.mathComputedAt
        ? formatTime(stats.mathComputedAt, lang, { dateStyle: "short", timeStyle: "short" })
        : t("a.statsNever"),
    },
    { label: t("a.statsSynthesis"), value: stats.synthesisStatus || "—" },
  ];

  for (const item of items) {
    statsBar.append(
      el("div", { class: "stat" }, [
        el("div", { class: "value", text: String(item.value) }),
        el("div", { class: "label", text: item.label }),
      ]),
    );
  }
}

function matchesSearch(statement, query) {
  if (!query) return true;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return statement.text.toLowerCase().includes(q) || `#${statement.sid}`.includes(q);
}

function updateBulkControls(visiblePending) {
  const visibleSelectedCount = visiblePending.filter((s) => selectedSids.has(s.sid)).length;
  if (selectAllCheckbox) {
    selectAllCheckbox.checked = visiblePending.length > 0 && visibleSelectedCount === visiblePending.length;
    selectAllCheckbox.indeterminate = visibleSelectedCount > 0 && visibleSelectedCount < visiblePending.length;
  }
  const anySelected = selectedSids.size > 0;
  if (bulkApproveBtn) bulkApproveBtn.disabled = !anySelected;
  if (bulkRejectBtn) bulkRejectBtn.disabled = !anySelected;
}

function getVisiblePending() {
  if (!latestOverview) return [];
  return (latestOverview.statements || []).filter((s) => s.status === "pending" && matchesSearch(s, searchQuery));
}

function renderStatementsViews() {
  if (!latestOverview) return;
  const statements = latestOverview.statements || [];
  const allPending = statements.filter((s) => s.status === "pending");
  const allPendingIds = new Set(allPending.map((s) => s.sid));
  for (const sid of [...selectedSids]) {
    if (!allPendingIds.has(sid)) selectedSids.delete(sid);
  }

  const approvedEntries = statements
    .filter((s) => s.status === "approved")
    .map((s) => {
      const norm = normalizeText(s.text);
      return { norm, bigrams: bigrams(norm) };
    });

  const visiblePending = allPending.filter((s) => matchesSearch(s, searchQuery));
  if (visiblePending.length > 0 && !visiblePending.some((s) => s.sid === focusedPendingSid)) {
    focusedPendingSid = visiblePending[0].sid;
  } else if (visiblePending.length === 0) {
    focusedPendingSid = null;
  }

  const pendingContainer = document.getElementById("pending-container");
  pendingContainer.replaceChildren();
  document.getElementById("pending-heading").textContent = t("a.pendingTitle", { n: formatNumber(allPending.length, lang) });

  if (bulkToolbar) {
    show(bulkToolbar, visiblePending.length > 0);
  }
  updateBulkControls(visiblePending);

  if (visiblePending.length === 0) {
    pendingContainer.append(el("p", { class: "muted", text: t("a.pendingEmpty") }));
  }

  for (const s of visiblePending) {
    const checkbox = el("input", { type: "checkbox", class: "pending-check", "aria-label": `#${s.sid}` });
    checkbox.checked = selectedSids.has(s.sid);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) selectedSids.add(s.sid);
      else selectedSids.delete(s.sid);
      updateBulkControls(visiblePending);
    });

    const dupBadge = isNearDuplicate(s.text, approvedEntries)
      ? el("span", { class: "badge warning-badge", text: t("a.nearDuplicate") })
      : null;
    const modBadge = buildModerationBadge(s.moderationNote);
    const pendingBadges = [modBadge, dupBadge].filter(Boolean);

    const approve = el("button", { type: "button", class: "primary", text: t("a.approve") });
    approve.addEventListener("click", () => moderate(s.sid, "approve"));
    const reject = el("button", { type: "button", text: t("a.reject") });
    reject.addEventListener("click", () => moderate(s.sid, "reject"));

    const rowClass = `statement-row pending-row${s.sid === focusedPendingSid ? " focused-pending" : ""}`;
    const row = el("div", { class: rowClass, "data-sid": String(s.sid) }, [
      checkbox,
      el("div", { class: "text" }, [
        el("div", { text: s.text }),
        pendingBadges.length > 0 ? el("div", { class: "pending-badges" }, pendingBadges) : null,
      ]),
      el("div", { class: "actions" }, [approve, reject]),
    ]);
    row.addEventListener("click", (event) => {
      if (event.target.closest("button, input")) return;
      focusedPendingSid = s.sid;
      renderStatementsViews();
    });
    pendingContainer.append(row);
  }

  const all = document.getElementById("all-statements");
  all.replaceChildren();
  const statusText = {
    approved: t("a.statusApproved"),
    pending: t("a.statusPending"),
    rejected: t("a.statusRejected"),
  };
  const visibleAll = statements.filter((s) => matchesSearch(s, searchQuery));
  if (visibleAll.length === 0) {
    all.append(el("p", { class: "muted", text: t("r.allEmpty") }));
  }
  for (const s of visibleAll) {
    const modBadge = buildModerationBadge(s.moderationNote);
    const nodes = [
      el("span", { class: `tag ${s.status === "pending" ? "pending" : ""}`, text: statusText[s.status] || s.status }),
      modBadge ? " " : null,
      modBadge,
      " ",
      el("span", {
        class: "muted",
        text: t("a.countsSeed", {
          a: formatNumber(s.agrees, lang),
          d: formatNumber(s.disagrees, lang),
          p: formatNumber(s.passes, lang),
          seed: s.isSeed ? t("a.seedMark") : "",
        }),
      }),
    ];
    const row = el("div", { class: "statement-row" }, [
      el("div", { class: "text" }, [s.text, el("div", {}, nodes)]),
    ]);
    if (s.status === "approved") {
      const rejectButton = el("button", { type: "button", text: t("a.unpublish") });
      rejectButton.addEventListener("click", () => moderate(s.sid, "reject"));
      row.append(el("div", { class: "actions" }, [rejectButton]));
    } else if (s.status === "rejected") {
      const approveButton = el("button", { type: "button", text: t("a.republish") });
      approveButton.addEventListener("click", () => moderate(s.sid, "approve"));
      row.append(el("div", { class: "actions" }, [approveButton]));
    }
    all.append(row);
  }
}

async function refresh() {
  const overview = await api(`/api/conversations/${convId}/admin`, { headers: authHeaders() });
  latestOverview = overview;
  const { settings } = overview;
  document.getElementById("conv-title").textContent = t("a.manage", { title: settings.title });
  document.title = `${t("a.manage", { title: settings.title })} — Pocket Polis`;

  const origin = location.origin;
  const participateUrl = `${origin}/c/${convId}`;
  document.getElementById("participate-url").textContent = participateUrl;
  document.getElementById("report-url").textContent = `${origin}/r/${convId}`;
  renderAdminUrlDisplay();
  const mcpUrlEl = document.getElementById("mcp-url");
  if (mcpUrlEl) mcpUrlEl.textContent = `${origin}/mcp`;
  renderShareQr(participateUrl);

  document.getElementById("setting-status").checked = settings.status === "open";
  document.getElementById("setting-autoApprove").checked = settings.autoApprove;
  document.getElementById("setting-allowSubmissions").checked = settings.allowSubmissions;
  document.getElementById("setting-openData").checked = settings.openData;
  const aiModSelect = document.getElementById("setting-aiModeration");
  if (aiModSelect) aiModSelect.value = settings.aiModeration || "off";
  document.getElementById("setting-altUrl").value = settings.altUrl ?? "";
  syncLiveVoteOnlyButton(settings.allowSubmissions);

  renderStatsBar(overview);
  renderStatementsViews();
}

async function moderate(sid, action) {
  try {
    await api(`/api/conversations/${convId}/admin/statements/${sid}`, {
      method: "POST",
      headers: authHeaders(),
      body: { action },
    });
    selectedSids.delete(sid);
    await refresh();
  } catch (error) {
    fail(t("a.actionFail", { msg: error.message }));
  }
}

async function moderateBulk(action) {
  const sids = [...selectedSids];
  if (sids.length === 0) return;
  try {
    await api(`/api/conversations/${convId}/admin/statements/bulk`, {
      method: "POST",
      headers: authHeaders(),
      body: { actions: sids.map((sid) => ({ sid, action })) },
    });
    selectedSids.clear();
    await refresh();
  } catch (error) {
    fail(t("a.bulkFail", { msg: error.message }));
  }
}

function isTypingTarget(node) {
  if (!node) return false;
  const tag = node.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || node.isContentEditable;
}

function syncAutoRefreshTimer() {
  if (autoRefreshTimer) {
    clearInterval(autoRefreshTimer);
    autoRefreshTimer = null;
  }
  if (!autoRefreshToggle?.checked) return;
  autoRefreshTimer = setInterval(() => {
    if (document.hidden) return;
    if (selectedSids.size > 0) return;
    if (isTypingTarget(document.activeElement)) return;
    refresh().catch(() => {});
  }, 10000);
}

async function saveSettings() {
  const message = document.getElementById("settings-message");
  try {
    await api(`/api/conversations/${convId}/admin/settings`, {
      method: "POST",
      headers: authHeaders(),
      body: {
        status: document.getElementById("setting-status").checked ? "open" : "closed",
        autoApprove: document.getElementById("setting-autoApprove").checked,
        allowSubmissions: document.getElementById("setting-allowSubmissions").checked,
        openData: document.getElementById("setting-openData").checked,
        aiModeration: document.getElementById("setting-aiModeration")?.value || "off",
        altUrl: document.getElementById("setting-altUrl").value,
      },
    });
    message.textContent = t("a.saved");
    show(message, true);
    setTimeout(() => show(message, false), 1500);
    syncLiveVoteOnlyButton(document.getElementById("setting-allowSubmissions").checked);
  } catch (error) {
    message.textContent = t("a.saveFail", { msg: error.message });
    show(message, true);
  }
}

for (const id of ["setting-status", "setting-autoApprove", "setting-allowSubmissions", "setting-openData", "setting-aiModeration"]) {
  document.getElementById(id)?.addEventListener("change", saveSettings);
}
document.getElementById("setting-altUrl").addEventListener("change", saveSettings);

downloadQrBtn?.addEventListener("click", () => {
  const url = document.getElementById("participate-url")?.textContent?.trim();
  if (!url) return;
  try {
    const svg = qrSvgString(url);
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = `polis-${convId}-qr.svg`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  } catch (error) {
    fail(error.message);
  }
});

liveVoteOnlyBtn?.addEventListener("click", async () => {
  const allowBox = document.getElementById("setting-allowSubmissions");
  const autoBox = document.getElementById("setting-autoApprove");
  const nextAllow = !allowBox.checked;
  allowBox.checked = nextAllow;
  autoBox.checked = false;
  syncLiveVoteOnlyButton(nextAllow);
  await saveSettings();
});

searchInput?.addEventListener("input", () => {
  searchQuery = searchInput.value;
  renderStatementsViews();
});

autoRefreshToggle?.addEventListener("change", syncAutoRefreshTimer);

selectAllCheckbox?.addEventListener("change", () => {
  const visible = getVisiblePending();
  if (selectAllCheckbox.checked) {
    for (const s of visible) selectedSids.add(s.sid);
  } else {
    for (const s of visible) selectedSids.delete(s.sid);
  }
  renderStatementsViews();
});

bulkApproveBtn?.addEventListener("click", () => moderateBulk("approve"));
bulkRejectBtn?.addEventListener("click", () => moderateBulk("reject"));

regenBtn?.addEventListener("click", async () => {
  regenBtn.disabled = true;
  try {
    await api(`/api/conversations/${convId}/admin/synthesis/refresh`, {
      method: "POST",
      headers: authHeaders(),
    });
    if (regenMessage) {
      regenMessage.textContent = t("a.regenQueued");
      show(regenMessage, true);
      setTimeout(() => show(regenMessage, false), 4000);
    }
    await refresh();
  } catch (error) {
    fail(t("a.actionFail", { msg: error.message }));
  } finally {
    regenBtn.disabled = false;
  }
});

document.addEventListener("keydown", (event) => {
  if (panel.classList.contains("hidden")) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (isTypingTarget(event.target) || isTypingTarget(document.activeElement)) return;

  const visible = getVisiblePending();
  if (visible.length === 0) return;

  const key = event.key.toLowerCase();
  if (key === "j" || key === "k") {
    event.preventDefault();
    const curIdx = visible.findIndex((s) => s.sid === focusedPendingSid);
    const nextIdx = key === "j"
      ? Math.min(visible.length - 1, curIdx < 0 ? 0 : curIdx + 1)
      : Math.max(0, curIdx < 0 ? 0 : curIdx - 1);
    focusedPendingSid = visible[nextIdx].sid;
    renderStatementsViews();
    const rowEl = document.querySelector(`.pending-row[data-sid="${focusedPendingSid}"]`);
    rowEl?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  } else if (key === "a" && focusedPendingSid !== null) {
    event.preventDefault();
    moderate(focusedPendingSid, "approve");
  } else if (key === "r" && focusedPendingSid !== null) {
    event.preventDefault();
    moderate(focusedPendingSid, "reject");
  }
});

document.getElementById("seed-add").addEventListener("click", async () => {
  const textarea = document.getElementById("seed-text");
  const text = textarea.value.trim();
  if (!text) return;
  try {
    await api(`/api/conversations/${convId}/admin/statements`, {
      method: "POST",
      headers: authHeaders(),
      body: { text },
    });
    textarea.value = "";
    await refresh();
  } catch (error) {
    fail(t("a.seedFail", { msg: error.message }));
  }
});

panel.addEventListener("click", (event) => {
  const target = event.target.closest("button[data-copy]");
  if (!target) return;
  copyText(document.getElementById(target.dataset.copy).textContent, target);
});

revealAdminUrlBtn?.addEventListener("click", () => {
  adminUrlRevealed = !adminUrlRevealed;
  renderAdminUrlDisplay();
});

copyAdminUrlBtn?.addEventListener("click", () => {
  const fullUrl = getFullAdminUrl();
  if (!fullUrl) return;
  copyText(fullUrl, copyAdminUrlBtn, { allowPrompt: false });
});

cohostAccessDetails?.addEventListener("toggle", () => {
  if (!cohostAccessDetails.open && adminUrlRevealed) {
    adminUrlRevealed = false;
    renderAdminUrlDisplay();
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && adminUrlRevealed) {
    adminUrlRevealed = false;
    renderAdminUrlDisplay();
  }
});

for (const [btnId, endpointName, filename] of [
  ["export-comments", "comments.csv", "comments.csv"],
  ["export-statements", "statements.csv", "statements.csv"],
  ["export-votes", "votes.csv", "votes.csv"],
]) {
  const btn = document.getElementById(btnId);
  btn?.addEventListener("click", (event) => {
    event.preventDefault();
    downloadAdminCsv(endpointName, filename, btn);
  });
}

document.getElementById("token-save").addEventListener("click", async () => {
  const candidate = extractToken(document.getElementById("token-input").value);
  if (!candidate) return fail(t("a.badToken"));
  token = candidate;
  adminUrlRevealed = false;
  try {
    if (storageKey) sessionStorage.setItem(storageKey, token);
  } catch {
    /* ignore */
  }
  await start();
});

async function start() {
  show(loadError, false);
  try {
    await refresh();
    show(tokenSection, false);
    show(panel, true);
    syncAutoRefreshTimer();
  } catch (error) {
    show(panel, false);
    show(tokenSection, true);
    if (error.message !== "unauthorized") fail(isNotFoundMessage(error.message) ? t("app.notFound") : error.message);
    else fail(t("a.invalidToken"));
  }
}

(async () => {
  await initI18n();
  applyI18n();
  if (downloadQrBtn) downloadQrBtn.textContent = tf("a.downloadQr", "下載 QR Code (SVG)", "Download QR (SVG)");
  mountLangSwitch(document.getElementById("lang-switch"));

  if (!convId) return fail(t("app.badUrl"));
  if (!token) {
    show(tokenSection, true);
    return;
  }
  await start();
})();
