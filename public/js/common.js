import { t } from "./i18n.js";

const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const RETRY_AFTER_CAP_MS = 10000;

function retryDelay(response, attempt) {
  if (response?.status === 429) {
    const header = response.headers.get("Retry-After");
    const seconds = Number(header);
    if (header && Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(RETRY_AFTER_CAP_MS, Math.round(seconds * 1000) + Math.floor(Math.random() * 150));
    }
  }
  return Math.min(8000, 250 * 2 ** attempt) + Math.floor(Math.random() * 200);
}

// 重試等待期間若呼叫端中止，立即拒絕而不等計時器。
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function conversationIdFromPath() {
  const parts = location.pathname.split("/");
  const id = parts[2] || "";
  return /^[a-z0-9]{10}$/.test(id) ? id : null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function generateUuidV4() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getPid(conversationId) {
  const key = `polis-serverless:pid:${conversationId}`;
  try {
    let pid = localStorage.getItem(key);
    if (!pid || !UUID_RE.test(pid)) {
      pid = generateUuidV4();
      localStorage.setItem(key, pid);
    }
    return pid;
  } catch {
    // localStorage 不可用（隱私模式／App 內建瀏覽器等）：本分頁內臨時身分
    const host = typeof window !== "undefined" ? window : globalThis;
    if (!host.__polisPid || !UUID_RE.test(host.__polisPid)) {
      host.__polisPid = generateUuidV4();
    }
    return host.__polisPid;
  }
}

export async function api(path, options = {}) {
  const { retries = 3, headers, body, ...fetchOptions } = options;
  const { signal } = fetchOptions;
  let response;
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
    try {
      response = await fetch(path, {
        ...fetchOptions,
        headers: { "Content-Type": "application/json", ...headers },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (error) {
      // 網路錯誤才重試；已達重試上限或呼叫端已中止則直接拋出
      if (signal?.aborted || attempt >= retries) throw error;
      await sleep(retryDelay(null, attempt), signal);
      continue;
    }
    if (response.ok || !RETRYABLE_STATUS.has(response.status) || attempt >= retries) break;
    await sleep(retryDelay(response, attempt), signal);
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    /* 非 JSON 回應 */
  }
  if (!response.ok) {
    const error = new Error((data && data.error) || `HTTP ${response.status}`);
    error.status = response.status;
    error.data = data;
    error.code = data?.code;
    throw error;
  }
  return data;
}

export function formatNumber(n, langCode) {
  if (!Number.isFinite(n)) return String(n ?? "");
  try {
    return new Intl.NumberFormat(langCode || undefined).format(n);
  } catch {
    return String(n ?? "");
  }
}

export function formatTime(ts, langCode, options = { dateStyle: "short", timeStyle: "short" }) {
  if (ts === null || ts === undefined || ts === "") return "";
  const date = ts instanceof Date ? ts : new Date(ts);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(langCode || undefined, options).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "text") node.textContent = value;
    else if (key === "class") node.className = value;
    else node.setAttribute(key, value);
  }
  // 略過 null / undefined / false：選填欄位以條件式傳入時不得渲染成字面 "null"
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child);
  }
  return node;
}

export function show(node, visible) {
  node.classList.toggle("hidden", !visible);
}

// 後端 404（"conversation not found" / "not found"）一律轉為在地化說明，
// 避免把英文原句直接攤在使用者面前。
export function isNotFoundMessage(message) {
  return typeof message === "string" && /not found/i.test(message);
}

export async function copyText(text, button, options = {}) {
  const { allowPrompt = true } = options;
  try {
    await navigator.clipboard.writeText(text);
    if (!button) return true;
    const original = button.textContent;
    button.textContent = t("a.copied");
    setTimeout(() => {
      button.textContent = original;
    }, 1200);
    return true;
  } catch {
    if (allowPrompt) {
      prompt(t("app.copyManual"), text);
    }
    return false;
  }
}

export const GROUP_COLORS = ["--group-0", "--group-1", "--group-2", "--group-3", "--group-4"];

