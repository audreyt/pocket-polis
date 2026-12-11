import type { HotConversationMeta } from "./conversation";

const PUBLIC_CONVERSATION_CACHE_SUFFIXES = ["synthesis", "results", "statements-public"] as const;
const HOT_META_TTL_MS = 1_500;
const HOT_META_MAX_ENTRIES = 500;
const APPROVED_STATEMENTS_TTL_MS = 2_000;
const APPROVED_STATEMENTS_MAX_ENTRIES = 500;
const DIRECTORY_CACHE_TTL_MS = 15_000;
const DIRECTORY_CACHE_MAX_ENTRIES = 200;
const NEGATIVE_TRANSLATION_TTL_MS = 30_000;
const NEGATIVE_TRANSLATION_MAX_ENTRIES = 1_000;
const SYNTHESIS_REV_MAX_CONVERSATIONS = 500;
const SYNTHESIS_REV_MAX_PER_CONV = 4;
const ISOLATE_RATE_LIMIT_MAX_KEYS = 10_000;

export interface CachedHotMetaEntry {
  expiresAt: number;
  meta:
    | (Omit<HotConversationMeta, "approvedSids"> & {
        approvedSids: Set<number>;
        admissionSecret?: string;
        closeGeneration?: number;
      })
    | null;
}

export interface CachedApprovedStatement {
  sid: number;
  text: string;
  voteCount: number;
}

interface CachedApprovedStatementsEntry {
  expiresAt: number;
  statements: CachedApprovedStatement[];
}

interface CachedDirectoryEntry {
  expiresAt: number;
  value: unknown;
}

interface CachedNegativeTranslationEntry {
  expiresAt: number;
  value: unknown;
}

interface RateLimitBucket {
  windowStart: number;
  count: number;
  prevCount: number;
}

const hotMetaCache = new Map<string, CachedHotMetaEntry>();
const approvedStatementsCache = new Map<string, CachedApprovedStatementsEntry>();
const directoryCache = new Map<string, CachedDirectoryEntry>();
const negativeTranslationCache = new Map<string, CachedNegativeTranslationEntry>();
const synthesisRevCache = new Map<string, string[]>();
const isolateRateLimits = new Map<string, RateLimitBucket>();

export function clearHotMetaCache(conversationId?: string): void {
  if (conversationId) {
    hotMetaCache.delete(conversationId);
    approvedStatementsCache.delete(conversationId);
    clearNegativeTranslationCache(conversationId);
  } else {
    hotMetaCache.clear();
    approvedStatementsCache.clear();
    negativeTranslationCache.clear();
  }
}

export function getHotMetaCacheEntry(conversationId: string, now: number): CachedHotMetaEntry | undefined {
  const cached = hotMetaCache.get(conversationId);
  if (cached && now < cached.expiresAt) {
    return cached;
  }
  if (cached) hotMetaCache.delete(conversationId);
  return undefined;
}

export function setHotMetaCacheEntry(
  conversationId: string,
  meta: CachedHotMetaEntry["meta"],
  now: number,
): void {
  if (hotMetaCache.size >= HOT_META_MAX_ENTRIES && !hotMetaCache.has(conversationId)) {
    const firstKey = hotMetaCache.keys().next().value;
    if (firstKey !== undefined) hotMetaCache.delete(firstKey);
  }
  hotMetaCache.set(conversationId, {
    expiresAt: now + HOT_META_TTL_MS,
    meta,
  });
}

export function getApprovedStatementsCacheEntry(
  conversationId: string,
  now: number,
): CachedApprovedStatement[] | undefined {
  const cached = approvedStatementsCache.get(conversationId);
  if (cached && now < cached.expiresAt) {
    return cached.statements;
  }
  if (cached) approvedStatementsCache.delete(conversationId);
  return undefined;
}

