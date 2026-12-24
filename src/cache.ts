import type { HotConversationMeta } from "./conversation";
import { rotation, weighted } from "./core/gate";
import {
  CANONICAL_LOCALES,
  type CanonicalLocale,
  canonicalizeLocale,
  getCachedSynthesisRevs,
  revision,
  TimedCache,
} from "./core/locale";

export {
  CANONICAL_LOCALES,
  type CanonicalLocale,
  LTR_LOCALES,
  RTL_LOCALES,
  canonicalizeLocale,
  clampUtf16Clean,
  clearCachedSynthesisRevs,
  getCachedSynthesisRevs,
  isRtlLocale,
  recordSynthesisRev,
  sanitizeStatementInput,
} from "./core/locale";

const PUBLIC_CONVERSATION_CACHE_SUFFIXES = ["synthesis", "results", "statements-public"] as const;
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

interface RateLimitBucket {
  windowStart: number;
  count: number;
  prevCount: number;
}

const hotMetaCache = new TimedCache<Pick<CachedHotMetaEntry, "meta">>("Hot");
const approvedStatementsCache = new TimedCache<{ statements: CachedApprovedStatement[] }>("Approved");
const directoryCache = new TimedCache<{ value: unknown }>("Directory");
const negativeTranslationCache = new TimedCache<{ value: unknown }>("Negative");
const isolateRateLimits = new Map<string, RateLimitBucket>();

export function clearHotMetaCache(conversationId?: string): void {
  if (conversationId) {
    hotMetaCache.entries.delete(conversationId);
    approvedStatementsCache.entries.delete(conversationId);
    clearNegativeTranslationCache(conversationId);
  } else {
    hotMetaCache.entries.clear();
    approvedStatementsCache.entries.clear();
    negativeTranslationCache.entries.clear();
  }
}

export function getHotMetaCacheEntry(conversationId: string, now: number): CachedHotMetaEntry | undefined {
  return hotMetaCache.get(conversationId, now);
}

export function setHotMetaCacheEntry(
  conversationId: string,
  meta: CachedHotMetaEntry["meta"],
  now: number,
): void {
  hotMetaCache.set(conversationId, { meta }, now);
}

export function getApprovedStatementsCacheEntry(
  conversationId: string,
  now: number,
): CachedApprovedStatement[] | undefined {
  return approvedStatementsCache.get(conversationId, now)?.statements;
}

export function setApprovedStatementsCacheEntry(
  conversationId: string,
  statements: CachedApprovedStatement[],
  now: number,
): void {
  approvedStatementsCache.set(conversationId, { statements }, now);
}

export function getDirectoryCacheEntry<T>(key: string, now: number): T | undefined {
  return directoryCache.get(key, now)?.value as T | undefined;
}

export function setDirectoryCacheEntry(key: string, value: unknown, now: number): void {
  directoryCache.set(key, { value }, now);
}

export function clearDirectoryCache(): void {
  directoryCache.entries.clear();
}

export function getNegativeTranslationCacheEntry<T>(
  conversationId: string,
  sid: number,
  lang: string,
  now: number,
): T | undefined {
  const key = `${conversationId}:${sid}:${lang}`;
  return negativeTranslationCache.get(key, now)?.value as T | undefined;
}

export function setNegativeTranslationCacheEntry(
  conversationId: string,
  sid: number,
  lang: string,
  value: unknown,
  now: number,
): void {
  const key = `${conversationId}:${sid}:${lang}`;
  negativeTranslationCache.set(key, { value }, now);
}

export function getNegativeMetaTranslationCacheEntry<T>(
  conversationId: string,
  lang: string,
  now: number,
): T | undefined {
  const key = `${conversationId}:meta:${lang}`;
  return negativeTranslationCache.get(key, now)?.value as T | undefined;
}

export function setNegativeMetaTranslationCacheEntry(
  conversationId: string,
  lang: string,
  value: unknown,
  now: number,
): void {
  const key = `${conversationId}:meta:${lang}`;
  negativeTranslationCache.set(key, { value }, now);
}

export function clearNegativeTranslationCache(conversationId?: string): void {
  if (!conversationId) {
    negativeTranslationCache.entries.clear();
    return;
  }
  const prefix = `${conversationId}:`;
  for (const key of negativeTranslationCache.entries.keys()) {
    if (key.startsWith(prefix)) negativeTranslationCache.entries.delete(key);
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
  const safeLimit = Math.max(1, Math.floor(limit)) || Number.MAX_SAFE_INTEGER;
  const width = Math.max(1_000, Math.floor(windowMs));

  let bucket = isolateRateLimits.get(key);
  if (!bucket) {
    if (isolateRateLimits.size >= ISOLATE_RATE_LIMIT_MAX_KEYS) {
      // Prune oldest expired buckets first; fall back to LRU eviction.
      for (const [k, b] of isolateRateLimits) {
        if (rotation(now - b.windowStart, width) === "Restart") {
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
    const change = rotation(now - bucket.windowStart, width);
    if (change === "Restart") {
      bucket.windowStart = now;
      bucket.prevCount = 0;
      bucket.count = 0;
    } else if (change === "Slide") {
      bucket.windowStart += width;
      bucket.prevCount = bucket.count;
      bucket.count = 0;
    }
  }

  const elapsed = Math.max(0, Math.min(width, now - bucket.windowStart));
  const result = weighted({ ...bucket, limit: safeLimit }, width - elapsed, width);
  if (result.allowed) bucket.count += 1;
  return { allowed: result.allowed, retryAfterSec: result.retry, count: result.count };
}

export function resetIsolateRateLimits(): void {
  isolateRateLimits.clear();
}

// Shared title/description length clamps for conversation creation (service.ts) and
// admin settings updates (conversation.ts).
export const MAX_TITLE_LENGTH = 120;
export const MAX_DESCRIPTION_LENGTH = 2000;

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
  sr: "Serbian",
  tr: "Turkish",
  sv: "Swedish",
  sw: "Swahili",
  am: "Amharic",
  ar: "Arabic",
  fa: "Persian",
  he: "Hebrew",
  ur: "Urdu",
};

const DEFAULT_DIRECTORY_CACHE_SUFFIXES = [
  "status=all&limit=24",
  "status=open&limit=24",
  "status=closed&limit=24",
] as const;

/** A failed purge must not turn a successful mutation into an error. */
async function purgePublicUrls(cache: Cache, urls: Iterable<string>): Promise<void> {
  let pending: Promise<boolean>[];
  try {
    pending = Array.from(urls, (url) => cache.delete(new Request(url, { method: "GET" })).catch(() => false));
  } catch {
    // A synchronous failure stops dispatch; requests already started handle their own rejections.
    return;
  }
  await Promise.all(pending);
}

export async function invalidateDirectoryPublicCache(origin: string): Promise<void> {
  clearDirectoryCache();
  const cache = typeof caches !== "undefined" && caches.default ? caches.default : null;
  if (!cache) return;
  const urls = DEFAULT_DIRECTORY_CACHE_SUFFIXES.map(
    (suffix) => `${origin}/api/conversations?${suffix}`,
  );
  await purgePublicUrls(cache, urls);
}

/**
 * Best-effort invalidation for public responses whose content can become unsafe, closed,
 * or stale after moderation, settings changes, or translation updates.
 * Always purges base endpoints plus all 31 canonical `?lang=` variants for conversation info,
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
    const s = revision(raw);
    if (s !== null) revSet.add(s);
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

  await purgePublicUrls(cache, urls);
}