export function groupColor(index) {
  const name = GROUP_COLORS[index] || GROUP_COLORS[0];
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function srgbChannelToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function relativeLuminance(colorStr) {
  const str = (colorStr || "").trim();
  let r = 0;
  let g = 0;
  let b = 0;
  if (str.startsWith("#")) {
    const hex = str.slice(1);
    if (hex.length === 3) {
      r = parseInt(hex[0] + hex[0], 16);
      g = parseInt(hex[1] + hex[1], 16);
      b = parseInt(hex[2] + hex[2], 16);
    } else if (hex.length === 6) {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
    }
  } else if (str.startsWith("rgb")) {
    const match = str.match(/\d+/g);
    if (match && match.length >= 3) {
      r = Number(match[0]);
      g = Number(match[1]);
      b = Number(match[2]);
    }
  }
  const linR = srgbChannelToLinear(r);
  const linG = srgbChannelToLinear(g);
  const linB = srgbChannelToLinear(b);
  return 0.2126 * linR + 0.7152 * linG + 0.0722 * linB;
}

function contrastRatio(l1, l2) {
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function accessibleTextColor(bgHexOrColor) {
  const lum = relativeLuminance(bgHexOrColor);
  const crWhite = contrastRatio(1.0, lum);
  const crBlack = contrastRatio(lum, 0.0);
  return crBlack >= crWhite ? "#000000" : "#ffffff";
}

export function statementRowAttrs(sid, options = {}) {
  const attrs = { class: "statement-row" };
  if (options && options.canonical) {
    attrs.id = `stmt-${sid}`;
    attrs.tabindex = "-1";
  }
  return attrs;
}

export function parseSafeAltUrl(raw, baseOrigin = typeof location !== "undefined" ? location.origin : "https://polis.tw") {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\x00-\x1f\x7f\s]/.test(trimmed)) return null;
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\") || trimmed.startsWith("\\")) {
    return null;
  }
  let originUrl;
  try {
    originUrl = new URL(baseOrigin);
  } catch {
    originUrl = new URL("https://polis.tw");
  }
  if (/^\/(?!\/|\\)\S*$/.test(trimmed)) {
    try {
      const parsed = new URL(trimmed, originUrl.origin);
      if (parsed.origin !== originUrl.origin) return null;
      return { href: trimmed, hostname: originUrl.hostname, isExternal: false };
    } catch {
      return null;
    }
  }
  if (!/^https:\/\/\S+$/i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || !parsed.hostname) return null;
    if (parsed.username || parsed.password) return null;
    const isExternal = parsed.origin !== originUrl.origin;
    return { href: parsed.href, hostname: parsed.hostname, isExternal };
  } catch {
    return null;
  }
}

export function applyAltBanner(bannerEl, linkEl, rawAltUrl, baseOrigin) {
  if (!bannerEl || !linkEl) return false;
  const safe = parseSafeAltUrl(rawAltUrl, baseOrigin);
  if (!safe) {
    linkEl.removeAttribute("href");
    linkEl.removeAttribute("rel");
    show(bannerEl, false);
    return false;
  }
  linkEl.href = safe.href;
  if (safe.isExternal) {
    linkEl.textContent = t("app.altBannerExternal", { host: safe.hostname });
    linkEl.setAttribute("rel", "noopener noreferrer");
  } else {
    linkEl.textContent = t("app.altBanner");
    linkEl.removeAttribute("rel");
  }
  show(bannerEl, true);
  return true;
}

/** Render curated companion links using DOM nodes only (HTTPS or safe same-origin only). */
export function applyCompanionBanner(bannerEl, companionReading, baseOrigin) {
  if (!bannerEl) return false;
  bannerEl.replaceChildren();
  if (!companionReading || typeof companionReading !== "object" || !Array.isArray(companionReading.links)) {
    show(bannerEl, false);
    return false;
  }
  const validLinks = [];
  for (const item of companionReading.links) {
    if (!item || typeof item !== "object") continue;
    const label = typeof item.label === "string" ? item.label.trim() : "";
    const safe = parseSafeAltUrl(item.url, baseOrigin);
    if (label && safe) {
      validLinks.push({ label, safe });
    }
  }
  if (validLinks.length === 0) {
    show(bannerEl, false);
    return false;
  }
  const note = typeof companionReading.note === "string" ? companionReading.note.trim() : "";
  if (note) {
    bannerEl.setAttribute("aria-label", note);
    bannerEl.append(el("span", { class: "companion-note", text: note }));
  }
  bannerEl.append(
    el(
      "span",
      { class: "companion-links" },
      validLinks.map(({ label, safe }) =>
        el(
          "a",
          {
            class: "companion-link",
            href: safe.href,
            target: "_blank",
            rel: "noopener noreferrer",
          },
          [label, " ", el("span", { class: "rtl-flip", "aria-hidden": "true", text: "↗" })],
        ),
      ),
    ),
  );
  show(bannerEl, true);
  return true;
}

const VALID_VOTE_VALUES = new Set([-1, 0, 1]);

export function isValidPendingVoteEntry(item) {
  return Boolean(
    item &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      Number.isInteger(item.sid) &&
      item.sid > 0 &&
      VALID_VOTE_VALUES.has(item.value),
  );
}

export function sanitizePendingVotes(raw) {
  if (!Array.isArray(raw)) return [];
  const cleaned = [];
  for (const entry of raw) {
    if (!isValidPendingVoteEntry(entry)) continue;
    const item = {
      sid: entry.sid,
      value: entry.value,
      ts: Number.isFinite(entry.ts) ? entry.ts : Date.now(),
    };
    if (Number.isInteger(entry.unavailableRetries) && entry.unavailableRetries > 0) {
      item.unavailableRetries = entry.unavailableRetries;
    }
    cleaned.push(item);
  }
  return cleaned;
}

export function sanitizeLocalVotes(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const cleaned = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!/^[1-9]\d*$/.test(k)) continue;
    if (!VALID_VOTE_VALUES.has(v)) continue;
    cleaned[k] = v;
  }
  return cleaned;
}