export function setApprovedStatementsCacheEntry(
  conversationId: string,
  statements: CachedApprovedStatement[],
  now: number,
): void {
  if (
    approvedStatementsCache.size >= APPROVED_STATEMENTS_MAX_ENTRIES &&
    !approvedStatementsCache.has(conversationId)
  ) {
    const firstKey = approvedStatementsCache.keys().next().value;
    if (firstKey !== undefined) approvedStatementsCache.delete(firstKey);
  }
  approvedStatementsCache.set(conversationId, {
    expiresAt: now + APPROVED_STATEMENTS_TTL_MS,
    statements,
  });
}

export function getDirectoryCacheEntry<T>(key: string, now: number): T | undefined {
  const cached = directoryCache.get(key);
  if (cached && now < cached.expiresAt) {
    // Refresh LRU order
    directoryCache.delete(key);
    directoryCache.set(key, cached);
    return cached.value as T;
  }
  if (cached) directoryCache.delete(key);
  return undefined;
}

export function setDirectoryCacheEntry(key: string, value: unknown, now: number): void {
  if (directoryCache.has(key)) {
    directoryCache.delete(key);
  } else if (directoryCache.size >= DIRECTORY_CACHE_MAX_ENTRIES) {
    const oldest = directoryCache.keys().next().value;
    if (oldest !== undefined) directoryCache.delete(oldest);
  }
  directoryCache.set(key, { expiresAt: now + DIRECTORY_CACHE_TTL_MS, value });
}

export function clearDirectoryCache(): void {
  directoryCache.clear();
}

export function getNegativeTranslationCacheEntry<T>(
  conversationId: string,
  sid: number,
  lang: string,
  now: number,
): T | undefined {
  const key = `${conversationId}:${sid}:${lang}`;
  const cached = negativeTranslationCache.get(key);
  if (cached && now < cached.expiresAt) {
    return cached.value as T;
  }
  if (cached) negativeTranslationCache.delete(key);
  return undefined;
}

export function setNegativeTranslationCacheEntry(
  conversationId: string,
  sid: number,
  lang: string,
  value: unknown,
  now: number,
): void {
  const key = `${conversationId}:${sid}:${lang}`;
  if (negativeTranslationCache.has(key)) {
    negativeTranslationCache.delete(key);
  } else if (negativeTranslationCache.size >= NEGATIVE_TRANSLATION_MAX_ENTRIES) {
    const oldest = negativeTranslationCache.keys().next().value;
    if (oldest !== undefined) negativeTranslationCache.delete(oldest);
  }
  negativeTranslationCache.set(key, { expiresAt: now + NEGATIVE_TRANSLATION_TTL_MS, value });
}

export function getNegativeMetaTranslationCacheEntry<T>(
  conversationId: string,
  lang: string,
  now: number,
): T | undefined {
  const key = `${conversationId}:meta:${lang}`;
  const cached = negativeTranslationCache.get(key);
  if (cached && now < cached.expiresAt) {
    return cached.value as T;
  }
  if (cached) negativeTranslationCache.delete(key);
  return undefined;
}

export function setNegativeMetaTranslationCacheEntry(
  conversationId: string,
  lang: string,
  value: unknown,
  now: number,
): void {
  const key = `${conversationId}:meta:${lang}`;
  if (negativeTranslationCache.has(key)) {
    negativeTranslationCache.delete(key);
  } else if (negativeTranslationCache.size >= NEGATIVE_TRANSLATION_MAX_ENTRIES) {
    const oldest = negativeTranslationCache.keys().next().value;
    if (oldest !== undefined) negativeTranslationCache.delete(oldest);
  }
  negativeTranslationCache.set(key, { expiresAt: now + NEGATIVE_TRANSLATION_TTL_MS, value });
}

export function clearNegativeTranslationCache(conversationId?: string): void {
  if (!conversationId) {
    negativeTranslationCache.clear();
    return;
  }
  const prefix = `${conversationId}:`;
  for (const key of negativeTranslationCache.keys()) {
    if (key.startsWith(prefix)) negativeTranslationCache.delete(key);
  }
}

