import type { Conversation, ConversationSettings, HotConversationMeta } from "./conversation";
import type { VoteValue } from "./math/types";
import { createMcpHandler } from "agents/mcp/server";
import {
  moderateStatementWithSystemOne,
  translateIntoAllOtherLocales,
  type AiModerationMode,
  type ModerationDecisionResult,
} from "./ai-moderation-translate";
import * as aiBudget from "./ai-budget";
import {
  NEURON_COORDINATOR_INSTANCE,
  resolveDailyNeuronCeiling,
  resolveVoteShardCount,
} from "./ai-budget";
import {
  CANONICAL_LOCALES,
  canonicalizeLocale,
  checkIsolateRateLimit,
  clearCachedSynthesisRevs,
  clearDirectoryCache,
  clearHotMetaCache,
  getApprovedStatementsCacheEntry,
  getDirectoryCacheEntry,
  getHotMetaCacheEntry,
  getNegativeMetaTranslationCacheEntry,
  getNegativeTranslationCacheEntry,
  invalidateConversationPublicCache,
  invalidateDirectoryPublicCache,
  recordSynthesisRev,
  resetIsolateRateLimits,
  sanitizeStatementInput,
  setApprovedStatementsCacheEntry,
  setDirectoryCacheEntry,
  setHotMetaCacheEntry,
  setNegativeMetaTranslationCacheEntry,
  setNegativeTranslationCacheEntry,
  type CachedApprovedStatement,
  type CachedHotMetaEntry,
  type CanonicalLocale,
} from "./cache";
import { formatVotesCsvRows, POLIS_VOTES_HEADER } from "./export";
import { resolveCompanionReading } from "./companion-links";
import { logEvent } from "./log";
import { createPocketPolisMcpServer, isGlobalMcpAdmin } from "./mcp";
import {
  canonicalizeClientIp,
  createConversationFromInput,
  directoryCacheKeySuffix,
  enqueueTranslationJobs,
  hashClientIpForDay,
  listPublicConversations,
  parseDirectoryQuery,
  randomId,
  sha256Hex,
} from "./service";
import { shardIndexForPid, voteShardName } from "./vote-shard";
import type { VoteShard } from "./vote-shard";
import type { NeuronCoordinator } from "./neuron-coordinator";

export { Conversation } from "./conversation";
export { NeuronCoordinator } from "./neuron-coordinator";
export { VoteShard } from "./vote-shard";
export { clearHotMetaCache };

const CONVERSATION_ID_PATTERN = /^[a-z0-9]{10}$/;
const PID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STRICT_POS_INT_PATTERN = /^[1-9]\d{0,9}$/;
const ADMIN_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const DELIB_ORIGIN = "https://delib.mashbean.net";
const TURNSTILE_SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const ADMISSION_TTL_SEC = 24 * 60 * 60;

const MAX_BODY_BYTES = 16 * 1024;
const MAX_ADMIN_BULK_BODY_BYTES = 64 * 1024;
const MAX_CREATE_BODY_BYTES = 128 * 1024;
const MAX_TRANSLATIONS_BODY_BYTES = 256 * 1024;
const MAX_MCP_BODY_BYTES = 256 * 1024;
const MAX_MCP_BATCH_SIZE = 10;
const MAX_BULK_ACTIONS = 500;
const MAX_TRANSLATION_ITEMS = 2_000;
const EXPORT_STREAM_PAGE_SIZE = 2_000;

const DEFAULT_VOTE_BURST_LIMIT_PER_IP = 300;
const DEFAULT_VOTE_BURST_WINDOW_MS = 60_000;
const DEFAULT_NEXT_RATE_LIMIT_PER_IP = 120;
const DEFAULT_NEXT_RATE_WINDOW_MS = 60_000;
const DEFAULT_DIRECTORY_SEARCH_RATE_LIMIT_PER_IP = 30;
const DEFAULT_DIRECTORY_SEARCH_WINDOW_MS = 60_000;
const DEFAULT_MCP_RATE_LIMIT_PER_IP = 120;
const DEFAULT_MCP_RATE_WINDOW_MS = 60_000;
const DEFAULT_TRANSLATION_RATE_LIMIT_PER_IP = 120;
const DEFAULT_TRANSLATION_RATE_WINDOW_MS = 60_000;
const DEFAULT_EXPORT_RATE_LIMIT_PER_IP = 12;
const DEFAULT_EXPORT_RATE_WINDOW_MS = 60_000;
const DEFAULT_PERSONAL_RESULTS_RATE_LIMIT_PER_IP = 60;
const DEFAULT_PERSONAL_RESULTS_RATE_WINDOW_MS = 60_000;
const DEFAULT_TURNSTILE_RATE_LIMIT_PER_IP = 30;
const DEFAULT_TURNSTILE_RATE_WINDOW_MS = 60_000;
const FALLBACK_ADMIT_WINDOW_MS = 10 * 60 * 1000;
const FALLBACK_ADMIT_MAX_NEW_PIDS = 12;
const FALLBACK_ADMIT_MAX_NEW_PIDS_TURNSTILE = 120;
const FALLBACK_ADMITTED_PIDS_MAX = 5_000;

const ALLOWED_TRANSLATION_SOURCES = new Set<string>([
  "ai-ember",
  "ai-hydrogen",
  "ai-inkling",
  "ai-gemma",
  "mixed",
]);
const ALLOWED_SETTINGS_KEYS = new Set<string>([
  "title",
  "description",
  "autoApprove",
  "allowSubmissions",
  "openData",
  "status",
  "aiModeration",
  "altUrl",
]);
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

/** Isolate fallback tracker for already-admitted (convId:pid) pairs when DO lacks issueAdmissionToken. */
const fallbackAdmittedPids = new Map<string, number>();

type EdgeEnv = Env & {
  CANONICAL_HOST?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  ADMISSION_SECRET?: string;
  PER_POLL_DAILY_NEURON_CEILING?: string;
  MAX_NEW_PIDS_PER_IP_WINDOW?: string;
  VOTE_BURST_LIMIT_PER_IP?: string;
  VOTE_BURST_WINDOW_MS?: string;
  DIRECTORY_SEARCH_RATE_LIMIT?: string;
  NEXT_RATE_LIMIT_PER_IP?: string;
};

type ExtendedHotMeta = HotConversationMeta & {
  admissionSecret?: string;
  closeGeneration?: number;
};

type ExtendedPrecheckResult =
  | {
      ok: true;
      aiModeration: AiModerationMode;
      topic: string;
      description: string;
      originalLang: string;
      approvedTexts: string[];
      settingsRevision?: number;
      slotClaimed?: boolean;
    }
  | { ok: false; error: string; code?: string; status?: number };

type ExtendedSubmitOptions = {
  slotClaimed?: boolean;
  expectedSettingsRev?: number;
};

type ExtendedVotesExportPrep = {
  ok: true;
  shardCount: number;
  activeShardIds: number[];
  hasLocalVotes: boolean;
  isAdmin?: boolean;
  exportPolicyGen?: number;
  openDataEnabledAt?: number | null;
  coarsenTimestamps?: boolean;
  approvedSids?: number[] | null;
};

type DumpVotesOptions = {
  expectedExportPolicyGen?: number;
  isAdmin?: boolean;
  minUpdatedAt?: number | null;
  coarsenTimestamps?: boolean;
  approvedSids?: number[];
};

type ExtendedDumpBatch = {
  votes: Array<{
    rowId: number;
    pid: string;
    participantSeq: number;
    sid: number;
    value: VoteValue;
    updatedAt: number;
  }>;
  nextCursor: number | null;
  revoked?: boolean;
};

type ExtendedConvStub = Omit<
  DurableObjectStub<Conversation>,
  | "getHotMetadata"
  | "precheckStatementSubmission"
  | "submitStatement"
  | "moderateStatement"
  | "bulkModerateStatements"
  | "addSeedStatement"
  | "updateSettings"
  | "listSidsForTranslationRefresh"
  | "forceSynthesisRefresh"
  | "prepareVotesExport"
  | "dumpLocalVotesBatch"
> & {
  getHotMetadata?: (now?: number) => Promise<ExtendedHotMeta | null>;
  issueAdmissionToken?: (
    pid: string,
    ipHash: string | null,
    now: number,
    options?: { turnstileVerified?: boolean; maxNewPidsPerIpWindow?: number },
  ) => Promise<
    | { ok: true; pid: string; admissionToken: string; expiresAt: number }
    | { ok: false; error: string; code?: string; status: number }
  >;
  verifyAdmissionToken?: (
    token: string,
    expectedConvId: string,
    expectedPid: string,
    now?: number,
  ) => Promise<boolean>;
  precheckStatementSubmission?: (
    pid: string,
    text: string,
    now: number,
    ipHash?: string | null,
  ) => Promise<ExtendedPrecheckResult>;
  submitStatement: (
    pid: string,
    text: string,
    now: number,
    ipHash?: string | null,
    langHint?: string | null,
    aiDecision?: ModerationDecisionResult,
    options?: ExtendedSubmitOptions,
  ) => ReturnType<Conversation["submitStatement"]>;
  moderateStatement: (
    token: string,
    sid: number,
    action: "approve" | "reject",
    trusted?: boolean,
  ) => Promise<
    | {
        ok: true;
        langs?: string[];
        translatedLangs?: string[];
        translatedPairs?: Array<{ sid: number; lang: string }>;
        originalLang?: string;
        synthesisRev?: number | null;
      }
    | { ok: false; error: string; status?: number }
  >;
  bulkModerateStatements: (
    token: string,
    actions: Array<{ sid: number; action: "approve" | "reject" }>,
    trusted?: boolean,
  ) => Promise<
    | {
        ok: true;
        updated: number;
        skipped: number;
        langs: string[];
        approvedSids: number[];
        translatedPairs?: Array<{ sid: number; lang: string }>;
        synthesisRev?: number | null;
      }
    | { ok: false; error: string; status?: number }
  >;
  addSeedStatement: (
    token: string,
    text: string,
    now: number,
    trusted?: boolean,
  ) => Promise<
    | { ok: true; sid?: number; langs?: string[]; synthesisRev?: number | null }
    | { ok: false; error: string; status?: number }
  >;
  updateSettings: (
    token: string,
    patch: Partial<ConversationSettings>,
    trusted?: boolean,
  ) => Promise<
    | { ok: true; settings: ConversationSettings; synthesisRev?: number | null }
    | { ok: false; error: string; status?: number }
  >;
  listSidsForTranslationRefresh: (
    token: string,
    requestedSids?: number[],
    force?: boolean,
    trusted?: boolean,
  ) => Promise<
    | { ok: true; sids: number[] }
    | { ok: false; error: string; code?: string; status?: number; retryAfter?: number }
  >;
  forceSynthesisRefresh: (
    token: string,
    conversationId: string,
    now: number,
    trusted?: boolean,
  ) => Promise<
    | (Awaited<ReturnType<Conversation["checkOrStartSynthesis"]>> & {
        ok: true;
        synthesisRev?: number | null;
      })
    | { ok: false; error: string; code?: string; status?: number; retryAfter?: number }
  >;
  prepareVotesExport?: (token: string | null, trusted?: boolean) => Promise<ExtendedVotesExportPrep | null>;
  dumpLocalVotesBatch: (
    lastRowId?: number,
    limit?: number,
    options?: DumpVotesOptions,
  ) => Promise<ExtendedDumpBatch>;
  checkExportPolicyGen?: (expectedGen: number) => Promise<boolean>;
};

type ExtendedShardStub = Omit<DurableObjectStub<VoteShard>, "castVote" | "dumpVotesBatch"> & {
  castVote: (input: {
    conversationId: string;
    shardId: number;
    pid: string;
    sid: number;
    value: VoteValue;
    now: number;
    skipNext?: boolean;
    expectedCloseGeneration?: number;
  }) => Promise<
    | { ok: true; sharded: true; votedSids?: number[] }
    | { ok: false; error: string; code?: string; status?: number; votedSids?: undefined }
  >;
  dumpVotesBatch: (
    lastRowId?: number,
    limit?: number,
    options?: DumpVotesOptions,
  ) => Promise<ExtendedDumpBatch>;
};

type ExtendedNeuronCoordinatorStub = Omit<DurableObjectStub<NeuronCoordinator>, "reserve"> & {
  reserve: (globalNeurons: number, scopeKey?: string, scopeCeiling?: number) => Promise<boolean>;
};

type ModerateWithBudgetFn = (
  ai: Parameters<typeof moderateStatementWithSystemOne>[0],
  mode: Parameters<typeof moderateStatementWithSystemOne>[1],
  input: Parameters<typeof moderateStatementWithSystemOne>[2],
  gatewayId?: string,
  budget?: { reserve: (neurons: number) => Promise<boolean> },
) => Promise<ModerationDecisionResult>;

type TranslateAllWithConvFn = (
  env: Parameters<typeof translateIntoAllOtherLocales>[0],
  input: Parameters<typeof translateIntoAllOtherLocales>[1] & { conversationId?: string },
) => ReturnType<typeof translateIntoAllOtherLocales>;

type ReadBodyResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: "empty" | "too_large" };

type ReadJsonResult =
  | { ok: true; value: unknown }
  | { ok: false; reason: "empty" | "too_large" | "invalid_json" };

function asEdgeEnv(env: Env): EdgeEnv {
  return env as EdgeEnv;
}

export interface SensemakingQueueMessage {
  kind?: "sensemaking";
  conversationId: string;
  sourceRevision: number;
  jobId: string;
}

export interface TranslateStatementQueueMessage {
  kind: "translate_statement";
  conversationId: string;
  sid: number;
  origin: string;
  force?: boolean;
}

export interface TranslateSynthesisQueueMessage {
  kind: "translate_synthesis";
  conversationId: string;
  generatedAt: number;
  lang: CanonicalLocale;
  origin?: string;
}

