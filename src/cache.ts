import type { HotConversationMeta } from "./conversation";

const PUBLIC_CONVERSATION_CACHE_SUFFIXES = ["synthesis", "results", "statements-public"] as const;
const HOT_META_TTL_MS = 5_000;
const HOT_META_MAX_ENTRIES = 500;

export interface CachedHotMetaEntry {
  expiresAt: number;
  meta: (Omit<HotConversationMeta, "approvedSids"> & { approvedSids: Set<number> }) | null;
}

const hotMetaCache = new Map<string, CachedHotMetaEntry>();

export function clearHotMetaCache(conversationId?: string): void {
  if (conversationId) {
    hotMetaCache.delete(conversationId);
  } else {
    hotMetaCache.clear();
  }
}

export function getHotMetaCacheEntry(conversationId: string, now: number): CachedHotMetaEntry | undefined {
  const cached = hotMetaCache.get(conversationId);
  if (cached && now < cached.expiresAt) {
    return cached;
  }
  return undefined;
}

export function setHotMetaCacheEntry(
  conversationId: string,
  meta: CachedHotMetaEntry["meta"],
  now: number,
): void {
  if (hotMetaCache.size >= HOT_META_MAX_ENTRIES) {
    const firstKey = hotMetaCache.keys().next().value;
    if (firstKey !== undefined) hotMetaCache.delete(firstKey);
  }
  hotMetaCache.set(conversationId, {
    expiresAt: now + HOT_META_TTL_MS,
    meta,
  });
}

/**
 * Strip ASCII C0/C1 control characters and stateful Unicode bidirectional override/isolate
 * formatting controls (preserving benign LRM/RLM/ALM marks and normalizing whitespace).
 */
export function sanitizeStatementInput(text: string): string {
  return text
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "")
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
  "zh-TW": "Traditional Chinese",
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

/**
 * Best-effort invalidation for public responses whose content can become unsafe, closed,
 * or stale after moderation, settings changes, or translation updates.
 * Always purges base endpoints plus all 30 canonical `?lang=` variants for conversation info
 * and `statements-public`, ordering core + primary locales first for Free-tier subrequest resilience.
 */
export async function invalidateConversationPublicCache(
  origin: string,
  conversationId: string,
  extra?: { langs?: string[]; sids?: number[]; translatedPairs?: Array<{ sid: number; lang: string }> },
): Promise<void> {
  const cache = typeof caches !== "undefined" && caches.default ? caches.default : null;
  if (!cache) return;

  const base = `${origin}/api/conversations/${conversationId}`;
  const urls: string[] = [
    ...PUBLIC_CONVERSATION_CACHE_SUFFIXES.map((suffix) => `${base}/${suffix}`),
    base,
  ];

  const orderedLangs = new Set<CanonicalLocale>(["en", "zh-TW"]);
  for (const raw of extra?.langs ?? []) {
    const loc = canonicalizeLocale(raw);
    if (loc) orderedLangs.add(loc);
  }
  for (const loc of CANONICAL_LOCALES) {
    orderedLangs.add(loc);
  }

  for (const lang of orderedLangs) {
    const encoded = encodeURIComponent(lang);
    urls.push(`${base}?lang=${encoded}`);
    urls.push(`${base}/statements-public?lang=${encoded}`);
    urls.push(`${base}/synthesis/translate?lang=${encoded}`);
  }

  if (extra?.sids && extra.sids.length > 0) {
    const translateLangs = (extra.langs ?? [])
      .map((l) => canonicalizeLocale(l))
      .filter((l): l is CanonicalLocale => l !== null);
    for (const lang of new Set(translateLangs)) {
      const encoded = encodeURIComponent(lang);
      for (const sid of extra.sids) {
        urls.push(`${base}/translate?sid=${sid}&lang=${encoded}`);
      }
    }
  }

  for (const pair of extra?.translatedPairs ?? []) {
    const loc = canonicalizeLocale(pair.lang);
    if (loc) {
      urls.push(`${base}/translate?sid=${pair.sid}&lang=${encodeURIComponent(loc)}`);
    }
  }

  try {
    await Promise.all(
      urls.map((u) => cache.delete(new Request(u, { method: "GET" })).catch(() => false)),
    );
  } catch {
    // Cache invalidation must not turn a successful Durable Object mutation into an error.
  }
}