export function recordSynthesisRev(conversationId: string, rev: number | string | null | undefined): void {
  if (rev === null || rev === undefined) return;
  const revStr = String(rev);
  if (!/^\d+$/.test(revStr)) return;
  const existing = synthesisRevCache.get(conversationId) ?? [];
  const next = [revStr, ...existing.filter((r) => r !== revStr)].slice(0, SYNTHESIS_REV_MAX_PER_CONV);
  if (synthesisRevCache.has(conversationId)) {
    synthesisRevCache.delete(conversationId);
  } else if (synthesisRevCache.size >= SYNTHESIS_REV_MAX_CONVERSATIONS) {
    const oldest = synthesisRevCache.keys().next().value;
    if (oldest !== undefined) synthesisRevCache.delete(oldest);
  }
  synthesisRevCache.set(conversationId, next);
}

export function getCachedSynthesisRevs(conversationId: string): string[] {
  return [...(synthesisRevCache.get(conversationId) ?? [])];
}

export function clearCachedSynthesisRevs(conversationId?: string): void {
  if (conversationId) {
    synthesisRevCache.delete(conversationId);
  } else {
    synthesisRevCache.clear();
  }
}

/**
 * Bounded approximate sliding-window isolate rate limiter (defense-in-depth).
 * Uses weighted previous+current window counts so boundary bursts cannot double the cap.
 */
export function checkIsolateRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now: number,
): { allowed: boolean; retryAfterSec: number; count: number } {
  const safeLimit = Math.max(1, Math.floor(limit));
  const safeWindow = Math.max(1_000, Math.floor(windowMs));

  let bucket = isolateRateLimits.get(key);
  if (!bucket) {
    if (isolateRateLimits.size >= ISOLATE_RATE_LIMIT_MAX_KEYS) {
      // Prune oldest expired buckets first; fall back to LRU eviction.
      for (const [k, b] of isolateRateLimits) {
        if (now - b.windowStart >= safeWindow * 2) {
          isolateRateLimits.delete(k);
        }
        if (isolateRateLimits.size < ISOLATE_RATE_LIMIT_MAX_KEYS) break;
      }
      if (isolateRateLimits.size >= ISOLATE_RATE_LIMIT_MAX_KEYS) {
        const oldest = isolateRateLimits.keys().next().value;
        if (oldest !== undefined) isolateRateLimits.delete(oldest);
      }
    }
    bucket = { windowStart: now, count: 0, prevCount: 0 };
    isolateRateLimits.set(key, bucket);
  } else {
    const elapsed = now - bucket.windowStart;
    if (elapsed >= safeWindow * 2) {
      bucket.windowStart = now;
      bucket.prevCount = 0;
      bucket.count = 0;
    } else if (elapsed >= safeWindow) {
      bucket.windowStart += safeWindow;
      bucket.prevCount = bucket.count;
      bucket.count = 0;
    }
  }

  const elapsedInWindow = Math.max(0, Math.min(safeWindow, now - bucket.windowStart));
  const prevWeight = (safeWindow - elapsedInWindow) / safeWindow;
  const effectiveCount = bucket.count + bucket.prevCount * prevWeight;

  if (effectiveCount >= safeLimit) {
    const retryMs = Math.max(1_000, safeWindow - elapsedInWindow);
    return {
      allowed: false,
      retryAfterSec: Math.ceil(retryMs / 1_000),
      count: Math.ceil(effectiveCount),
    };
  }

  bucket.count += 1;
  return {
    allowed: true,
    retryAfterSec: 0,
    count: Math.ceil(effectiveCount + 1),
  };
}

export function resetIsolateRateLimits(): void {
  isolateRateLimits.clear();
}

type StringWithToWellFormed = string & { toWellFormed?: () => string };

function toWellFormedUtf16(text: string): string {
  const fn = (text as StringWithToWellFormed).toWellFormed;
  if (typeof fn === "function") return fn.call(text);
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += text[i]! + text[i + 1]!;
        i++;
      } else {
        out += "\ufffd";
      }
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      out += "\ufffd";
    } else {
      out += text[i]!;
    }
  }
  return out;
}