export type WorkerQueueMessage =
  | SensemakingQueueMessage
  | TranslateStatementQueueMessage
  | TranslateSynthesisQueueMessage;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const response = await handleFetchWithCache(request, env, ctx);
    // Applied after cache reads and cache.put, so cached public bodies never carry a per-origin grant.
    return withPublicReadCors(request, response);
  },

  async queue(
    batch: MessageBatch<WorkerQueueMessage>,
    env: Env,
    _ctx: ExecutionContext,
  ): Promise<void> {
    const canonicalHost = asEdgeEnv(env).CANONICAL_HOST?.trim().toLowerCase() || "";
    const canonicalHostname = canonicalHost ? canonicalHost.split(":")[0]! : "";

    const sequentialMessages: Message<WorkerQueueMessage>[] = [];
    const translateSynthesisMessages: Message<WorkerQueueMessage>[] = [];
    for (const msg of batch.messages) {
      const body: unknown = msg.body;
      if (isRecord(body) && body.kind === "translate_synthesis") {
        translateSynthesisMessages.push(msg);
      } else {
        sequentialMessages.push(msg);
      }
    }

    for (const msg of sequentialMessages) {
      try {
        const body: unknown = msg.body;
        if (!isRecord(body)) {
          logEvent("warn", "queue.drop_message", { reason: "non_object" });
          msg.ack();
          continue;
        }
        const conversationId = body.conversationId;
        if (typeof conversationId !== "string" || !CONVERSATION_ID_PATTERN.test(conversationId)) {
          logEvent("warn", "queue.drop_message", { reason: "invalid_conversation_id" });
          msg.ack();
          continue;
        }

        const kind = body.kind;
        if (kind === "translate_statement") {
          const sid = body.sid;
          if (typeof sid !== "number" || !Number.isInteger(sid) || sid <= 0) {
            logEvent("warn", "queue.drop_message", {
              kind: "translate_statement",
              conversationId,
              reason: "invalid_sid",
            });
            msg.ack();
            continue;
          }
          if (body.force !== undefined && typeof body.force !== "boolean") {
            logEvent("warn", "queue.drop_message", {
              kind: "translate_statement",
              conversationId,
              reason: "invalid_force",
            });
            msg.ack();
            continue;
          }
          const validOrigin = parseSafeQueueOrigin(body.origin, canonicalHostname);
          if (!validOrigin) {
            logEvent("warn", "queue.drop_message", {
              kind: "translate_statement",
              conversationId,
              reason: "invalid_origin",
            });
            msg.ack();
            continue;
          }

          const stub = env.CONVERSATION.getByName(`conv:${conversationId}`);
          const info = await stub.getStatementForTranslation(sid, body.force === true);
          if (!info) {
            msg.ack();
            continue;
          }
          const missing = CANONICAL_LOCALES.filter(
            (l) => l !== info.originalLang && !info.existingLangs.includes(l),
          );
          if (missing.length === 0) {
            msg.ack();
            continue;
          }
          const res = await (translateIntoAllOtherLocales as TranslateAllWithConvFn)(env, {
            text: info.text,
            originalLang: info.originalLang,
            topic: info.topic,
            targetLocales: missing,
            conversationId,
          });
          const entries = Object.entries(res.translations).filter(
            (e): e is [(typeof missing)[number], string] => typeof e[1] === "string" && e[1].length > 0,
          );
          if (entries.length > 0) {
            const payloadMap = Object.fromEntries(entries);
            const translationSource =
              res.source && ALLOWED_TRANSLATION_SOURCES.has(res.source) ? res.source : "ai-gemma";
            const saved = await stub.saveAiStatementTranslations(
              sid,
              payloadMap,
              translationSource,
              Date.now(),
            );
            await invalidateConversationPublicCache(validOrigin, conversationId, {
              langs: saved.langs,
              sids: [sid],
              originalLang: info.originalLang,
              translatedPairs: saved.langs.map((lang) => ({ sid, lang })),
            });
          }
          msg.ack();
          continue;
        }

        if (kind === undefined || kind === "sensemaking") {
          const sourceRevision = body.sourceRevision;
          const jobId = body.jobId;
          if (
            typeof jobId !== "string" ||
            jobId.trim().length === 0 ||
            jobId.length > 128 ||
            typeof sourceRevision !== "number" ||
            !Number.isSafeInteger(sourceRevision) ||
            sourceRevision < 0
          ) {
            logEvent("warn", "queue.drop_message", {
              kind: "sensemaking",
              conversationId,
              reason: "malformed_payload",
            });
            msg.ack();
            continue;
          }
          const stub = env.CONVERSATION.getByName(`conv:${conversationId}`);
          const result = await stub.processSensemakingJob(sourceRevision, jobId, Date.now());
          if (result.ok) {
            msg.ack();
          } else if (result.retryable) {
            msg.retry();
          } else {
            // 非 retryable（如模型失敗、配額上限）：已持久化當前 revision 之確定性 fallback 結果，直接 ack 避免無效消耗佇列與神經元
            msg.ack();
          }
          continue;
        }

        logEvent("warn", "queue.drop_message", {
          conversationId,
          reason: "unknown_kind",
          kind: String(kind).slice(0, 64),
        });
        msg.ack();
      } catch (error) {
        logEvent("error", "queue.worker_error", { error });
        msg.retry();
      }
    }

    if (translateSynthesisMessages.length > 0) {
      await Promise.all(
        translateSynthesisMessages.map(async (msg) => {
          try {
            const body: unknown = msg.body;
            if (!isRecord(body)) {
              logEvent("warn", "queue.drop_message", { reason: "non_object" });
              msg.ack();
              return;
            }
            const conversationId = body.conversationId;
            if (typeof conversationId !== "string" || !CONVERSATION_ID_PATTERN.test(conversationId)) {
              logEvent("warn", "queue.drop_message", { reason: "invalid_conversation_id" });
              msg.ack();
              return;
            }
            const generatedAt = body.generatedAt;
            if (
              typeof generatedAt !== "number" ||
              !Number.isSafeInteger(generatedAt) ||
              generatedAt <= 0
            ) {
              logEvent("warn", "queue.drop_message", {
                kind: "translate_synthesis",
                conversationId,
                reason: "invalid_generated_at",
              });
              msg.ack();
              return;
            }
            const rawLang = body.lang;
            const lang =
              typeof rawLang === "string" && rawLang.length <= 16
                ? canonicalizeLocale(rawLang)
                : null;
            if (!lang || lang !== rawLang) {
              logEvent("warn", "queue.drop_message", {
                kind: "translate_synthesis",
                conversationId,
                reason: "invalid_lang",
              });
              msg.ack();
              return;
            }
            let validOrigin: string | null = null;
            if (body.origin !== undefined) {
              validOrigin = parseSafeQueueOrigin(body.origin, canonicalHostname);
              if (!validOrigin) {
                logEvent("warn", "queue.drop_message", {
                  kind: "translate_synthesis",
                  conversationId,
                  reason: "invalid_origin",
                });
                msg.ack();
                return;
              }
            } else if (canonicalHost) {
              validOrigin = `https://${canonicalHost}`;
            }

            const stub = env.CONVERSATION.getByName(`conv:${conversationId}`) as ExtendedConvStub;
            try {
              const res = await stub.translateSynthesis(lang, Date.now(), generatedAt);
              if (!res.ok) {
                logEvent("info", "queue.translate_synthesis_skipped", {
                  conversationId,
                  generatedAt,
                  lang,
                  status: res.status,
                  reason: res.error,
                });
              } else if (res.result.translated === true) {
                recordSynthesisRev(conversationId, generatedAt);
                if (validOrigin) {
                  const cache = typeof caches !== "undefined" && caches.default ? caches.default : null;
                  if (cache) {
                    const encoded = encodeURIComponent(lang);
                    const base = `${validOrigin}/api/conversations/${conversationId}/synthesis/translate`;
                    await Promise.all([
                      cache
                        .delete(new Request(`${base}?lang=${encoded}&rev=${generatedAt}`, { method: "GET" }))
                        .catch(() => false),
                      cache
                        .delete(new Request(`${base}?lang=${encoded}`, { method: "GET" }))
                        .catch(() => false),
                    ]);
                  }
                }
                logEvent("info", "queue.translate_synthesis_done", {
                  conversationId,
                  generatedAt,
                  lang,
                  cached: res.result.cached,
                  source: res.result.translationSource,
                });
              } else {
                logEvent("warn", "queue.translate_synthesis_fallback", {
                  conversationId,
                  generatedAt,
                  lang,
                  fallback: res.fallback === true,
                });
              }
            } catch (error) {
              logEvent("warn", "queue.translate_synthesis_error", {
                conversationId,
                generatedAt,
                lang,
                error,
              });
            }
            msg.ack();
          } catch (error) {
            logEvent("error", "queue.worker_error", { error });
            msg.retry();
          }
        }),
      );
    }
  },
} satisfies ExportedHandler<Env, WorkerQueueMessage>;

// ---- Workers Cache Wrapper & Host Guard ----

const CACHED_CC_HEADER = "X-Pocket-Polis-CC";

/**
 * Restore the Worker's intended Cache-Control on Cache API hits.
 * Cloudflare's `caches.default` applies the zone's default Browser Cache TTL
 * (often 4 hours / `max-age=14400`) when storing/returning cached responses,
 * which would otherwise make browsers cache live deliberation JSON for 4 hours.
 */
function normalizeCachedHitResponse(cached: Response): Response {
  const savedCc = cached.headers.get(CACHED_CC_HEADER);
  if (savedCc) {
    const headers = new Headers(cached.headers);
    headers.set("Cache-Control", savedCc);
    headers.delete(CACHED_CC_HEADER);
    return new Response(cached.body, {
      status: cached.status,
      statusText: cached.statusText,
      headers,
    });
  }

  const rawCc = cached.headers.get("Cache-Control");
  if (rawCc) {
    const sMaxMatch = rawCc.match(/\bs-maxage=(\d+)\b/i);
    const maxMatch = rawCc.match(/\bmax-age=(\d+)\b/i);
    if (sMaxMatch && maxMatch && Number(maxMatch[1]) > Number(sMaxMatch[1])) {
      const headers = new Headers(cached.headers);
      headers.set("Cache-Control", rawCc.replace(/\bmax-age=\d+\b/i, "max-age=0"));
      return new Response(cached.body, {
        status: cached.status,
        statusText: cached.statusText,
        headers,
      });
    }
  }

  return cached;
}

async function handleFetchWithCache(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(request.url);

  // M-03: Canonical host guard — blocks *.workers.dev from bypassing zone rules or splitting cache keys.
  const canonicalHost = asEdgeEnv(env).CANONICAL_HOST?.trim().toLowerCase() || "";
  if (canonicalHost) {
    const hostReject = enforceCanonicalHost(request, url, canonicalHost);
    if (hostReject) return hostReject;
  }

  const isGet = request.method === "GET";

  // 嚴格白名單與排除清單：
  // 1. 僅允許公開 GET 請求
  // 2. 排除含有 Authorization 標頭
  // 3. 排除含有 pid（query 或 X-Participant-Id header）個性化識別參數
  // 4. 僅允許明確定義之公開頁面與 GET API 端點
  // 5. M-19 / M-26: 忽略用戶端 Cache-Control / Pragma bypass 標頭，避免惡意繞過邊緣快取直打 DO
  const hasAuth = request.headers.has("Authorization");
  // L01-F1: a pid only bypasses the edge cache on routes that actually personalize
  // by pid (/results, /next) and only when it is a valid participant id; a pid on
  // any other route (or an invalid value) is ignored for cache eligibility.
  const pidCandidate = request.headers.get("X-Participant-Id") ?? url.searchParams.get("pid");
  const pidPersonalizesRoute = /^\/api\/conversations\/[a-z0-9]{10}\/(results|next)$/.test(url.pathname);
  const hasPid = pidPersonalizesRoute && requirePid(pidCandidate) !== null;
  const cacheKeyUrl = isGet && !hasAuth && !hasPid ? publicCacheKeyUrl(url) : null;
  const isCacheableCandidate = cacheKeyUrl !== null;

  const cache = typeof caches !== "undefined" && caches.default ? caches.default : null;

  // 正則化快取鍵值：只用乾淨 GET Request（不帶任何用戶端標頭），防止 Cache-Control/Pragma 繞過或快取分裂。
  const cacheKey = isCacheableCandidate ? new Request(cacheKeyUrl, { method: "GET" }) : null;

  if (cacheKey && cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        return normalizeCachedHitResponse(cached);
      }
    } catch {
      // 忽略快取讀取異常
    }
  }

  const response = await handleRequest(request, env, ctx, url);

  // 只快取 200 成功回應，且排除含 no-store、private、Set-Cookie 或 Vary:* 之回應
  if (cacheKey && cache && response.status === 200) {
    const rawCc = response.headers.get("Cache-Control") || "";
    const cc = rawCc.toLowerCase();
    const hasSetCookie = response.headers.has("Set-Cookie");
    const vary = (response.headers.get("Vary") || "").toLowerCase();

    if (!cc.includes("no-store") && !cc.includes("private") && !hasSetCookie && vary !== "*") {
      const cloned = response.clone();
      const cacheHeaders = new Headers(cloned.headers);
      if (rawCc) {
        cacheHeaders.set(CACHED_CC_HEADER, rawCc);
      }
      const cacheCopy = new Response(cloned.body, {
        status: cloned.status,
        statusText: cloned.statusText,
        headers: cacheHeaders,
      });
      ctx.waitUntil(cache.put(cacheKey, cacheCopy).catch(() => {}));
    }
  }

  return response;
}