/**
 * Normalize to well-formed UTF-16 (eliminating lone surrogates) and strip ASCII C0/C1
 * control characters, zero-width characters, BOM, and Unicode bidirectional/format controls.
 */
// Shared title/description length clamps for conversation creation (service.ts) and
// admin settings updates (conversation.ts), applied with the sanitizer below.
export const MAX_TITLE_LENGTH = 120;
export const MAX_DESCRIPTION_LENGTH = 2000;

// One stripped-character set for both paths: C0/C1, U+061C, U+180E, zero-width/bidi/format
// controls, BOM, the tag block and variation selectors supplement.
const SANITIZER_STRIPPED_CHARS =
  /[\u0000-\u001f\u007f-\u009f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;

export function sanitizeStatementInput(
  text: string,
  options?: { preserveLineBreaks?: boolean },
): string {
  const cleaned = toWellFormedUtf16(text);
  if (options?.preserveLineBreaks) {
    // Descriptions render with pre-wrap, so keep \n (the one C0 kept here) and collapse
    // other whitespace runs to a single space; strip the same set as the default path.
    return cleaned
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((part) => part.replace(SANITIZER_STRIPPED_CHARS, "").replace(/\s+/g, " "))
      .join("\n")
      .trim();
  }
  return cleaned
    .replace(/[\r\n\t]+/g, " ")
    .replace(SANITIZER_STRIPPED_CHARS, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Clamp a string to at most `maxLen` UTF-16 code units without splitting a trailing
 * UTF-16 surrogate pair (preventing lone surrogate / U+FFFD corruption).
 */
export function clampUtf16Clean(text: string, maxLen: number): string {
  const s = text.trim();
  if (maxLen <= 0) return "";
  if (s.length <= maxLen) return s;
  let cut = s.slice(0, maxLen);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) {
    cut = cut.slice(0, -1);
  }
  return cut.trim();
}

export const LTR_LOCALES = [
  "en",
  "zh-TW",
  "zh-CN",
  "ja",
  "ko",
  "vi",
  "th",
  "id",
  "ms",
  "tl",
  "hi",
  "bn",
  "ta",
  "es",
  "pt-BR",
  "fr",
  "de",
  "it",
  "nl",
  "pl",
  "uk",
  "ru",
  "tr",
  "sv",
  "sw",
  "am",
] as const;

export const RTL_LOCALES = ["ar", "fa", "he", "ur"] as const;

export const CANONICAL_LOCALES = [...LTR_LOCALES, ...RTL_LOCALES] as const;
export type CanonicalLocale = (typeof CANONICAL_LOCALES)[number];

const CANONICAL_BY_LOWER = new Map<string, CanonicalLocale>(
  CANONICAL_LOCALES.map((code) => [code.toLowerCase(), code]),
);
const RTL_SET = new Set<string>(RTL_LOCALES);

export const LOCALE_ENGLISH_NAMES: Record<CanonicalLocale, string> = {
  en: "English",
  "zh-TW": "Traditional Chinese (Taiwan)",
  "zh-CN": "Simplified Chinese",
  ja: "Japanese",
  ko: "Korean",
  vi: "Vietnamese",
  th: "Thai",
  id: "Indonesian",
  ms: "Malay",
  tl: "Tagalog",
  hi: "Hindi",
  bn: "Bengali",
  ta: "Tamil",
  es: "Spanish",
  "pt-BR": "Portuguese (Brazil)",
  fr: "French",
  de: "German",
  it: "Italian",
  nl: "Dutch",
  pl: "Polish",
  uk: "Ukrainian",
  ru: "Russian",
  tr: "Turkish",
  sv: "Swedish",
  sw: "Swahili",
  am: "Amharic",
  ar: "Arabic",
  fa: "Persian",
  he: "Hebrew",
  ur: "Urdu",
};

/**
 * Normalize an incoming language tag to one of the 30 canonical Contract A locale codes.
 * Maps legacy `zh`, `zh-Hant`, `zh-HK`, `zh-MO` -> `zh-TW`; `zh-Hans`, `zh-SG` -> `zh-CN`;
 * `pt` -> `pt-BR`; `fil` -> `tl`; and base tags such as `es-419` -> `es`.
 */
export function canonicalizeLocale(raw: string | null | undefined): CanonicalLocale | null {
  if (typeof raw !== "string") return null;
  const clean = raw.trim().replaceAll("_", "-");
  if (!clean) return null;
  const lower = clean.toLowerCase();
  const exact = CANONICAL_BY_LOWER.get(lower);
  if (exact) return exact;

  if (lower === "zh" || lower.startsWith("zh-hant") || lower === "zh-hk" || lower === "zh-mo") {
    return "zh-TW";
  }
  if (lower.startsWith("zh-hans") || lower === "zh-sg") {
    return "zh-CN";
  }
  if (lower === "pt" || lower.startsWith("pt-")) {
    return "pt-BR";
  }
  if (lower === "fil" || lower.startsWith("fil-")) {
    return "tl";
  }

  const base = lower.split("-")[0];
  if (base) {
    const baseMatch = CANONICAL_BY_LOWER.get(base);
    if (baseMatch) return baseMatch;
  }
  return null;
}

export function isRtlLocale(code: string | null | undefined): boolean {
  const canonical = canonicalizeLocale(code);
  return canonical !== null && RTL_SET.has(canonical);
}

const DEFAULT_DIRECTORY_CACHE_SUFFIXES = [
  "status=all&limit=24",
  "status=open&limit=24",
  "status=closed&limit=24",
] as const;

export async function invalidateDirectoryPublicCache(origin: string): Promise<void> {
  clearDirectoryCache();
  const cache = typeof caches !== "undefined" && caches.default ? caches.default : null;
  if (!cache) return;
  const urls = DEFAULT_DIRECTORY_CACHE_SUFFIXES.map(
    (suffix) => `${origin}/api/conversations?${suffix}`,
  );
  try {
    await Promise.all(
      urls.map((u) => cache.delete(new Request(u, { method: "GET" })).catch(() => false)),
    );
  } catch {
    // Directory cache invalidation is best-effort.
  }
}

/**
 * Best-effort invalidation for public responses whose content can become unsafe, closed,
 * or stale after moderation, settings changes, or translation updates.
 * Always purges base endpoints plus all 30 canonical `?lang=` variants for conversation info,
 * `statements-public`, and `synthesis/translate` (including known `?rev=` keys), plus
 * original-language and bulk `/translate` pairs.
 */
export async function invalidateConversationPublicCache(
  origin: string,
  conversationId: string,
  extra?: {
    langs?: string[];
    sids?: number[];
    translatedPairs?: Array<{ sid: number; lang: string }>;
    synthesisRev?: number | string | null;
    synthesisRevs?: Array<number | string>;
    originalLang?: string | null;
    purgePages?: boolean;
    purgeDirectory?: boolean;
  },
): Promise<void> {
  clearNegativeTranslationCache(conversationId);
  if (extra?.purgeDirectory) {
    clearDirectoryCache();
  }

  const cache = typeof caches !== "undefined" && caches.default ? caches.default : null;
  if (!cache) return;

  const base = `${origin}/api/conversations/${conversationId}`;
  const urls = new Set<string>([
    ...PUBLIC_CONVERSATION_CACHE_SUFFIXES.map((suffix) => `${base}/${suffix}`),
    base,
  ]);

  const originalLoc = canonicalizeLocale(extra?.originalLang ?? null);
  const orderedLangs = new Set<CanonicalLocale>(["en", "zh-TW"]);
  if (originalLoc) orderedLangs.add(originalLoc);
  for (const raw of extra?.langs ?? []) {
    const loc = canonicalizeLocale(raw);
    if (loc) orderedLangs.add(loc);
  }
  for (const loc of CANONICAL_LOCALES) {
    orderedLangs.add(loc);
  }

  const revSet = new Set<string>();
  const addRev = (raw: number | string | null | undefined) => {
    if (raw === null || raw === undefined) return;
    const s = String(raw);
    if (/^\d+$/.test(s)) revSet.add(s);
  };
  addRev(extra?.synthesisRev);
  for (const r of extra?.synthesisRevs ?? []) addRev(r);
  for (const r of getCachedSynthesisRevs(conversationId)) addRev(r);

  for (const lang of orderedLangs) {
    const encoded = encodeURIComponent(lang);
    urls.add(`${base}?lang=${encoded}`);
    urls.add(`${base}/meta/translate?lang=${encoded}`);
    urls.add(`${base}/statements-public?lang=${encoded}`);
    urls.add(`${base}/synthesis/translate?lang=${encoded}`);
    for (const rev of revSet) {
      urls.add(`${base}/synthesis/translate?lang=${encoded}&rev=${rev}`);
    }
  }

  const sidSet = new Set<number>();
  for (const sid of extra?.sids ?? []) {
    if (Number.isInteger(sid) && sid > 0) sidSet.add(sid);
  }
  for (const pair of extra?.translatedPairs ?? []) {
    if (Number.isInteger(pair.sid) && pair.sid > 0) {
      sidSet.add(pair.sid);
      const loc = canonicalizeLocale(pair.lang);
      if (loc) {
        urls.add(`${base}/translate?sid=${pair.sid}&lang=${encodeURIComponent(loc)}`);
      }
    }
  }

  if (sidSet.size > 0) {
    // Always purge original-lang `/translate` keys for every touched sid, plus priority/all locales.
    const perSidLangs = new Set<CanonicalLocale>(["en", "zh-TW"]);
    if (originalLoc) perSidLangs.add(originalLoc);
    for (const raw of extra?.langs ?? []) {
      const loc = canonicalizeLocale(raw);
      if (loc) perSidLangs.add(loc);
    }
    if (sidSet.size <= 5) {
      for (const loc of CANONICAL_LOCALES) perSidLangs.add(loc);
    }
    let addedTranslateUrls = 0;
    const MAX_BULK_TRANSLATE_PURGES = 300;
    for (const sid of sidSet) {
      for (const lang of perSidLangs) {
        if (addedTranslateUrls >= MAX_BULK_TRANSLATE_PURGES) break;
        const u = `${base}/translate?sid=${sid}&lang=${encodeURIComponent(lang)}`;
        if (!urls.has(u)) {
          urls.add(u);
          addedTranslateUrls++;
        }
      }
      if (addedTranslateUrls >= MAX_BULK_TRANSLATE_PURGES) break;
    }
  }

  if (extra?.purgePages) {
    urls.add(`${origin}/c/${conversationId}`);
    urls.add(`${origin}/r/${conversationId}`);
    const pageLangs = new Set<CanonicalLocale>(["en", "zh-TW"]);
    if (originalLoc) pageLangs.add(originalLoc);
    for (const raw of extra.langs ?? []) {
      const loc = canonicalizeLocale(raw);
      if (loc) pageLangs.add(loc);
    }
    for (const lang of pageLangs) {
      const encoded = encodeURIComponent(lang);
      urls.add(`${origin}/c/${conversationId}?lang=${encoded}`);
      urls.add(`${origin}/r/${conversationId}?lang=${encoded}`);
    }
  }

  if (extra?.purgeDirectory) {
    for (const suffix of DEFAULT_DIRECTORY_CACHE_SUFFIXES) {
      urls.add(`${origin}/api/conversations?${suffix}`);
    }
  }

  try {
    await Promise.all(
      [...urls].map((u) => cache.delete(new Request(u, { method: "GET" })).catch(() => false)),
    );
  } catch {
    // Cache invalidation must not turn a successful Durable Object mutation into an error.
  }
}