function enforceCanonicalHost(request: Request, url: URL, canonicalHost: string): Response | null {
  const hasPort = canonicalHost.includes(":");
  const urlHost = (hasPort ? url.host : url.hostname).toLowerCase();
  const rawHeaderHost = request.headers.get("Host")?.trim().toLowerCase() || "";
  const normalizedHeaderHost = normalizeHostHeader(rawHeaderHost, url.protocol, hasPort);

  const matchesUrl = urlHost === canonicalHost;
  const matchesHeader = !rawHeaderHost || normalizedHeaderHost === canonicalHost;
  if (matchesUrl && matchesHeader) return null;

  const isApiOrMcp = url.pathname === "/mcp" || url.pathname.startsWith("/api/");
  const rejectWith421 = isApiOrMcp || (request.method !== "GET" && request.method !== "HEAD");
  logEvent("warn", "security.host_rejected", {
    method: request.method,
    path: url.pathname,
    action: rejectWith421 ? "reject_421" : "redirect_301",
  });
  if (rejectWith421) {
    return jsonError("misdirected request", 421);
  }

  const safePath = url.pathname.replace(/^\/+/, "/");
  const redirectPath = canonicalLowercasePagePath(safePath) ?? safePath;
  return new Response(null, {
    status: 301,
    headers: {
      Location: `https://${canonicalHost}${redirectPath}${url.search}`,
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function normalizeHostHeader(rawHost: string, protocol: string, keepPort: boolean): string {
  if (!rawHost) return "";
  if (keepPort) return rawHost;
  if (protocol === "https:" && rawHost.endsWith(":443")) {
    return rawHost.slice(0, -4);
  }
  if (protocol === "http:" && rawHost.endsWith(":80")) {
    return rawHost.slice(0, -3);
  }
  return rawHost;
}

async function handleRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  url: URL,
): Promise<Response> {
  try {
    if (url.pathname === "/mcp") {
      return await handleMcpRoute(request, env, ctx, url);
    }

    if (!url.pathname.startsWith("/api/")) {
      return await servePage(request, env, url);
    }

    if (url.pathname === "/api/health") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return methodNotAllowed(["GET", "HEAD"]);
      }
      const headers: Record<string, string> = {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=10, s-maxage=10",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      };
      if (request.method === "HEAD") {
        return new Response(null, { status: 200, headers });
      }
      return json(
        { ok: true, storage: "durable-object-sqlite", math: "in-worker", queue: "enabled" },
        200,
        { "Cache-Control": "public, max-age=10, s-maxage=10" },
      );
    }

    if (url.pathname === "/api/conversations") {
      if (request.method === "GET") return await listConversationDirectory(request, url, env);
      if (request.method === "POST") return await createConversation(request, env, url);
      return methodNotAllowed(["GET", "POST"]);
    }

    const match = url.pathname.match(/^\/api\/conversations\/([a-z0-9]{10})(\/.*)?$/);
    if (!match) return jsonError("not found", 404);
    const conversationId = match[1]!;
    const subPath = match[2] ?? "/";
    if (!CONVERSATION_ID_PATTERN.test(conversationId)) return jsonError("not found", 404);
    const stub = env.CONVERSATION.getByName(`conv:${conversationId}`) as ExtendedConvStub;
    return await handleConversationApi(request, url, env, stub, subPath, conversationId, ctx);
  } catch (error) {
    logEvent("error", "http.unhandled_error", {
      method: request.method,
      path: url.pathname,
      error,
    });
    // 免費額度觸頂（每日 00:00 UTC 重置）：給人話，不要 internal error
    const message = error instanceof Error ? error.message : "";
    if (message.includes("Exceeded allowed") && message.includes("free tier")) {
      return jsonError(
        "這個站今天的免費額度用完了，台北時間早上 8 點會自動恢復。The site hit today's free-tier quota; it resets at 00:00 UTC.",
        503,
      );
    }
    return jsonError("internal error", 500);
  }
}

async function buildMcpAccess(
  request: Request,
  env: Env,
  url: URL,
): Promise<Parameters<typeof createPocketPolisMcpServer>[1] & { clientIp?: string | null }> {
  // Compatible with both synchronous boolean and async Promise<boolean> (M-39/M-52 SHA-256 timingSafeEqual).
  const globalAdmin = await (isGlobalMcpAdmin(request, env) as boolean | Promise<boolean>);
  const clientIp = request.headers.get("CF-Connecting-IP");
  return {
    globalAdmin,
    origin: url.origin,
    clientIp,
  } as Parameters<typeof createPocketPolisMcpServer>[1] & { clientIp?: string | null };
}

async function handleMcpRoute(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  url: URL,
): Promise<Response> {
  let mcpRequest = request;
  let mcpMessageCount = 1;

  // M-04: Cap POST /mcp request body bytes (256 KiB) and JSON-RPC batch size (<= 10) before SDK parsing.
  if (request.method === "POST") {
    const ctErr = requireJsonContentType(request, false);
    if (ctErr) return ctErr;

    const bodyRes = await readBodyWithLimit(request, MAX_MCP_BODY_BYTES);
    if (!bodyRes.ok) {
      return bodyRes.reason === "too_large"
        ? jsonError("request body too large", 413)
        : jsonError("invalid json", 400);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(utf8Decoder.decode(bodyRes.bytes));
    } catch {
      return jsonError("invalid json", 400);
    }

    if (!isRecord(parsed) && !Array.isArray(parsed)) {
      return jsonError("invalid json-rpc payload", 400);
    }
    mcpMessageCount = Array.isArray(parsed) ? parsed.length : 1;
    if (Array.isArray(parsed)) {
      if (parsed.length === 0 || parsed.length > MAX_MCP_BATCH_SIZE) {
        logEvent("warn", "security.mcp_batch_rejected", {
          batchSize: parsed.length,
          maxBatchSize: MAX_MCP_BATCH_SIZE,
        });
        return jsonError(`json-rpc batch must contain between 1 and ${MAX_MCP_BATCH_SIZE} requests`, 400);
      }
    }

    const forwardHeaders = new Headers(request.headers);
    forwardHeaders.delete("Content-Length");
    mcpRequest = new Request(request.url, {
      method: request.method,
      headers: forwardHeaders,
      body: bodyRes.bytes,
    });
  }

  // X02-F5: Per-IP isolate throttle before dispatch, one unit per JSON-RPC message.
  // Valid global admins are exempt; an invalid bearer token is not (throttling guessing).
  if (!(await isGlobalMcpAdmin(request, env))) {
    const clientIp = request.headers.get("CF-Connecting-IP")?.trim() || "anon";
    const now = Date.now();
    let limitedRetryAfterSec = 0;
    for (let i = 0; i < mcpMessageCount; i++) {
      const rl = checkIsolateRateLimit(
        `mcp:${canonicalizeClientIp(clientIp)}`,
        DEFAULT_MCP_RATE_LIMIT_PER_IP,
        DEFAULT_MCP_RATE_WINDOW_MS,
        now,
      );
      if (!rl.allowed) {
        limitedRetryAfterSec = rl.retryAfterSec;
        break;
      }
    }
    if (limitedRetryAfterSec > 0) {
      logEvent("warn", "security.rate_limited", {
        scope: "mcp",
        retryAfterSec: limitedRetryAfterSec,
      });
      return json(
        { error: "too many requests, please slow down", code: "rate_limited" },
        429,
        {
          "Retry-After": String(limitedRetryAfterSec),
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      );
    }
  }

  const access = await buildMcpAccess(mcpRequest, env, url);

  const canonicalHost = asEdgeEnv(env).CANONICAL_HOST?.trim().toLowerCase() || "";
  const canonicalHostname = canonicalHost ? canonicalHost.split(":")[0]! : "";

  const mcpOptions = canonicalHostname
    ? {
        route: "/mcp",
        legacy: "stateless" as const,
        allowedHostnames: [canonicalHostname],
        allowedOriginHostnames: [canonicalHostname],
        corsOptions: false as const,
      }
    : { route: "/mcp", legacy: "stateless" as const };

  const mcpRes = await createMcpHandler(() => createPocketPolisMcpServer(env, access), mcpOptions)(
    mcpRequest,
    env,
    ctx,
  );
  if (mcpRes.status === 403) {
    logEvent("warn", "security.csrf_rejected", {
      surface: "mcp",
      path: url.pathname,
      status: 403,
    });
  }
  const headers = new Headers(mcpRes.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  return new Response(mcpRes.body, {
    status: mcpRes.status,
    statusText: mcpRes.statusText,
    headers,
  });
}

// ---- pages ----

// 注意：assets binding 預設 html_handling=auto-trailing-slash，
// 直接要 /participate.html 會被 307 轉址；用無副檔名路徑取資產。
const PAGE_REWRITES: [RegExp, string][] = [
  [/^\/c\/[a-z0-9]{10}$/, "/participate"],
  [/^\/r\/[a-z0-9]{10}$/, "/report"],
  [/^\/a\/[a-z0-9]{10}$/, "/admin"],
  [/^\/en$/, "/en"],
  [/^\/explore$/, "/explore"],
  [/^\/guide$/, "/guide"],
  [/^\/en\/guide$/, "/guide-en"],
];

function canonicalLowercasePagePath(pathname: string): string | null {
  const lower = pathname.toLowerCase();
  if (lower === pathname) return null;
  return PAGE_REWRITES.some(([pattern]) => pattern.test(lower)) ? lower : null;
}

async function servePage(request: Request, env: Env, url: URL): Promise<Response> {
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response("method not allowed", {
      status: 405,
      headers: {
        Allow: "GET, HEAD",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    });
  }
  let assetPath: string | null = null;
  if (url.pathname === "/") {
    assetPath = "/";
  } else {
    for (const [pattern, target] of PAGE_REWRITES) {
      if (pattern.test(url.pathname)) {
        assetPath = target;
        break;
      }
    }
  }
  if (!assetPath) {
    const canonicalLower = canonicalLowercasePagePath(url.pathname);
    if (canonicalLower) {
      const isAdminRedirect = canonicalLower.startsWith("/a/");
      return new Response(null, {
        status: 301,
        headers: {
          Location: `${canonicalLower}${url.search}`,
          "Cache-Control": isAdminRedirect
            ? "no-store, no-cache, must-revalidate"
            : "public, max-age=300",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
        },
      });
    }
    return new Response("not found", {
      status: 404,
      headers: {
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  }
  const assetUrl = new URL(assetPath, url.origin);
  const response = await env.ASSETS.fetch(new Request(assetUrl, request));
  const turnstileEnabled = Boolean(asEdgeEnv(env).TURNSTILE_SITE_KEY?.trim());
  return await rewritePageMeta(
    withSecurityHeaders(response, url.pathname, { turnstileEnabled }),
    env,
    url,
  );
}

const setMetaContent = (value: string) => ({
  element(el: Element) {
    el.setAttribute("content", value);
  },
});

/**
 * 分享預覽：og:image / og:url 跟著部署網域走（自架站不會指到官方站）；
 * 討論頁（/c/、/r/）另外把該場討論的標題與說明寫進 <title> 與 og 標籤，
 * 讓分享出去的連結有正確的預覽文字。
 */
async function rewritePageMeta(response: Response, env: Env, url: URL): Promise<Response> {
  if (typeof HTMLRewriter === "undefined") {
    return response;
  }
  const rewriter = new HTMLRewriter()
    .on('meta[property="og:image"]', setMetaContent(`${url.origin}/og-image.png`))
    .on('meta[property="og:url"]', setMetaContent(url.origin + url.pathname));

  const conversationPage = url.pathname.match(/^\/(c|r)\/([a-z0-9]{10})$/);
  if (conversationPage) {
    try {
      const stub = env.CONVERSATION.getByName(`conv:${conversationPage[2]}`);
      const lang = canonicalizeLocale(url.searchParams.get("lang"));
      if (lang) {
        rewriter.on("html", {
          element(el) {
            el.setAttribute("lang", lang);
          },
        });
      }
      const info = await stub.publicInfo(lang);
      if (info) {
        const title = `${info.title} — Pocket Polis`;
        const description = (info.description || "").trim().slice(0, 160) || title;
        rewriter
          .on("title", {
            element(el) {
              el.setInnerContent(title);
            },
          })
          .on('meta[property="og:title"]', setMetaContent(title))
          .on('meta[property="og:description"]', setMetaContent(description))
          .on('meta[name="description"]', setMetaContent(description));
      }
    } catch {
      // 討論不存在或暫時讀不到：保留頁面的靜態預設
    }
  }
  return rewriter.transform(response);
}

const PUBLIC_READ_CORS_ORIGINS: ReadonlySet<string> = new Set([
  "https://audreyt.org",
  "https://humanity-sets-the-pace.ai",
]);
const PUBLIC_READ_CORS_PATH = /^\/api\/conversations\/[a-z0-9]{10}(?:\/(?:results|statements-public|synthesis(?:\/translate)?))?$/;

/** Read-only, anonymous public report data for approved presentation origins. */
function withPublicReadCors(request: Request, response: Response): Response {
  const origin = request.headers.get("Origin");
  if (!origin || !PUBLIC_READ_CORS_ORIGINS.has(origin)) return response;

  const url = new URL(request.url);
  const isAnonymousPublicRead =
    request.method === "GET" &&
    PUBLIC_READ_CORS_PATH.test(url.pathname) &&
    !url.searchParams.has("pid") &&
    !request.headers.has("Authorization") &&
    !request.headers.has("X-Participant-Id") &&
    !request.headers.has("Cookie");
  if (!isAnonymousPublicRead) return response;

  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", "GET");
  const varyTokens = (headers.get("Vary") || "").split(",").map(token => token.trim().toLowerCase());
  if (!varyTokens.includes("origin")) headers.append("Vary", "Origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function withSecurityHeaders(
  response: Response,
  pathname = "/",
  options?: { turnstileEnabled?: boolean },
): Response {
  const headers = new Headers(response.headers);
  const isFrameableByDelib = /^\/(c|r)\/[a-z0-9]{10}$/.test(pathname);
  const isParticipatePage = /^\/c\/[a-z0-9]{10}$/.test(pathname);
  const isAdminPage = /^\/a\/[a-z0-9]{10}$/.test(pathname);
  const allowTurnstile = isParticipatePage && options?.turnstileEnabled === true;

  const cspDirectives = [
    "default-src 'none'",
    allowTurnstile
      ? "script-src 'self' https://challenges.cloudflare.com"
      : "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    ...(allowTurnstile ? ["frame-src https://challenges.cloudflare.com"] : []),
    // M-41: Delib framing is restricted exclusively to /c/* and /r/* routes; all other routes forbid framing.
    isFrameableByDelib
      ? "frame-ancestors https://delib.mashbean.net"
      : "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ];

  headers.set("Content-Security-Policy", cspDirectives.join("; "));
  if (isFrameableByDelib) {
    headers.delete("X-Frame-Options");
  } else {
    headers.set("X-Frame-Options", "DENY");
  }
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set(
    "Cache-Control",
    isAdminPage ? "no-store, no-cache, must-revalidate" : "public, max-age=10, s-maxage=10",
  );
  return new Response(response.body, { status: response.status, headers });
}

// ---- isolate metadata cache ----

async function getHotMetadataCached(
  stub: ExtendedConvStub,
  conversationId: string,
  now: number,
  forceRefresh = false,
): Promise<CachedHotMetaEntry["meta"]> {
  if (!forceRefresh) {
    const cached = getHotMetaCacheEntry(conversationId, now);
    if (cached) {
      return cached.meta;
    }
  }
  const raw = await stub.getHotMetadata!(now);
  const meta = raw
    ? {
        ...raw,
        approvedSids: new Set<number>(raw.approvedSids),
      }
    : null;
  setHotMetaCacheEntry(conversationId, meta, now);
  return meta;
}

// ---- conversation lifecycle ----

async function createConversation(request: Request, env: Env, url: URL): Promise<Response> {
  const originErr = checkBrowserWriteOrigin(request, url, false);
  if (originErr) return originErr;
  const ctErr = requireJsonContentType(request, false);
  if (ctErr) return ctErr;

  // M-10 / M-22: 128 KiB streaming body cap on anonymous conversation creation.
  const parsed = await readJsonBody(request, MAX_CREATE_BODY_BYTES);
  if (!parsed.ok) return readJsonErrorResponse(parsed.reason);

  const clientIp = request.headers.get("CF-Connecting-IP");
  const salt = asEdgeEnv(env).ADMISSION_SECRET?.trim() || "pocket-polis-create";
  const ipHash = await hashClientIpForDay(clientIp, salt);
  const result = await createConversationFromInput(env, parsed.value, { ipHash, trusted: false });

  if (result.ok && isRecord(parsed.value) && parsed.value.openData === true) {
    await invalidateDirectoryPublicCache(url.origin);
  }
  if (!result.ok && result.status === 429) {
    logEvent("warn", "security.rate_limited", { scope: "create_conversation" });
  }

  return result.ok
    ? json(result.value, 201, { "Cache-Control": "no-store" })
    : jsonError(result.error, result.status);
}

/**
 * 公開議題列表。只有建立者勾選「公開資料」的討論會出現，依行為準則下架者一律排除。
 * M-19 / M-54：預設清單採 15 秒邊緣快取；帶 q / cursor 的搜尋查詢不進邊緣快取，改走有界 isolate LRU 快取 + 每 IP 限流。
 */
async function listConversationDirectory(request: Request, url: URL, env: Env): Promise<Response> {
  const now = Date.now();
  const query = parseDirectoryQuery(url.searchParams);
  const cacheKey = directoryCacheKeySuffix(query);
  const isDynamicQuery = Boolean(query.query || query.cursor);

  const cached = getDirectoryCacheEntry<Awaited<ReturnType<typeof listPublicConversations>>>(cacheKey, now);
  if (cached) {
    return json(cached, 200, { "Cache-Control": "public, max-age=15, s-maxage=15" });
  }

  if (isDynamicQuery) {
    const clientIp = request.headers.get("CF-Connecting-IP")?.trim() || "anon";
    const limit = parsePositiveIntEnv(
      asEdgeEnv(env).DIRECTORY_SEARCH_RATE_LIMIT,
      DEFAULT_DIRECTORY_SEARCH_RATE_LIMIT_PER_IP,
    );
    const rl = checkIsolateRateLimit(`dir:${canonicalizeClientIp(clientIp)}`, limit, DEFAULT_DIRECTORY_SEARCH_WINDOW_MS, now);
    if (!rl.allowed) {
      logEvent("warn", "security.rate_limited", {
        scope: "directory_search",
        retryAfterSec: rl.retryAfterSec,
      });
      return json(
        { error: "too many directory queries, please wait", code: "rate_limited" },
        429,
        {
          "Retry-After": String(rl.retryAfterSec),
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      );
    }
  }

  const page = await listPublicConversations(env, query);
  setDirectoryCacheEntry(cacheKey, page, now);
  return json(page, 200, { "Cache-Control": "public, max-age=15, s-maxage=15" });
}

// ---- per-conversation API ----

function isolateRateLimitResponse(
  request: Request,
  options: {
    keyPrefix: string;
    limit: number;
    windowMs: number;
    scope: string;
    conversationId?: string;
    now: number;
  },
): Response | null {
  const clientIp = request.headers.get("CF-Connecting-IP")?.trim() || "anon";
  const rl = checkIsolateRateLimit(
    `${options.keyPrefix}:${canonicalizeClientIp(clientIp)}`,
    options.limit,
    options.windowMs,
    options.now,
  );
  if (rl.allowed) return null;
  logEvent("warn", "security.rate_limited", {
    scope: options.scope,
    ...(options.conversationId ? { conversationId: options.conversationId } : {}),
    retryAfterSec: rl.retryAfterSec,
  });
  return json(
    { error: "too many requests, please slow down", code: "rate_limited" },
    429,
    {
      "Retry-After": String(rl.retryAfterSec),
      "Cache-Control": "no-store, no-cache, must-revalidate",
    },
  );
}

async function handleConversationApi(
  request: Request,
  url: URL,
  env: Env,
  stub: ExtendedConvStub,
  subPath: string,
  conversationId: string,
  ctx?: ExecutionContext,
): Promise<Response> {
  const now = Date.now();
  const requestedLang = canonicalizeLocale(url.searchParams.get("lang"));

  if (subPath === "/") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    const info = await stub.publicInfo(requestedLang);
    if (!info) return jsonError("conversation not found", 404);
    const turnstileSiteKey = asEdgeEnv(env).TURNSTILE_SITE_KEY?.trim() || null;
    const resolvedLang = canonicalizeLocale(requestedLang ?? info.lang) ?? "en";
    const companionReading = resolveCompanionReading(
      conversationId,
      resolvedLang,
      asEdgeEnv(env).CANONICAL_HOST,
    );
    return json(
      {
        ...info,
        turnstileSiteKey,
        ...(companionReading ? { companionReading } : {}),
      },
      200,
      {
        "Cache-Control": "public, max-age=0, s-maxage=10",
      },
    );
  }

  if (subPath === "/admit") {
    if (request.method !== "POST") return methodNotAllowed(["POST"]);
    return await handleAdmit(request, url, env, stub, conversationId, now);
  }

  if (subPath === "/next") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    const clientIp = request.headers.get("CF-Connecting-IP")?.trim() || "anon";
    const nextLimit = parsePositiveIntEnv(
      asEdgeEnv(env).NEXT_RATE_LIMIT_PER_IP,
      DEFAULT_NEXT_RATE_LIMIT_PER_IP,
    );
    const rl = checkIsolateRateLimit(`next:${canonicalizeClientIp(clientIp)}`, nextLimit, DEFAULT_NEXT_RATE_WINDOW_MS, now);
    if (!rl.allowed) {
      logEvent("warn", "security.rate_limited", {
        scope: "next_statement",
        conversationId,
        retryAfterSec: rl.retryAfterSec,
      });
      return json(
        { error: "too many requests, please slow down", code: "rate_limited" },
        429,
        {
          "Retry-After": String(rl.retryAfterSec),
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      );
    }

    // M-20: Prefer X-Participant-Id header over ?pid= query param.
    const rawPid = request.headers.get("X-Participant-Id") ?? url.searchParams.get("pid");
    const pid = requirePid(rawPid);
    if (!pid) return jsonError("valid pid required", 400);

    // M-29: When sharded, serve GET /next from short isolate approved-statement cache + VoteShard read.
    const shardNs = env.VOTE_SHARD;
    const supportsHotMeta = typeof stub.getHotMetadata === "function";
    const supportsPublicStatements = typeof stub.publicStatements === "function";
    if (shardNs && supportsHotMeta && supportsPublicStatements) {
      const hotMeta = await getHotMetadataCached(stub, conversationId, now);
      if (!hotMeta) return jsonError("conversation not found", 404);

      let statements = getApprovedStatementsCacheEntry(conversationId, now);
      if (!statements) {
        const pub = await stub.publicStatements();
        if (!pub) return jsonError("conversation not found", 404);
        statements = pub.statements.map((s) => ({
          sid: s.sid,
          text: s.text,
          voteCount: s.voteCount,
        }));
        setApprovedStatementsCacheEntry(conversationId, statements, now);
      }

      const shardCount = hotMeta.shardCount || resolveVoteShardCount(env.VOTE_SHARD_COUNT);
      const shardId = shardIndexForPid(pid, shardCount);
      const shardStub = shardNs.getByName(voteShardName(conversationId, shardId));
      const shardVotes = await shardStub.getParticipantVotes(pid);
      const votedSet = new Set<number>(shardVotes.map((v) => v.sid));
      const picked = pickNextStatementLocally(statements, votedSet);
      return json(picked, 200, {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      });
    }

    const next = await stub.nextStatement(pid, now);
    if (!next) return jsonError("conversation not found", 404);
    return json(next, 200, {
      "Cache-Control": "no-store, no-cache, must-revalidate",
    });
  }

  if (subPath === "/votes") {
    if (request.method !== "POST") return methodNotAllowed(["POST"]);
    return await handleVote(request, url, env, stub, conversationId, now);
  }

  if (subPath === "/statements") {
    if (request.method !== "POST") return methodNotAllowed(["POST"]);
    return await handleSubmitStatement(request, url, env, stub, conversationId, now);
  }

  if (subPath === "/statements-public") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    const data = await stub.publicStatements(requestedLang);
    if (!data) return jsonError("conversation not found", 404);
    return json(data, 200, {
      "Cache-Control": "public, max-age=0, s-maxage=30",
    });
  }

  if (subPath === "/meta/translate") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    if (!requestedLang) return jsonError("valid lang query param required", 400);

    const negCached = getNegativeMetaTranslationCacheEntry<unknown>(conversationId, requestedLang, now);
    if (negCached) {
      return json(negCached, 200, { "Cache-Control": "public, max-age=30, s-maxage=30" });
    }

    // L02-F4: throttle anonymous translation reads per IP before the DO call.
    const metaLimited = isolateRateLimitResponse(request, {
      keyPrefix: "translate",
      limit: DEFAULT_TRANSLATION_RATE_LIMIT_PER_IP,
      windowMs: DEFAULT_TRANSLATION_RATE_WINDOW_MS,
      scope: "translate_read",
      conversationId,
      now,
    });
    if (metaLimited) return metaLimited;

    const res = await stub.translateMeta(requestedLang, now);
    if (!res.ok) return jsonError(res.error, res.status);
    if (res.fallback) {
      setNegativeMetaTranslationCacheEntry(conversationId, requestedLang, res.result, now);
    } else if (res.result.translated && !res.result.cached) {
      await invalidateConversationPublicCache(url.origin, conversationId, {
        langs: [requestedLang],
        purgePages: true,
      });
    }
    const cacheControl = res.fallback
      ? "public, max-age=60, s-maxage=60"
      : "public, max-age=300, s-maxage=300";
    return json(res.result, 200, { "Cache-Control": cacheControl });
  }

  if (subPath === "/translate") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    // M-26: Strict positive integer canonicalization (rejects "03", "3.0", "+3", etc.).
    const sid = parseStrictPositiveInt(url.searchParams.get("sid"));
    if (sid === null) return jsonError("valid sid query param required", 400);
    if (!requestedLang) return jsonError("valid lang query param required", 400);

    // M-26: Negative cache for recent failed AI translation fallbacks (30s isolate TTL).
    const negCached = getNegativeTranslationCacheEntry<unknown>(conversationId, sid, requestedLang, now);
    if (negCached) {
      return json(negCached, 200, { "Cache-Control": "public, max-age=30, s-maxage=30" });
    }

    // L02-F4: throttle anonymous translation reads per IP before the DO call.
    const translateLimited = isolateRateLimitResponse(request, {
      keyPrefix: "translate",
      limit: DEFAULT_TRANSLATION_RATE_LIMIT_PER_IP,
      windowMs: DEFAULT_TRANSLATION_RATE_WINDOW_MS,
      scope: "translate_read",
      conversationId,
      now,
    });
    if (translateLimited) return translateLimited;

    const res = await stub.translateStatement(sid, requestedLang, now);
    if (!res.ok) return jsonError(res.error, res.status);
    if (res.fallback) {
      setNegativeTranslationCacheEntry(conversationId, sid, requestedLang, res.result, now);
    }
    // M-09: Shorten s-maxage on revocable statement translations from 86400s to 300s.
    const cacheControl = res.fallback
      ? "public, max-age=60, s-maxage=60"
      : "public, max-age=300, s-maxage=300";
    return json(res.result, 200, { "Cache-Control": cacheControl });
  }

  if (subPath === "/results") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    // M-20: Prefer X-Participant-Id header over ?pid= query param.
    const pidParam = request.headers.get("X-Participant-Id") ?? url.searchParams.get("pid");
    const requestedPid = pidParam ? requirePid(pidParam) : null;
    // X02-F7: pid-bearing results bypass the edge cache, so throttle them per IP before any DO call.
    if (pidParam) {
      const resultsLimited = isolateRateLimitResponse(request, {
        keyPrefix: "results",
        limit: DEFAULT_PERSONAL_RESULTS_RATE_LIMIT_PER_IP,
        windowMs: DEFAULT_PERSONAL_RESULTS_RATE_WINDOW_MS,
        scope: "personal_results",
        conversationId,
        now,
      });
      if (resultsLimited) return resultsLimited;
    }
    // X03-F2: only a valid admission token for this pid may personalize the response;
    // otherwise fall through to the anonymous aggregate (you: null).
    let pid: string | null = null;
    if (requestedPid) {
      const admission = await verifyRequestAdmission(
        request,
        undefined,
        conversationId,
        requestedPid,
        now,
        stub,
        env,
      );
      if (admission.ok) pid = requestedPid;
    }
    const results = await stub.getResults(pid, now);
    if (!results) return jsonError("not found", 404);

    // 有 pid（個人化坐標）一律 no-store；匿名統計瀏覽器不快取（max-age=0），由邊緣快取吸收 15s
    const cacheControl = requestedPid
      ? "no-store, no-cache, must-revalidate"
      : "public, max-age=0, s-maxage=15";
    return json(results, 200, { "Cache-Control": cacheControl });
  }

  if (subPath === "/synthesis") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    const checkResult = await stub.checkOrStartSynthesis(conversationId, now);
    if (
      checkResult.response.status === "unavailable" &&
      checkResult.response.reason === "Conversation not found"
    ) {
      return jsonError("conversation not found", 404);
    }

    const response = await handleSynthesisEnqueue(env, stub, conversationId, now, checkResult, ctx);
    let cacheControl = "no-store, no-cache, must-revalidate";

    if (response.status === "ready") {
      if (typeof response.generatedAt === "number") {
        recordSynthesisRev(conversationId, response.generatedAt);
      }
      const isRefreshing = "refreshPending" in response && response.refreshPending === true;
      cacheControl = isRefreshing
        ? "public, max-age=0, s-maxage=3"
        : "public, max-age=0, s-maxage=30";
    } else if (response.status === "pending") {
      cacheControl = "public, max-age=0, s-maxage=3";
    } else if (response.status === "insufficient") {
      cacheControl = "public, max-age=0, s-maxage=60";
    }

    return json(response, 200, { "Cache-Control": cacheControl });
  }

  if (subPath === "/synthesis/translate") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    if (!requestedLang) return jsonError("valid lang query param required", 400);
    // L02-F4: throttle anonymous translation reads per IP before the DO call.
    const synthesisLimited = isolateRateLimitResponse(request, {
      keyPrefix: "translate",
      limit: DEFAULT_TRANSLATION_RATE_LIMIT_PER_IP,
      windowMs: DEFAULT_TRANSLATION_RATE_WINDOW_MS,
      scope: "translate_read",
      conversationId,
      now,
    });
    if (synthesisLimited) return synthesisLimited;
    const res = await stub.translateSynthesis(requestedLang, now);
    if (!res.ok) return jsonError(res.error, res.status);
    if (typeof res.result.generatedAt === "number") {
      recordSynthesisRev(conversationId, res.result.generatedAt);
      if (res.result.translated && !res.result.cached) {
        const cache = typeof caches !== "undefined" && caches.default ? caches.default : null;
        if (cache) {
          const encoded = encodeURIComponent(requestedLang);
          const base = `${url.origin}/api/conversations/${conversationId}/synthesis/translate`;
          await Promise.all([
            cache
              .delete(new Request(`${base}?lang=${encoded}&rev=${res.result.generatedAt}`, { method: "GET" }))
              .catch(() => false),
            cache
              .delete(new Request(`${base}?lang=${encoded}`, { method: "GET" }))
              .catch(() => false),
          ]);
        }
      }
    }
    const revParam = url.searchParams.get("rev") ?? "";
    const currentRev = typeof res.result.generatedAt === "number" ? res.result.generatedAt : null;
    const hasValidRev =
      /^[1-9]\d{0,12}$/.test(revParam) && currentRev !== null && Number(revParam) === currentRev;
    // L01-F1: a rev that is not the current synthesis revision must not be stored
    // under an invented cache key.
    const hasStaleRev = url.searchParams.has("rev") && !hasValidRev;
    // M-09: Rev-pinned synthesis translations stay cacheable for 300s (60s on fallback);
    // unpinned latest requests match /synthesis freshness so clients do not lag 5 minutes behind.
    const cacheControl = hasStaleRev
      ? "no-store"
      : res.fallback
        ? hasValidRev
          ? "public, max-age=60, s-maxage=60"
          : "public, max-age=0, s-maxage=15"
        : hasValidRev
          ? "public, max-age=300, s-maxage=300"
          : "public, max-age=0, s-maxage=30";
    return json(res.result, 200, { "Cache-Control": cacheControl });
  }

  // X02-F6: every export start is throttled per IP before any export DO call.
  if (subPath.startsWith("/export/") && request.method === "GET") {
    const exportLimited = isolateRateLimitResponse(request, {
      keyPrefix: "export",
      limit: DEFAULT_EXPORT_RATE_LIMIT_PER_IP,
      windowMs: DEFAULT_EXPORT_RATE_WINDOW_MS,
      scope: "export_csv",
      conversationId,
      now,
    });
    if (exportLimited) return exportLimited;
  }

  // pol.is 相容的 comments.csv（Sensemaker 等工具可直接讀取）
  if (subPath === "/export/comments.csv") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    const csv = await stub.exportCommentsCsv(bearerToken(request));
    if (csv === null) return await exportUnauthorizedOrNotFound(stub);
    return csvResponse(csv, "comments.csv");
  }

  if (subPath === "/export/statements.csv") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    const csv = await stub.exportStatementsCsv(bearerToken(request));
    if (csv === null) return await exportUnauthorizedOrNotFound(stub);
    return csvResponse(csv, "statements.csv");
  }

  if (subPath === "/export/votes.csv") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    const token = bearerToken(request);
    if (typeof stub.prepareVotesExport === "function") {
      const prep = await stub.prepareVotesExport(token);
      if (!prep) return await exportUnauthorizedOrNotFound(stub);
      return streamVotesCsvResponse(env, stub, conversationId, prep);
    }
    const csv = await stub.exportVotesCsv(token);
    if (csv === null) return await exportUnauthorizedOrNotFound(stub);
    return csvResponse(csv, "votes.csv");
  }

  // Talk to the City 匯入格式（id,interview,comment），與其他匯出同一套 open-data／管理金鑰把關
  if (subPath === "/export/tttc.csv") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    const csv = await stub.exportTttcCsv(bearerToken(request));
    if (csv === null) return await exportUnauthorizedOrNotFound(stub);
    return csvResponse(csv, "tttc.csv");
  }

  // ---- admin ----

  if (subPath === "/admin") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    const token = requirePlausibleAdminToken(request);
    if (!token) return jsonError("unauthorized", 401);
    const overview = await stub.adminOverview(token);
    if ("error" in overview) {
      return jsonError(overview.error, overview.error === "not found" ? 404 : 401);
    }
    return json(overview, 200, { "Cache-Control": "no-store, no-cache, must-revalidate" });
  }

  if (subPath === "/admin/statements/bulk") {
    if (request.method !== "POST") return methodNotAllowed(["POST"]);
    const originErr = checkBrowserWriteOrigin(request, url, false);
    if (originErr) return originErr;
    const token = requirePlausibleAdminToken(request);
    if (!token) return jsonError("unauthorized", 401);
    const ctErr = requireJsonContentType(request, false);
    if (ctErr) return ctErr;
    const parsed = await readJsonBody(request, MAX_ADMIN_BULK_BODY_BYTES);
    if (!parsed.ok) return readJsonErrorResponse(parsed.reason);
    const body = parsed.value;
    if (!isRecord(body) || !Array.isArray(body.actions) || body.actions.length === 0) {
      return jsonError("actions array required", 400);
    }
    if (body.actions.length > MAX_BULK_ACTIONS) {
      return jsonError(`too many actions (max ${MAX_BULK_ACTIONS})`, 400);
    }
    const validatedActions: Array<{ sid: number; action: "approve" | "reject" }> = [];
    for (const item of body.actions) {
      if (
        !isRecord(item) ||
        typeof item.sid !== "number" ||
        !Number.isInteger(item.sid) ||
        item.sid <= 0 ||
        (item.action !== "approve" && item.action !== "reject")
      ) {
        return jsonError("invalid action item", 400);
      }
      validatedActions.push({ sid: item.sid, action: item.action });
    }

    const cachedMeta = getHotMetaCacheEntry(conversationId, now)?.meta;
    let result: Awaited<ReturnType<ExtendedConvStub["bulkModerateStatements"]>>;
    try {
      result = await stub.bulkModerateStatements(token, validatedActions);
    } finally {
      clearHotMetaCache(conversationId);
    }
    if (result.ok) {
      await invalidateConversationPublicCache(url.origin, conversationId, {
        langs: result.langs,
        sids: validatedActions.map((a) => a.sid),
        translatedPairs: result.translatedPairs,
        originalLang: cachedMeta?.originalLang ?? null,
        synthesisRev: result.synthesisRev ?? null,
      });
      clearCachedSynthesisRevs(conversationId);
      if (Array.isArray(result.approvedSids) && result.approvedSids.length > 0) {
        await enqueueTranslationJobs(env, conversationId, result.approvedSids, url.origin);
      }
    }
    return result.ok
      ? json(result, 200, { "Cache-Control": "no-store" })
      : jsonError(
          result.error,
          result.status ?? (result.error === "unauthorized" ? 401 : result.error === "not found" ? 404 : 400),
        );
  }

  const moderate = subPath.match(/^\/admin\/statements\/(\d+)$/);
  if (moderate) {
    if (request.method !== "POST") return methodNotAllowed(["POST"]);
    const sid = parseStrictPositiveInt(moderate[1]!);
    if (sid === null) return jsonError("valid sid required", 400);
    const originErr = checkBrowserWriteOrigin(request, url, false);
    if (originErr) return originErr;
    const token = requirePlausibleAdminToken(request);
    if (!token) return jsonError("unauthorized", 401);
    const ctErr = requireJsonContentType(request, false);
    if (ctErr) return ctErr;
    const parsed = await readJsonBody(request, MAX_BODY_BYTES);
    if (!parsed.ok) return readJsonErrorResponse(parsed.reason);
    const body = parsed.value;
    if (!isRecord(body) || (body.action !== "approve" && body.action !== "reject")) {
      return jsonError("action must be approve or reject", 400);
    }

    const cachedMeta = getHotMetaCacheEntry(conversationId, now)?.meta;
    let result: Awaited<ReturnType<ExtendedConvStub["moderateStatement"]>>;
    try {
      result = await stub.moderateStatement(token, sid, body.action);
    } finally {
      clearHotMetaCache(conversationId);
    }
    if (result.ok) {
      const pairs = [
        ...(result.translatedLangs ?? []).map((lang) => ({ sid, lang })),
        ...(result.translatedPairs ?? []),
      ];
      // 審核變更會使舊綜整引用已被撤銷的陳述；除了 DO 內已清除 synthesis 外，
      // 亦需清除 Workers Cache 中殘留的 /synthesis、/synthesis/translate?rev=、原語與各語 /translate
      await invalidateConversationPublicCache(url.origin, conversationId, {
        langs: result.langs,
        sids: [sid],
        translatedPairs: pairs,
        originalLang: result.originalLang ?? cachedMeta?.originalLang ?? null,
        synthesisRev: result.synthesisRev ?? null,
      });
      clearCachedSynthesisRevs(conversationId);
      if (body.action === "approve") {
        await enqueueTranslationJobs(env, conversationId, [sid], url.origin);
      }
    }
    return result.ok
      ? json(result, 200, { "Cache-Control": "no-store" })
      : jsonError(
          result.error,
          result.status ?? (result.error === "unauthorized" ? 401 : result.error === "not found" ? 404 : 400),
        );
  }

  if (subPath === "/admin/statements") {
    if (request.method !== "POST") return methodNotAllowed(["POST"]);
    const originErr = checkBrowserWriteOrigin(request, url, false);
    if (originErr) return originErr;
    const token = requirePlausibleAdminToken(request);
    if (!token) return jsonError("unauthorized", 401);
    const ctErr = requireJsonContentType(request, false);
    if (ctErr) return ctErr;
    const parsed = await readJsonBody(request, MAX_BODY_BYTES);
    if (!parsed.ok) return readJsonErrorResponse(parsed.reason);
    const body = parsed.value;
    if (!isRecord(body) || typeof body.text !== "string" || body.text.trim().length === 0 || body.text.length > 2000) {
      return jsonError("text required", 400);
    }

    let result: Awaited<ReturnType<ExtendedConvStub["addSeedStatement"]>>;
    try {
      result = await stub.addSeedStatement(token, body.text, now);
    } finally {
      clearHotMetaCache(conversationId);
    }
    if (result.ok) {
      await invalidateConversationPublicCache(url.origin, conversationId, {
        langs: result.langs,
        sids: typeof result.sid === "number" && result.sid > 0 ? [result.sid] : undefined,
        synthesisRev: result.synthesisRev ?? null,
      });
      clearCachedSynthesisRevs(conversationId);
      if (typeof result.sid === "number" && result.sid > 0) {
        await enqueueTranslationJobs(env, conversationId, [result.sid], url.origin);
      }
    }
    return result.ok
      ? json(result, 200, { "Cache-Control": "no-store" })
      : jsonError(
          result.error,
          result.status ?? (result.error === "unauthorized" ? 401 : result.error === "not found" ? 404 : 400),
        );
  }

  if (subPath === "/admin/settings") {
    if (request.method !== "POST") return methodNotAllowed(["POST"]);
    const originErr = checkBrowserWriteOrigin(request, url, false);
    if (originErr) return originErr;
    const token = requirePlausibleAdminToken(request);
    if (!token) return jsonError("unauthorized", 401);
    const ctErr = requireJsonContentType(request, false);
    if (ctErr) return ctErr;
    const parsed = await readJsonBody(request, MAX_BODY_BYTES);
    if (!parsed.ok) return readJsonErrorResponse(parsed.reason);
    const patch = validateSettingsPatch(parsed.value);
    if (!patch) return jsonError("invalid body", 400);

    let result: Awaited<ReturnType<ExtendedConvStub["updateSettings"]>>;
    try {
      result = await stub.updateSettings(token, patch);
    } finally {
      // M-23: Always clear isolate hot-meta cache on settings/close mutation even if downstream sync warns.
      clearHotMetaCache(conversationId);
      clearDirectoryCache();
    }
    if (result.ok) {
      await invalidateConversationPublicCache(url.origin, conversationId, {
        synthesisRev: result.synthesisRev ?? null,
        purgePages: true,
        purgeDirectory: true,
      });
      if (patch.title !== undefined || patch.description !== undefined) {
        clearCachedSynthesisRevs(conversationId);
      }
    }
    return result.ok
      ? json(result, 200, { "Cache-Control": "no-store" })
      : jsonError(
          result.error,
          result.status ?? (result.error === "unauthorized" ? 401 : result.error === "not found" ? 404 : 400),
        );
  }

  if (subPath === "/admin/translations") {
    if (request.method !== "POST") return methodNotAllowed(["POST"]);
    const originErr = checkBrowserWriteOrigin(request, url, false);
    if (originErr) return originErr;
    const token = requirePlausibleAdminToken(request);
    if (!token) return jsonError("unauthorized", 401);
    const ctErr = requireJsonContentType(request, false);
    if (ctErr) return ctErr;
    // M-10 / M-51: Shrink body cap from 1 MiB to 256 KiB and validate payload bounds pre-RPC.
    const parsed = await readJsonBody(request, MAX_TRANSLATIONS_BODY_BYTES);
    if (!parsed.ok) return readJsonErrorResponse(parsed.reason);
    const body = parsed.value;
    if (!isRecord(body)) return jsonError("invalid body", 400);

    const validated = validateTranslationsPayload(body);
    if (!validated.ok) return jsonError(validated.error, 400);

    const result = await stub.upsertTranslations(token, validated.payload, now);
    if (result.ok) {
      await invalidateConversationPublicCache(url.origin, conversationId, {
        langs: result.langs,
        sids: validated.touchedSids,
        purgePages: true,
      });
    }
    return result.ok
      ? json(result, 200, { "Cache-Control": "no-store" })
      : jsonError(result.error, result.error === "unauthorized" ? 401 : result.error === "not found" ? 404 : 400);
  }

  if (subPath === "/admin/translations/refresh") {
    if (request.method !== "POST") return methodNotAllowed(["POST"]);
    const originErr = checkBrowserWriteOrigin(request, url, false);
    if (originErr) return originErr;
    const token = requirePlausibleAdminToken(request);
    if (!token) return jsonError("unauthorized", 401);
    const ctErr = requireJsonContentType(request, true);
    if (ctErr) return ctErr;

    // C-F4 / M-22 / M-51: Distinguish deliberate empty body from invalid/oversized JSON; reject malformed sids.
    const parsed = await readJsonBody(request, MAX_ADMIN_BULK_BODY_BYTES);
    let body: Record<string, unknown>;
    if (!parsed.ok) {
      if (parsed.reason === "empty") {
        body = {};
      } else {
        return readJsonErrorResponse(parsed.reason);
      }
    } else if (!isRecord(parsed.value)) {
      return jsonError("invalid body", 400);
    } else {
      body = parsed.value;
    }

    let sids: number[] | undefined;
    if (body.sids !== undefined) {
      if (!Array.isArray(body.sids) || body.sids.length === 0 || body.sids.length > MAX_BULK_ACTIONS) {
        return jsonError("sids must be a non-empty array of positive integers", 400);
      }
      const validSids: number[] = [];
      for (const s of body.sids) {
        if (typeof s !== "number" || !Number.isInteger(s) || s <= 0) {
          return jsonError("sids must contain only positive integers", 400);
        }
        validSids.push(s);
      }
      sids = validSids;
    }
    if (body.force !== undefined && typeof body.force !== "boolean") {
      return jsonError("force must be a boolean", 400);
    }
    const force = body.force !== false;
    const result = await stub.listSidsForTranslationRefresh(token, sids, force);
    if (!result.ok) {
      const status =
        result.status ?? (result.error === "unauthorized" ? 401 : result.error === "not found" ? 404 : 400);
      const extraHeaders: Record<string, string> = {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      };
      if (typeof result.retryAfter === "number" && result.retryAfter > 0) {
        extraHeaders["Retry-After"] = String(retryAfterDeltaSeconds(result.retryAfter, now));
      }
      if (status === 429) {
        logEvent("warn", "security.rate_limited", {
          scope: "admin_refresh",
          path: subPath,
          conversationId,
        });
      }
      return json(
        { error: result.error, ...(result.code ? { code: result.code } : {}) },
        status,
        extraHeaders,
      );
    }
    await enqueueTranslationJobs(env, conversationId, result.sids, url.origin, { force });
    return json({ ok: true, queuedSids: result.sids, force }, 200, { "Cache-Control": "no-store" });
  }

  if (subPath === "/admin/synthesis/refresh") {
    if (request.method !== "POST") return methodNotAllowed(["POST"]);
    const originErr = checkBrowserWriteOrigin(request, url, false);
    if (originErr) return originErr;
    const token = requirePlausibleAdminToken(request);
    if (!token) return jsonError("unauthorized", 401);
    const ctErr = requireJsonContentType(request, true);
    if (ctErr) return ctErr;
    if (!isEmptyRequestBody(request)) {
      const parsed = await readJsonBody(request, MAX_BODY_BYTES);
      if (!parsed.ok && parsed.reason !== "empty") {
        return readJsonErrorResponse(parsed.reason);
      }
    }

    const refresh = await stub.forceSynthesisRefresh(token, conversationId, now);
    if (!refresh.ok) {
      const status =
        refresh.status ?? (refresh.error === "unauthorized" ? 401 : refresh.error === "not found" ? 404 : 400);
      const extraHeaders: Record<string, string> = {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      };
      if (typeof refresh.retryAfter === "number" && refresh.retryAfter > 0) {
        extraHeaders["Retry-After"] = String(retryAfterDeltaSeconds(refresh.retryAfter, now));
      }
      if (status === 429) {
        logEvent("warn", "security.rate_limited", {
          scope: "admin_refresh",
          path: subPath,
          conversationId,
        });
      }
      return json(
        { error: refresh.error, ...(refresh.code ? { code: refresh.code } : {}) },
        status,
        extraHeaders,
      );
    }
    const response = await handleSynthesisEnqueue(env, stub, conversationId, now, refresh, ctx);
    await invalidateConversationPublicCache(url.origin, conversationId, {
      synthesisRev: refresh.synthesisRev ?? null,
    });
    clearCachedSynthesisRevs(conversationId);
    return json({ ok: true, ...response }, 200, { "Cache-Control": "no-store" });
  }

  return jsonError("not found", 404);
}

// ---- M-01 / H1 Admission & Voting ----

async function handleAdmit(
  request: Request,
  url: URL,
  env: Env,
  stub: ExtendedConvStub,
  conversationId: string,
  now: number,
): Promise<Response> {
  const originErr = checkBrowserWriteOrigin(request, url, true);
  if (originErr) return originErr;
  const ctErr = requireJsonContentType(request, true);
  if (ctErr) return ctErr;

  const parsed = await readJsonBody(request, MAX_BODY_BYTES);
  let body: Record<string, unknown>;
  if (!parsed.ok) {
    if (parsed.reason === "empty") {
      body = {};
    } else {
      return readJsonErrorResponse(parsed.reason);
    }
  } else if (!isRecord(parsed.value)) {
    return jsonError("invalid body", 400);
  } else {
    body = parsed.value;
  }

  let pid: string;
  if (body.pid === undefined || body.pid === null || body.pid === "") {
    pid = crypto.randomUUID();
  } else {
    const validatedPid = requirePid(body.pid);
    if (!validatedPid) return jsonError("valid pid required", 400);
    pid = validatedPid;
  }

  if (body.turnstileToken !== undefined && body.turnstileToken !== null && typeof body.turnstileToken !== "string") {
    return jsonError("invalid turnstileToken", 400);
  }
  const turnstileToken = typeof body.turnstileToken === "string" ? body.turnstileToken.trim() : "";

  const eEnv = asEdgeEnv(env);
  const turnstileSecret = eEnv.TURNSTILE_SECRET_KEY?.trim() || "";
  const turnstileRequired = turnstileSecret.length > 0;
  const clientIp = request.headers.get("CF-Connecting-IP")?.trim() || null;

  // L03-F2: conversation existence/open checks run before any Turnstile siteverify.
  let ipHash: string | null = null;
  let hotMeta: CachedHotMetaEntry["meta"] = null;
  const supportsHotMeta = typeof stub.getHotMetadata === "function";
  if (supportsHotMeta) {
    hotMeta = await getHotMetadataCached(stub, conversationId, now);
    if (!hotMeta) return jsonError("conversation not found", 404);
    if (typeof hotMeta.status === "string" && hotMeta.status !== "open") {
      return jsonError("conversation closed", 400);
    }
    if (clientIp) {
      ipHash = (await sha256Hex(`${hotMeta.dailySalt}:${canonicalizeClientIp(clientIp)}`)).slice(0, 32);
    }
  } else if (clientIp) {
    const salt = eEnv.ADMISSION_SECRET?.trim() || `admit:${conversationId}`;
    ipHash = await hashClientIpForDay(clientIp, salt, now);
  }

  if (turnstileRequired) {
    if (!turnstileToken || turnstileToken.length > 4096) {
      logEvent("warn", "security.admission_denied", {
        conversationId,
        reason: "turnstile_required",
      });
      const turnstileSiteKey = eEnv.TURNSTILE_SITE_KEY?.trim() || "";
      return json(
        {
          error: "turnstile verification required",
          code: "turnstile_required",
          ...(turnstileSiteKey ? { turnstileSiteKey } : {}),
        },
        403,
        { "Cache-Control": "no-store, no-cache, must-revalidate" },
      );
    }
    // L03-F2: throttle siteverify attempts per IP before the outbound fetch.
    const turnstileLimited = isolateRateLimitResponse(request, {
      keyPrefix: "turnstile",
      limit: DEFAULT_TURNSTILE_RATE_LIMIT_PER_IP,
      windowMs: DEFAULT_TURNSTILE_RATE_WINDOW_MS,
      scope: "turnstile_verify",
      conversationId,
      now,
    });
    if (turnstileLimited) return turnstileLimited;
    const verified = await verifyTurnstileToken(
      turnstileSecret,
      turnstileToken,
      clientIp,
      eEnv.CANONICAL_HOST?.trim().toLowerCase() || "",
    );
    if (!verified) {
      logEvent("warn", "security.admission_denied", {
        conversationId,
        reason: "turnstile_failed",
      });
      return json(
        { error: "turnstile verification failed", code: "turnstile_failed" },
        403,
        { "Cache-Control": "no-store, no-cache, must-revalidate" },
      );
    }
  }

  const maxNewPidsRaw = eEnv.MAX_NEW_PIDS_PER_IP_WINDOW;
  const maxNewPids =
    maxNewPidsRaw !== undefined ? parsePositiveIntEnv(maxNewPidsRaw, 0) : 0;

  if (typeof stub.issueAdmissionToken === "function") {
    const issued = await stub.issueAdmissionToken(pid, ipHash, now, {
      turnstileVerified: turnstileRequired,
      ...(maxNewPids > 0 ? { maxNewPidsPerIpWindow: maxNewPids } : {}),
    });
    if (!issued.ok) {
      if (issued.status === 429) {
        logEvent("warn", "security.rate_limited", { scope: "admit", conversationId });
      } else {
        logEvent("warn", "security.admission_denied", {
          conversationId,
          reason: issued.code ?? "issue_rejected",
          status: issued.status,
        });
      }
      return json(
        { error: issued.error, ...(issued.code ? { code: issued.code } : {}) },
        issued.status,
        { "Cache-Control": "no-store, no-cache, must-revalidate" },
      );
    }
    return json(
      {
        pid: issued.pid,
        admissionToken: issued.admissionToken,
        expiresAt: issued.expiresAt,
        turnstileRequired,
      },
      200,
      { "Cache-Control": "no-store, no-cache, must-revalidate" },
    );
  }

  // Pre-merge fallback when Conversation DO does not yet expose issueAdmissionToken.
  if (!hotMeta) return jsonError("conversation not found", 404);
  if (hotMeta.status !== "open") return jsonError("conversation closed", 400);

  const admitCap =
    maxNewPids > 0
      ? maxNewPids
      : turnstileRequired
        ? FALLBACK_ADMIT_MAX_NEW_PIDS_TURNSTILE
        : FALLBACK_ADMIT_MAX_NEW_PIDS;
  const admittedKey = `${conversationId}:${pid}`;
  const alreadyAdmitted = fallbackAdmittedPids.has(admittedKey);
  if (!alreadyAdmitted) {
    const rl = checkIsolateRateLimit(
      `admit:${conversationId}:${ipHash ?? "anon"}`,
      admitCap,
      FALLBACK_ADMIT_WINDOW_MS,
      now,
    );
    if (!rl.allowed) {
      logEvent("warn", "security.rate_limited", {
        scope: "admit_fallback",
        conversationId,
        retryAfterSec: rl.retryAfterSec,
      });
      return json(
        { error: "too many admissions from this network, please wait", code: "rate_limited" },
        429,
        {
          "Retry-After": String(rl.retryAfterSec),
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      );
    }
    if (fallbackAdmittedPids.size >= FALLBACK_ADMITTED_PIDS_MAX) {
      const oldest = fallbackAdmittedPids.keys().next().value;
      if (oldest !== undefined) fallbackAdmittedPids.delete(oldest);
    }
    fallbackAdmittedPids.set(admittedKey, now);
  }

  const expSec = Math.floor(now / 1000) + ADMISSION_TTL_SEC;
  const secret =
    hotMeta.admissionSecret || fallbackAdmissionSecret(conversationId, hotMeta.dailySalt);
  const admissionToken = await signAdmissionToken(
    conversationId,
    pid,
    expSec,
    secret,
    eEnv.ADMISSION_SECRET?.trim() || "",
  );
  return json(
    {
      pid,
      admissionToken,
      expiresAt: expSec * 1000,
      turnstileRequired,
    },
    200,
    { "Cache-Control": "no-store, no-cache, must-revalidate" },
  );
}

async function handleVote(
  request: Request,
  url: URL,
  env: Env,
  stub: ExtendedConvStub,
  conversationId: string,
  now: number,
): Promise<Response> {
  const originErr = checkBrowserWriteOrigin(request, url, true);
  if (originErr) return originErr;
  const ctErr = requireJsonContentType(request, false);
  if (ctErr) return ctErr;

  // M-01 defense-in-depth: isolate-level per-IP sliding-window vote burst rate limit.
  const eEnv = asEdgeEnv(env);
  const clientIp = request.headers.get("CF-Connecting-IP")?.trim() || "anon";
  const burstLimit = parsePositiveIntEnv(
    eEnv.VOTE_BURST_LIMIT_PER_IP,
    DEFAULT_VOTE_BURST_LIMIT_PER_IP,
  );
  const burstWindowMs = parsePositiveIntEnv(
    eEnv.VOTE_BURST_WINDOW_MS,
    DEFAULT_VOTE_BURST_WINDOW_MS,
  );
  const voteRl = checkIsolateRateLimit(`vote:${canonicalizeClientIp(clientIp)}`, burstLimit, burstWindowMs, now);
  if (!voteRl.allowed) {
    logEvent("warn", "security.rate_limited", {
      scope: "vote_burst",
      conversationId,
      retryAfterSec: voteRl.retryAfterSec,
    });
    return json(
      { error: "too many votes from this network, please slow down", code: "rate_limited" },
      429,
      {
        "Retry-After": String(voteRl.retryAfterSec),
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    );
  }

  const parsed = await readJsonBody(request, MAX_BODY_BYTES);
  if (!parsed.ok) return readJsonErrorResponse(parsed.reason);
  const body = parsed.value;
  if (!isRecord(body)) return jsonError("invalid body", 400);

  const pid = requirePid(body.pid);
  if (!pid) return jsonError("valid pid required", 400);
  if (typeof body.sid !== "number" || !Number.isInteger(body.sid) || body.sid <= 0) {
    return jsonError("valid sid required", 400);
  }
  const sid = body.sid;
  if (body.value !== 1 && body.value !== -1 && body.value !== 0) {
    return jsonError("value must be 1 (agree), -1 (disagree) or 0 (pass)", 400);
  }
  const value = body.value as VoteValue;
  const skipNext = body.skipNext === true;

  // M-01 / H1: Require a valid conversation-scoped HMAC-SHA256 admission token bound to (convId, pid, exp).
  const admission = await verifyRequestAdmission(
    request,
    typeof body.admissionToken === "string" ? body.admissionToken : undefined,
    conversationId,
    pid,
    now,
    stub,
    env,
  );
  if (!admission.ok) {
    if (admission.reason === "conversation_not_found") return jsonError("conversation not found", 404);
    logEvent("warn", "security.admission_denied", {
      conversationId,
      reason: admission.reason,
    });
    return admissionRequiredError();
  }

  const supportsHotMeta = typeof stub.getHotMetadata === "function";
  let hotMeta: CachedHotMetaEntry["meta"] = admission.hotMeta;

  const shardNs = env.VOTE_SHARD;
  if (shardNs && supportsHotMeta) {
    if (!hotMeta) return jsonError("conversation not found", 404);
    if (hotMeta.status !== "open" || !hotMeta.approvedSids.has(sid)) {
      hotMeta = await getHotMetadataCached(stub, conversationId, now, true);
      if (!hotMeta) return jsonError("conversation not found", 404);
    }
    if (hotMeta.status !== "open") return jsonError("conversation closed", 400);
    if (!hotMeta.approvedSids.has(sid)) return jsonError("statement not available", 400);

    const shardCount = hotMeta.shardCount || resolveVoteShardCount(env.VOTE_SHARD_COUNT);
    const shardId = shardIndexForPid(pid, shardCount);
    const shardStub = shardNs.getByName(voteShardName(conversationId, shardId)) as ExtendedShardStub;
    const castOnShard = (closeGen?: number) =>
      shardStub.castVote({
        conversationId,
        shardId,
        pid,
        sid,
        value,
        now,
        skipNext,
        ...(closeGen !== undefined ? { expectedCloseGeneration: closeGen } : {}),
      });

    let shardRes = await castOnShard(hotMeta.closeGeneration);

    // M-23: A host rejecting one statement bumps closeGeneration without closing the poll.
    // On stale_close_generation (409), refresh hotMeta once, recheck status & sid approval,
    // and retry once with the fresh closeGeneration so votes on other approved statements succeed.
    if (!shardRes.ok && (shardRes.code === "stale_close_generation" || shardRes.status === 409)) {
      hotMeta = await getHotMetadataCached(stub, conversationId, now, true);
      if (!hotMeta) return jsonError("conversation not found", 404);
      if (hotMeta.status !== "open") return jsonError("conversation closed", 400);
      if (!hotMeta.approvedSids.has(sid)) return jsonError("statement not available", 400);
      shardRes = await castOnShard(hotMeta.closeGeneration);
    }

    if (!shardRes.ok) {
      if (
        shardRes.code === "conversation_closed" ||
        shardRes.code === "stale_close_generation" ||
        shardRes.status === 400 ||
        shardRes.status === 409
      ) {
        clearHotMetaCache(conversationId);
      }
      return json(
        { error: shardRes.error, ...(shardRes.code ? { code: shardRes.code } : {}) },
        shardRes.status ?? 400,
        { "Cache-Control": "no-store, no-cache, must-revalidate" },
      );
    }

    if (skipNext) {
      return json({ ok: true, sharded: true }, 200, { "Cache-Control": "no-store" });
    }

    const nextRes = await stub.pickNextWithVotedSids(pid, shardRes.votedSids ?? []);
    if (!nextRes) return jsonError("conversation not found", 404);
    return json(nextRes, 200, { "Cache-Control": "no-store" });
  }

  const result = await stub.castVote(pid, sid, value, now);
  if (!result.ok) {
    return jsonError(result.error, result.error === "not found" ? 404 : 400);
  }
  return json(result, 200, { "Cache-Control": "no-store" });
}

// ---- M-02 / H2 + M-34 + M-58 Statement Submission ----

async function handleSubmitStatement(
  request: Request,
  url: URL,
  env: Env,
  stub: ExtendedConvStub,
  conversationId: string,
  now: number,
): Promise<Response> {
  const originErr = checkBrowserWriteOrigin(request, url, true);
  if (originErr) return originErr;
  const ctErr = requireJsonContentType(request, false);
  if (ctErr) return ctErr;

  const parsed = await readJsonBody(request, MAX_BODY_BYTES);
  if (!parsed.ok) return readJsonErrorResponse(parsed.reason);
  const body = parsed.value;
  if (!isRecord(body)) return jsonError("invalid body", 400);

  const pid = requirePid(body.pid);
  if (!pid) return jsonError("valid pid required", 400);
  if (typeof body.text !== "string") return jsonError("text required", 400);

  // C1: Require a valid conversation-scoped admission token, exactly as handleVote does,
  // before any slot claim (precheck) or AI moderation spend.
  const admission = await verifyRequestAdmission(
    request,
    typeof body.admissionToken === "string" ? body.admissionToken : undefined,
    conversationId,
    pid,
    now,
    stub,
    env,
  );
  if (!admission.ok) {
    if (admission.reason === "conversation_not_found") return jsonError("conversation not found", 404);
    logEvent("warn", "security.admission_denied", {
      conversationId,
      reason: admission.reason,
    });
    return admissionRequiredError();
  }

  const hotMeta = admission.hotMeta;

  let ipHash: string | null = null;
  const clientIp = request.headers.get("CF-Connecting-IP");
  if (clientIp && hotMeta) {
    ipHash = (await sha256Hex(`${hotMeta.dailySalt}:${canonicalizeClientIp(clientIp)}`)).slice(0, 32);
  }

  const langHint = typeof body.lang === "string" ? body.lang : null;
  let aiDecision: ModerationDecisionResult | undefined;
  let submitOptions: ExtendedSubmitOptions | undefined;

  const supportsPrecheck = typeof stub.precheckStatementSubmission === "function";
  if (supportsPrecheck) {
    const precheck = await stub.precheckStatementSubmission!(pid, body.text, now, ipHash);
    if (!precheck.ok) {
      const status = precheck.status ?? (precheck.error === "not found" ? 404 : 400);
      if (status === 429) {
        logEvent("warn", "security.rate_limited", {
          scope: "submit_statement",
          conversationId,
        });
      }
      return json(
        { error: precheck.error, ...(precheck.code ? { code: precheck.code } : {}) },
        status,
        { "Cache-Control": "no-store, no-cache, must-revalidate" },
      );
    }
    if (precheck.slotClaimed !== undefined || precheck.settingsRevision !== undefined) {
      submitOptions = {
        ...(precheck.slotClaimed !== undefined ? { slotClaimed: precheck.slotClaimed } : {}),
        ...(precheck.settingsRevision !== undefined
          ? { expectedSettingsRev: precheck.settingsRevision }
          : {}),
      };
    }
    if (precheck.aiModeration !== "off") {
      if (!env.AI) {
        // M-34: NEVER fall back to autoApprove when AI binding is absent and aiModeration is enabled.
        aiDecision = pendingModerationFallback("moderation_unavailable", "missing_ai_binding");
      } else if (!env.NEURON_COORDINATOR) {
        // M-02 / H2: Fail closed to pending when NeuronCoordinator is unavailable so moderation is never unmetered.
        aiDecision = pendingModerationFallback(
          "moderation_budget_exhausted",
          "missing_neuron_coordinator",
        );
      } else {
        const budget = createModerationBudget(env, conversationId);
        aiDecision = await (moderateStatementWithSystemOne as ModerateWithBudgetFn)(
          env.AI,
          precheck.aiModeration,
          {
            text: sanitizeStatementInput(body.text),
            topic: precheck.topic,
            description: precheck.description,
            existingApprovedTexts: precheck.approvedTexts,
          },
          env.AI_GATEWAY_ID,
          budget,
        );
      }
    }
  }

  const result = submitOptions
    ? await stub.submitStatement(pid, body.text, now, ipHash, langHint, aiDecision, submitOptions)
    : await stub.submitStatement(pid, body.text, now, ipHash, langHint, aiDecision);

  if (!result.ok) {
    const status = result.status ?? (result.error === "not found" ? 404 : 400);
    if (status === 429) {
      logEvent("warn", "security.rate_limited", {
        scope: "submit_statement",
        conversationId,
      });
    }
    return json(
      { error: result.error, ...(result.code ? { code: result.code } : {}) },
      status,
      { "Cache-Control": "no-store, no-cache, must-revalidate" },
    );
  }
  if (result.status === "approved") {
    clearHotMetaCache(conversationId);
    await invalidateConversationPublicCache(url.origin, conversationId, {
      sids: [result.sid],
      originalLang: result.originalLang ?? null,
    });
    clearCachedSynthesisRevs(conversationId);
    await enqueueTranslationJobs(env, conversationId, [result.sid], url.origin);
  }
  return json(result, 200, { "Cache-Control": "no-store" });
}

function pendingModerationFallback(code: string, reason: string): ModerationDecisionResult {
  return {
    decision: "pending",
    code,
    error: "",
    httpStatus: 200,
    detectedLang: null,
    clairicFlagged: false,
    scores: {
      safeCivil: null,
      noPiiOrPromo: null,
      onTopic: null,
      clearClaim: null,
      semanticDup: null,
      langConfidence: null,
    },
    moderationNote: JSON.stringify({ code, reason }),
  };
}

function createModerationBudget(
  env: Env,
  conversationId: string,
): { reserve: (neurons: number) => Promise<boolean> } {
  return {
    async reserve(neurons: number): Promise<boolean> {
      if (!env.NEURON_COORDINATOR) return false;
      if (!Number.isFinite(neurons) || neurons < 0) return false;
      try {
        const eEnv = asEdgeEnv(env);
        const globalCeiling = resolveDailyNeuronCeiling(env.DAILY_NEURON_CEILING);
        const perPollCeiling = resolvePerPollDailyCeiling(
          eEnv.PER_POLL_DAILY_NEURON_CEILING,
          globalCeiling,
        );
        const coord = env.NEURON_COORDINATOR.getByName(
          NEURON_COORDINATOR_INSTANCE,
        ) as ExtendedNeuronCoordinatorStub;
        return await coord.reserve(neurons, `conv:${conversationId}`, perPollCeiling);
      } catch {
        return false;
      }
    },
  };
}

function resolvePerPollDailyCeiling(raw: string | undefined, globalCeiling: number): number {
  const key = "resolvePerPollDailyNeuronCeiling";
  const exported = (aiBudget as Record<string, unknown>)[key];
  if (typeof exported === "function") {
    return (exported as (raw?: string, globalCeiling?: number) => number)(raw, globalCeiling);
  }
  const fallback = Math.max(1, Math.floor(globalCeiling * 0.2));
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const trimmed = raw.trim();
  if (!/^[1-9]\d{0,9}$/.test(trimmed)) return fallback;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, globalCeiling);
}

// ---- streaming export ----

function streamVotesCsvResponse(
  env: Env,
  stub: ExtendedConvStub,
  conversationId: string,
  prep: ExtendedVotesExportPrep,
): Response {
  const encoder = new TextEncoder();
  const approvedSids =
    prep.isAdmin !== true && Array.isArray(prep.approvedSids) ? prep.approvedSids : undefined;
  const approvedFilter = approvedSids ? new Set(approvedSids) : null;
  const hasExportOpts =
    prep.exportPolicyGen !== undefined ||
    prep.isAdmin !== undefined ||
    prep.openDataEnabledAt !== undefined ||
    prep.coarsenTimestamps !== undefined ||
    approvedSids !== undefined;
  const dumpOpts: DumpVotesOptions | undefined = hasExportOpts
    ? {
        ...(prep.exportPolicyGen !== undefined ? { expectedExportPolicyGen: prep.exportPolicyGen } : {}),
        ...(prep.isAdmin !== undefined ? { isAdmin: prep.isAdmin } : {}),
        ...(prep.openDataEnabledAt !== undefined ? { minUpdatedAt: prep.openDataEnabledAt } : {}),
        ...(prep.coarsenTimestamps !== undefined ? { coarsenTimestamps: prep.coarsenTimestamps } : {}),
        ...(approvedSids !== undefined ? { approvedSids } : {}),
      }
    : undefined;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        controller.enqueue(encoder.encode(POLIS_VOTES_HEADER + "\n"));
        const pidSeq = new Map<string, number>();
        let nextSeq = 1;
        const labelFor = (pid: string): string => {
          let seq = pidSeq.get(pid);
          if (seq === undefined) {
            seq = nextSeq++;
            pidSeq.set(pid, seq);
          }
          return `p${seq}`;
        };

        const checkPolicyStillValid = async (): Promise<boolean> => {
          if (prep.isAdmin === true || typeof prep.exportPolicyGen !== "number") return true;
          if (typeof stub.checkExportPolicyGen !== "function") return true;
          return await stub.checkExportPolicyGen(prep.exportPolicyGen);
        };

        if (prep.hasLocalVotes) {
          let cursor = 0;
          for (;;) {
            if (!(await checkPolicyStillValid())) {
              controller.error(new Error("export policy revoked"));
              return;
            }
            const batch = dumpOpts
              ? await stub.dumpLocalVotesBatch(cursor, EXPORT_STREAM_PAGE_SIZE, dumpOpts)
              : await stub.dumpLocalVotesBatch(cursor, EXPORT_STREAM_PAGE_SIZE);
            if (batch.revoked) {
              controller.error(new Error("export policy revoked"));
              return;
            }
            const visibleLocalVotes = approvedFilter ? batch.votes.filter((v) => approvedFilter.has(v.sid)) : batch.votes;
            if (visibleLocalVotes.length > 0) {
              controller.enqueue(
                encoder.encode(
                  formatVotesCsvRows(
                    visibleLocalVotes.map((v) => ({
                      participantLabel: labelFor(v.pid),
                      sid: v.sid,
                      value: v.value,
                      updatedAt: v.updatedAt,
                    })),
                  ),
                ),
              );
            }
            if (batch.nextCursor === null) break;
            cursor = batch.nextCursor;
          }
        }

        const shardNs = env.VOTE_SHARD;
        if (shardNs) {
          for (const shardId of prep.activeShardIds) {
            const shardStub = shardNs.getByName(
              voteShardName(conversationId, shardId),
            ) as ExtendedShardStub;
            let cursor = 0;
            const shardBase = nextSeq - 1;
            let maxShardSeq = 0;
            for (;;) {
              if (!(await checkPolicyStillValid())) {
                controller.error(new Error("export policy revoked"));
                return;
              }
              const batch = dumpOpts
                ? await shardStub.dumpVotesBatch(cursor, EXPORT_STREAM_PAGE_SIZE, dumpOpts)
                : await shardStub.dumpVotesBatch(cursor, EXPORT_STREAM_PAGE_SIZE);
              if (batch.revoked) {
                controller.error(new Error("export policy revoked"));
                return;
              }
              const visibleShardVotes = approvedFilter ? batch.votes.filter((v) => approvedFilter.has(v.sid)) : batch.votes;
              if (visibleShardVotes.length > 0) {
                controller.enqueue(
                  encoder.encode(
                    formatVotesCsvRows(
                      visibleShardVotes.map((v) => {
                        if (!prep.hasLocalVotes && v.participantSeq > 0) {
                          if (v.participantSeq > maxShardSeq) maxShardSeq = v.participantSeq;
                          return {
                            participantLabel: `p${shardBase + v.participantSeq}`,
                            sid: v.sid,
                            value: v.value,
                            updatedAt: v.updatedAt,
                          };
                        }
                        return {
                          participantLabel: labelFor(v.pid),
                          sid: v.sid,
                          value: v.value,
                          updatedAt: v.updatedAt,
                        };
                      }),
                    ),
                  ),
                );
              }
              if (batch.nextCursor === null) break;
              cursor = batch.nextCursor;
            }
            if (!prep.hasLocalVotes && maxShardSeq > 0) {
              nextSeq = shardBase + maxShardSeq + 1;
            }
          }
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="votes.csv"',
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

async function handleSynthesisEnqueue(
  env: Env,
  stub: ExtendedConvStub,
  conversationId: string,
  now: number,
  checkResult: Awaited<ReturnType<Conversation["checkOrStartSynthesis"]>>,
  ctx?: ExecutionContext,
) {
  if (!checkResult.needsEnqueue) return checkResult.response;
  const runEnqueue = async () => {
    if (!env.SENSEMAKING_QUEUE) {
      logEvent("error", "queue.missing_binding", {
        conversationId,
        binding: "SENSEMAKING_QUEUE",
      });
      await stub.markSensemakingEnqueueFailed(
        checkResult.needsEnqueue!.jobId,
        now,
        "AI synthesis is temporarily unavailable.",
      );
      const fallback = await stub.checkOrStartSynthesis(conversationId, now);
      return fallback.response;
    }
    try {
      await env.SENSEMAKING_QUEUE.send(checkResult.needsEnqueue!);
      return checkResult.response;
    } catch (enqueueError) {
      logEvent("error", "queue.enqueue_error", {
        conversationId,
        kind: "sensemaking",
        error: enqueueError,
      });
      await stub.markSensemakingEnqueueFailed(
        checkResult.needsEnqueue!.jobId,
        now,
        "AI synthesis is temporarily unavailable.",
      );
      const fallback = await stub.checkOrStartSynthesis(conversationId, now);
      return fallback.response;
    }
  };
  const enqueuePromise = runEnqueue();
  ctx?.waitUntil(enqueuePromise.catch(() => {}));
  return await enqueuePromise;
}

async function exportUnauthorizedOrNotFound(stub: ExtendedConvStub): Promise<Response> {
  if (typeof (stub as { publicInfo?: unknown }).publicInfo === "function") {
    const info = await stub.publicInfo();
    if (!info) return jsonError("conversation not found", 404);
  }
  return jsonError("unauthorized (data export is not public for this conversation)", 403);
}

// ---- admission HMAC & Turnstile helpers ----

function fallbackAdmissionSecret(conversationId: string, dailySalt: string): string {
  return `fallback:${conversationId}:${dailySalt}`;
}

function admissionHmacKeyMaterial(secret: string, envSecret: string): string {
  return envSecret ? `${secret}:${envSecret}` : secret;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(str: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(str)) return null;
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function signAdmissionToken(
  convId: string,
  pid: string,
  expSec: number,
  secret: string,
  envSecret: string,
): Promise<string> {
  const payload = `v1.${convId}.${pid}.${expSec}`;
  const key = await crypto.subtle.importKey(
    "raw",
    utf8Encoder.encode(admissionHmacKeyMaterial(secret, envSecret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8Encoder.encode(payload)));
  return `${payload}.${base64UrlEncode(sig)}`;
}

function parseAdmissionTokenParts(
  token: string,
  expectedConvId: string,
  expectedPid: string,
  now: number,
): { payload: string; sigBytes: Uint8Array } | null {
  const parts = token.split(".");
  if (parts.length !== 5) return null;
  const [version, convId, pid, expStr, sigStr] = parts;
  if (version !== "v1" || convId !== expectedConvId || pid !== expectedPid) return null;
  if (!expStr || !/^[1-9]\d{0,11}$/.test(expStr)) return null;
  const expSec = Number(expStr);
  if (!Number.isSafeInteger(expSec) || expSec * 1000 <= now) return null;
  if (!sigStr) return null;
  const sigBytes = base64UrlDecode(sigStr);
  if (!sigBytes || sigBytes.byteLength !== 32) return null;
  return { payload: `v1.${convId}.${pid}.${expStr}`, sigBytes };
}

async function verifyAdmissionTokenLocal(
  token: string,
  expectedConvId: string,
  expectedPid: string,
  secret: string,
  envSecret: string,
  now: number,
): Promise<boolean> {
  const parsed = parseAdmissionTokenParts(token, expectedConvId, expectedPid, now);
  if (!parsed) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    utf8Encoder.encode(admissionHmacKeyMaterial(secret, envSecret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return await crypto.subtle.verify("HMAC", key, parsed.sigBytes, utf8Encoder.encode(parsed.payload));
}

async function verifyVoteAdmission(
  token: string,
  conversationId: string,
  pid: string,
  now: number,
  hotMeta: CachedHotMetaEntry["meta"],
  stub: ExtendedConvStub,
  envSecret: string,
): Promise<boolean> {
  if (hotMeta?.admissionSecret) {
    return await verifyAdmissionTokenLocal(
      token,
      conversationId,
      pid,
      hotMeta.admissionSecret,
      envSecret,
      now,
    );
  }
  if (typeof stub.verifyAdmissionToken === "function") {
    return await stub.verifyAdmissionToken(token, conversationId, pid, now);
  }
  if (hotMeta) {
    const fallbackSecret = fallbackAdmissionSecret(conversationId, hotMeta.dailySalt);
    return await verifyAdmissionTokenLocal(token, conversationId, pid, fallbackSecret, envSecret, now);
  }
  return false;
}

type AdmissionVerification =
  | { ok: true; admissionToken: string; hotMeta: CachedHotMetaEntry["meta"] }
  | { ok: false; reason: "missing_or_malformed_token" | "invalid_signature" | "conversation_not_found" };

async function verifyRequestAdmission(
  request: Request,
  bodyToken: string | undefined,
  conversationId: string,
  pid: string,
  now: number,
  stub: ExtendedConvStub,
  env: Env,
): Promise<AdmissionVerification> {
  const headerToken = request.headers.get("X-Polis-Admission")?.trim() || "";
  const admissionToken = headerToken || bodyToken?.trim() || "";
  if (!admissionToken || !parseAdmissionTokenParts(admissionToken, conversationId, pid, now)) {
    return { ok: false, reason: "missing_or_malformed_token" };
  }

  const supportsHotMeta = typeof stub.getHotMetadata === "function";
  let hotMeta: CachedHotMetaEntry["meta"] = null;
  if (supportsHotMeta) {
    hotMeta = await getHotMetadataCached(stub, conversationId, now);
    if (!hotMeta) return { ok: false, reason: "conversation_not_found" };
  }

  const admissionValid = await verifyVoteAdmission(
    admissionToken,
    conversationId,
    pid,
    now,
    hotMeta,
    stub,
    asEdgeEnv(env).ADMISSION_SECRET?.trim() || "",
  );
  if (!admissionValid) return { ok: false, reason: "invalid_signature" };
  return { ok: true, admissionToken, hotMeta };
}

async function verifyTurnstileToken(
  secret: string,
  responseToken: string,
  remoteIp: string | null,
  expectedHostname?: string,
): Promise<boolean> {
  try {
    const form = new URLSearchParams();
    form.set("secret", secret);
    form.set("response", responseToken);
    if (remoteIp) form.set("remoteip", remoteIp);
    const resp = await fetch(TURNSTILE_SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(5_000),
    });
    if (!resp.ok) return false;
    const data: unknown = await resp.json();
    if (!isRecord(data) || data.success !== true) return false;
    // X01-F3: when a canonical host is configured and siteverify reports the hostname
    // the token was solved on, it must match; a missing hostname keeps prior behavior.
    const expected = expectedHostname?.trim().toLowerCase().split(":")[0];
    if (expected && typeof data.hostname === "string" && data.hostname.toLowerCase() !== expected) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function admissionRequiredError(): Response {
  return json(
    { error: "admission required", code: "admission_required" },
    403,
    { "Cache-Control": "no-store, no-cache, must-revalidate" },
  );
}

// ---- helpers ----

function pickNextStatementLocally(
  statements: CachedApprovedStatement[],
  votedSet: Set<number>,
): { statement: { sid: number; text: string } | null; progress: { voted: number; total: number } } {
  let votedApproved = 0;
  const unvoted: CachedApprovedStatement[] = [];
  for (const s of statements) {
    if (votedSet.has(s.sid)) {
      votedApproved++;
    } else {
      unvoted.push(s);
    }
  }
  const progress = { voted: votedApproved, total: statements.length };
  if (unvoted.length === 0) return { statement: null, progress };
  const weights = unvoted.map((s) => 1 / (1 + Math.max(0, s.voteCount)));
  const total = weights.reduce((a, b) => a + b, 0);
  let t = Math.random() * total;
  let picked = unvoted[0]!;
  for (let i = 0; i < unvoted.length; i++) {
    t -= weights[i]!;
    if (t <= 0) {
      picked = unvoted[i]!;
      break;
    }
  }
  return {
    statement: { sid: picked.sid, text: picked.text },
    progress,
  };
}

function parseSafeQueueOrigin(raw: unknown, canonicalHostname: string): string | null {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 256) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.origin !== raw && parsed.origin + "/" !== raw) return null;
    if (canonicalHostname && parsed.hostname.toLowerCase() !== canonicalHostname) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function parseStrictPositiveInt(raw: string | null | undefined): number | null {
  if (typeof raw !== "string" || !STRICT_POS_INT_PATTERN.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function retryAfterDeltaSeconds(retryAfter: number, now: number): number {
  return retryAfter > 1_000_000_000_000
    ? Math.max(1, Math.ceil((retryAfter - now) / 1000))
    : Math.max(1, Math.ceil(retryAfter));
}

function parsePositiveIntEnv(raw: string | undefined, fallback: number): number {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const trimmed = raw.trim();
  if (!/^[1-9]\d{0,9}$/.test(trimmed)) return fallback;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function requirePid(value: unknown): string | null {
  return typeof value === "string" && PID_PATTERN.test(value) ? value : null;
}

/** M-21: Accept Authorization: Bearer <token> ONLY (no ?token= query parameter fallback). */
function bearerToken(request: Request): string | null {
  const header = request.headers.get("Authorization");
  if (!header || !header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token || null;
}

/** M-51: Pre-parse admin token format check before reading body or hitting DO RPC. */
function requirePlausibleAdminToken(request: Request): string | null {
  const token = bearerToken(request);
  if (!token || !ADMIN_TOKEN_PATTERN.test(token)) return null;
  return token;
}

function checkBrowserWriteOrigin(request: Request, url: URL, allowDelib: boolean): Response | null {
  const origin = request.headers.get("Origin")?.trim() || "";
  const secFetchSite = (request.headers.get("Sec-Fetch-Site") || "").trim().toLowerCase();

  if (origin) {
    if (origin === url.origin) return null;
    if (allowDelib && origin === DELIB_ORIGIN) return null;
    logEvent("warn", "security.csrf_rejected", {
      path: url.pathname,
      reason: "origin_mismatch",
      allowDelib,
    });
    return jsonError("cross-site request blocked", 403);
  }

  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    logEvent("warn", "security.csrf_rejected", {
      path: url.pathname,
      reason: "sec_fetch_site",
      secFetchSite,
      allowDelib,
    });
    return jsonError("cross-site request blocked", 403);
  }
  return null;
}

function isEmptyRequestBody(request: Request): boolean {
  return request.body === null || request.headers.get("Content-Length") === "0";
}

function requireJsonContentType(request: Request, allowEmptyBody = false): Response | null {
  const raw = request.headers.get("Content-Type");
  if (!raw) {
    if (allowEmptyBody && isEmptyRequestBody(request)) return null;
    return jsonError("Content-Type must be application/json", 415);
  }
  const mediaType = raw.split(";")[0]!.trim().toLowerCase();
  if (mediaType !== "application/json") {
    return jsonError("Content-Type must be application/json", 415);
  }
  return null;
}

function safePathname(rawUrl: string): string {
  try {
    return new URL(rawUrl).pathname;
  } catch {
    return "/";
  }
}

/**
 * M-22: Streaming byte-capped body reader.
 * Aborts immediately once `totalBytes > maxBytes` without ever buffering unbounded chunked bodies.
 */
async function readBodyWithLimit(request: Request, maxBytes: number): Promise<ReadBodyResult> {
  const contentLen = request.headers.get("Content-Length");
  if (contentLen !== null) {
    const parsedLen = Number(contentLen);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      logEvent("warn", "security.body_too_large", {
        path: safePathname(request.url),
        maxBytes,
        via: "content_length",
      });
      await request.body?.cancel().catch(() => {});
      return { ok: false, reason: "too_large" };
    }
  }
  if (!request.body) {
    return { ok: false, reason: "empty" };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        logEvent("warn", "security.body_too_large", {
          path: safePathname(request.url),
          maxBytes,
          via: "stream",
        });
        await reader.cancel().catch(() => {});
        return { ok: false, reason: "too_large" };
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore if already released/cancelled
    }
  }

  if (totalBytes === 0) {
    return { ok: false, reason: "empty" };
  }

  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: out };
}

async function readJsonBody(request: Request, maxBytes = MAX_BODY_BYTES): Promise<ReadJsonResult> {
  const res = await readBodyWithLimit(request, maxBytes);
  if (!res.ok) return res;
  const text = utf8Decoder.decode(res.bytes);
  if (!text.trim()) return { ok: false, reason: "empty" };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
}

function readJsonErrorResponse(reason: "empty" | "too_large" | "invalid_json"): Response {
  if (reason === "too_large") return jsonError("request body too large", 413);
  if (reason === "invalid_json") return jsonError("invalid json", 400);
  return jsonError("invalid body", 400);
}

function validateSettingsPatch(raw: unknown): Partial<ConversationSettings> | null {
  if (!isRecord(raw)) return null;
  const patch: Partial<ConversationSettings> = {};
  let hasKnownKey = false;
  for (const [key, val] of Object.entries(raw)) {
    if (!ALLOWED_SETTINGS_KEYS.has(key)) continue;
    hasKnownKey = true;
    if (key === "title") {
      if (typeof val !== "string" || val.length > 500) return null;
      patch.title = val;
    } else if (key === "description") {
      if (typeof val !== "string" || val.length > 4000) return null;
      patch.description = val;
    } else if (key === "autoApprove") {
      if (typeof val !== "boolean") return null;
      patch.autoApprove = val;
    } else if (key === "allowSubmissions") {
      if (typeof val !== "boolean") return null;
      patch.allowSubmissions = val;
    } else if (key === "openData") {
      if (typeof val !== "boolean") return null;
      patch.openData = val;
    } else if (key === "status") {
      if (val !== "open" && val !== "closed") return null;
      patch.status = val;
    } else if (key === "aiModeration") {
      if (val !== "off" && val !== "assist" && val !== "auto") return null;
      patch.aiModeration = val;
    } else if (key === "altUrl") {
      if (typeof val !== "string" || val.length > 500) return null;
      patch.altUrl = val;
    }
  }
  return hasKnownKey ? patch : null;
}

function validateTranslationsPayload(body: Record<string, unknown>):
  | {
      ok: true;
      payload: {
        titleTranslations?: Record<string, string>;
        descriptionTranslations?: Record<string, string>;
        statementTranslations?:
          | Record<string, Record<string, string>>
          | Array<{ sid: number; lang: string; text: string }>;
        seedTranslations?: Record<string, string[]>;
      };
      touchedSids: number[];
    }
  | { ok: false; error: string } {
  let itemCount = 0;
  const touchedSids = new Set<number>();

  let titleTranslations: Record<string, string> | undefined;
  if (body.titleTranslations !== undefined) {
    if (!isRecord(body.titleTranslations)) return { ok: false, error: "invalid titleTranslations" };
    const entries = Object.entries(body.titleTranslations);
    if (entries.length > 60) return { ok: false, error: "too many titleTranslations" };
    titleTranslations = {};
    for (const [k, v] of entries) {
      if (typeof v !== "string") return { ok: false, error: "invalid titleTranslations value" };
      titleTranslations[k] = v;
      itemCount++;
    }
  }

  let descriptionTranslations: Record<string, string> | undefined;
  if (body.descriptionTranslations !== undefined) {
    if (!isRecord(body.descriptionTranslations)) {
      return { ok: false, error: "invalid descriptionTranslations" };
    }
    const entries = Object.entries(body.descriptionTranslations);
    if (entries.length > 60) return { ok: false, error: "too many descriptionTranslations" };
    descriptionTranslations = {};
    for (const [k, v] of entries) {
      if (typeof v !== "string") return { ok: false, error: "invalid descriptionTranslations value" };
      descriptionTranslations[k] = v;
      itemCount++;
    }
  }

  let statementTranslations:
    | Record<string, Record<string, string>>
    | Array<{ sid: number; lang: string; text: string }>
    | undefined;
  if (body.statementTranslations !== undefined) {
    if (Array.isArray(body.statementTranslations)) {
      if (body.statementTranslations.length > MAX_TRANSLATION_ITEMS) {
        return { ok: false, error: `too many translation items (max ${MAX_TRANSLATION_ITEMS})` };
      }
      const list: Array<{ sid: number; lang: string; text: string }> = [];
      for (const item of body.statementTranslations) {
        if (
          !isRecord(item) ||
          typeof item.sid !== "number" ||
          !Number.isInteger(item.sid) ||
          item.sid <= 0 ||
          typeof item.lang !== "string" ||
          typeof item.text !== "string"
        ) {
          return { ok: false, error: "invalid statementTranslations item" };
        }
        list.push({ sid: item.sid, lang: item.lang, text: item.text });
        touchedSids.add(item.sid);
        itemCount++;
      }
      statementTranslations = list;
    } else if (isRecord(body.statementTranslations)) {
      const map: Record<string, Record<string, string>> = {};
      for (const [langKey, sidMap] of Object.entries(body.statementTranslations)) {
        if (!isRecord(sidMap)) return { ok: false, error: "invalid statementTranslations map" };
        const cleanSidMap: Record<string, string> = {};
        for (const [sidKey, txt] of Object.entries(sidMap)) {
          const sid = parseStrictPositiveInt(sidKey);
          if (sid === null || typeof txt !== "string") {
            return { ok: false, error: "invalid statementTranslations entry" };
          }
          cleanSidMap[String(sid)] = txt;
          touchedSids.add(sid);
          itemCount++;
          if (itemCount > MAX_TRANSLATION_ITEMS) {
            return { ok: false, error: `too many translation items (max ${MAX_TRANSLATION_ITEMS})` };
          }
        }
        map[langKey] = cleanSidMap;
      }
      statementTranslations = map;
    } else {
      return { ok: false, error: "invalid statementTranslations" };
    }
  }

  let seedTranslations: Record<string, string[]> | undefined;
  if (body.seedTranslations !== undefined) {
    if (!isRecord(body.seedTranslations)) return { ok: false, error: "invalid seedTranslations" };
    const entries = Object.entries(body.seedTranslations);
    if (entries.length > 60) return { ok: false, error: "too many seedTranslations locales" };
    seedTranslations = {};
    for (const [langKey, arr] of entries) {
      if (!Array.isArray(arr) || arr.length > 50) {
        return { ok: false, error: "invalid seedTranslations array" };
      }
      const cleanArr: string[] = [];
      for (const item of arr) {
        if (typeof item !== "string") return { ok: false, error: "invalid seedTranslations item" };
        cleanArr.push(item);
        itemCount++;
        if (itemCount > MAX_TRANSLATION_ITEMS) {
          return { ok: false, error: `too many translation items (max ${MAX_TRANSLATION_ITEMS})` };
        }
      }
      seedTranslations[langKey] = cleanArr;
    }
  }

  return {
    ok: true,
    payload: {
      ...(titleTranslations ? { titleTranslations } : {}),
      ...(descriptionTranslations ? { descriptionTranslations } : {}),
      ...(statementTranslations ? { statementTranslations } : {}),
      ...(seedTranslations ? { seedTranslations } : {}),
    },
    touchedSids: [...touchedSids],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ...extraHeaders,
    },
  });
}

function jsonError(message: string, status: number): Response {
  return json({ error: message }, status, {
    "Cache-Control": "no-store, no-cache, must-revalidate",
  });
}

function methodNotAllowed(allowed: string[]): Response {
  return json({ error: "method not allowed" }, 405, {
    Allow: allowed.join(", "),
    "Cache-Control": "no-store, no-cache, must-revalidate",
  });
}

function csvResponse(csv: string, filename: string): Response {
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

/** 可快取的公開請求回傳其正規化快取鍵值網址；不可快取則回傳 null。 */
function publicCacheKeyUrl(url: URL): string | null {
  const pathname = url.pathname;
  // M-19: 議題列表只對不含 q / cursor 的預設瀏覽視圖做邊緣快取，避免無限快取鍵分裂打爆 singleton registry DO
  if (pathname === "/api/conversations") {
    const query = parseDirectoryQuery(url.searchParams);
    if (query.query || query.cursor) return null;
    return `${url.origin}${pathname}?${directoryCacheKeySuffix(query)}`;
  }
  if (
    pathname === "/" ||
    pathname === "/en" ||
    pathname === "/explore" ||
    pathname === "/guide" ||
    pathname === "/en/guide"
  ) {
    return url.origin + pathname;
  }
  // M-49: /c/* 與 /r/* 分享頁依正規化 lang 區分快取鍵，避免跨語系 OG metadata 外洩
  if (/^\/(c|r)\/[a-z0-9]{10}$/.test(pathname)) {
    const lang = canonicalizeLocale(url.searchParams.get("lang"));
    return lang
      ? `${url.origin}${pathname}?lang=${encodeURIComponent(lang)}`
      : `${url.origin}${pathname}`;
  }
  if (pathname === "/api/health") {
    return url.origin + pathname;
  }
  if (/^\/api\/conversations\/[a-z0-9]{10}(\/statements-public)?$/.test(pathname)) {
    const lang = canonicalizeLocale(url.searchParams.get("lang"));
    return lang
      ? `${url.origin}${pathname}?lang=${encodeURIComponent(lang)}`
      : `${url.origin}${pathname}`;
  }
  if (/^\/api\/conversations\/[a-z0-9]{10}\/meta\/translate$/.test(pathname)) {
    const lang = canonicalizeLocale(url.searchParams.get("lang"));
    if (!lang) return null;
    return `${url.origin}${pathname}?lang=${encodeURIComponent(lang)}`;
  }
  if (/^\/api\/conversations\/[a-z0-9]{10}\/synthesis\/translate$/.test(pathname)) {
    const lang = canonicalizeLocale(url.searchParams.get("lang"));
    if (!lang) return null;
    const rev = url.searchParams.get("rev") ?? "";
    // L01-F1: only a canonical rev (1-13 digits, no leading zero) may split the
    // cache key; any other rev value shares the unpinned key.
    const revPart = /^[1-9]\d{0,12}$/.test(rev) ? `&rev=${rev}` : "";
    return `${url.origin}${pathname}?lang=${encodeURIComponent(lang)}${revPart}`;
  }
  // M-26: 嚴格正規化 sid（拒絕 "03"、"3.0" 等非正整數形式），不合法直接不碰快取
  if (/^\/api\/conversations\/[a-z0-9]{10}\/translate$/.test(pathname)) {
    const sid = parseStrictPositiveInt(url.searchParams.get("sid"));
    const lang = canonicalizeLocale(url.searchParams.get("lang"));
    if (sid === null || !lang) return null;
    return `${url.origin}${pathname}?sid=${sid}&lang=${encodeURIComponent(lang)}`;
  }
  if (/^\/api\/conversations\/[a-z0-9]{10}\/(results|synthesis)$/.test(pathname)) {
    return url.origin + pathname;
  }
  return null;
}

function resetEdgeSecurityState(): void {
  clearHotMetaCache();
  clearDirectoryCache();
  clearCachedSynthesisRevs();
  resetIsolateRateLimits();
  fallbackAdmittedPids.clear();
}

export const _internal = {
  randomId,
  sha256Hex,
  clearHotMetaCache,
  resetEdgeSecurityState,
  signAdmissionToken,
  verifyAdmissionTokenLocal,
  withSecurityHeaders,
  withPublicReadCors,
  publicCacheKeyUrl,
  buildMcpAccess,
  createModerationBudget,
};
