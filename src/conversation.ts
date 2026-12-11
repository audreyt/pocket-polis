import { DurableObject } from "cloudflare:workers";
import { computeMath, MIN_GROUP_STATS_SIZE, privacySafeMathResult } from "./math/pipeline";
import { projectSingleParticipant } from "./math/pca";
import { logEvent } from "./log";
import {
  coarsenVoteTimestamp,
  csvEscape,
  formatCommentsCsv,
  formatTttcCsv,
  formatVotesCsvRows,
  POLIS_VOTES_HEADER,
} from "./export";
import type { MathResult, OpinionPoint, PcaModel, VoteRow, VoteValue } from "./math/types";
import {
  AI_ATTEMPT_WINDOW_MS,
  fnv1a,
  resolveDailyNeuronCeiling,
  resolveSynthesisCooldownMs,
  resolveVoteShardCount,
  SYNTHESIS_AI_CLAIM_KEY,
  utf8ByteLength,
} from "./ai-budget";
import {
  CANONICAL_LOCALES,
  canonicalizeLocale,
  clampUtf16Clean,
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
  sanitizeStatementInput,
  type CanonicalLocale,
} from "./cache";
import {
  hasSynthesisTranslationQualityLeak,
  normalizeAiModerationMode,
  normalizeZhTwSynthesis,
  translateConversationMeta,
  translateSingleLocale,
  translateSynthesisPayload,
  type AiModerationMode,
  type ModerationDecisionResult,
} from "./ai-moderation-translate";
import { NEURON_COORDINATOR_INSTANCE } from "./neuron-coordinator";
import {
  dropUnreportableGroups,
  generateDeterministicSensemaking,
  generateSensemaking,
  inferSourceLanguage,
  isSynthesisPrivacyCurrent,
  type SensemakingResponse,
  type SensemakingSynthesis,
} from "./sensemaking";
import {
  shardIndexForPid,
  voteShardName,
  type DumpVotesBatchOptions,
  type ShardStatementTotal,
} from "./vote-shard";

export type PcaModelShape = PcaModel;

export type ExtendedMathResult = MathResult;

export interface InitTranslationsInput {
  originalLang?: string;
  titleTranslations?: Record<string, string>;
  descriptionTranslations?: Record<string, string>;
  seedTranslations?: Record<string, string[]>;
}

export interface HotConversationMeta {
  id: string;
  status: "open" | "closed";
  allowSubmissions: boolean;
  autoApprove: boolean;
  aiModeration: AiModerationMode;
  approvedSids: number[];
  shardCount: number;
  dailySalt: string;
  originalLang: string;
  /** Server-internal HMAC secret for H1 admission token verification; NEVER expose in publicInfo(). */
  admissionSecret?: string;
  /** Monotonic generation incremented on poll close or statement rejection (M-23). */
  closeGeneration?: number;
}

export interface RejectedPagination {
  limit: number;
  hasMore: boolean;
  nextBeforeSid: number | null;
  retainedCap: number;
}

export interface AdminOverviewOptions {
  rejectedLimit?: number;
  rejectedBeforeSid?: number;
}

export interface SubmitStatementOptions {
  slotClaimed?: boolean;
  expectedSettingsRev?: number;
}

export interface IssueAdmissionTokenOptions {
  turnstileVerified?: boolean;
  maxNewPidsPerIpWindow?: number;
}

export interface ReserveCreationOptions {
  ipHash?: string | null;
  trusted?: boolean;
}

export interface PrepareVotesExportResult {
  ok: true;
  shardCount: number;
  activeShardIds: number[];
  hasLocalVotes: boolean;
  isAdmin: boolean;
  exportPolicyGen: number;
  openDataEnabledAt: number | null;
  coarsenTimestamps: boolean;
  // X03-F4: currently-approved sids for non-admin exports; null for admin exports (no filtering).
  approvedSids: number[] | null;
}

export interface PublicStatementItem {
  sid: number;
  text: string;
  originalText: string;
  originalLang: string;
  translated: boolean;
  voteCount: number;
}

export interface PublicStatementsResponse {
  statements: PublicStatementItem[];
  title: string;
  description: string;
  lang: string;
  availableLanguages: string[];
}

export interface AdminStats {
  participants: number;
  votes: number;
  approved: number;
  pending: number;
  rejected: number;
  shardCount: number;
  mathComputedAt: number | null;
  synthesisStatus: "ready" | "pending" | "unavailable" | "insufficient" | "none";
}

export interface TranslateStatementResult {
  sid: number;
  lang: string;
  text: string;
  originalText: string;
  originalLang: string;
  translated: boolean;
  cached: boolean;
}
export interface TranslateMetaResult {
  lang: string;
  originalLang: string;
  title: string;
  description: string;
  originalTitle: string;
  originalDescription: string;
  translated: boolean;
  cached: boolean;
}
export type TranslateSynthesisResult = SensemakingSynthesis & { cached: boolean };
export interface ConversationSettings {
  title: string;
  description: string;
  autoApprove: boolean;
  allowSubmissions: boolean;
  openData: boolean;
  status: "open" | "closed";
  /** AI 自動審核模式（off / assist / auto，未設定視為 off） */
  aiModeration?: AiModerationMode;
  /** 另一語言版本的連結（選填；顯示在參與與結果頁的切換橫幅） */
  altUrl?: string;
}

export interface PublicInfo {
  id: string;
  title: string;
  description: string;
  originalTitle?: string;
  originalDescription?: string;
  originalLang?: string;
  lang?: string;
  metaTranslated?: boolean;
  availableLanguages?: string[];
  status: "open" | "closed";
  allowSubmissions: boolean;
  autoApprove: boolean;
  aiModeration?: AiModerationMode;
  openData: boolean;
  altUrl: string;
  counts: { statements: number; participants: number; votes: number };
  createdAt: number;
}

export interface ConversationRegistryEntry extends PublicInfo {
  indexedAt: number;
  updatedAt: number;
  /** 依行為準則自公開列表下架；下架後仍可用原網址參與，只是不再被列舉。 */
  delisted: boolean;
  delistedReason: string;
}

export interface ConversationRegistryPage {
  conversations: ConversationRegistryEntry[];
  total: number;
  nextCursor: string | null;
}

export interface StatementView {
  sid: number;
  text: string;
  status: string;
  isSeed: boolean;
  agrees: number;
  disagrees: number;
  passes: number;
  createdAt: number;
  moderationNote?: string;
}

export interface NextStatement {
  statement: { sid: number; text: string } | null;
  progress: { voted: number; total: number };
}

const MAX_APPROVED_STATEMENTS = 500;
const MAX_PENDING_STATEMENTS = 500;
const MAX_REJECTED_STATEMENTS = 200;
const MAX_STATEMENT_LENGTH = 280;
const RATE_WINDOW_MS = 5 * 60 * 1000;
const PID_MAX_PER_WINDOW = 3;
const PID_MAX_TOTAL = 10;
const IP_MAX_PER_WINDOW = 5;
const PID_RATE_LIMIT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PID_RATE_LIMIT_ROWS = 10_000;
const SHARD_DUMP_BATCH_SIZE = 5000;
const SHARD_COLLECT_CONCURRENCY = 4;

// H1 / M-01 admission control constants
const ADMISSION_TOKEN_VERSION = "v1";
export const ADMISSION_TOKEN_TTL_SEC = 24 * 60 * 60;
const ADMISSION_IP_WINDOW_MS = 10 * 60 * 1000;
const ADMISSION_MAX_NEW_PIDS_NO_TURNSTILE = 12;
const ADMISSION_MAX_NEW_PIDS_WITH_TURNSTILE = 120;
const ADMIT_PID_RETENTION_MS = 48 * 60 * 60 * 1000;
const PID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// M-08 memory / volume caps & alarm circuit breaker
export const MAX_CONVERSATION_VOTES = 500_000;
export const MAX_CONVERSATION_PARTICIPANTS = 50_000;
export const RECOMPUTE_MAX_VOTES = 250_000;
const ALARM_MAX_CONSECUTIVE_FAILURES = 5;
const ALARM_BACKOFF_BASE_MS = 5_000;
const ALARM_CIRCUIT_OPEN_MS = 10 * 60 * 1000;

// M-10 / M-12 / M-16 / M-27 / M-56 hardening constants
const MAX_UPSERT_TRANSLATION_ITEMS = 2_000;
export const TRANSLATION_REFRESH_COOLDOWN_MS = 60_000;
// L05-F1: on-demand translation failures are negatively recorded for this long so
// repeated anonymous reads cannot re-run the paid AI cascade on every request.
export const TRANSLATION_FAILURE_BACKOFF_MS = 5 * 60 * 1000;
const TRANSLATION_FAILURE_META_PREFIX = "translationFailure:";
export const SYNTHESIS_FORCE_REFRESH_COOLDOWN_MS = 60_000;
export const SYNTHESIS_PENDING_TIMEOUT_MS = 5 * 60 * 1000;
const PUBLIC_REFRESH_MIN_VOTE_DELTA = 3;
const PUBLIC_REFRESH_MIN_PARTICIPANT_DELTA = 3;
const PUBLIC_REFRESH_MAX_DEFER_MS = 60_000;
const TOUCH_CACHE_MAX_ENTRIES = 10_000;
const REGISTRY_LIKE_MAX_UTF8_BYTES = 44;

// ---- 免費額度友善的節流參數 ----
// （Cloudflare 免費方案：每天 10 萬請求、SQLite 讀 500 萬列／寫 10 萬列。
//   投票表的統計一律走 statements 上的反正規化計數欄，不掃 votes 表。）
// 數學重算的最小間隔：隨票數放大（1 萬票 → 12 秒），上限 15 秒
const mathMinIntervalMs = (nVotes: number) => Math.min(15000, Math.max(2000, 2000 + nVotes));
// 協調器 DO alarm() 自適應重算延遲：小場 2s，高併發 10–30s
const adaptiveMathAlarmDelayMs = (nVotes: number) =>
  nVotes < 200 ? 2_000 : Math.min(30_000, Math.max(10_000, 10_000 + Math.floor(nVotes / 500) * 1_000));
// 快取超過這個年紀就做一次便宜的新鮮度探測（比對計數欄總和）
const MATH_PROBE_AGE_MS = 30000;
// revision 至多每 5 秒落盤一次（DO 存活期間靠記憶體 dirty 旗標）
const REVISION_PERSIST_INTERVAL_MS = 5000;
// 參與者 last_seen 至多每 5 分鐘寫一次
const PARTICIPANT_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

const CREATE_PER_HOUR = 10;
const CREATE_PER_DAY = 50;
const CREATE_IP_PER_HOUR = 3;
const CREATE_IP_PER_DAY = 8;
const REGISTRY_OBJECT_NAME = "conversation-registry";
const REGISTRY_VERSION = "1";
// registry 快照的重新整理間隔：公開列表要顯示參與人數與票數，登錄一次就凍結會失真。
const REGISTRY_REFRESH_INTERVAL_MS = 5 * 60 * 1000;


export interface CheckSynthesisResult {
  response: SensemakingResponse;
  needsEnqueue?: {
    conversationId: string;
    sourceRevision: number;
    jobId: string;
  };
}

export interface ProcessSensemakingResult {
  ok: boolean;
  retryable?: boolean;
}

/** claim 記錄持有它的 jobId：同一任務的重複投遞（Queue at-least-once）才能被辨識為 no-op */
function parseAiClaim(raw: string | null): { claimedAt: number; jobId: string | null } | "absent" | "malformed" {
  if (!raw) return "absent";
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return "malformed";
    const rec = parsed as Record<string, unknown>;
    const claimedAt = rec.claimedAt;
    if (typeof claimedAt !== "number" || !Number.isFinite(claimedAt) || claimedAt <= 0) {
      return "malformed";
    }
    return { claimedAt, jobId: typeof rec.jobId === "string" ? rec.jobId : null };
  } catch {
    return "malformed";
  }
}

function aiClaimBlocksAttempt(raw: string | null, now: number, cooldownMs = AI_ATTEMPT_WINDOW_MS): boolean {
  const claim = parseAiClaim(raw);
  if (claim === "malformed") return true;
  if (claim === "absent") return false;
  return now - claim.claimedAt < cooldownMs;
}

function collectSynthesisCitedStatementIds(synthesis: SensemakingSynthesis): number[] {
  const allCited: number[] = [];
  if (Array.isArray(synthesis.overview?.citedStatementIds)) {
    allCited.push(...synthesis.overview.citedStatementIds);
  }
  if (Array.isArray(synthesis.themes)) {
    for (const th of synthesis.themes as {
      statementIds?: number[];
      primaryStatementIds?: number[];
      secondaryStatementIds?: number[];
    }[]) {
      if (Array.isArray(th.statementIds)) allCited.push(...th.statementIds);
      if (Array.isArray(th.primaryStatementIds)) allCited.push(...th.primaryStatementIds);
      if (Array.isArray(th.secondaryStatementIds)) allCited.push(...th.secondaryStatementIds);
    }
  }
  if (Array.isArray(synthesis.commonGround?.keyPoints)) {
    for (const kp of synthesis.commonGround.keyPoints as { citedStatementIds?: number[] }[]) {
      if (Array.isArray(kp.citedStatementIds)) allCited.push(...kp.citedStatementIds);
    }
  }
  if (Array.isArray(synthesis.groupPortraits)) {
    for (const gp of synthesis.groupPortraits as { citedStatementIds?: number[]; keyStances?: { sid: number }[] }[]) {
      if (Array.isArray(gp.citedStatementIds)) allCited.push(...gp.citedStatementIds);
      if (Array.isArray(gp.keyStances)) {
        for (const stance of gp.keyStances) {
          allCited.push(stance.sid);
        }
      }
    }
  }
  if (Array.isArray(synthesis.tensions)) {
    for (const t of synthesis.tensions as { citedStatementIds?: number[] }[]) {
      if (Array.isArray(t.citedStatementIds)) allCited.push(...t.citedStatementIds);
    }
  }
  return allCited;
}

function synthesisCitesUnapprovedStatements(synthesis: SensemakingSynthesis, approvedSids: Set<number>): boolean {
  return collectSynthesisCitedStatementIds(synthesis).some((sid) => !approvedSids.has(sid));
}
/** 已為此 revision 送過 Queue 訊息（送件失敗時清除）。防止逾時任務被同一 revision 重複送件。 */
const SYNTHESIS_ENQUEUED_REVISION_KEY = "synthesis_enqueued_revision";
const MATH_CACHE_SCHEMA_VERSION = 7;
const SYNTHESIS_PREWARM_BATCH_SIZE = 25;
export const SYNTHESIS_PREWARM_IMMEDIATE_COUNT = 8;
export const SYNTHESIS_PREWARM_TAIL_DELAY_SECONDS = 10;
const CONVERSATION_ID_RE = /^[a-z0-9]{10}$/;

/** High-traffic webinar locales first, covering all 30 canonical locales. */
export const SYNTHESIS_PREWARM_LOCALE_PRIORITY: readonly CanonicalLocale[] = [
  "zh-TW",
  "en",
  "es",
  "fr",
  "de",
  "ja",
  "ko",
  "ar",
  "zh-CN",
  "pt-BR",
  "hi",
  "id",
  "it",
  "ru",
  "vi",
  "th",
  "tr",
  "pl",
  "nl",
  "uk",
  "fa",
  "he",
  "ur",
  "bn",
  "ms",
  "sv",
  "sw",
  "ta",
  "tl",
  "am",
];

export function orderedSynthesisPrewarmLocales(sourceLang: "zh" | "en"): CanonicalLocale[] {
  const skipLocale: CanonicalLocale = sourceLang === "en" ? "en" : "zh-TW";
  const ordered: CanonicalLocale[] = [];
  const seen = new Set<CanonicalLocale>([skipLocale]);
  for (const loc of SYNTHESIS_PREWARM_LOCALE_PRIORITY) {
    if (!seen.has(loc)) {
      seen.add(loc);
      ordered.push(loc);
    }
  }
  for (const loc of CANONICAL_LOCALES) {
    if (!seen.has(loc)) {
      seen.add(loc);
      ordered.push(loc);
    }
  }
  return ordered;
}

function isTranslatedSynthesisComplete(
  cached: SensemakingSynthesis,
  expected: SensemakingSynthesis,
  targetLang?: CanonicalLocale,
): boolean {
  if (!cached || !cached.overview || typeof cached.overview.summary !== "string" || !cached.overview.summary.trim()) {
    return false;
  }
  const cachedThemes = Array.isArray(cached.themes) ? cached.themes : [];
  if (cachedThemes.length < expected.themes.length) return false;
  const cachedPoints = Array.isArray(cached.commonGround?.keyPoints) ? cached.commonGround.keyPoints : [];
  if (cachedPoints.length < expected.commonGround.keyPoints.length) return false;
  const cachedPortraits = Array.isArray(cached.groupPortraits) ? cached.groupPortraits : [];
  if (cachedPortraits.length < expected.groupPortraits.length) return false;
  const cachedPortraitByGroup = new Map(cachedPortraits.map((gp) => [gp.groupId, gp]));
  for (const expGp of expected.groupPortraits) {
    const match = cachedPortraitByGroup.get(expGp.groupId);
    if (!match) return false;
    const matchStances = Array.isArray(match.keyStances) ? match.keyStances : [];
    if (matchStances.length < expGp.keyStances.length) return false;
  }
  const cachedTensions = Array.isArray(cached.tensions) ? cached.tensions : [];
  if (cachedTensions.length < expected.tensions.length) return false;
  if (targetLang && hasSynthesisTranslationQualityLeak(cached, expected, targetLang)) {
    return false;
  }
  return true;
}

interface MathCache {
  schemaVersion: number;
  revision: number;
  publicResult: ExtendedMathResult;
}

export class Conversation extends DurableObject<Env> {
  private migrated = false;
  /** DO 存活期間的髒旗標（有投票/審核變動、尚未重算） */
  private dirty = false;
  private summarySeq = 0;
  private alarmScheduled = false;
  private recomputingPromise: Promise<MathCache> | null = null;
  private mathCacheMemory: MathCache | null = null;
  private inflightTranslations = new Map<string, Promise<TranslateStatementResult & { fallback?: boolean }>>();
  private inflightMetaTranslations = new Map<string, Promise<TranslateMetaResult & { fallback?: boolean }>>();
  private inflightSynthesisTranslations = new Map<
    string,
    Promise<TranslateSynthesisResult & { fallback?: boolean }>
  >();
  private lastRevisionPersistAt = 0;
  private lastIpLimitPruneDay = "";
  /** pid → 上次 touch 時間（省去重複的 participants 讀寫） */
  private touchCache = new Map<string, number>();

  /**
   * Non-mutating check for whether this Durable Object has an initialized SQLite schema (M-07 / C-F3).
   * Always checks `sqlite_master` on raw storage BEFORE `migrate()` so unknown IDs never create tables.
   */
  private isInitialized(): boolean {
    if (this.migrated) return true;
    const rawSql = this.ctx.storage.sql;
    try {
      const rows = rawSql
        .exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'`)
        .toArray();
      if (rows.length > 0) return true;
    } catch {
      // Fall through to mock check
    }
    try {
      const probe = rawSql.exec(`SELECT 1 AS ok`).toArray();
      if (probe.length > 0) return false;
    } catch {
      return false;
    }
    try {
      // In-memory test mocks that don't emulate sqlite_master expose seeded rows via SELECT key, value FROM meta.
      const rows = rawSql.exec(`SELECT key, value FROM meta`).toArray();
      return rows.length > 0;
    } catch {
      return false;
    }
  }

  private sql() {
    this.migrate();
    return this.ctx.storage.sql;
  }

  private migrate(): void {
    if (this.migrated) return;
    const sql = this.ctx.storage.sql;
    sql.exec(
      `CREATE TABLE IF NOT EXISTS _sql_schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)`,
    );
    const applied = new Set(
      sql
        .exec(`SELECT version FROM _sql_schema_migrations`)
        .toArray()
        .map((r) => r.version as number),
    );
    const migrations: string[][] = [
      [
        `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
        `CREATE TABLE statements (
           sid INTEGER PRIMARY KEY AUTOINCREMENT,
           text TEXT NOT NULL,
           submitter_pid TEXT,
           status TEXT NOT NULL DEFAULT 'pending',
           is_seed INTEGER NOT NULL DEFAULT 0,
           created_at INTEGER NOT NULL
         )`,
        `CREATE TABLE votes (
           pid TEXT NOT NULL,
           sid INTEGER NOT NULL,
           value INTEGER NOT NULL,
           created_at INTEGER NOT NULL,
           updated_at INTEGER NOT NULL,
           PRIMARY KEY (pid, sid)
         )`,
        `CREATE TABLE participants (
           pid TEXT PRIMARY KEY,
           seq INTEGER NOT NULL,
           created_at INTEGER NOT NULL,
           last_seen INTEGER NOT NULL
         )`,
        `CREATE INDEX idx_votes_sid ON votes(sid)`,
        `CREATE INDEX idx_statements_status ON statements(status)`,
        `CREATE TABLE creation_log (ts INTEGER NOT NULL)`,
      ],
      // v2：statements 反正規化計數欄 + participantCount 計數器（省 rows read）
      [
        `ALTER TABLE statements ADD COLUMN agrees INTEGER NOT NULL DEFAULT 0`,
        `ALTER TABLE statements ADD COLUMN disagrees INTEGER NOT NULL DEFAULT 0`,
        `ALTER TABLE statements ADD COLUMN passes INTEGER NOT NULL DEFAULT 0`,
        `UPDATE statements SET
           agrees = (SELECT COUNT(*) FROM votes v WHERE v.sid = statements.sid AND v.value = 1),
           disagrees = (SELECT COUNT(*) FROM votes v WHERE v.sid = statements.sid AND v.value = -1),
           passes = (SELECT COUNT(*) FROM votes v WHERE v.sid = statements.sid AND v.value = 0)`,
        // SELECT 後帶 WHERE 是 SQLite 對 INSERT…SELECT…ON CONFLICT 的解析要求
        `INSERT INTO meta (key, value)
           SELECT 'participantCount', CAST(COUNT(*) AS TEXT) FROM participants WHERE 1
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      ],
      // v3：全站討論索引。表存在於每個 DO，但只由 conversation-registry singleton 使用。
      [
        `CREATE TABLE conversation_registry (
           id TEXT PRIMARY KEY,
           title TEXT NOT NULL,
           description TEXT NOT NULL,
           status TEXT NOT NULL,
           allow_submissions INTEGER NOT NULL,
           auto_approve INTEGER NOT NULL,
           open_data INTEGER NOT NULL,
           alt_url TEXT NOT NULL,
           statement_count INTEGER NOT NULL,
           participant_count INTEGER NOT NULL,
           vote_count INTEGER NOT NULL,
           created_at INTEGER NOT NULL,
           indexed_at INTEGER NOT NULL,
           updated_at INTEGER NOT NULL
         )`,
        `CREATE INDEX idx_conversation_registry_status_created
           ON conversation_registry(status, created_at DESC, id)`,
        `CREATE INDEX idx_conversation_registry_open_data_created
           ON conversation_registry(open_data, created_at DESC, id)`,
      ],
      // v4：多語系翻譯、投票分片彙總與防濫用限流表
      [
        `ALTER TABLE statements ADD COLUMN original_lang TEXT`,
        `CREATE TABLE IF NOT EXISTS statement_translations (
           sid INTEGER NOT NULL,
           lang TEXT NOT NULL,
           text TEXT NOT NULL,
           source TEXT NOT NULL DEFAULT 'manual',
           updated_at INTEGER NOT NULL,
           PRIMARY KEY (sid, lang)
         )`,
        `CREATE INDEX IF NOT EXISTS idx_statement_translations_lang ON statement_translations(lang)`,
        `CREATE TABLE IF NOT EXISTS shard_totals (
           shard_id INTEGER NOT NULL,
           sid INTEGER NOT NULL,
           agrees INTEGER NOT NULL DEFAULT 0,
           disagrees INTEGER NOT NULL DEFAULT 0,
           passes INTEGER NOT NULL DEFAULT 0,
           updated_at INTEGER NOT NULL,
           PRIMARY KEY (shard_id, sid)
         )`,
        `CREATE INDEX IF NOT EXISTS idx_shard_totals_sid ON shard_totals(sid)`,
        `CREATE TABLE IF NOT EXISTS rate_limits (
           bucket_key TEXT PRIMARY KEY,
           count INTEGER NOT NULL,
           window_start INTEGER NOT NULL,
           total INTEGER NOT NULL DEFAULT 0
         )`,
      ],
      // v5：AI 審核結果與原因紀錄欄位
      [
        `ALTER TABLE statements ADD COLUMN moderation_note TEXT`,
      ],
      // v6：AI 綜整多語系翻譯快取表
      [
        `CREATE TABLE IF NOT EXISTS synthesis_translations (
           generated_at INTEGER NOT NULL,
           lang TEXT NOT NULL,
           payload_json TEXT NOT NULL,
           source TEXT NOT NULL,
           updated_at INTEGER NOT NULL,
           PRIMARY KEY (generated_at, lang)
         )`,
      ],
      // v7：行為準則下架旗標。下架只影響列舉，不刪除討論本身（置於既有 v1..v6 之後，保留 live DO 相容）。
      [
        `ALTER TABLE conversation_registry ADD COLUMN delisted INTEGER NOT NULL DEFAULT 0`,
        `ALTER TABLE conversation_registry ADD COLUMN delisted_reason TEXT NOT NULL DEFAULT ''`,
        `ALTER TABLE conversation_registry ADD COLUMN delisted_at INTEGER NOT NULL DEFAULT 0`,
      ],
    ];
    for (let v = 1; v <= migrations.length; v++) {
      if (applied.has(v)) continue;
      // 整個版本包成一筆交易：任何一句失敗就整包回滾，不會留下半套 schema
      this.ctx.storage.transactionSync(() => {
        for (const stmt of migrations[v - 1]!) sql.exec(stmt);
        sql.exec(`INSERT INTO _sql_schema_migrations (version, applied_at) VALUES (?, ?)`, v, Date.now());
      });
    }
    this.migrated = true;
  }

  // ---- meta helpers ----

  private getMeta(key: string): string | null {
    if (!this.isInitialized()) return null;
    const rows = this.sql().exec(`SELECT value FROM meta WHERE key = ?`, key).toArray();
    return rows.length > 0 ? (rows[0]!.value as string) : null;
  }

  private setMeta(key: string, value: string): void {
    if (key === "mathCache") {
      this.mathCacheMemory = null;
    }
    this.sql().exec(
      `INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      key,
      value,
    );
  }

  private settings(): ConversationSettings | null {
    const raw = this.getMeta("settings");
    return raw ? (JSON.parse(raw) as ConversationSettings) : null;
  }

  private revision(): number {
    return Number(this.getMeta("revision") ?? "0");
  }

  private settingsRevision(): number {
    return Number(this.getMeta("settingsRevision") ?? "0");
  }

  private bumpSettingsRevision(): number {
    const next = this.settingsRevision() + 1;
    this.setMeta("settingsRevision", String(next));
    return next;
  }

  private closeGeneration(): number {
    return Number(this.getMeta("closeGeneration") ?? "0");
  }

  private bumpCloseGeneration(): number {
    const next = this.closeGeneration() + 1;
    this.setMeta("closeGeneration", String(next));
    return next;
  }

  private exportPolicyGen(): number {
    return Number(this.getMeta("exportPolicyGen") ?? "0");
  }

  private bumpExportPolicyGen(): number {
    const next = this.exportPolicyGen() + 1;
    this.setMeta("exportPolicyGen", String(next));
    return next;
  }

  private getOrCreateAdmissionSecret(): string {
    const existing = this.getMeta("admissionSecret");
    if (existing && existing.length >= 32) return existing;
    const secret = generateRandomHex(32);
    this.setMeta("admissionSecret", secret);
    return secret;
  }

  private resolveGlobalAdmissionSecret(): string | undefined {
    const envWithSecret = this.env as Env & { ADMISSION_SECRET?: string };
    return typeof envWithSecret?.ADMISSION_SECRET === "string"
      ? envWithSecret.ADMISSION_SECRET
      : undefined;
  }

  /** 記憶體 dirty 旗標 + 節流的 revision 落盤（DO 重啟後靠它補救） */
  private markDirty(now: number, persistRevision = false): void {
    this.dirty = true;
    this.summarySeq += 1;
    if (persistRevision || now - this.lastRevisionPersistAt > REVISION_PERSIST_INTERVAL_MS) {
      this.setMeta("revision", String(this.revision() + 1));
      this.lastRevisionPersistAt = now;
    }
  }

  private shardCount(): number {
    const stored = this.getMeta("shardCount");
    if (stored !== null) {
      const parsed = Number(stored);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 64) {
        return parsed;
      }
    }
    return resolveVoteShardCount(this.env?.VOTE_SHARD_COUNT);
  }

  private parseTranslationRecord(key: string): Record<string, string> {
    const raw = this.getMeta(key);
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        const loc = canonicalizeLocale(k);
        if (loc && typeof v === "string" && v.trim()) out[loc] = v;
      }
      return out;
    } catch {
      return {};
    }
  }

  private getSynthesisLanguage(
    settings: ConversationSettings,
    statements: ReadonlyArray<{ text: string }> = [],
  ): "zh" | "en" {
    const stored = canonicalizeLocale(this.getMeta("originalLang"));
    if (stored) {
      return stored === "zh-TW" || stored === "zh-CN" ? "zh" : "en";
    }
    if (inferSourceLanguage(settings.title, settings.description, []) === "zh") {
      return "zh";
    }
    if ((settings.title + settings.description).trim().length > 0) {
      return "en";
    }
    const zhCount = statements.filter((s) => inferSourceLanguage("", "", [s]) === "zh").length;
    return zhCount > statements.length / 2 ? "zh" : "en";
  }

  private getOriginalLang(settings?: ConversationSettings | null): CanonicalLocale {
    const stored = canonicalizeLocale(this.getMeta("originalLang"));
    if (stored) return stored;
    const s = settings ?? this.settings();
    if (!s) return "en";
    const sample = this.sql()
      .exec(`SELECT sid, text FROM statements WHERE status = 'approved' ORDER BY sid LIMIT 20`)
      .toArray()
      .map((r) => ({ sid: Number(r.sid), text: String(r.text) }));
    return inferSourceLanguage(s.title, s.description, sample) === "zh" ? "zh-TW" : "en";
  }

  private getAvailableLanguages(originalLang: CanonicalLocale): string[] {
    const langs = new Set<string>([originalLang]);
    for (const loc of Object.keys(this.parseTranslationRecord("titleTranslations"))) langs.add(loc);
    for (const loc of Object.keys(this.parseTranslationRecord("descriptionTranslations"))) langs.add(loc);
    const rows = this.sql().exec(`SELECT DISTINCT lang FROM statement_translations`).toArray();
    for (const row of rows) {
      const loc = canonicalizeLocale(typeof row.lang === "string" ? row.lang : null);
      if (loc) langs.add(loc);
    }
    return [...langs].sort();
  }

  private pruneExpiredRateLimits(now: number, utcDay: string): void {
    const sql = this.sql();
    // M-60: Immediately drop prior-day salted IP buckets on rollover (cryptographically unmatchable once salt rotates).
    sql.exec(
      `DELETE FROM rate_limits WHERE bucket_key LIKE 'ip:%' AND (window_start < ? OR bucket_key NOT LIKE ?)`,
      now - 24 * 60 * 60 * 1000,
      `ip:${utcDay}:%`,
    );
    sql.exec(
      `DELETE FROM rate_limits WHERE bucket_key LIKE 'admit_ip:%' AND window_start < ?`,
      now - 24 * 60 * 60 * 1000,
    );
    sql.exec(
      `DELETE FROM rate_limits WHERE bucket_key LIKE 'admit_pid:%' AND window_start < ?`,
      now - ADMIT_PID_RETENTION_MS,
    );
    const admitPidCount = Number(
      sql.exec(`SELECT COUNT(*) AS n FROM rate_limits WHERE bucket_key LIKE 'admit_pid:%'`).one().n ?? 0,
    );
    if (admitPidCount > MAX_CONVERSATION_PARTICIPANTS) {
      sql.exec(
        `DELETE FROM rate_limits
         WHERE bucket_key LIKE 'admit_pid:%'
           AND bucket_key NOT IN (
             SELECT bucket_key FROM rate_limits WHERE bucket_key LIKE 'admit_pid:%'
             ORDER BY window_start DESC LIMIT ?
           )`,
        MAX_CONVERSATION_PARTICIPANTS,
      );
    }
    // C-F1: Prune long-expired per-PID submission rate-limit rows and cap table size.
    sql.exec(
      `DELETE FROM rate_limits WHERE bucket_key LIKE 'pid:%' AND window_start < ?`,
      now - PID_RATE_LIMIT_RETENTION_MS,
    );
    const pidCount = Number(
      sql.exec(`SELECT COUNT(*) AS n FROM rate_limits WHERE bucket_key LIKE 'pid:%'`).one().n ?? 0,
    );
    if (pidCount > MAX_PID_RATE_LIMIT_ROWS) {
      sql.exec(
        `DELETE FROM rate_limits
         WHERE bucket_key LIKE 'pid:%'
           AND bucket_key NOT IN (
             SELECT bucket_key FROM rate_limits WHERE bucket_key LIKE 'pid:%'
             ORDER BY window_start DESC LIMIT ?
           )`,
        MAX_PID_RATE_LIMIT_ROWS,
      );
    }
    this.lastIpLimitPruneDay = utcDay;
  }

  private getOrRotateDailySalt(now: number): string {
    const day = new Date(now).toISOString().slice(0, 10);
    const raw = this.getMeta("dailySalt");
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { day?: unknown; salt?: unknown };
        if (parsed.day === day && typeof parsed.salt === "string" && parsed.salt.length >= 16) {
          return parsed.salt;
        }
      } catch {
        // Rotate below
      }
    }
    const salt = generateRandomHex(16);
    this.setMeta("dailySalt", JSON.stringify({ day, salt }));
    // M-60: Prune expired IP/PID rate-limit rows on day rollover even for idle conversations.
    this.pruneExpiredRateLimits(now, day);
    return salt;
  }

  private shardParticipantTotal(): number {
    const raw = this.getMeta("shardParticipants");
    if (!raw) return 0;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      let sum = 0;
      for (const v of Object.values(parsed)) {
        if (typeof v === "number" && Number.isFinite(v) && v > 0) sum += v;
      }
      return sum;
    } catch {
      return 0;
    }
  }

  private totalParticipantCount(): number {
    const shardTotal = this.shardParticipantTotal();
    const localCount = Number(this.getMeta("participantCount") ?? "0");
    if (shardTotal <= 0) return localCount;
    const hasLocalVotes = Number(this.sql().exec(`SELECT COUNT(*) AS n FROM votes LIMIT 1`).one().n) > 0;
    if (!hasLocalVotes) return shardTotal;
    const cachedExact = Number(this.getMeta("exactParticipantCount") ?? "0");
    return Math.max(shardTotal, localCount, cachedExact);
  }

  private countApprovedVotes(): number {
    return Number(
      this.sql()
        .exec(`SELECT COALESCE(SUM(agrees + disagrees + passes), 0) AS v FROM statements WHERE status = 'approved'`)
        .one().v,
    );
  }

  private countApprovedStatements(): number {
    const row = this.sql()
      .exec(`SELECT COUNT(*) AS n FROM statements WHERE status = 'approved'`)
      .toArray()[0] as { n?: unknown } | undefined;
    return Number(row?.n ?? 0);
  }

  /**
   * M-16 timing-differencing guard: once a public snapshot exists, require >= 3 new total votes,
   * >= 3 new participants, >= 60s elapsed, an approved-set shrink (L05-F2), or reaching the initial
   * 3-voter threshold before publishing a refreshed public snapshot. Approved-set growth alone
   * (X05-F4) must not force a refresh, or one attacker-submitted statement would expose a single
   * victim vote inside the deferral window.
   */
  private canRefreshPublicMath(cache: MathCache | null, liveVotes: number, now: number): boolean {
    if (!cache) return true;
    const cachedVotes = cache.publicResult.nVotes;
    const cachedParticipants = cache.publicResult.nParticipantsTotal;
    const liveParticipants = this.totalParticipantCount();
    const liveStatements = this.countApprovedStatements();
    if (liveStatements < cache.publicResult.nStatements) return true;
    if (cachedParticipants < 3 && liveParticipants >= 3) return true;
    if (Math.abs(liveVotes - cachedVotes) >= PUBLIC_REFRESH_MIN_VOTE_DELTA) return true;
    if (Math.abs(liveParticipants - cachedParticipants) >= PUBLIC_REFRESH_MIN_PARTICIPANT_DELTA) return true;
    if (now - cache.publicResult.computedAt >= PUBLIC_REFRESH_MAX_DEFER_MS) return true;
    return false;
  }

  private async scheduleMathAlarmIfNeeded(now: number, urgent = false): Promise<void> {
    if (typeof this.ctx.storage?.setAlarm !== "function") return;
    const nVotes = this.countApprovedVotes();
    const cache = this.readMathCache();
    const canRefreshNow = urgent || this.canRefreshPublicMath(cache, nVotes, now);
    if (!urgent && !canRefreshNow && this.alarmScheduled) return;

    const lastAt = Number(this.getMeta("mathComputedAt") ?? "0");
    const minInterval = urgent ? 100 : adaptiveMathAlarmDelayMs(nVotes);
    const baseTargetAt = Math.max(now + 50, lastAt + minInterval);
    const targetAt =
      !canRefreshNow && cache
        ? Math.max(baseTargetAt, cache.publicResult.computedAt + PUBLIC_REFRESH_MAX_DEFER_MS)
        : baseTargetAt;

    if (!urgent && this.alarmScheduled && !canRefreshNow) return;
    this.alarmScheduled = true;
    try {
      const existing =
        typeof this.ctx.storage.getAlarm === "function" ? await this.ctx.storage.getAlarm() : null;
      if (existing === null || (canRefreshNow && existing > targetAt + 2000)) {
        await this.ctx.storage.setAlarm(targetAt);
      }
    } catch (error) {
      this.alarmScheduled = false;
      throw error;
    }
  }

  private async scheduleRegistryRetryAlarm(now: number): Promise<void> {
    if (typeof this.ctx.storage?.setAlarm !== "function") return;
    const targetAt = now + ALARM_BACKOFF_BASE_MS;
    try {
      const existing =
        typeof this.ctx.storage.getAlarm === "function" ? await this.ctx.storage.getAlarm() : null;
      if (existing === null || existing > targetAt + 2000) {
        this.alarmScheduled = true;
        await this.ctx.storage.setAlarm(targetAt);
      }
    } catch {
      this.alarmScheduled = false;
    }
  }

  async alarm(): Promise<void> {
    this.alarmScheduled = false;
    if (!this.isInitialized()) return;
    const id = this.getMeta("id");
    if (!id) return;
    const now = Date.now();

    // M-28: Retry any pending registry sync / takedown delisting.
    if (this.getMeta("registry_sync_pending") === "1") {
      await this.syncRegistry(true);
    }
    if (this.getMeta("delist_sync_pending") === "1" && this.env?.CONVERSATION) {
      try {
        const registry = this.env.CONVERSATION.getByName(REGISTRY_OBJECT_NAME);
        await registry.setConversationListing(id, true, this.getMeta("takedownReason") || "takedown", now);
        this.setMeta("delist_sync_pending", "");
      } catch (err) {
        logEvent("warn", "conversation.registry_delist_retry_error", {
          conversationId: id,
          error: err,
        });
      }
    }

    // M-08: Exponential backoff & circuit breaker for repeated math alarm failures.
    const circuitUntil = Number(this.getMeta("alarmCircuitOpenUntil") ?? "0");
    if (circuitUntil > now) {
      if (typeof this.ctx.storage?.setAlarm === "function") {
        this.alarmScheduled = true;
        await this.ctx.storage.setAlarm(circuitUntil).catch(() => {
          this.alarmScheduled = false;
        });
      }
      return;
    }

    const cache = this.readMathCache();
    const liveVotes = this.countApprovedVotes();
    const needsRecompute =
      this.dirty ||
      !cache ||
      cache.revision !== this.revision() ||
      cache.publicResult.nVotes !== liveVotes;
    if (!needsRecompute) return;

    // M-16: Defer public snapshot refresh when only 1-2 votes arrived inside 60s.
    if (!this.canRefreshPublicMath(cache, liveVotes, now)) {
      if (cache && typeof this.ctx.storage?.setAlarm === "function") {
        const deferUntil = Math.max(now + 1000, cache.publicResult.computedAt + PUBLIC_REFRESH_MAX_DEFER_MS);
        this.alarmScheduled = true;
        await this.ctx.storage.setAlarm(deferUntil).catch(() => {
          this.alarmScheduled = false;
        });
      }
      return;
    }

    try {
      await this.recomputeOnce(id, now);
      if (this.getMeta("alarmFailureCount") && this.getMeta("alarmFailureCount") !== "0") {
        this.setMeta("alarmFailureCount", "0");
        this.setMeta("alarmCircuitOpenUntil", "");
      }
      if (this.dirty) {
        await this.scheduleMathAlarmIfNeeded(Date.now());
      }
    } catch (error) {
      logEvent("error", "conversation.math_alarm_error", { conversationId: id, error });
      const failures = Number(this.getMeta("alarmFailureCount") ?? "0") + 1;
      this.setMeta("alarmFailureCount", String(failures));
      const delayMs =
        failures >= ALARM_MAX_CONSECUTIVE_FAILURES
          ? ALARM_CIRCUIT_OPEN_MS
          : ALARM_BACKOFF_BASE_MS * Math.pow(2, failures - 1);
      if (failures >= ALARM_MAX_CONSECUTIVE_FAILURES) {
        this.setMeta("alarmCircuitOpenUntil", String(now + ALARM_CIRCUIT_OPEN_MS));
      }
      if (typeof this.ctx.storage?.setAlarm === "function") {
        this.alarmScheduled = true;
        await this.ctx.storage.setAlarm(now + delayMs).catch(() => {
          this.alarmScheduled = false;
        });
      }
    }
  }

  // ---- lifecycle ----

  async initConversation(
    id: string,
    settings: ConversationSettings,
    seedStatements: string[],
    adminTokenHash: string,
    now: number,
    translations?: InitTranslationsInput,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.getMeta("id") !== null) return { ok: false, error: "already initialized" };
    // Migrate BEFORE entering transactionSync so we never nest transactionSync calls.
    this.migrate();
    const inferredLang: CanonicalLocale =
      canonicalizeLocale(translations?.originalLang) ??
      (inferSourceLanguage(
        settings.title,
        settings.description,
        seedStatements.map((text, idx) => ({ sid: idx + 1, text })),
      ) === "zh"
        ? "zh-TW"
        : "en");
    const pinnedShardCount = resolveVoteShardCount(this.env?.VOTE_SHARD_COUNT);
    const sanitizedSettings: ConversationSettings = {
      ...settings,
      ...(typeof settings.altUrl === "string" ? { altUrl: sanitizeAltUrl(settings.altUrl) } : {}),
    };
    const admissionSecret = generateRandomHex(32);

    this.ctx.storage.transactionSync(() => {
      this.setMeta("id", id);
      this.setMeta("settings", JSON.stringify(sanitizedSettings));
      this.setMeta("adminTokenHash", adminTokenHash);
      this.setMeta("createdAt", String(now));
      this.setMeta("revision", "0");
      this.setMeta("settingsRevision", "0");
      this.setMeta("closeGeneration", "0");
      this.setMeta("participantCount", "0");
      this.setMeta("originalLang", inferredLang);
      // M-30: Pin shardCount per conversation at creation time.
      this.setMeta("shardCount", String(pinnedShardCount));
      // M-01 / H1: Per-conversation 256-bit HMAC admission secret.
      this.setMeta("admissionSecret", admissionSecret);
      // M-15 & C-F7: Track initial openData state and export policy generation.
      this.setMeta("openDataInitiallyEnabled", sanitizedSettings.openData ? "1" : "0");
      this.setMeta("exportPolicyGen", sanitizedSettings.openData ? "1" : "0");
      if (sanitizedSettings.openData) {
        this.setMeta("openDataEnabledAt", String(now));
      }

      if (translations?.titleTranslations && Object.keys(translations.titleTranslations).length > 0) {
        this.setMeta("titleTranslations", JSON.stringify(translations.titleTranslations));
      }
      if (translations?.descriptionTranslations && Object.keys(translations.descriptionTranslations).length > 0) {
        this.setMeta("descriptionTranslations", JSON.stringify(translations.descriptionTranslations));
      }

      const seedLangs = Object.entries(translations?.seedTranslations ?? {});
      for (let i = 0; i < seedStatements.length; i++) {
        const trimmed = clampUtf16Clean(sanitizeStatementInput(seedStatements[i]!), MAX_STATEMENT_LENGTH);
        if (!trimmed) continue;
        const inserted = this.sql()
          .exec(
            `INSERT INTO statements (text, submitter_pid, status, is_seed, created_at, original_lang)
             VALUES (?, NULL, 'approved', 1, ?, ?) RETURNING sid`,
            trimmed,
            now,
            inferredLang,
          )
          .one();
        const sid = Number(inserted.sid);
        for (const [lang, arr] of seedLangs) {
          const loc = canonicalizeLocale(lang);
          const translatedText =
            loc && typeof arr[i] === "string"
              ? clampUtf16Clean(sanitizeStatementInput(arr[i]!), MAX_STATEMENT_LENGTH)
              : "";
          if (!loc || !translatedText) continue;
          this.sql().exec(
            `INSERT INTO statement_translations (sid, lang, text, source, updated_at)
             VALUES (?, ?, ?, 'manual', ?)
             ON CONFLICT(sid, lang) DO UPDATE SET text = excluded.text, source = 'manual', updated_at = excluded.updated_at`,
            sid,
            loc,
            translatedText,
            now,
          );
        }
      }
      this.markDirty(now, true);
    });
    // M-28: syncRegistry catches transient faults and schedules an alarm retry instead of throwing 500 post-commit.
    await this.syncRegistry(true);
    return { ok: true };
  }

  async isConversation(): Promise<boolean> {
    if (!this.isInitialized()) return false;
    const exists = this.getMeta("id") !== null;
    if (exists) await this.syncRegistry(false);
    return exists;
  }

  async getHotMetadata(now = Date.now()): Promise<HotConversationMeta | null> {
    if (!this.isInitialized()) return null;
    const id = this.getMeta("id");
    const settings = this.settings();
    if (!id || !settings) return null;
    const approvedSids = this.sql()
      .exec(`SELECT sid FROM statements WHERE status = 'approved' ORDER BY sid`)
      .toArray()
      .map((r) => Number(r.sid));
    return {
      id,
      status: settings.status,
      allowSubmissions: settings.allowSubmissions,
      autoApprove: settings.autoApprove,
      aiModeration: normalizeAiModerationMode(settings.aiModeration) ?? "off",
      approvedSids,
      shardCount: this.shardCount(),
      dailySalt: this.getOrRotateDailySalt(now),
      originalLang: this.getOriginalLang(settings),
      admissionSecret: this.getOrCreateAdmissionSecret(),
      closeGeneration: this.closeGeneration(),
    };
  }

  /**
   * H1 / M-01: Issue a per-conversation HMAC-SHA256 admission token bound to (convId, pid, expSec).
   * Enforces per-IP new-PID admission throttling in `rate_limits` (`admit_ip:<ipHash>`).
   * Re-admitting an already-admitted PID for the same conversation does not consume a new-PID slot.
   */
  async issueAdmissionToken(
    pid: string,
    ipHash: string | null,
    now: number,
    options?: IssueAdmissionTokenOptions,
  ): Promise<
    | { ok: true; pid: string; admissionToken: string; expiresAt: number }
    | { ok: false; error: string; code?: string; status: number }
  > {
    if (!this.isInitialized()) {
      return { ok: false, error: "conversation not found", code: "not_found", status: 404 };
    }
    const id = this.getMeta("id");
    const settings = this.settings();
    if (!id || !settings) {
      return { ok: false, error: "conversation not found", code: "not_found", status: 404 };
    }
    if (settings.status !== "open") {
      return { ok: false, error: "conversation closed", code: "conversation_closed", status: 400 };
    }
    if (typeof pid !== "string" || !PID_PATTERN.test(pid)) {
      return { ok: false, error: "valid pid required", code: "invalid_pid", status: 400 };
    }

    this.migrate();

    const maxNewRaw =
      typeof options?.maxNewPidsPerIpWindow === "number" &&
      Number.isFinite(options.maxNewPidsPerIpWindow) &&
      options.maxNewPidsPerIpWindow >= 1
        ? Math.floor(options.maxNewPidsPerIpWindow)
        : options?.turnstileVerified
          ? ADMISSION_MAX_NEW_PIDS_WITH_TURNSTILE
          : ADMISSION_MAX_NEW_PIDS_NO_TURNSTILE;

    let admissionSecret = "";
    const txResult = this.ctx.storage.transactionSync(
      (): { ok: true } | { ok: false; error: string; code: string; status: number } => {
        const admitPidKey = `admit_pid:${pid}`;
        const existingAdmit = this.sql()
          .exec(`SELECT total FROM rate_limits WHERE bucket_key = ?`, admitPidKey)
          .toArray();
        // L04-F2: only an admit_pid row proves prior admission; a bare
        // participants row (e.g. from submitStatement) must still consume a
        // new-PID slot, but is already counted at the participant cap.
        const alreadyAdmitted = existingAdmit.length > 0;
        const hasParticipantRow =
          alreadyAdmitted ||
          this.sql().exec(`SELECT 1 FROM participants WHERE pid = ?`, pid).toArray().length > 0;

        if (!alreadyAdmitted) {
          if (!hasParticipantRow && this.totalParticipantCount() >= MAX_CONVERSATION_PARTICIPANTS) {
            return {
              ok: false,
              error: "participant limit reached",
              code: "participant_limit",
              status: 400,
            };
          }
          if (ipHash) {
            const ipKey = `admit_ip:${ipHash}`;
            const row = this.sql()
              .exec(`SELECT count, window_start, total FROM rate_limits WHERE bucket_key = ?`, ipKey)
              .toArray()[0] as { count?: number; window_start?: number; total?: number } | undefined;
            const ws = Number(row?.window_start ?? now);
            const inWindow = row !== undefined && now - ws < ADMISSION_IP_WINDOW_MS;
            const windowCount = inWindow ? Number(row?.count ?? 0) : 0;
            if (windowCount >= maxNewRaw) {
              return {
                ok: false,
                error: "too many new participants from this network, please wait",
                code: "admission_rate_limited",
                status: 429,
              };
            }
            this.sql().exec(
              `INSERT INTO rate_limits (bucket_key, count, window_start, total) VALUES (?, ?, ?, ?)
               ON CONFLICT(bucket_key) DO UPDATE SET
                 count = excluded.count,
                 window_start = excluded.window_start,
                 total = excluded.total`,
              ipKey,
              windowCount + 1,
              inWindow ? ws : now,
              Number(row?.total ?? 0) + 1,
            );
          }
          this.sql().exec(
            `INSERT INTO rate_limits (bucket_key, count, window_start, total) VALUES (?, 1, ?, 1)
             ON CONFLICT(bucket_key) DO UPDATE SET
               count = rate_limits.count + 1,
               window_start = excluded.window_start,
               total = rate_limits.total + 1`,
            admitPidKey,
            now,
          );
        } else {
          this.sql().exec(
            `INSERT INTO rate_limits (bucket_key, count, window_start, total) VALUES (?, 1, ?, 1)
             ON CONFLICT(bucket_key) DO UPDATE SET window_start = excluded.window_start`,
            admitPidKey,
            now,
          );
        }

        admissionSecret = this.getOrCreateAdmissionSecret();
        return { ok: true };
      },
    );

    if (!txResult.ok) return txResult;

    const expSec = Math.floor(now / 1000) + ADMISSION_TOKEN_TTL_SEC;
    const admissionToken = await signAdmissionToken(
      id,
      pid,
      expSec,
      admissionSecret,
      this.resolveGlobalAdmissionSecret(),
    );
    return { ok: true, pid, admissionToken, expiresAt: expSec * 1000 };
  }

  /**
   * H1 / M-01: Verify an admission token against this conversation's stored `admissionSecret`.
   */
  async verifyAdmissionToken(
    token: string,
    expectedConvId: string,
    expectedPid: string,
    now = Date.now(),
  ): Promise<boolean> {
    if (!this.isInitialized()) return false;
    const id = this.getMeta("id");
    if (!id || id !== expectedConvId) return false;
    const secret = this.getMeta("admissionSecret");
    if (!secret) return false;
    return verifyAdmissionTokenWithSecret(
      token,
      expectedConvId,
      expectedPid,
      secret,
      now,
      this.resolveGlobalAdmissionSecret(),
    );
  }

  /**
   * 新討論建立時立即登錄；舊討論第一次被存取時補登。registry marker 留在各場
   * DO，避免每一票都再打一次 registry RPC。
   * M-28: 失敗時標記 `registry_sync_pending` 並排程 alarm 重試，絕不在本地交易提交後拋 500。
   */
  private async syncRegistry(force: boolean): Promise<void> {
    const now = Date.now();
    if (!force) {
      if (this.getMeta("registryVersion") !== REGISTRY_VERSION) {
        // 尚未登錄過：補登
      } else if (now - Number(this.getMeta("registrySyncedAt") ?? "0") < REGISTRY_REFRESH_INTERVAL_MS) {
        return;
      }
    }
    const info = await this.publicInfo();
    if (!info) return;
    if (!this.env?.CONVERSATION) return;
    // 先寫時間戳再送 RPC：登錄失敗時也不會讓每個請求都重試一次跨 DO 呼叫
    this.setMeta("registrySyncedAt", String(now));
    try {
      const registry = this.env.CONVERSATION.getByName(REGISTRY_OBJECT_NAME);
      await registry.registerConversation(info, now);
      this.setMeta("registryVersion", REGISTRY_VERSION);
      this.setMeta("registry_sync_pending", "");
    } catch (err) {
      logEvent("warn", "conversation.registry_sync_error", {
        conversationId: info.id,
        error: err,
      });
      this.setMeta("registry_sync_pending", "1");
      await this.scheduleRegistryRetryAlarm(now);
    }
  }

  private async pushCloseGenerationToShards(gen: number, closed?: boolean): Promise<void> {
    const shardNs = this.env?.VOTE_SHARD;
    const id = this.getMeta("id");
    if (!shardNs || !id) return;
    const shardIds: number[] = [];
    if (closed === true || closed === false) {
      // On poll close/reopen, notify all shards for this conversation so even untouched shards reject late votes.
      const count = this.shardCount();
      for (let i = 0; i < count; i++) shardIds.push(i);
    } else {
      const rows = this.sql().exec(`SELECT DISTINCT shard_id FROM shard_totals ORDER BY shard_id`).toArray();
      for (const r of rows) shardIds.push(Number(r.shard_id));
    }
    if (shardIds.length === 0) return;
    await Promise.allSettled(
      shardIds.map((shardId) => {
        const stub = shardNs.getByName(voteShardName(id, shardId)) as unknown as {
          setCloseGeneration?: (g: number, c?: boolean) => Promise<unknown>;
        };
        return typeof stub.setCloseGeneration === "function"
          ? stub.setCloseGeneration(gen, closed)
          : Promise.resolve();
      }),
    );
  }

  private async pushExportPolicyToShards(gen: number, openData: boolean): Promise<void> {
    const shardNs = this.env?.VOTE_SHARD;
    const id = this.getMeta("id");
    if (!shardNs || !id) return;
    const shardIds = this.sql()
      .exec(`SELECT DISTINCT shard_id FROM shard_totals ORDER BY shard_id`)
      .toArray()
      .map((r) => Number(r.shard_id));
    if (shardIds.length === 0) return;
    await Promise.allSettled(
      shardIds.map((shardId) => {
        const stub = shardNs.getByName(voteShardName(id, shardId)) as unknown as {
          setExportPolicy?: (g: number, o: boolean) => Promise<unknown>;
        };
        return typeof stub.setExportPolicy === "function"
          ? stub.setExportPolicy(gen, openData)
          : Promise.resolve();
      }),
    );
  }

  async publicInfo(requestedLang?: string | null): Promise<PublicInfo | null> {
    if (!this.isInitialized()) return null;
    const id = this.getMeta("id");
    const settings = this.settings();
    if (!id || !settings) return null;
    const counts = this.sql()
      .exec(
        `SELECT COUNT(*) AS n, COALESCE(SUM(agrees + disagrees + passes), 0) AS v
         FROM statements WHERE status = 'approved'`,
      )
      .one();
    const originalLang = this.getOriginalLang(settings);
    const resolvedLang = canonicalizeLocale(requestedLang) ?? originalLang;
    const titleTranslations = this.parseTranslationRecord("titleTranslations");
    const descriptionTranslations = this.parseTranslationRecord("descriptionTranslations");
    const hasDescription = settings.description.trim().length > 0;
    const hasTitleTr = Boolean(titleTranslations[resolvedLang]);
    const hasDescTr = !hasDescription || Boolean(descriptionTranslations[resolvedLang]);
    const metaTranslated = resolvedLang !== originalLang && hasTitleTr && hasDescTr;
    const title = titleTranslations[resolvedLang] ?? settings.title;
    const description = descriptionTranslations[resolvedLang] ?? settings.description;
    return {
      id,
      title,
      description,
      originalTitle: settings.title,
      originalDescription: settings.description,
      originalLang,
      lang: resolvedLang,
      metaTranslated,
      availableLanguages: this.getAvailableLanguages(originalLang),
      status: settings.status,
      allowSubmissions: settings.allowSubmissions,
      autoApprove: settings.autoApprove,
      aiModeration: normalizeAiModerationMode(settings.aiModeration) ?? "off",
      openData: settings.openData,
      altUrl: settings.altUrl ?? "",
      counts: {
        statements: Number(counts.n),
        participants: this.totalParticipantCount(),
        votes: Number(counts.v),
      },
      createdAt: Number(this.getMeta("createdAt") ?? "0"),
    };
  }

  private setTouchCache(pid: string, now: number): void {
    if (this.touchCache.has(pid)) {
      this.touchCache.delete(pid);
    } else if (this.touchCache.size >= TOUCH_CACHE_MAX_ENTRIES) {
      const oldestKey = this.touchCache.keys().next().value;
      if (oldestKey !== undefined) this.touchCache.delete(oldestKey);
    }
    this.touchCache.set(pid, now);
  }

  private touchParticipant(pid: string, now: number): void {
    const cached = this.touchCache.get(pid);
    if (cached !== undefined && now - cached < PARTICIPANT_TOUCH_INTERVAL_MS) return;
    const rows = this.sql().exec(`SELECT last_seen FROM participants WHERE pid = ?`, pid).toArray();
    if (rows.length === 0) {
      const seq = Number(this.getMeta("participantCount") ?? "0") + 1;
      this.sql().exec(
        `INSERT INTO participants (pid, seq, created_at, last_seen) VALUES (?, ?, ?, ?)`,
        pid,
        seq,
        now,
        now,
      );
      this.setMeta("participantCount", String(seq));
    } else if (now - Number(rows[0]!.last_seen) > PARTICIPANT_TOUCH_INTERVAL_MS) {
      this.sql().exec(`UPDATE participants SET last_seen = ? WHERE pid = ?`, now, pid);
    }
    this.setTouchCache(pid, now);
  }

  /**
   * 冪等接收單一 VoteShard 送來的完整陳述統計與該分片參與者數，
   * 絕不使用增量 delta，確保重試或重排永遠不會重複計算。
   */
  async syncShardSummary(
    shardId: number,
    totals: ShardStatementTotal[],
    participantCount: number,
    now: number,
  ): Promise<{ ok: true }> {
    if (!this.isInitialized()) return { ok: true };
    this.migrate();
    let changed = false;
    this.ctx.storage.transactionSync(() => {
      const prevRows = this.sql()
        .exec(`SELECT sid, agrees, disagrees, passes FROM shard_totals WHERE shard_id = ?`, shardId)
        .toArray();
      const affectedSids = new Set<number>();
      for (const r of prevRows) affectedSids.add(Number(r.sid));
      for (const t of totals) affectedSids.add(t.sid);

      this.sql().exec(`DELETE FROM shard_totals WHERE shard_id = ?`, shardId);
      for (const t of totals) {
        this.sql().exec(
          `INSERT INTO shard_totals (shard_id, sid, agrees, disagrees, passes, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          shardId,
          t.sid,
          t.agrees,
          t.disagrees,
          t.passes,
          now,
        );
      }

      for (const sid of affectedSids) {
        this.sql().exec(
          `UPDATE statements SET
             agrees = COALESCE((SELECT SUM(agrees) FROM shard_totals st WHERE st.sid = statements.sid), 0)
                    + (SELECT COUNT(*) FROM votes v WHERE v.sid = statements.sid AND v.value = 1),
             disagrees = COALESCE((SELECT SUM(disagrees) FROM shard_totals st WHERE st.sid = statements.sid), 0)
                       + (SELECT COUNT(*) FROM votes v WHERE v.sid = statements.sid AND v.value = -1),
             passes = COALESCE((SELECT SUM(passes) FROM shard_totals st WHERE st.sid = statements.sid), 0)
                    + (SELECT COUNT(*) FROM votes v WHERE v.sid = statements.sid AND v.value = 0)
           WHERE sid = ?`,
          sid,
        );
      }

      const rawMap = this.getMeta("shardParticipants");
      let map: Record<string, number> = {};
      if (rawMap) {
        try {
          const parsed = JSON.parse(rawMap) as Record<string, number>;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) map = parsed;
        } catch {
          map = {};
        }
      }
      if (map[String(shardId)] !== participantCount || affectedSids.size > 0) {
        map[String(shardId)] = participantCount;
        this.setMeta("shardParticipants", JSON.stringify(map));
        this.markDirty(now, true);
        changed = true;
      }
    });
    if (changed) {
      await this.scheduleMathAlarmIfNeeded(now);
    }
    return { ok: true };
  }

  // ---- participation ----

  async nextStatement(pid: string, now: number): Promise<NextStatement | null> {
    const id = this.getMeta("id");
    if (!id) return null;
    const votedSet = new Set(
      this.sql()
        .exec(`SELECT sid FROM votes WHERE pid = ?`, pid)
        .toArray()
        .map((r) => Number(r.sid)),
    );
    if (this.env?.VOTE_SHARD) {
      const shardId = shardIndexForPid(pid, this.shardCount());
      const shardVotes = await this.env.VOTE_SHARD.getByName(voteShardName(id, shardId)).getParticipantVotes(pid);
      for (const v of shardVotes) votedSet.add(v.sid);
    } else {
      this.touchParticipant(pid, now);
    }
    return this.pickNextFromVotedSet(votedSet);
  }

  async pickNextWithVotedSids(
    pid: string,
    shardVotedSids: number[],
  ): Promise<{ ok: true; progress: { voted: number; total: number }; next: NextStatement["statement"] } | null> {
    if (!this.getMeta("id")) return null;
    const votedSet = new Set<number>(shardVotedSids);
    const localRows = this.sql().exec(`SELECT sid FROM votes WHERE pid = ?`, pid).toArray();
    for (const r of localRows) votedSet.add(Number(r.sid));
    const picked = this.pickNextFromVotedSet(votedSet);
    return { ok: true, progress: picked.progress, next: picked.statement };
  }

  /** 抽下一句：只讀 statements（含反正規化票數）並排除已投 sid */
  private pickNextFromVotedSet(votedSet: Set<number>): NextStatement {
    const approvedRows = this.sql()
      .exec(
        `SELECT sid, text, (agrees + disagrees + passes) AS vc
         FROM statements
         WHERE status = 'approved'`,
      )
      .toArray();
    let votedApproved = 0;
    const unvoted: Array<{ sid: number; text: string; vc: number }> = [];
    for (const r of approvedRows) {
      const sid = Number(r.sid);
      if (votedSet.has(sid)) {
        votedApproved++;
      } else {
        unvoted.push({ sid, text: String(r.text), vc: Number(r.vc) });
      }
    }
    const progress = { voted: votedApproved, total: approvedRows.length };
    if (unvoted.length === 0) return { statement: null, progress };
    // 票數較少的意見優先被抽到（加速冷啟動的資料蒐集），加權隨機
    const weights = unvoted.map((r) => 1 / (1 + r.vc));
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

  async castVote(
    pid: string,
    sid: number,
    value: VoteValue,
    now: number,
  ): Promise<
    | { ok: true; progress: { voted: number; total: number }; next: NextStatement["statement"] }
    | { ok: false; error: string }
  > {
    if (!this.isInitialized()) return { ok: false, error: "not found" };
    const settings = this.settings();
    if (!settings) return { ok: false, error: "not found" };
    if (settings.status !== "open") return { ok: false, error: "conversation closed" };
    const stmt = this.sql().exec(`SELECT status FROM statements WHERE sid = ?`, sid).toArray();
    if (stmt.length === 0 || stmt[0]!.status !== "approved") {
      return { ok: false, error: "statement not available" };
    }
    this.migrate();
    let changed = false;
    let limitError: string | null = null;
    this.ctx.storage.transactionSync(() => {
      const prevRows = this.sql().exec(`SELECT value FROM votes WHERE pid = ? AND sid = ?`, pid, sid).toArray();
      const prev = prevRows.length > 0 ? (Number(prevRows[0]!.value) as VoteValue) : null;

      // M-08: Bound total ballots & participants per conversation.
      if (prev === null && this.countApprovedVotes() >= MAX_CONVERSATION_VOTES) {
        limitError = "vote limit reached";
        return;
      }
      const existingPart = this.sql().exec(`SELECT 1 FROM participants WHERE pid = ?`, pid).toArray();
      if (existingPart.length === 0 && this.totalParticipantCount() >= MAX_CONVERSATION_PARTICIPANTS) {
        limitError = "participant limit reached";
        return;
      }

      this.touchParticipant(pid, now);

      if (prev !== value) {
        this.sql().exec(
          `INSERT INTO votes (pid, sid, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(pid, sid) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          pid,
          sid,
          value,
          now,
          now,
        );
        // 反正規化計數欄：新票 +1；改票則舊方向 -1、新方向 +1
        const delta = { agrees: 0, disagrees: 0, passes: 0 };
        const col = (v: VoteValue) => (v === 1 ? "agrees" : v === -1 ? "disagrees" : "passes");
        delta[col(value)] += 1;
        if (prev !== null) delta[col(prev)] -= 1;
        this.sql().exec(
          `UPDATE statements SET agrees = agrees + ?, disagrees = disagrees + ?, passes = passes + ? WHERE sid = ?`,
          delta.agrees,
          delta.disagrees,
          delta.passes,
          sid,
        );
        this.markDirty(now);
        changed = true;
      }
    });
    if (limitError) {
      return { ok: false, error: limitError };
    }
    if (changed) {
      await this.scheduleMathAlarmIfNeeded(now);
    }

    const votedSet = new Set(
      this.sql()
        .exec(`SELECT sid FROM votes WHERE pid = ?`, pid)
        .toArray()
        .map((r) => Number(r.sid)),
    );
    // 一併回傳下一句，參與流程從「抽題+投票」兩個請求減為一個
    const next = this.pickNextFromVotedSet(votedSet);
    return { ok: true, progress: next.progress, next: next.statement };
  }

  private pruneRejectedStatements(): void {
    const count = Number(
      this.sql().exec(`SELECT COUNT(*) AS n FROM statements WHERE status = 'rejected'`).one().n ?? 0,
    );
    if (count <= MAX_REJECTED_STATEMENTS) return;
    this.sql().exec(
      `DELETE FROM statements
       WHERE status = 'rejected'
         AND sid NOT IN (
           SELECT sid FROM statements WHERE status = 'rejected'
           ORDER BY sid DESC LIMIT ?
         )`,
      MAX_REJECTED_STATEMENTS,
    );
    this.sql().exec(
      `DELETE FROM statement_translations WHERE sid NOT IN (SELECT sid FROM statements)`,
    );
  }

  private checkSubmissionEligibility(
    pid: string,
    text: string,
    now: number,
    ipHash?: string | null,
    targetStatusOverride?: "approved" | "pending" | "rejected",
    options?: { skipRateLimitCheck?: boolean },
  ):
    | {
        ok: true;
        settings: ConversationSettings;
        trimmed: string;
        utcDay: string;
        pidKey: string;
        pidTotal: number;
        pidWindowCount: number;
        pidInWindow: boolean;
        pidWindowStart: number;
        ipKey: string | null;
        ipWindowCount: number;
        ipWindowStart: number;
      }
    | { ok: false; error: string; code?: string; status?: number } {
    if (!this.isInitialized()) return { ok: false, error: "not found", code: "not_found", status: 404 };
    const settings = this.settings();
    if (!settings) return { ok: false, error: "not found", code: "not_found", status: 404 };
    if (settings.status !== "open") {
      return { ok: false, error: "conversation closed", code: "conversation_closed", status: 400 };
    }
    if (!settings.allowSubmissions) {
      return { ok: false, error: "submissions disabled", code: "submissions_disabled", status: 400 };
    }
    const trimmed = sanitizeStatementInput(text);
    if (!trimmed) return { ok: false, error: "empty statement", status: 400 };
    if (trimmed.length > MAX_STATEMENT_LENGTH) {
      return { ok: false, error: `statement too long (max ${MAX_STATEMENT_LENGTH})`, status: 400 };
    }

    const utcDay = new Date(now).toISOString().slice(0, 10);
    if (this.lastIpLimitPruneDay !== utcDay) {
      this.pruneExpiredRateLimits(now, utcDay);
    }

    const pidKey = `pid:${pid}`;
    let pidTotal = 0;
    let pidWindowCount = 0;
    let pidInWindow = false;
    let pidWindowStart = now;
    const ipKey = ipHash ? `ip:${utcDay}:${ipHash}` : null;
    let ipWindowCount = 0;
    let ipWindowStart = now;

    if (!options?.skipRateLimitCheck) {
      // 1. Per-pid rate limit: max 3 / 5min & max 10 total
      const pidRow = this.sql()
        .exec(`SELECT count, window_start, total FROM rate_limits WHERE bucket_key = ?`, pidKey)
        .toArray()[0] as { count?: number; window_start?: number; total?: number } | undefined;
      pidTotal = Number(pidRow?.total ?? 0);
      if (pidTotal >= PID_MAX_TOTAL) {
        return {
          ok: false,
          error: "submission limit reached for this participant",
          code: "rate_limited",
          status: 429,
        };
      }
      pidWindowStart = Number(pidRow?.window_start ?? now);
      pidInWindow = now - pidWindowStart < RATE_WINDOW_MS;
      pidWindowCount = pidInWindow ? Number(pidRow?.count ?? 0) : 0;
      if (pidWindowCount >= PID_MAX_PER_WINDOW) {
        return {
          ok: false,
          error: "too many submissions, please wait a few minutes",
          code: "rate_limited",
          status: 429,
        };
      }

      // 2. Salted daily-ephemeral hashed-IP rate limit: max 5 / 5min
      if (ipKey) {
        const ipRow = this.sql()
          .exec(`SELECT count, window_start FROM rate_limits WHERE bucket_key = ?`, ipKey)
          .toArray()[0] as { count?: number; window_start?: number } | undefined;
        if (ipRow) {
          const ws = Number(ipRow.window_start ?? now);
          if (now - ws < RATE_WINDOW_MS) {
            ipWindowCount = Number(ipRow.count ?? 0);
            ipWindowStart = ws;
          }
        }
        if (ipWindowCount >= IP_MAX_PER_WINDOW) {
          return {
            ok: false,
            error: "too many submissions from this network, please wait",
            code: "rate_limited",
            status: 429,
          };
        }
      }
    }

    // 3. Separate caps for approved (500) and pending (500), never counting rejected
    const aiMod = normalizeAiModerationMode(settings.aiModeration) ?? "off";
    const expectedStatus =
      targetStatusOverride ?? (aiMod === "auto" ? "approved" : aiMod === "assist" ? "pending" : settings.autoApprove ? "approved" : "pending");
    if (expectedStatus !== "rejected") {
      const statusCap = expectedStatus === "approved" ? MAX_APPROVED_STATEMENTS : MAX_PENDING_STATEMENTS;
      const statusCount = Number(
        this.sql().exec(`SELECT COUNT(*) AS n FROM statements WHERE status = ?`, expectedStatus).one().n,
      );
      if (statusCount >= statusCap) {
        return {
          ok: false,
          error: `${expectedStatus} statement limit reached`,
          code: "statement_limit",
          status: 400,
        };
      }
    }

    // 4. Duplicate normalized statement rejection (against approved + pending only)
    const normNew = normalizeStatementText(trimmed);
    const existingTexts = this.sql()
      .exec(`SELECT text FROM statements WHERE status IN ('approved', 'pending')`)
      .toArray();
    for (const row of existingTexts) {
      if (normalizeStatementText(String(row.text)) === normNew) {
        return {
          ok: false,
          error: "a similar statement already exists",
          code: "duplicate_statement",
          status: 409,
        };
      }
    }

    return {
      ok: true,
      settings,
      trimmed,
      utcDay,
      pidKey,
      pidTotal,
      pidWindowCount,
      pidInWindow,
      pidWindowStart,
      ipKey,
      ipWindowCount,
      ipWindowStart,
    };
  }

  private recordSubmissionRateLimit(
    pidKey: string,
    pidTotal: number,
    pidWindowCount: number,
    pidInWindow: boolean,
    pidWindowStart: number,
    ipKey: string | null,
    ipWindowCount: number,
    ipWindowStart: number,
    now: number,
  ): void {
    this.sql().exec(
      `INSERT INTO rate_limits (bucket_key, count, window_start, total) VALUES (?, ?, ?, ?)
       ON CONFLICT(bucket_key) DO UPDATE SET
         count = excluded.count,
         window_start = excluded.window_start,
         total = excluded.total`,
      pidKey,
      pidWindowCount + 1,
      pidInWindow ? pidWindowStart : now,
      pidTotal + 1,
    );
    if (ipKey) {
      this.sql().exec(
        `INSERT INTO rate_limits (bucket_key, count, window_start, total) VALUES (?, ?, ?, ?)
         ON CONFLICT(bucket_key) DO UPDATE SET
           count = excluded.count,
           window_start = excluded.window_start,
           total = excluded.total`,
        ipKey,
        ipWindowCount + 1,
        ipWindowStart,
        ipWindowCount + 1,
      );
    }
  }

  /**
   * 提交前由無狀態 Worker 呼叫：在單一 SQLite 交易內原子檢查並預扣限流額度（M-02 / H2），
   * 並回傳 `settingsRevision`（M-58）與核准上下文，避免在 DO 內等待 AI RPC 或遭並發繞過。
   */
  async precheckStatementSubmission(
    pid: string,
    text: string,
    now: number,
    ipHash?: string | null,
  ): Promise<
    | {
        ok: true;
        aiModeration: AiModerationMode;
        topic: string;
        description: string;
        originalLang: CanonicalLocale;
        approvedTexts: string[];
        settingsRevision: number;
        slotClaimed: true;
      }
    | { ok: false; error: string; code?: string; status?: number }
  > {
    if (!this.isInitialized()) return { ok: false, error: "not found", code: "not_found", status: 404 };
    this.migrate();
    return this.ctx.storage.transactionSync(() => {
      const check = this.checkSubmissionEligibility(pid, text, now, ipHash);
      if (!check.ok) return check;
      // M-02 / H2: Atomically claim the submission rate-limit slot BEFORE external AI moderation runs.
      this.recordSubmissionRateLimit(
        check.pidKey,
        check.pidTotal,
        check.pidWindowCount,
        check.pidInWindow,
        check.pidWindowStart,
        check.ipKey,
        check.ipWindowCount,
        check.ipWindowStart,
        now,
      );
      const aiModeration = normalizeAiModerationMode(check.settings.aiModeration) ?? "off";
      const approvedTexts =
        aiModeration === "off"
          ? []
          : this.sql()
              .exec(`SELECT text FROM statements WHERE status = 'approved' ORDER BY sid DESC LIMIT 60`)
              .toArray()
              .map((r) => String(r.text));
      return {
        ok: true as const,
        aiModeration,
        topic: check.settings.title,
        description: check.settings.description,
        originalLang: this.getOriginalLang(check.settings),
        approvedTexts,
        settingsRevision: this.settingsRevision(),
        slotClaimed: true as const,
      };
    });
  }

  async claimSubmissionSlot(
    pid: string,
    text: string,
    now: number,
    ipHash?: string | null,
  ): ReturnType<Conversation["precheckStatementSubmission"]> {
    return this.precheckStatementSubmission(pid, text, now, ipHash);
  }

  async submitStatement(
    pid: string,
    text: string,
    now: number,
    ipHash?: string | null,
    langHint?: string | null,
    aiDecision?: ModerationDecisionResult,
    options?: SubmitStatementOptions,
  ): Promise<
    | { ok: true; status: "approved" | "pending"; sid: number; originalLang?: CanonicalLocale }
    | { ok: false; error: string; code?: string; status?: number }
  > {
    if (!this.isInitialized()) return { ok: false, error: "not found", code: "not_found", status: 404 };
    this.migrate();

    const slotClaimed = options?.slotClaimed === true;

    const txResult = this.ctx.storage.transactionSync(
      ():
        | { ok: true; status: "approved" | "pending" | "rejected"; sid: number; originalLang: CanonicalLocale }
        | { ok: false; error: string; code?: string; status?: number } => {
        const settingsPreview = this.settings();
        if (!settingsPreview) return { ok: false, error: "not found", code: "not_found", status: 404 };
        const aiMod = normalizeAiModerationMode(settingsPreview.aiModeration) ?? "off";
        const settingsRevMismatch =
          typeof options?.expectedSettingsRev === "number" &&
          options.expectedSettingsRev !== this.settingsRevision();

        let targetStatus: "approved" | "pending" | "rejected";
        if (settingsRevMismatch) {
          // M-58: Moderation settings changed mid-flight; hold for human review.
          targetStatus = "pending";
        } else if (aiDecision) {
          if (aiDecision.decision === "reject") {
            targetStatus = "rejected";
          } else if (aiDecision.decision === "approve" && aiMod !== "assist") {
            targetStatus = "approved";
          } else {
            targetStatus = "pending";
          }
        } else if (aiMod !== "off") {
          // M-34: Never fall back to autoApprove when AI moderation is enabled and aiDecision is absent.
          targetStatus = "pending";
        } else {
          targetStatus = settingsPreview.autoApprove ? "approved" : "pending";
        }

        const check = this.checkSubmissionEligibility(pid, text, now, ipHash, targetStatus, {
          skipRateLimitCheck: slotClaimed,
        });
        if (!check.ok) return check;

        const {
          settings,
          trimmed,
          pidKey,
          pidTotal,
          pidWindowCount,
          pidInWindow,
          pidWindowStart,
          ipKey,
          ipWindowCount,
          ipWindowStart,
        } = check;

        const inferredLang =
          canonicalizeLocale(langHint) ??
          (inferSourceLanguage(trimmed, "", [{ text: trimmed }]) === "zh"
            ? "zh-TW"
            : this.getOriginalLang(settings));
        const stmtLang: CanonicalLocale = aiDecision?.detectedLang ?? inferredLang;
        const moderationNote = aiDecision?.moderationNote ? aiDecision.moderationNote : null;

        if (!slotClaimed) {
          this.recordSubmissionRateLimit(
            pidKey,
            pidTotal,
            pidWindowCount,
            pidInWindow,
            pidWindowStart,
            ipKey,
            ipWindowCount,
            ipWindowStart,
            now,
          );
        }
        // C-F1: Do not create participant rows for rejected submissions.
        if (targetStatus !== "rejected") {
          this.touchParticipant(pid, now);
        }
        const inserted = this.sql()
          .exec(
            `INSERT INTO statements (text, submitter_pid, status, is_seed, created_at, original_lang, moderation_note)
             VALUES (?, ?, ?, 0, ?, ?, ?) RETURNING sid`,
            trimmed,
            pid,
            targetStatus,
            now,
            stmtLang,
            moderationNote,
          )
          .one();
        const insertedSid = Number(inserted.sid);
        if (targetStatus === "rejected") {
          // C-F1: Cap stored rejected statement rows while keeping rate-limit counters intact.
          this.pruneRejectedStatements();
        }
        if (targetStatus === "approved") {
          this.markDirty(now, true);
          // 新增公開陳述不會讓既有綜整引用遭撤銷內容：保留 synthesis_data 與多語翻譯直到下次冷卻期滿自動刷新，
          // 避免在冷卻期間清空快取而退回 deterministic 統計摘要。
          this.setMeta(SYNTHESIS_ENQUEUED_REVISION_KEY, "");
        }
        return { ok: true, status: targetStatus, sid: insertedSid, originalLang: stmtLang };
      },
    );

    if (!txResult.ok) return txResult;

    if (txResult.status === "rejected") {
      return {
        ok: false,
        error: aiDecision?.error || "statement rejected by moderation",
        code: aiDecision?.code || "moderation_rejected",
        status: aiDecision?.httpStatus || 422,
      };
    }
    if (txResult.status === "approved") {
      await this.scheduleMathAlarmIfNeeded(now);
    }
    return { ok: true, status: txResult.status, sid: txResult.sid, originalLang: txResult.originalLang };
  }

  // ---- results ----

  /**
   * 公開 /results 與所有綜整輸入：一律為隱私安全版（k-匿名：群下限、逐格下限、互補差分），
   * 見 privacySafeMathResult。完整版只留在 mathCache，且絕不存入 pidPoints（避免 SQLITE_TOOBIG）。
   */
  async getResults(
    pid: string | null,
    now: number,
  ): Promise<{ result: ExtendedMathResult; you: OpinionPoint | null } | null> {
    const full = await this.computeResults(pid, now);
    if (!full) return null;
    return { result: privacySafeMathResult(full.result) as ExtendedMathResult, you: full.you };
  }

  /** DO 內部完整結果，僅供 getResults 套用隱私規則；不得直接回傳客戶端或送入綜整。 */
  private async computeResults(
    pid: string | null,
    now: number,
  ): Promise<{ result: ExtendedMathResult; you: OpinionPoint | null } | null> {
    const id = this.getMeta("id");
    if (!id) return null;
    const cache = this.readMathCache();
    let fresh = cache;
    let stale = !cache || this.dirty || cache.revision !== this.revision();

    // DO 重啟後 dirty 旗標會歸零：老快取用計數欄總和做一次便宜的新鮮度探測
    if (!stale && cache && now - cache.publicResult.computedAt > MATH_PROBE_AGE_MS) {
      const liveVotes = this.countApprovedVotes();
      if (liveVotes !== cache.publicResult.nVotes) stale = true;
    }

    const missingDiverseTensions = Boolean(
      cache &&
        cache.publicResult.nParticipantsClustered >= 4 &&
        cache.publicResult.diverseTensions === undefined,
    );
    const missingConsensusMinGroupProb = Boolean(
      cache &&
        cache.publicResult.k >= 2 &&
        [
          ...(cache.publicResult.consensus?.agree ?? []),
          ...(cache.publicResult.consensus?.disagree ?? []),
        ].some((c) => c.minGroupProb === undefined),
    );
    const hasUnsafeDiverseStance = Boolean(
      cache?.publicResult.diverseTensions?.stances?.some((s) => {
        const tot = cache.publicResult.statementStats.find((st) => st.sid === s.sid);
        if (!tot) return true;
        let cSeen = 0;
        for (const g of cache.publicResult.groups) {
          cSeen += g.statementStats?.find((st) => st.sid === s.sid)?.seen ?? 0;
        }
        const residual = tot.seen - cSeen;
        return residual !== 0 && residual < MIN_GROUP_STATS_SIZE;
      }),
    );
    if (!fresh || missingDiverseTensions || missingConsensusMinGroupProb || hasUnsafeDiverseStance) {
      // 冷啟動尚無任何快取快照，或舊版 v7 快取缺少 diverseTensions / minGroupProb 欄位時，透過單飛 recomputeOnce 立即補算一次
      fresh = await this.recomputeOnce(id, now);
    } else if (stale) {
      const liveVotes = this.countApprovedVotes();
      const allowRefresh = this.canRefreshPublicMath(fresh, liveVotes, now);
      // L05-F2: when the approved set shrank (e.g. an approved statement was just rejected),
      // never serve the pre-moderation snapshot — recompute synchronously even in production,
      // where the setAlarm branch below would otherwise stale-while-revalidate the leak.
      const approvedShrunk = this.countApprovedStatements() < fresh.publicResult.nStatements;
      if (approvedShrunk) {
        fresh = await this.recomputeOnce(id, now);
      } else if (typeof this.ctx.storage?.setAlarm === "function") {
        // Stale-while-revalidate：立刻回傳現有快照，重算交給背景 alarm()，絕不阻塞投票與讀取
        await this.scheduleMathAlarmIfNeeded(now);
      } else if (allowRefresh) {
        const lastAt = Number(this.getMeta("mathComputedAt") ?? "0");
        const minInterval = mathMinIntervalMs(cache?.publicResult.nVotes ?? 0);
        if (now - lastAt >= minInterval) {
          fresh = await this.recomputeOnce(id, now);
        }
      }
    }

    let you: OpinionPoint | null = null;
    if (pid && fresh.publicResult.pcaModel) {
      const voteMap = await this.readSingleParticipantVotes(id, pid);
      you = projectParticipantPoint(voteMap, fresh.publicResult.pcaModel, fresh.publicResult.inclusionThreshold);
    }

    return {
      result: fresh.publicResult,
      you,
    };
  }

  private async readSingleParticipantVotes(conversationId: string, pid: string): Promise<Map<number, VoteValue>> {
    const voteMap = new Map<number, VoteValue>();
    const localRows = this.sql()
      .exec(
        `SELECT v.sid, v.value FROM votes v
         JOIN statements s ON s.sid = v.sid
         WHERE v.pid = ? AND s.status = 'approved'`,
        pid,
      )
      .toArray();
    for (const r of localRows) {
      voteMap.set(Number(r.sid), Number(r.value) as VoteValue);
    }
    if (this.env?.VOTE_SHARD) {
      const shardId = shardIndexForPid(pid, this.shardCount());
      const shardVotes = await this.env.VOTE_SHARD.getByName(voteShardName(conversationId, shardId)).getParticipantVotes(pid);
      if (shardVotes.length > 0) {
        const approvedSids = new Set(
          this.sql()
            .exec(`SELECT sid FROM statements WHERE status = 'approved'`)
            .toArray()
            .map((r) => Number(r.sid)),
        );
        for (const v of shardVotes) {
          if (approvedSids.has(v.sid)) voteMap.set(v.sid, v.value);
        }
      }
    }
    return voteMap;
  }

  private readMathCache(): MathCache | null {
    if (this.mathCacheMemory) {
      return this.mathCacheMemory;
    }
    const raw = this.getMeta("mathCache");
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as MathCache;
      if (
        !parsed ||
        parsed.schemaVersion !== MATH_CACHE_SCHEMA_VERSION ||
        typeof parsed.revision !== "number" ||
        !parsed.publicResult ||
        !Array.isArray(parsed.publicResult.groups) ||
        parsed.publicResult.groups.some((g) => !Array.isArray(g.statementStats))
      ) {
        return null;
      }
      this.mathCacheMemory = parsed;
      return parsed;
    } catch {
      return null;
    }
  }

  private recomputeOnce(id: string, now: number): Promise<MathCache> {
    if (!this.recomputingPromise) {
      this.recomputingPromise = this.recompute(id, now).finally(() => {
        this.recomputingPromise = null;
      });
    }
    return this.recomputingPromise;
  }

  private async collectAllApprovedVotes(
    id: string,
    approvedSet: Set<number>,
    maxVotes = RECOMPUTE_MAX_VOTES,
  ): Promise<VoteRow[]> {
    const estimatedTotalVotes = this.countApprovedVotes();
    const sampleBuckets =
      estimatedTotalVotes > maxVotes
        ? Math.max(1, Math.min(999, Math.floor((maxVotes / estimatedTotalVotes) * 1000)))
        : 1000;
    const includeParticipant = (pidKey: string): boolean =>
      sampleBuckets >= 1000 || fnv1a(pidKey) % 1000 < sampleBuckets;

    const rawLocalRows = this.sql()
      .exec(
        `SELECT v.pid, v.sid, v.value FROM votes v JOIN statements s ON s.sid = v.sid
         WHERE s.status = 'approved'`,
      )
      .toArray();
    const localVotes: VoteRow[] = [];
    for (const r of rawLocalRows) {
      if (localVotes.length >= maxVotes) break;
      const pid = String(r.pid);
      if (!includeParticipant(pid)) continue;
      localVotes.push({ pid, sid: Number(r.sid), value: Number(r.value) as VoteValue });
    }

    const shardNs = this.env?.VOTE_SHARD;
    if (!shardNs) return localVotes;

    const shardIds = this.sql()
      .exec(`SELECT DISTINCT shard_id FROM shard_totals ORDER BY shard_id`)
      .toArray()
      .map((r) => Number(r.shard_id));
    if (shardIds.length === 0) return localVotes;

    const hasLocalVotes = rawLocalRows.length > 0;
    const out: VoteRow[] = [];
    const merged = hasLocalVotes ? new Map<string, VoteRow>() : null;
    if (merged) {
      for (const v of localVotes) merged.set(`${v.pid}\0${v.sid}`, v);
    }

    // 限制併發數為 4 並直接串流進單一陣列／Map，避免同時展開 16 份分片與 .flat() 造成 2 倍記憶體峰值。
    // 當純走分片（hasLocalVotes=false）且 includePidPoints=false 時，以 `s${shardId}:${participantSeq}`
    // 駐留短字串，避免 36-byte UUID 在每位參與者 30 票中重複佔用堆疊。
    // M-08: 超過 maxVotes 時按參與者確定性抽樣並施加硬上限，避免 128 MB isolate OOM。
    let nextIdx = 0;
    const workerCount = Math.min(SHARD_COLLECT_CONCURRENCY, shardIds.length);
    const workers = Array.from({ length: workerCount }, async () => {
      for (;;) {
        if ((merged ? merged.size : out.length) >= maxVotes) return;
        const idx = nextIdx++;
        if (idx >= shardIds.length) return;
        const shardId = shardIds[idx]!;
        const stub = shardNs.getByName(voteShardName(id, shardId));
        const pidCache = hasLocalVotes ? null : new Map<number, string>();
        let cursor = 0;
        for (;;) {
          if ((merged ? merged.size : out.length) >= maxVotes) break;
          const batch = await stub.dumpVotesBatch(cursor, SHARD_DUMP_BATCH_SIZE);
          for (const item of batch.votes) {
            if ((merged ? merged.size : out.length) >= maxVotes) break;
            if (!approvedSet.has(item.sid)) continue;
            if (merged) {
              if (!includeParticipant(item.pid)) continue;
              merged.set(`${item.pid}\0${item.sid}`, {
                pid: item.pid,
                sid: item.sid,
                value: item.value,
              });
            } else {
              let pidKey: string;
              if (pidCache && item.participantSeq > 0) {
                let cached = pidCache.get(item.participantSeq);
                if (cached === undefined) {
                  cached = `s${shardId}:${item.participantSeq}`;
                  pidCache.set(item.participantSeq, cached);
                }
                pidKey = cached;
              } else {
                pidKey = item.pid;
              }
              if (!includeParticipant(pidKey)) continue;
              out.push({ pid: pidKey, sid: item.sid, value: item.value });
            }
          }
          if (batch.nextCursor === null) break;
          cursor = batch.nextCursor;
        }
      }
    });
    await Promise.all(workers);

    return merged ? [...merged.values()] : out;
  }

  private async recompute(id: string, now: number): Promise<MathCache> {
    const previousK = this.readMathCache()?.publicResult.k ?? null;
    const revAtStart = this.revision();
    const seqAtStart = this.summarySeq;

    const statementIds = this.sql()
      .exec(`SELECT sid FROM statements WHERE status = 'approved' ORDER BY sid`)
      .toArray()
      .map((r) => Number(r.sid));
    const approvedSet = new Set(statementIds);
    const votes = await this.collectAllApprovedVotes(id, approvedSet);

    const { publicResult } = computeMath({
      conversationId: id,
      votes,
      statementIds,
      computedAt: now,
      previousK: previousK && previousK >= 2 ? previousK : null,
      includePidPoints: false,
    });
    const cache: MathCache = {
      schemaVersion: MATH_CACHE_SCHEMA_VERSION,
      revision: revAtStart,
      publicResult,
    };
    this.setMeta("mathCache", JSON.stringify(cache));
    this.mathCacheMemory = cache;
    this.setMeta("mathComputedAt", String(now));
    if (votes.length > 0) {
      this.setMeta("exactParticipantCount", String(publicResult.nParticipantsTotal));
    }
    if (this.summarySeq === seqAtStart && this.revision() === revAtStart) {
      this.dirty = false;
    }
    return cache;
  }

  // ---- AI Sensemaking ----

  private readReadySynthesis(): SensemakingSynthesis | null {
    const rawCache = this.getMeta("synthesis_data");
    if (!rawCache) return null;
    try {
      const cached = JSON.parse(rawCache) as SensemakingSynthesis;
      return cached.status === "ready" ? cached : null;
    } catch {
      return null;
    }
  }

  private getPreservableAiSynthesis(approvedSids: Set<number>): SensemakingSynthesis | null {
    const existing = this.readReadySynthesis();
    if (
      !existing ||
      existing.status !== "ready" ||
      existing.generationMode !== "ai" ||
      existing.model === "deterministic" ||
      !isSynthesisPrivacyCurrent(existing) ||
      synthesisCitesUnapprovedStatements(existing, approvedSids)
    ) {
      return null;
    }
    return existing;
  }

  private persistDeterministicReady(
    lang: "zh" | "en",
    title: string,
    mathResult: MathResult,
    statements: { sid: number; text: string }[],
    mathRevision: number,
    now: number,
  ): SensemakingSynthesis {
    const approvedSids = new Set(statements.map((s) => s.sid));
    const preserved = this.getPreservableAiSynthesis(approvedSids);
    if (preserved) {
      this.setMeta("synthesis_pending", "");
      return {
        ...dropUnreportableGroups(preserved, mathResult),
        isStale: preserved.mathRevision !== mathRevision,
      };
    }
    const existing = this.readReadySynthesis();
    if (
      existing &&
      existing.mathRevision === mathRevision &&
      isSynthesisPrivacyCurrent(existing) &&
      !synthesisCitesUnapprovedStatements(existing, approvedSids)
    ) {
      this.setMeta("synthesis_pending", "");
      return existing;
    }
    const det = generateDeterministicSensemaking({
      lang,
      title,
      mathResult,
      statements,
      mathRevision,
      now,
    });
    this.setMeta("synthesis_data", JSON.stringify(det));
    this.setMeta("synthesis_pending", "");
    this.setMeta("synthesis_failure", "");
    this.sql().exec(`DELETE FROM synthesis_translations`);
    return det;
  }

  async checkOrStartSynthesis(conversationId: string, now: number): Promise<CheckSynthesisResult> {
    const settings = this.settings();
    if (!settings) {
      return { response: { status: "unavailable", reason: "Conversation not found" } };
    }

    const math = await this.getResults(null, now);
    if (!math) {
      return { response: { status: "unavailable", reason: "Results not available" } };
    }

    const stmtRes = await this.publicStatements();
    if (!stmtRes) {
      return { response: { status: "unavailable", reason: "Conversation not found" } };
    }
    const statements = stmtRes.statements;
    const nParticipants = math.result.nParticipantsClustered;
    const nGroups = math.result.groups.length;
    const nStatements = statements.length;

    if (nParticipants < 4 || nGroups < 2 || nStatements < 3) {
      return {
        response: {
          status: "insufficient",
          reason:
            this.getSynthesisLanguage(settings, statements) === "en"
              ? "Need at least 4 clustered participants across 2+ opinion groups to generate a multi-perspective synthesis."
              : "需要至少 4 位完成足夠投票的參與者形成 2 個以上意見群體，才能生成多方審議綜整。",
          counts: {
            participants: math.result.nParticipantsTotal,
            clustered: nParticipants,
            statements: nStatements,
            votes: math.result.nVotes,
          },
        },
      };
    }

    const currentRevision = math.result.computedAt;
    const approvedSids = new Set(statements.map((s) => s.sid));
    const rawCache = this.getMeta("synthesis_data");
    let cached: SensemakingSynthesis | null = null;
    if (rawCache) {
      try {
        cached = JSON.parse(rawCache) as SensemakingSynthesis;
        if (cached && cached.status === "ready") {
          // 舊版快取（含 overview/commonGround/任意主題描述等小群衍生 prose）若 mathRevision 仍匹配會無限期留存：
          // 以 isSynthesisPrivacyCurrent 判定，非當前版本直接以當前隱私安全版結果的確定性摘要取代
          if (!isSynthesisPrivacyCurrent(cached)) {
            const lang = this.getSynthesisLanguage(settings, statements);
            const det = this.persistDeterministicReady(
              lang,
              settings.title,
              math.result,
              statements,
              currentRevision,
              now,
            );
            return { response: det };
          }
          // 若舊綜整引用已被審核撤銷的陳述，不應繼續公開該 prose / citations（且 citation 按鈕已無法定位）
          if (synthesisCitesUnapprovedStatements(cached, approvedSids)) {
            cached = null;
          } else {
            // 當前版本仍需深層隱私再驗證（keyStance、張力引用、Distinctive 主題）
            cached = dropUnreportableGroups(cached, math.result);
          }
        } else {
          cached = null;
        }
      } catch {
        cached = null;
      }
    }

    // 1. 若已有快取
    if (cached && cached.status === "ready") {
      const isDeterministicFallback =
        cached.model === "deterministic" || cached.generationMode === "deterministic";
      // 資料完全未變更：AI 綜整永遠有效且為最新 (isStale = false)。
      // 若為冷卻期內寫入的 deterministic 暫代快取且尚未送過本版 AI 任務，
      // 冷卻期滿後允許往下自動排程升級為 AI 綜整（避免永久鎖死在統計摘要）。
      if (!isDeterministicFallback && cached.mathRevision === currentRevision) {
        return { response: { ...cached, isStale: false } };
      }

      // 資料有變動（或 deterministic 暫代快取等待冷卻期滿）：未滿冷卻時間前沿用已驗證快取
      const cooldownMs = resolveSynthesisCooldownMs(this.env?.SYNTHESIS_COOLDOWN_MS);
      if (now - cached.generatedAt < cooldownMs) {
        return { response: { ...cached, isStale: cached.mathRevision !== currentRevision } };
      }

      // 已滿冷卻期：若為同一 revision 且先前已送過 AI 任務（逾時／預算耗盡結案），
      // 保留不重送契約直接回傳；未曾送件者則往下排程升級。
      if (
        isDeterministicFallback &&
        cached.mathRevision === currentRevision &&
        this.getMeta(SYNTHESIS_ENQUEUED_REVISION_KEY) === String(currentRevision)
      ) {
        return { response: { ...cached, isStale: false } };
      }

      // 已滿冷卻期：可進行背景刷新
    }

    // 2. 檢查失敗退避（若先前失敗且未過 retryAfter，有有效快取則續用舊快取，否則回傳 unavailable）
    const rawFailure = this.getMeta("synthesis_failure");
    if (rawFailure) {
      try {
        const failure = JSON.parse(rawFailure) as { failedAt: number; retryAfter: number; reason: string };
        if (now < failure.retryAfter) {
          if (cached && cached.status === "ready") {
            return { response: { ...cached, isStale: cached.mathRevision !== currentRevision } };
          }
          return {
            response: {
              status: "unavailable",
              reason: failure.reason || "AI synthesis is temporarily unavailable.",
              retryAfter: failure.retryAfter,
            },
          };
        }
        this.setMeta("synthesis_failure", "");
      } catch {
        this.setMeta("synthesis_failure", "");
      }
    }

    // 3. 檢查進行中任務（Pending 狀態持久化於 SQLite 防止重啟雪崩）
    const rawPending = this.getMeta("synthesis_pending");
    if (rawPending) {
      try {
        const pending = JSON.parse(rawPending) as { jobId: string; sourceRevision: number; startedAt: number };
        if (now - pending.startedAt < SYNTHESIS_PENDING_TIMEOUT_MS) {
          if (cached) {
            return { response: { ...cached, isStale: true, refreshPending: true } };
          }
          return {
            response: {
              status: "pending",
              jobId: pending.jobId,
              startedAt: pending.startedAt,
              retryAfterMs: 3000,
            },
          };
        }
      } catch {
        // Corrupted pending entry
      }
      this.setMeta("synthesis_pending", "");
    }

    const claimRaw = this.getMeta(SYNTHESIS_AI_CLAIM_KEY);
    if (parseAiClaim(claimRaw) === "malformed") {
      this.setMeta(SYNTHESIS_AI_CLAIM_KEY, JSON.stringify({ claimedAt: now }));
    }
    const cooldownMs = resolveSynthesisCooldownMs(this.env?.SYNTHESIS_COOLDOWN_MS);
    if (aiClaimBlocksAttempt(this.getMeta(SYNTHESIS_AI_CLAIM_KEY), now, cooldownMs)) {
      if (cached && cached.status === "ready") {
        return { response: { ...cached, isStale: cached.mathRevision !== currentRevision } };
      }
      const lang = this.getSynthesisLanguage(settings, statements);
      const det = this.persistDeterministicReady(
        lang,
        settings.title,
        math.result,
        statements,
        currentRevision,
        now,
      );
      return { response: det };
    }

    // 4. 發起新生成任務——每個 revision 最多送件一次（文件承諾的 4 次 Queue 操作上限）。
    // 已送件但 5 分鐘逾時的任務（consumer 延遲、重試耗盡）不再重送：直接以確定性摘要結案。
    if (this.getMeta(SYNTHESIS_ENQUEUED_REVISION_KEY) === String(currentRevision)) {
      if (cached && cached.status === "ready" && cached.mathRevision === currentRevision) {
        return { response: cached };
      }
      const lang = this.getSynthesisLanguage(settings, statements);
      const det = this.persistDeterministicReady(
        lang,
        settings.title,
        math.result,
        statements,
        currentRevision,
        now,
      );
      return { response: det };
    }
    const jobId = crypto.randomUUID();
    this.setMeta(
      "synthesis_pending",
      JSON.stringify({ jobId, sourceRevision: currentRevision, startedAt: now }),
    );
    this.setMeta(SYNTHESIS_ENQUEUED_REVISION_KEY, String(currentRevision));

    const needsEnqueue = {
      conversationId,
      sourceRevision: currentRevision,
      jobId,
    };
    if (cached) {
      return {
        response: { ...cached, isStale: true, refreshPending: true },
        needsEnqueue,
      };
    }

    return {
      response: {
        status: "pending",
        jobId,
        startedAt: now,
        retryAfterMs: 3000,
      },
      needsEnqueue,
    };
  }

  async markSensemakingEnqueueFailed(jobId: string, now: number, reason: string): Promise<void> {
    // 送件失敗沒有消耗成功路徑的 Queue 操作：解除該 revision 的送件標記，退避後允許再送一次
    const rawPending = this.getMeta("synthesis_pending");
    if (!rawPending) return;
    try {
      const pending = JSON.parse(rawPending) as { jobId: string };
      if (pending.jobId === jobId) {
        this.setMeta(SYNTHESIS_ENQUEUED_REVISION_KEY, "");
        this.setMeta("synthesis_pending", "");
        // 短暫佇列傳輸失敗退避 30 秒（非 AI 額度鎖定）
        this.setMeta(
          "synthesis_failure",
          JSON.stringify({
            failedAt: now,
            retryAfter: now + 30000,
            reason: reason || "AI synthesis is temporarily unavailable.",
          }),
        );
      }
    } catch {
      this.setMeta("synthesis_pending", "");
    }
  }

  async processSensemakingJob(
    sourceRevision: number,
    jobId: string,
    now: number,
  ): Promise<ProcessSensemakingResult> {
    const rawPending = this.getMeta("synthesis_pending");
    if (!rawPending) {
      return { ok: true };
    }
    let pending: { jobId: string; sourceRevision: number; startedAt: number } | null = null;
    try {
      pending = JSON.parse(rawPending);
    } catch {
      this.setMeta("synthesis_pending", "");
      return { ok: true };
    }

    // 嚴格驗證 jobId 與 sourceRevision，過期或被覆蓋的任務冪等 no-op
    if (!pending || pending.jobId !== jobId || pending.sourceRevision !== sourceRevision) {
      return { ok: true };
    }

    const settings = this.settings();
    if (!settings) {
      this.setMeta("synthesis_pending", "");
      return { ok: true };
    }

    // 綜整證據與公開結果用同一份隱私安全版：模型與確定性摘要看不到任何 < k 的格子
    const math = await this.getResults(null, now);
    if (!math) {
      this.setMeta("synthesis_pending", "");
      return { ok: true };
    }

    const stmtRes = await this.publicStatements();
    if (!stmtRes) {
      this.setMeta("synthesis_pending", "");
      return { ok: true };
    }
    const statements = stmtRes.statements;
    if (
      math.result.nParticipantsClustered < 4 ||
      math.result.groups.length < 2 ||
      statements.length < 3
    ) {
      this.setMeta("synthesis_pending", "");
      return { ok: true };
    }

    const inferredLang = this.getSynthesisLanguage(settings, statements);
    const currentRev = math.result.computedAt;
    // 長時間 await 期間 updateSettings / 新 enqueue 可能清除或覆蓋 synthesis_pending：
    // 每一條持久化路徑前都重讀比對 jobId 與 sourceRevision，被取代的任務一律丟棄、不寫任何狀態。
    const stillCurrentJob = (): boolean => {
      const raw = this.getMeta("synthesis_pending");
      if (!raw) return false;
      try {
        const cur = JSON.parse(raw) as { jobId?: unknown; sourceRevision?: unknown };
        return cur.jobId === jobId && cur.sourceRevision === sourceRevision;
      } catch {
        return false;
      }
    };
    const finishDeterministic = (): ProcessSensemakingResult => {
      if (!stillCurrentJob()) return { ok: true };
      this.persistDeterministicReady(
        inferredLang,
        settings.title,
        math.result,
        statements,
        currentRev,
        now,
      );
      return { ok: true };
    };

    // C-F6: Revalidate immediately after awaited getResults/publicStatements and BEFORE
    // writing SYNTHESIS_AI_CLAIM_KEY or calling non-refundable NeuronCoordinator.reserve().
    if (!stillCurrentJob()) {
      return { ok: true };
    }

    const claimRaw = this.getMeta(SYNTHESIS_AI_CLAIM_KEY);
    const claim = parseAiClaim(claimRaw);
    if (claim === "malformed") {
      if (!stillCurrentJob()) return { ok: true };
      this.setMeta(SYNTHESIS_AI_CLAIM_KEY, JSON.stringify({ claimedAt: now, jobId }));
      return finishDeterministic();
    }
    const cooldownMs = resolveSynthesisCooldownMs(this.env?.SYNTHESIS_COOLDOWN_MS);
    if (aiClaimBlocksAttempt(claimRaw, now, cooldownMs)) {
      // Queue 是 at-least-once：同一 jobId 的重複投遞在第一個呼叫仍 await 模型時進來，
      // claim 就是它自己寫的。此時什麼都不做（不寫 fallback、不清 pending），讓原呼叫完成。
      if (claim !== "absent" && claim.jobId === jobId) {
        return { ok: true };
      }
      return finishDeterministic();
    }

    const coordinatorNs = this.env.NEURON_COORDINATOR;
    if (!this.env.AI || !coordinatorNs) {
      return finishDeterministic();
    }

    // C-F6: Tie claim ownership strictly to the live jobId right before claiming.
    if (!stillCurrentJob()) {
      return { ok: true };
    }
    this.setMeta(SYNTHESIS_AI_CLAIM_KEY, JSON.stringify({ claimedAt: now, jobId }));

    const convId = this.getMeta("id");
    const preserveAiOverTransientFailure = (): boolean => {
      if (!stillCurrentJob()) return true;
      const preserved = this.getPreservableAiSynthesis(new Set(statements.map((s) => s.sid)));
      if (!preserved) return false;
      this.setMeta("synthesis_pending", "");
      this.setMeta(SYNTHESIS_ENQUEUED_REVISION_KEY, "");
      const liveClaim = parseAiClaim(this.getMeta(SYNTHESIS_AI_CLAIM_KEY));
      if (liveClaim !== "absent" && liveClaim !== "malformed" && liveClaim.jobId === jobId) {
        this.setMeta(SYNTHESIS_AI_CLAIM_KEY, "");
      }
      this.setMeta(
        "synthesis_failure",
        JSON.stringify({
          failedAt: now,
          retryAfter: now + 30_000,
          reason: "transient_ai_fallback",
        }),
      );
      logEvent("warn", "conversation.synthesis_preserved_ai_over_deterministic", {
        conversationId: convId ?? undefined,
        preservedGeneratedAt: preserved.generatedAt,
      });
      return true;
    };

    try {
      const response = await generateSensemaking({
        ai: this.env.AI,
        gatewayId: this.env.AI_GATEWAY_ID,
        primaryModel: this.env.SENSEMAKING_MODEL || this.env.TRANSLATION_MODEL,
        backupModel: this.env.SENSEMAKING_FALLBACK_MODEL || this.env.TRANSLATION_FALLBACK_MODEL,
        reasoningEffort: this.env.SENSEMAKING_REASONING_EFFORT,
        reserveGlobal: async (neurons: number) => {
          // C-F6: Revalidate live jobId & claim ownership BEFORE every non-refundable reserve().
          if (!stillCurrentJob()) return false;
          const liveClaim = parseAiClaim(this.getMeta(SYNTHESIS_AI_CLAIM_KEY));
          if (liveClaim !== "absent" && liveClaim !== "malformed" && liveClaim.jobId && liveClaim.jobId !== jobId) {
            return false;
          }
          try {
            const coord = coordinatorNs.getByName(NEURON_COORDINATOR_INSTANCE) as unknown as {
              reserve: (n: number, scopeKey?: string) => Promise<boolean>;
            };
            return await coord.reserve(neurons, convId ? `conv:${convId}` : undefined);
          } catch {
            return false;
          }
        },
        lang: inferredLang,

        title: settings.title,
        description: settings.description,
        mathResult: math.result,
        statements,
        mathRevision: currentRev,
        now,
      });

      if (!stillCurrentJob()) {
        // 任務已被取代（設定變更或新 revision）：捨棄結果，交由目前的 pending 任務處理
        return { ok: true };
      }

      if (response.status === "ready") {
        if (response.model === "deterministic" || response.generationMode === "deterministic") {
          if (preserveAiOverTransientFailure()) {
            return { ok: true };
          }
        }
        this.setMeta("synthesis_data", JSON.stringify(response));
        this.setMeta("synthesis_pending", "");
        this.setMeta("synthesis_failure", "");
        this.sql().exec(`DELETE FROM synthesis_translations`);
        if (response.model !== "deterministic") {
          await this.enqueueSynthesisTranslationPrewarm(convId, response);
        }
        return { ok: true };
      }

      if (response.status === "insufficient") {
        this.setMeta("synthesis_pending", "");
        return { ok: true };
      }
      logEvent("error", "conversation.synthesis_unavailable", {
        conversationId: convId ?? undefined,
        status: response.status,
        reason: response.status === "unavailable" ? response.reason : undefined,
      });
      if (preserveAiOverTransientFailure()) {
        return { ok: true };
      }
      return finishDeterministic();
    } catch (error) {
      logEvent("error", "conversation.synthesis_job_error", {
        conversationId: convId ?? undefined,
        error,
      });
      if (preserveAiOverTransientFailure()) {
        return { ok: true };
      }
      return finishDeterministic();
    }
  }

  private async enqueueSynthesisTranslationPrewarm(
    conversationId: string | null,
    synthesis: SensemakingSynthesis,
  ): Promise<void> {
    const queue = this.env?.SENSEMAKING_QUEUE;
    if (!queue || !conversationId || !CONVERSATION_ID_RE.test(conversationId)) return;
    if (
      typeof synthesis.generatedAt !== "number" ||
      !Number.isSafeInteger(synthesis.generatedAt) ||
      synthesis.generatedAt <= 0
    ) {
      return;
    }

    const targetLocales = orderedSynthesisPrewarmLocales(synthesis.lang);
    if (targetLocales.length === 0) return;

    const payloads = targetLocales.map((lang) => ({
      kind: "translate_synthesis" as const,
      conversationId,
      generatedAt: synthesis.generatedAt,
      lang,
    }));

    const immediate = payloads.slice(0, SYNTHESIS_PREWARM_IMMEDIATE_COUNT);
    const tail = payloads.slice(SYNTHESIS_PREWARM_IMMEDIATE_COUNT);
    const tiers = [
      { items: immediate, delaySeconds: 0 },
      { items: tail, delaySeconds: SYNTHESIS_PREWARM_TAIL_DELAY_SECONDS },
    ];

    try {
      for (const tier of tiers) {
        for (let i = 0; i < tier.items.length; i += SYNTHESIS_PREWARM_BATCH_SIZE) {
          const chunk = tier.items.slice(i, i + SYNTHESIS_PREWARM_BATCH_SIZE);
          if (typeof queue.sendBatch === "function") {
            await queue.sendBatch(
              chunk.map((body) =>
                tier.delaySeconds > 0 ? { body, delaySeconds: tier.delaySeconds } : { body },
              ),
            );
          } else if (typeof queue.send === "function") {
            for (const body of chunk) {
              if (tier.delaySeconds > 0) {
                await queue.send(body, { delaySeconds: tier.delaySeconds });
              } else {
                await queue.send(body);
              }
            }
          }
        }
      }
      logEvent("info", "conversation.synthesis_prewarm_enqueued", {
        conversationId,
        generatedAt: synthesis.generatedAt,
        count: payloads.length,
        immediateCount: immediate.length,
        delayedCount: tail.length,
        tailDelaySeconds: SYNTHESIS_PREWARM_TAIL_DELAY_SECONDS,
      });
    } catch (error) {
      logEvent("warn", "conversation.synthesis_prewarm_enqueue_error", {
        conversationId,
        generatedAt: synthesis.generatedAt,
        error,
      });
    }
  }

  // ---- admin ----

  private async verifyAdmin(token: string): Promise<boolean> {
    if (!this.isInitialized()) return false;
    const expected = this.getMeta("adminTokenHash");
    if (!expected || !token) return false;
    const expectedBytes = hexToBytes(expected);
    if (!expectedBytes || expectedBytes.byteLength !== 32) return false;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    return timingSafeBytesEqual(new Uint8Array(digest), expectedBytes);
  }

  // L06-F1: a global-admin takedown freezes the poll against its own admin token.
  private takedownBlocks(trusted: boolean): boolean {
    return !trusted && !!this.getMeta("takenDownAt");
  }

  /** 只讀 statements（計數欄反正規化，不掃 votes） */
  private listStatements(includeAll: boolean): StatementView[] {
    if (!this.isInitialized()) return [];
    const where = includeAll ? "" : `WHERE status = 'approved'`;
    return this.sql()
      .exec(
        `SELECT sid, text, status, is_seed, created_at, agrees, disagrees, passes, moderation_note
         FROM statements ${where} ORDER BY sid`,
      )
      .toArray()
      .map((r) => ({
        sid: Number(r.sid),
        text: sanitizeStatementInput(String(r.text)),
        status: String(r.status),
        isSeed: Number(r.is_seed) === 1,
        agrees: Number(r.agrees),
        disagrees: Number(r.disagrees),
        passes: Number(r.passes),
        createdAt: Number(r.created_at),
        ...(typeof r.moderation_note === "string" && r.moderation_note
          ? { moderationNote: r.moderation_note }
          : {}),
      }));
  }

  /** 結果頁與參與頁用：已核准意見（支援語系翻譯與統計票數） */
  async publicStatements(requestedLang?: string | null): Promise<PublicStatementsResponse | null> {
    const id = this.getMeta("id");
    const settings = this.settings();
    if (!id && !settings) return null;
    const originalLang = this.getOriginalLang(settings);
    const resolvedLang = canonicalizeLocale(requestedLang) ?? originalLang;
    const titleTranslations = this.parseTranslationRecord("titleTranslations");
    const descriptionTranslations = this.parseTranslationRecord("descriptionTranslations");

    const rows = this.sql()
      .exec(
        `SELECT sid, text, original_lang, agrees, disagrees, passes
         FROM statements WHERE status = 'approved' ORDER BY sid`,
      )
      .toArray();

    const transMap = new Map<number, string>();
    if (canonicalizeLocale(requestedLang)) {
      const transRows = this.sql()
        .exec(`SELECT sid, text FROM statement_translations WHERE lang = ?`, resolvedLang)
        .toArray();
      for (const tr of transRows) {
        const txt = typeof tr.text === "string" ? tr.text.trim() : "";
        if (txt) transMap.set(Number(tr.sid), txt);
      }
    }

    const statements: PublicStatementItem[] = rows.map((r) => {
      const sid = Number(r.sid);
      const originalText = sanitizeStatementInput(String(r.text));
      const stmtOriginalLang =
        canonicalizeLocale(typeof r.original_lang === "string" ? r.original_lang : null) ?? originalLang;
      const rawTranslated = resolvedLang !== stmtOriginalLang ? transMap.get(sid) : undefined;
      const translatedText = rawTranslated ? sanitizeStatementInput(rawTranslated) : undefined;
      const agrees = Number(r.agrees ?? 0);
      const disagrees = Number(r.disagrees ?? 0);
      const passes = Number(r.passes ?? 0);
      return {
        sid,
        text: translatedText ?? originalText,
        originalText,
        originalLang: stmtOriginalLang,
        translated: Boolean(translatedText),
        voteCount: agrees + disagrees + passes,
      };
    });

    return {
      statements,
      title: titleTranslations[resolvedLang] ?? settings?.title ?? "",
      description: descriptionTranslations[resolvedLang] ?? settings?.description ?? "",
      lang: resolvedLang,
      availableLanguages: this.getAvailableLanguages(originalLang),
    };
  }

  private translationFailureMetaKey(kind: "statement" | "meta" | "synthesis", keyPart: string): string {
    return `${TRANSLATION_FAILURE_META_PREFIX}${kind}:${keyPart}`;
  }

  private translationFailureBackoffOpen(
    kind: "statement" | "meta" | "synthesis",
    keyPart: string,
    now: number,
  ): boolean {
    const raw = this.getMeta(this.translationFailureMetaKey(kind, keyPart));
    if (!raw) return false;
    const failedAt = Number(raw);
    return Number.isFinite(failedAt) && failedAt > 0 && now - failedAt < TRANSLATION_FAILURE_BACKOFF_MS;
  }

  private recordTranslationFailure(
    kind: "statement" | "meta" | "synthesis",
    keyPart: string,
    now: number,
  ): void {
    this.setMeta(this.translationFailureMetaKey(kind, keyPart), String(now));
    this.pruneExpiredTranslationFailures(now);
  }

  private clearTranslationFailure(kind: "statement" | "meta" | "synthesis", keyPart: string): void {
    this.sql().exec(`DELETE FROM meta WHERE key = ?`, this.translationFailureMetaKey(kind, keyPart));
  }

  // Failure keys are bounded by (sids x locales) / locales / (revisions x locales); prune
  // expired markers on every recorded failure so the meta table cannot grow without bound.
  // The meta table also holds very large values (mathCache, synthesis data), so the sweep
  // must never scan it unfiltered: restrict to the marker-key range the primary key index
  // can serve ([prefix, prefix-with-last-char-incremented)) and to expired rows only.
  private pruneExpiredTranslationFailures(now: number): void {
    const prefix = TRANSLATION_FAILURE_META_PREFIX;
    const prefixEnd =
      prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1);
    const expiredBefore = now - TRANSLATION_FAILURE_BACKOFF_MS;
    const rows = this.sql()
      .exec(
        `SELECT key, value FROM meta WHERE key >= ? AND key < ? AND CAST(value AS INTEGER) <= ?`,
        prefix,
        prefixEnd,
        expiredBefore,
      )
      .toArray() as Array<{ key?: unknown; value?: unknown }>;
    for (const row of rows) {
      const key = String(row.key ?? "");
      // Defensive re-check for storage mocks that ignore the WHERE clause and return all rows:
      // only ever delete expired marker keys, never an unrelated meta row.
      if (!key.startsWith(prefix)) continue;
      const failedAt = Number(row.value);
      if (!Number.isFinite(failedAt) || now - failedAt >= TRANSLATION_FAILURE_BACKOFF_MS) {
        this.sql().exec(`DELETE FROM meta WHERE key = ?`, key);
      }
    }
  }

  async translateStatement(
    sid: number,
    rawLang: string,
    now: number,
  ): Promise<
    | { ok: true; result: TranslateStatementResult; fallback?: boolean }
    | { ok: false; error: string; status: number }
  > {
    const id = this.getMeta("id");
    const settings = this.settings();
    if (!id || !settings) return { ok: false, error: "conversation not found", status: 404 };
    const lang = canonicalizeLocale(rawLang);
    if (!lang) return { ok: false, error: "unsupported language", status: 400 };
    if (!Number.isInteger(sid) || sid <= 0) return { ok: false, error: "invalid sid", status: 400 };

    const row = this.sql()
      .exec(`SELECT text, original_lang, status FROM statements WHERE sid = ?`, sid)
      .toArray()[0] as { text?: unknown; original_lang?: unknown; status?: unknown } | undefined;
    if (!row || String(row.status) !== "approved") {
      return { ok: false, error: "statement not found", status: 404 };
    }

    const originalText = sanitizeStatementInput(String(row.text));
    const originalLang =
      canonicalizeLocale(typeof row.original_lang === "string" ? row.original_lang : null) ??
      (inferSourceLanguage(originalText, "", [{ text: originalText }]) === "zh"
        ? "zh-TW"
        : this.getOriginalLang(settings));

    if (lang === originalLang) {
      return {
        ok: true,
        result: {
          sid,
          lang,
          text: originalText,
          originalText,
          originalLang,
          translated: false,
          cached: true,
        },
      };
    }

    const cachedRow = this.sql()
      .exec(`SELECT text FROM statement_translations WHERE sid = ? AND lang = ?`, sid, lang)
      .toArray()[0] as { text?: unknown } | undefined;
    const cachedText =
      typeof cachedRow?.text === "string" ? sanitizeStatementInput(cachedRow.text) : "";
    if (cachedText) {
      return {
        ok: true,
        result: {
          sid,
          lang,
          text: cachedText,
          originalText,
          originalLang,
          translated: true,
          cached: true,
        },
      };
    }

    // L05-F1: a recent failure for this (sid, lang) serves the fallback without re-running AI.
    // Only this anonymous on-demand path is gated; queue/admin paths never call this method.
    if (this.translationFailureBackoffOpen("statement", `${sid}:${lang}`, now)) {
      return {
        ok: true,
        result: {
          sid,
          lang,
          text: originalText,
          originalText,
          originalLang,
          translated: false,
          cached: false,
        },
        fallback: true,
      };
    }

    const inflightKey = `${sid}:${lang}`;
    let pending = this.inflightTranslations.get(inflightKey);
    if (!pending) {
      pending = this.runAiStatementTranslation(id, sid, originalText, originalLang, lang, now).finally(() => {
        this.inflightTranslations.delete(inflightKey);
      });
      this.inflightTranslations.set(inflightKey, pending);
    }
    const resolved = await pending;
    // C-F5: Revalidate statement approval AFTER await (covering both AI and fallback paths) before returning.
    const latest = this.sql()
      .exec(`SELECT status, text FROM statements WHERE sid = ?`, sid)
      .toArray()[0] as { status?: unknown; text?: unknown } | undefined;
    if (!latest || String(latest.status) !== "approved") {
      return { ok: false, error: "statement not found", status: 404 };
    }
    const { fallback, ...result } = resolved;
    if (fallback) {
      this.recordTranslationFailure("statement", `${sid}:${lang}`, now);
    } else {
      this.clearTranslationFailure("statement", `${sid}:${lang}`);
    }
    return { ok: true, result, ...(fallback ? { fallback: true } : {}) };
  }

  private async runAiStatementTranslation(
    conversationId: string,
    sid: number,
    originalText: string,
    originalLang: CanonicalLocale,
    targetLang: CanonicalLocale,
    now: number,
  ): Promise<TranslateStatementResult & { fallback?: boolean }> {
    const fallbackResult: TranslateStatementResult & { fallback?: boolean } = {
      sid,
      lang: targetLang,
      text: originalText,
      originalText,
      originalLang,
      translated: false,
      cached: false,
      fallback: true,
    };

    const settings = this.settings();
    if (!this.env?.AI) return fallbackResult;

    const translateInput = {
      text: originalText,
      originalLang,
      targetLang,
      topic: settings?.title,
      conversationId,
    };
    const translated = await translateSingleLocale(this.env, translateInput);

    // C-F5: Revalidate statement is still approved AFTER await before persisting to SQLite.
    const latest = this.sql()
      .exec(`SELECT status, text FROM statements WHERE sid = ?`, sid)
      .toArray()[0] as { status?: unknown; text?: unknown } | undefined;
    if (!latest || String(latest.status) !== "approved") {
      return fallbackResult;
    }
    if (!translated) return fallbackResult;

    this.sql().exec(
      `INSERT INTO statement_translations (sid, lang, text, source, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(sid, lang) DO UPDATE SET
         text = excluded.text,
         source = excluded.source,
         updated_at = excluded.updated_at
       WHERE statement_translations.source != 'manual'`,
      sid,
      targetLang,
      translated.text,
      translated.source,
      now,
    );
    return {
      sid,
      lang: targetLang,
      text: translated.text,
      originalText,
      originalLang,
      translated: true,
      cached: false,
    };
  }

  async translateMeta(
    rawLang: string,
    now: number,
  ): Promise<
    | { ok: true; result: TranslateMetaResult; fallback?: boolean }
    | { ok: false; error: string; status: number }
  > {
    if (!this.isInitialized()) return { ok: false, error: "conversation not found", status: 404 };
    const id = this.getMeta("id");
    const settings = this.settings();
    if (!id || !settings) return { ok: false, error: "conversation not found", status: 404 };
    const lang = canonicalizeLocale(rawLang);
    if (!lang) return { ok: false, error: "unsupported language", status: 400 };

    const originalLang = this.getOriginalLang(settings);
    const sourceTitle = settings.title;
    const sourceDescription = settings.description;
    const hasDescription = sourceDescription.trim().length > 0;

    if (lang === originalLang) {
      return {
        ok: true,
        result: {
          lang,
          originalLang,
          title: sourceTitle,
          description: sourceDescription,
          originalTitle: sourceTitle,
          originalDescription: sourceDescription,
          translated: false,
          cached: true,
        },
      };
    }

    const titleTranslations = this.parseTranslationRecord("titleTranslations");
    const descriptionTranslations = this.parseTranslationRecord("descriptionTranslations");
    const cachedTitle = titleTranslations[lang];
    const cachedDesc = descriptionTranslations[lang];
    if (cachedTitle && (!hasDescription || cachedDesc)) {
      return {
        ok: true,
        result: {
          lang,
          originalLang,
          title: cachedTitle,
          description: hasDescription ? cachedDesc! : "",
          originalTitle: sourceTitle,
          originalDescription: sourceDescription,
          translated: true,
          cached: true,
        },
      };
    }

    // L05-F1: recent meta-translation failure for this lang serves the source fallback directly.
    if (this.translationFailureBackoffOpen("meta", lang, now)) {
      return {
        ok: true,
        result: {
          lang,
          originalLang,
          title: sourceTitle,
          description: sourceDescription,
          originalTitle: sourceTitle,
          originalDescription: sourceDescription,
          translated: false,
          cached: false,
        },
        fallback: true,
      };
    }

    let pending = this.inflightMetaTranslations.get(lang);
    if (!pending) {
      pending = this.runAiMetaTranslation(
        id,
        sourceTitle,
        sourceDescription,
        originalLang,
        lang,
        now,
      ).finally(() => {
        this.inflightMetaTranslations.delete(lang);
      });
      this.inflightMetaTranslations.set(lang, pending);
    }
    const resolved = await pending;
    const latest = this.settings();
    if (!latest) return { ok: false, error: "conversation not found", status: 404 };
    const { fallback, ...result } = resolved;
    if (fallback) {
      this.recordTranslationFailure("meta", lang, now);
    } else {
      this.clearTranslationFailure("meta", lang);
    }
    return { ok: true, result, ...(fallback ? { fallback: true } : {}) };
  }

  private async runAiMetaTranslation(
    conversationId: string,
    sourceTitle: string,
    sourceDescription: string,
    originalLang: CanonicalLocale,
    targetLang: CanonicalLocale,
    _now: number,
  ): Promise<TranslateMetaResult & { fallback?: boolean }> {
    const fallbackResult: TranslateMetaResult & { fallback?: boolean } = {
      lang: targetLang,
      originalLang,
      title: sourceTitle,
      description: sourceDescription,
      originalTitle: sourceTitle,
      originalDescription: sourceDescription,
      translated: false,
      cached: false,
      fallback: true,
    };

    if (!this.env?.AI) return fallbackResult;

    const translated = await translateConversationMeta(this.env, {
      title: sourceTitle,
      description: sourceDescription,
      originalLang,
      targetLang,
      conversationId,
    });

    // C-F5: Revalidate live title & description AFTER await before persisting to SQLite.
    const latest = this.settings();
    if (!latest || latest.title !== sourceTitle || latest.description !== sourceDescription) {
      return fallbackResult;
    }
    if (!translated) return fallbackResult;

    const hasDescription = sourceDescription.trim().length > 0;
    let finalTitle = translated.title;
    let finalDescription = hasDescription ? translated.description : "";

    this.ctx.storage.transactionSync(() => {
      const curTitles = this.parseTranslationRecord("titleTranslations");
      if (curTitles[targetLang]) {
        finalTitle = curTitles[targetLang]!;
      } else {
        curTitles[targetLang] = translated.title;
        this.setMeta("titleTranslations", JSON.stringify(curTitles));
      }

      if (hasDescription) {
        const curDescs = this.parseTranslationRecord("descriptionTranslations");
        if (curDescs[targetLang]) {
          finalDescription = curDescs[targetLang]!;
        } else {
          curDescs[targetLang] = translated.description;
          this.setMeta("descriptionTranslations", JSON.stringify(curDescs));
        }
      }
    });

    return {
      lang: targetLang,
      originalLang,
      title: finalTitle,
      description: finalDescription,
      originalTitle: sourceTitle,
      originalDescription: sourceDescription,
      translated: true,
      cached: false,
    };
  }

  async translateSynthesis(
    rawLang: string,
    now: number,
    expectedGeneratedAt?: number,
  ): Promise<
    | { ok: true; result: TranslateSynthesisResult; fallback?: boolean }
    | { ok: false; error: string; status: number }
  > {
    const id = this.getMeta("id");
    const settings = this.settings();
    if (!id || !settings) return { ok: false, error: "conversation not found", status: 404 };
    const lang = canonicalizeLocale(rawLang);
    if (!lang) return { ok: false, error: "unsupported language", status: 400 };

    // Unpinned callers (HTTP /synthesis/translate without expectedGeneratedAt) retry once
    // if a newer ready synthesis supersedes the prior revision mid-flight instead of failing with 404.
    const maxAttempts = expectedGeneratedAt === undefined ? 2 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const ready = this.readReadySynthesis();
      if (!ready || !isSynthesisPrivacyCurrent(ready)) {
        return { ok: false, error: "synthesis not ready", status: 404 };
      }
      if (expectedGeneratedAt !== undefined && ready.generatedAt !== expectedGeneratedAt) {
        return { ok: false, error: "synthesis revision mismatch", status: 409 };
      }

      const math = await this.getResults(null, now);
      // C-F5: Revalidate synthesis generatedAt after awaiting getResults().
      const afterMathReady = this.readReadySynthesis();
      if (!afterMathReady || !isSynthesisPrivacyCurrent(afterMathReady)) {
        return { ok: false, error: "synthesis not ready", status: 404 };
      }
      if (expectedGeneratedAt !== undefined && afterMathReady.generatedAt !== expectedGeneratedAt) {
        return { ok: false, error: "synthesis revision mismatch", status: 409 };
      }
      if (afterMathReady.generatedAt !== ready.generatedAt) {
        if (attempt + 1 < maxAttempts) continue;
        return { ok: false, error: "synthesis not ready", status: 404 };
      }
      // Keep /synthesis/translate consistent with /synthesis: never serve or cache a gutted
      // single-group translation while the conversation has insufficient groups/participants.
      if (math && (math.result.nParticipantsClustered < 4 || math.result.groups.length < 2)) {
        return { ok: false, error: "synthesis not ready", status: 404 };
      }
      const publicSynthesis = math ? dropUnreportableGroups(afterMathReady, math.result) : afterMathReady;

      if ((afterMathReady.lang === "en" && lang === "en") || (afterMathReady.lang === "zh" && lang === "zh-TW")) {
        return {
          ok: true,
          result: { ...publicSynthesis, translated: false, cached: true },
        };
      }

      const cachedRow = this.sql()
        .exec(
          `SELECT payload_json, source FROM synthesis_translations WHERE generated_at = ? AND lang = ?`,
          afterMathReady.generatedAt,
          lang,
        )
        .toArray()[0] as { payload_json?: unknown; source?: unknown } | undefined;
      if (typeof cachedRow?.payload_json === "string" && cachedRow.payload_json) {
        try {
          const parsed = JSON.parse(cachedRow.payload_json) as SensemakingSynthesis;
          const safeRaw = math ? dropUnreportableGroups(parsed, math.result) : parsed;
          const safeCached = lang === "zh-TW" ? normalizeZhTwSynthesis(safeRaw) : safeRaw;
          if (isTranslatedSynthesisComplete(safeCached, publicSynthesis, lang)) {
            return {
              ok: true,
              result: {
                ...safeCached,
                translated: true,
                translatedLang: lang,
                translationSource: typeof cachedRow.source === "string" ? cachedRow.source : safeCached.translationSource,
                cached: true,
              },
            };
          }
        } catch {
          // Corrupted cache row: re-translate below.
        }
      }

      // L05-F1: unpinned (anonymous HTTP) reads back off after a failure for this
      // (generatedAt, lang). Pinned calls (expectedGeneratedAt set) are queue/admin
      // prewarm and must still be able to retry inside the window.
      if (
        expectedGeneratedAt === undefined &&
        this.translationFailureBackoffOpen("synthesis", `${afterMathReady.generatedAt}:${lang}`, now)
      ) {
        return {
          ok: true,
          result: { ...publicSynthesis, translated: false, cached: false },
          fallback: true,
        };
      }

      const inflightKey = `${afterMathReady.generatedAt}:${lang}`;
      let pending = this.inflightSynthesisTranslations.get(inflightKey);
      if (!pending) {
        pending = this.runAiSynthesisTranslation(id, afterMathReady, lang, settings.title, now).finally(() => {
          this.inflightSynthesisTranslations.delete(inflightKey);
        });
        this.inflightSynthesisTranslations.set(inflightKey, pending);
      }
      const resolved = await pending;
      // C-F5: Revalidate synthesis generatedAt AFTER await (including fallback) before returning.
      const latestReady = this.readReadySynthesis();
      if (!latestReady || !isSynthesisPrivacyCurrent(latestReady)) {
        return { ok: false, error: "synthesis not ready", status: 404 };
      }
      if (latestReady.generatedAt !== afterMathReady.generatedAt) {
        if (expectedGeneratedAt === undefined && attempt + 1 < maxAttempts) {
          continue;
        }
        return { ok: false, error: "synthesis not ready", status: 404 };
      }
      const { fallback, ...rawResult } = resolved;
      if (fallback) {
        // Only record a negative backoff on anonymous on-demand reads; a transient Queue
        // prewarm failure must not lock users out of recovery for 5 minutes.
        if (expectedGeneratedAt === undefined) {
          this.recordTranslationFailure("synthesis", `${afterMathReady.generatedAt}:${lang}`, now);
        }
      } else {
        this.clearTranslationFailure("synthesis", `${afterMathReady.generatedAt}:${lang}`);
      }
      // L05-F3: the pre-await math snapshot may be stale by now (a background recompute can
      // drop a group below k while the model call is in flight, with generatedAt unchanged).
      // Re-read current math and apply sufficiency + dropUnreportableGroups against it.
      const latestMath = await this.getResults(null, now);
      const effectiveMath = latestMath ?? math;
      if (
        effectiveMath &&
        (effectiveMath.result.nParticipantsClustered < 4 ||
          (Array.isArray(effectiveMath.result.groups) && effectiveMath.result.groups.length < 2))
      ) {
        return { ok: false, error: "synthesis not ready", status: 404 };
      }
      const result = effectiveMath ? dropUnreportableGroups(rawResult, effectiveMath.result) : rawResult;
      return { ok: true, result, ...(fallback ? { fallback: true } : {}) };
    }

    return { ok: false, error: "synthesis not ready", status: 404 };
  }

  private async runAiSynthesisTranslation(
    conversationId: string,
    synthesis: SensemakingSynthesis,
    targetLang: CanonicalLocale,
    topic: string,
    now: number,
  ): Promise<TranslateSynthesisResult & { fallback?: boolean }> {
    const fallbackResult: TranslateSynthesisResult & { fallback?: boolean } = {
      ...synthesis,
      translated: false,
      cached: false,
      fallback: true,
    };

    if (!this.env?.AI) return fallbackResult;

    const isStillCurrent = (): boolean => {
      const cur = this.readReadySynthesis();
      return Boolean(cur && isSynthesisPrivacyCurrent(cur) && cur.generatedAt === synthesis.generatedAt);
    };
    const synthTranslateInput = {
      synthesis,
      targetLang,
      topic,
      conversationId,
      shouldContinue: isStillCurrent,
    };
    const translated = await translateSynthesisPayload(this.env, synthTranslateInput);

    // C-F5: Revalidate live synthesis generatedAt AFTER await before writing to SQLite.
    if (!isStillCurrent()) {
      return fallbackResult;
    }
    if (!translated) return fallbackResult;

    this.sql().exec(
      `INSERT INTO synthesis_translations (generated_at, lang, payload_json, source, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(generated_at, lang) DO UPDATE SET
         payload_json = excluded.payload_json,
         source = excluded.source,
         updated_at = excluded.updated_at`,
      synthesis.generatedAt,
      targetLang,
      JSON.stringify(translated.synthesis),
      translated.source,
      now,
    );

    return {
      ...translated.synthesis,
      translated: true,
      translatedLang: targetLang,
      translationSource: translated.source,
      cached: false,
    };
  }

  /** Queue 消費者用：取得核准意見原文與尚缺翻譯之語系清單 */
  async getStatementForTranslation(
    sid: number,
    onlyManual = false,
  ): Promise<{
    text: string;
    originalLang: CanonicalLocale;
    topic: string;
    existingLangs: CanonicalLocale[];
  } | null> {
    const settings = this.settings();
    if (!settings) return null;
    const row = this.sql()
      .exec(`SELECT text, original_lang, status FROM statements WHERE sid = ?`, sid)
      .toArray()[0] as { text?: unknown; original_lang?: unknown; status?: unknown } | undefined;
    if (!row || String(row.status) !== "approved") return null;

    const text = sanitizeStatementInput(String(row.text));
    const originalLang =
      canonicalizeLocale(typeof row.original_lang === "string" ? row.original_lang : null) ??
      (inferSourceLanguage(text, "", [{ text }]) === "zh" ? "zh-TW" : this.getOriginalLang(settings));
    const existingRows = onlyManual
      ? this.sql().exec(`SELECT lang FROM statement_translations WHERE sid = ? AND source = 'manual'`, sid).toArray()
      : this.sql().exec(`SELECT lang FROM statement_translations WHERE sid = ?`, sid).toArray();
    const existingLangs = existingRows
      .map((r) => canonicalizeLocale(String(r.lang)))
      .filter((l): l is CanonicalLocale => l !== null);

    return {
      text,
      originalLang,
      topic: settings.title,
      existingLangs,
    };
  }

  async listSidsForTranslationRefresh(
    token: string,
    requestedSids?: number[],
    force = false,
    trusted = false,
    now = Date.now(),
  ): Promise<
    | { ok: true; sids: number[] }
    | { ok: false; error: string; code?: string; status?: number; retryAfter?: number }
  > {
    if (!this.isInitialized()) return { ok: false, error: "not found", status: 404 };
    if (!trusted && !(await this.verifyAdmin(token))) return { ok: false, error: "unauthorized", status: 401 };
    if (this.takedownBlocks(trusted)) return { ok: false, error: "conversation taken down", status: 403 };
    const settings = this.settings();
    if (!settings) return { ok: false, error: "not found", status: 404 };

    // C-F4: Reject invalid or empty `sids` filter arrays instead of falling back to a full refresh.
    if (requestedSids !== undefined) {
      if (
        !Array.isArray(requestedSids) ||
        requestedSids.length === 0 ||
        requestedSids.length > MAX_APPROVED_STATEMENTS ||
        !requestedSids.every((s) => typeof s === "number" && Number.isInteger(s) && s > 0)
      ) {
        return {
          ok: false,
          error: "sids must be a non-empty array of positive integers",
          code: "invalid_sids",
          status: 400,
        };
      }
    }

    // M-12: Per-poll cooldown (60s) on admin translation refresh.
    const lastRefreshAt = Number(this.getMeta("lastTranslationRefreshAt") ?? "0");
    if (lastRefreshAt > 0 && now - lastRefreshAt < TRANSLATION_REFRESH_COOLDOWN_MS) {
      return {
        ok: false,
        error: "translation refresh cooldown active, please wait",
        code: "rate_limited",
        status: 429,
        retryAfter: lastRefreshAt + TRANSLATION_REFRESH_COOLDOWN_MS,
      };
    }

    const approvedRows = this.sql()
      .exec(`SELECT sid, text, original_lang FROM statements WHERE status = 'approved' ORDER BY sid`)
      .toArray();

    let sids: number[];
    if (requestedSids !== undefined) {
      const requestedSet = new Set(requestedSids);
      sids = approvedRows.map((r) => Number(r.sid)).filter((sid) => requestedSet.has(sid));
    } else {
      const fallbackLang = this.getOriginalLang(settings);
      sids = [];
      for (const row of approvedRows) {
        const sid = Number(row.sid);
        const text = sanitizeStatementInput(String(row.text));
        const stmtOriginalLang =
          canonicalizeLocale(typeof row.original_lang === "string" ? row.original_lang : null) ??
          (inferSourceLanguage(text, "", [{ text }]) === "zh" ? "zh-TW" : fallbackLang);
        const transRows = force
          ? this.sql().exec(`SELECT lang FROM statement_translations WHERE sid = ? AND source = 'manual'`, sid).toArray()
          : this.sql().exec(`SELECT lang FROM statement_translations WHERE sid = ?`, sid).toArray();
        const existingSet = new Set<CanonicalLocale>();
        for (const tr of transRows) {
          const loc = canonicalizeLocale(String(tr.lang));
          if (loc && loc !== stmtOriginalLang) {
            existingSet.add(loc);
          }
        }
        if (existingSet.size < CANONICAL_LOCALES.length - 1) {
          sids.push(sid);
        }
      }
    }

    this.setMeta("lastTranslationRefreshAt", String(now));
    return { ok: true, sids };
  }

  async prepareTranslationRefresh(
    token: string,
    requestedSids?: number[],
    force = false,
    trusted = false,
    now = Date.now(),
  ): ReturnType<Conversation["listSidsForTranslationRefresh"]> {
    return this.listSidsForTranslationRefresh(token, requestedSids, force, trusted, now);
  }

  /** Queue 消費者用：批次寫入 29 語系 AI 翻譯，保留既有人工作業翻譯不被覆蓋 */
  async saveAiStatementTranslations(
    sid: number,
    translations: Record<string, string>,
    source: string,
    now: number,
  ): Promise<{ ok: true; savedCount: number; langs: string[] }> {
    if (!this.isInitialized()) return { ok: true, savedCount: 0, langs: [] };
    this.migrate();
    const row = this.sql().exec(`SELECT status FROM statements WHERE sid = ?`, sid).toArray()[0] as
      | { status?: unknown }
      | undefined;
    if (!row || String(row.status) !== "approved") {
      return { ok: true, savedCount: 0, langs: [] };
    }

    const savedLangs: string[] = [];
    this.ctx.storage.transactionSync(() => {
      for (const [rawLang, rawText] of Object.entries(translations)) {
        const loc = canonicalizeLocale(rawLang);
        const trimmed =
          typeof rawText === "string"
            ? clampUtf16Clean(sanitizeStatementInput(rawText), MAX_STATEMENT_LENGTH)
            : "";
        if (!loc || !trimmed) continue;
        this.sql().exec(
          `INSERT INTO statement_translations (sid, lang, text, source, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(sid, lang) DO UPDATE SET
             text = excluded.text,
             source = excluded.source,
             updated_at = excluded.updated_at
           WHERE statement_translations.source != 'manual'`,
          sid,
          loc,
          trimmed,
          source || "ai",
          now,
        );
        savedLangs.push(loc);
      }
    });
    return { ok: true, savedCount: savedLangs.length, langs: savedLangs };
  }

  async upsertTranslations(
    token: string,
    input: {
      titleTranslations?: Record<string, string>;
      descriptionTranslations?: Record<string, string>;
      statementTranslations?: Record<string, Record<string, string>> | Array<{ sid: number; lang: string; text: string }>;
      seedTranslations?: Record<string, string[]>;
    },
    now: number,
    trusted = false,
  ): Promise<
    | { ok: true; availableLanguages: string[]; updatedStatements: number; langs: string[] }
    | { ok: false; error: string; status?: number }
  > {
    if (!this.isInitialized()) return { ok: false, error: "not found", status: 404 };
    if (!trusted && !(await this.verifyAdmin(token))) return { ok: false, error: "unauthorized", status: 401 };
    if (this.takedownBlocks(trusted)) return { ok: false, error: "conversation taken down", status: 403 };
    const settings = this.settings();
    if (!settings) return { ok: false, error: "not found", status: 404 };
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return { ok: false, error: "invalid translations payload", status: 400 };
    }

    // M-10: Validate shapes, count items, and deduplicate canonical (sid, locale) pairs BEFORE transactionSync.
    let rawItemCount = 0;
    const titleUpdates = new Map<CanonicalLocale, string>();
    if (input.titleTranslations !== undefined) {
      if (!input.titleTranslations || typeof input.titleTranslations !== "object" || Array.isArray(input.titleTranslations)) {
        return { ok: false, error: "invalid titleTranslations", status: 400 };
      }
      const entries = Object.entries(input.titleTranslations);
      rawItemCount += entries.length;
      if (rawItemCount > MAX_UPSERT_TRANSLATION_ITEMS) {
        return { ok: false, error: `too many translation items (max ${MAX_UPSERT_TRANSLATION_ITEMS})`, status: 400 };
      }
      for (const [k, v] of entries) {
        const loc = canonicalizeLocale(k);
        const trimmed = typeof v === "string" ? clampUtf16Clean(v, 120) : "";
        if (loc && trimmed) titleUpdates.set(loc, trimmed);
      }
    }

    const descriptionUpdates = new Map<CanonicalLocale, string>();
    if (input.descriptionTranslations !== undefined) {
      if (
        !input.descriptionTranslations ||
        typeof input.descriptionTranslations !== "object" ||
        Array.isArray(input.descriptionTranslations)
      ) {
        return { ok: false, error: "invalid descriptionTranslations", status: 400 };
      }
      const entries = Object.entries(input.descriptionTranslations);
      rawItemCount += entries.length;
      if (rawItemCount > MAX_UPSERT_TRANSLATION_ITEMS) {
        return { ok: false, error: `too many translation items (max ${MAX_UPSERT_TRANSLATION_ITEMS})`, status: 400 };
      }
      for (const [k, v] of entries) {
        const loc = canonicalizeLocale(k);
        const trimmed = typeof v === "string" ? clampUtf16Clean(v, 2000) : "";
        if (loc && trimmed) descriptionUpdates.set(loc, trimmed);
      }
    }

    const validSids = new Set(
      this.sql()
        .exec(`SELECT sid FROM statements`)
        .toArray()
        .map((r) => Number(r.sid)),
    );
    const dedupedStmts = new Map<string, { sid: number; lang: CanonicalLocale; text: string }>();

    const queueStmt = (sid: number, rawLang: string, rawText: string) => {
      if (!validSids.has(sid)) return;
      const loc = canonicalizeLocale(rawLang);
      const trimmed = clampUtf16Clean(sanitizeStatementInput(rawText), MAX_STATEMENT_LENGTH);
      if (!loc || !trimmed) return;
      dedupedStmts.set(`${sid}:${loc}`, { sid, lang: loc, text: trimmed });
    };

    if (input.statementTranslations !== undefined) {
      if (Array.isArray(input.statementTranslations)) {
        rawItemCount += input.statementTranslations.length;
        if (rawItemCount > MAX_UPSERT_TRANSLATION_ITEMS) {
          return { ok: false, error: `too many translation items (max ${MAX_UPSERT_TRANSLATION_ITEMS})`, status: 400 };
        }
        for (const item of input.statementTranslations) {
          if (
            item &&
            typeof item === "object" &&
            !Array.isArray(item) &&
            typeof item.sid === "number" &&
            Number.isInteger(item.sid) &&
            item.sid > 0 &&
            typeof item.lang === "string" &&
            typeof item.text === "string"
          ) {
            queueStmt(item.sid, item.lang, item.text);
          }
        }
      } else if (input.statementTranslations && typeof input.statementTranslations === "object") {
        for (const [langKey, sidMap] of Object.entries(input.statementTranslations)) {
          if (!sidMap || typeof sidMap !== "object" || Array.isArray(sidMap)) continue;
          const sidEntries = Object.entries(sidMap);
          rawItemCount += sidEntries.length;
          if (rawItemCount > MAX_UPSERT_TRANSLATION_ITEMS) {
            return { ok: false, error: `too many translation items (max ${MAX_UPSERT_TRANSLATION_ITEMS})`, status: 400 };
          }
          for (const [sidKey, txt] of sidEntries) {
            const sid = Number(sidKey);
            if (Number.isInteger(sid) && sid > 0 && typeof txt === "string") {
              queueStmt(sid, langKey, txt);
            }
          }
        }
      } else {
        return { ok: false, error: "invalid statementTranslations", status: 400 };
      }
    }

    if (input.seedTranslations !== undefined) {
      if (!input.seedTranslations || typeof input.seedTranslations !== "object" || Array.isArray(input.seedTranslations)) {
        return { ok: false, error: "invalid seedTranslations", status: 400 };
      }
      const seedSids = this.sql()
        .exec(`SELECT sid FROM statements WHERE is_seed = 1 ORDER BY sid`)
        .toArray()
        .map((r) => Number(r.sid));
      for (const [langKey, arr] of Object.entries(input.seedTranslations)) {
        if (!Array.isArray(arr)) continue;
        rawItemCount += arr.length;
        if (rawItemCount > MAX_UPSERT_TRANSLATION_ITEMS) {
          return { ok: false, error: `too many translation items (max ${MAX_UPSERT_TRANSLATION_ITEMS})`, status: 400 };
        }
        for (let i = 0; i < Math.min(seedSids.length, arr.length); i++) {
          const txt = arr[i];
          if (typeof txt === "string") queueStmt(seedSids[i]!, langKey, txt);
        }
      }
    }

    this.migrate();
    let updatedStatements = 0;
    const touchedLangs = new Set<string>();
    this.ctx.storage.transactionSync(() => {
      if (input.titleTranslations !== undefined && titleUpdates.size > 0) {
        const cur = this.parseTranslationRecord("titleTranslations");
        for (const [loc, val] of titleUpdates) {
          cur[loc] = val;
          touchedLangs.add(loc);
        }
        this.setMeta("titleTranslations", JSON.stringify(cur));
      }

      if (input.descriptionTranslations !== undefined && descriptionUpdates.size > 0) {
        const cur = this.parseTranslationRecord("descriptionTranslations");
        for (const [loc, val] of descriptionUpdates) {
          cur[loc] = val;
          touchedLangs.add(loc);
        }
        this.setMeta("descriptionTranslations", JSON.stringify(cur));
      }

      for (const entry of dedupedStmts.values()) {
        this.sql().exec(
          `INSERT INTO statement_translations (sid, lang, text, source, updated_at)
           VALUES (?, ?, ?, 'manual', ?)
           ON CONFLICT(sid, lang) DO UPDATE SET text = excluded.text, source = 'manual', updated_at = excluded.updated_at`,
          entry.sid,
          entry.lang,
          entry.text,
          now,
        );
        touchedLangs.add(entry.lang);
        updatedStatements++;
      }
    });

    const originalLang = this.getOriginalLang(settings);
    const availableLanguages = this.getAvailableLanguages(originalLang);
    return {
      ok: true,
      availableLanguages,
      updatedStatements,
      langs: [...touchedLangs],
    };
  }

  private computeAdminStats(): AdminStats {
    const counts = this.sql()
      .exec(
        `SELECT
           SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved,
           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS rejected,
           COALESCE(SUM(CASE WHEN status = 'approved' THEN agrees + disagrees + passes ELSE 0 END), 0) AS votes
         FROM statements`,
      )
      .one();
    const mathAtRaw = this.getMeta("mathComputedAt");
    const mathComputedAt = mathAtRaw ? Number(mathAtRaw) : null;

    let synthesisStatus: AdminStats["synthesisStatus"] = "none";
    const ready = this.readReadySynthesis();
    if (ready) {
      synthesisStatus = "ready";
    } else if (this.getMeta("synthesis_pending")) {
      synthesisStatus = "pending";
    } else if (this.getMeta("synthesis_failure")) {
      synthesisStatus = "unavailable";
    }

    return {
      participants: this.totalParticipantCount(),
      votes: Number(counts.votes ?? 0),
      approved: Number(counts.approved ?? 0),
      pending: Number(counts.pending ?? 0),
      rejected: Number(counts.rejected ?? 0),
      shardCount: this.shardCount(),
      mathComputedAt: mathComputedAt && Number.isFinite(mathComputedAt) ? mathComputedAt : null,
      synthesisStatus,
    };
  }

  private mapStatementRow(r: Record<string, SqlStorageValue>): StatementView {
    return {
      sid: Number(r.sid),
      text: sanitizeStatementInput(String(r.text)),
      status: String(r.status),
      isSeed: Number(r.is_seed) === 1,
      agrees: Number(r.agrees),
      disagrees: Number(r.disagrees),
      passes: Number(r.passes),
      createdAt: Number(r.created_at),
      ...(typeof r.moderation_note === "string" && r.moderation_note
        ? { moderationNote: r.moderation_note }
        : {}),
    };
  }

  async adminOverview(
    token: string,
    trusted = false,
    options?: AdminOverviewOptions,
  ): Promise<
    | {
        settings: ConversationSettings;
        statements: StatementView[];
        stats: AdminStats;
        rejectedPagination: RejectedPagination;
      }
    | { error: string }
  > {
    if (!this.isInitialized()) return { error: "not found" };
    if (!trusted && !(await this.verifyAdmin(token))) return { error: "unauthorized" };
    const settings = this.settings();
    if (!settings) return { error: "not found" };

    // C-F1: Bound and paginate rejected statements so admin overview stays O(1)-bounded.
    const rejectedLimit =
      typeof options?.rejectedLimit === "number" && Number.isFinite(options.rejectedLimit)
        ? Math.max(1, Math.min(MAX_REJECTED_STATEMENTS, Math.floor(options.rejectedLimit)))
        : MAX_REJECTED_STATEMENTS;
    const beforeSid =
      typeof options?.rejectedBeforeSid === "number" &&
      Number.isInteger(options.rejectedBeforeSid) &&
      options.rejectedBeforeSid > 0
        ? options.rejectedBeforeSid
        : null;

    const activeRows = this.sql()
      .exec(
        `SELECT sid, text, status, is_seed, created_at, agrees, disagrees, passes, moderation_note
         FROM statements
         WHERE status IN ('approved', 'pending')
         ORDER BY sid`,
      )
      .toArray()
      .map((r) => this.mapStatementRow(r));

    const rejectedQueryRows = (
      beforeSid !== null
        ? this.sql().exec(
            `SELECT sid, text, status, is_seed, created_at, agrees, disagrees, passes, moderation_note
             FROM statements
             WHERE status = 'rejected' AND sid < ?
             ORDER BY sid DESC
             LIMIT ?`,
            beforeSid,
            rejectedLimit + 1,
          )
        : this.sql().exec(
            `SELECT sid, text, status, is_seed, created_at, agrees, disagrees, passes, moderation_note
             FROM statements
             WHERE status = 'rejected'
             ORDER BY sid DESC
             LIMIT ?`,
            rejectedLimit + 1,
          )
    ).toArray();

    const hasMore = rejectedQueryRows.length > rejectedLimit;
    const pageRejected = rejectedQueryRows.slice(0, rejectedLimit).map((r) => this.mapStatementRow(r));
    const nextBeforeSid =
      hasMore && pageRejected.length > 0 ? pageRejected[pageRejected.length - 1]!.sid : null;

    const combined = [...activeRows, ...pageRejected].sort((a, b) => a.sid - b.sid);

    return {
      settings: {
        ...settings,
        aiModeration: normalizeAiModerationMode(settings.aiModeration) ?? "off",
      },
      statements: combined,
      stats: this.computeAdminStats(),
      rejectedPagination: {
        limit: rejectedLimit,
        hasMore,
        nextBeforeSid,
        retainedCap: MAX_REJECTED_STATEMENTS,
      },
    };
  }

  private clearSynthesisForModeration(): void {
    this.setMeta("synthesis_data", "");
    this.setMeta("synthesis_pending", "");
    this.setMeta("synthesis_failure", "");
    this.setMeta(SYNTHESIS_ENQUEUED_REVISION_KEY, "");
    this.sql().exec(`DELETE FROM synthesis_translations`);
  }

  async moderateStatement(
    token: string,
    sid: number,
    action: "approve" | "reject",
    trusted = false,
  ): Promise<
    | {
        ok: true;
        langs?: string[];
        translatedLangs?: string[];
        translatedPairs?: Array<{ sid: number; lang: string }>;
        synthesisRev?: number | null;
      }
    | { ok: false; error: string; status?: number }
  > {
    if (!this.isInitialized()) return { ok: false, error: "not found" };
    if (!trusted && !(await this.verifyAdmin(token))) return { ok: false, error: "unauthorized" };
    if (this.takedownBlocks(trusted)) return { ok: false, error: "conversation taken down", status: 403 };
    const settings = this.settings();
    if (!settings) return { ok: false, error: "not found" };
    const rows = this.sql().exec(`SELECT status, original_lang FROM statements WHERE sid = ?`, sid).toArray();
    if (rows.length === 0) return { ok: false, error: "not found" };
    const prevStatus = String(rows[0]!.status);
    const stmtOrigLang =
      canonicalizeLocale(typeof rows[0]!.original_lang === "string" ? rows[0]!.original_lang : null) ??
      this.getOriginalLang(settings);
    const status = action === "approve" ? "approved" : "rejected";
    if (prevStatus === status) return { ok: true };
    if (status === "approved") {
      const approvedCount = Number(
        this.sql().exec(`SELECT COUNT(*) AS n FROM statements WHERE status = 'approved'`).one().n,
      );
      if (approvedCount >= MAX_APPROVED_STATEMENTS) {
        return { ok: false, error: "approved statement limit reached" };
      }
    }
    this.migrate();
    const now = Date.now();
    const revokingApproved = prevStatus === "approved" && status === "rejected";
    const prevSynthesisRev = revokingApproved ? (this.readReadySynthesis()?.generatedAt ?? null) : null;
    const translatedLangsBefore = this.sql()
      .exec(`SELECT lang FROM statement_translations WHERE sid = ?`, sid)
      .toArray()
      .map((r) => String(r.lang));
    const pairLangs = [...new Set<string>([stmtOrigLang, ...translatedLangsBefore])];

    let bumpedCloseGen: number | null = null;
    this.ctx.storage.transactionSync(() => {
      this.sql().exec(`UPDATE statements SET status = ? WHERE sid = ?`, status, sid);
      if (status === "rejected") {
        // C-F1: Bound rejected retention.
        this.pruneRejectedStatements();
      }
      if (revokingApproved) {
        // M-23: Invalidate cross-isolate hot metadata snapshots on rejection of an approved statement.
        bumpedCloseGen = this.bumpCloseGeneration();
        this.markDirty(now, true);
        // 撤銷已核准陳述會使舊綜整的 prose / citations 可能引用已下架內容：
        // 立即清除綜整與翻譯快取，不走冷卻期 stale。
        this.clearSynthesisForModeration();
        // L05-F2: also drop the math snapshot so no read can serve the rejected sid
        // before the background alarm recomputes (computeResults re-derives it).
        this.setMeta("mathCache", "");
      } else if (status === "approved") {
        this.markDirty(now, true);
        // 核准新陳述不會讓既有綜整引用遭撤銷內容：保留現有 AI 綜整與多語翻譯直到下次冷卻期滿刷新。
        this.setMeta(SYNTHESIS_ENQUEUED_REVISION_KEY, "");
      }
      // pending -> rejected 未動到公開陳述或投票矩陣：保留既有綜整、數學結果與 closeGeneration。
    });
    if (bumpedCloseGen !== null) {
      await this.pushCloseGenerationToShards(bumpedCloseGen);
    }
    if (revokingApproved || status === "approved") {
      await this.scheduleMathAlarmIfNeeded(now);
    }
    const langs = this.getAvailableLanguages(this.getOriginalLang(settings));
    return {
      ok: true,
      langs,
      translatedLangs: pairLangs,
      translatedPairs: pairLangs.map((lang) => ({ sid, lang })),
      synthesisRev: prevSynthesisRev,
    };
  }

  async bulkModerateStatements(
    token: string,
    actions: Array<{ sid: number; action: "approve" | "reject" }>,
    trusted = false,
  ): Promise<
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
  > {
    if (!this.isInitialized()) return { ok: false, error: "not found" };
    if (!trusted && !(await this.verifyAdmin(token))) return { ok: false, error: "unauthorized" };
    if (this.takedownBlocks(trusted)) return { ok: false, error: "conversation taken down", status: 403 };
    const settings = this.settings();
    if (!settings) return { ok: false, error: "not found" };
    if (!Array.isArray(actions)) return { ok: false, error: "actions array required" };

    this.migrate();
    const now = Date.now();
    const prevSynthesisRev = this.readReadySynthesis()?.generatedAt ?? null;
    const defaultOrigLang = this.getOriginalLang(settings);
    let updated = 0;
    let skipped = 0;
    let rejectedAny = false;
    let rejectedApproved = false;
    let approvedAny = false;
    const approvedSids: number[] = [];
    const translatedPairs: Array<{ sid: number; lang: string }> = [];
    const seenPairs = new Set<string>();
    const addPair = (sid: number, lang: string) => {
      const key = `${sid}:${lang}`;
      if (!seenPairs.has(key)) {
        seenPairs.add(key);
        translatedPairs.push({ sid, lang });
      }
    };

    let bumpedCloseGen: number | null = null;
    this.ctx.storage.transactionSync(() => {
      let approvedCount = Number(
        this.sql().exec(`SELECT COUNT(*) AS n FROM statements WHERE status = 'approved'`).one().n,
      );
      for (const item of actions.slice(0, 500)) {
        if (!item || !Number.isInteger(item.sid) || item.sid <= 0) {
          skipped++;
          continue;
        }
        if (item.action !== "approve" && item.action !== "reject") {
          skipped++;
          continue;
        }
        const rows = this.sql()
          .exec(`SELECT status, original_lang FROM statements WHERE sid = ?`, item.sid)
          .toArray();
        if (rows.length === 0) {
          skipped++;
          continue;
        }
        const prevStatus = String(rows[0]!.status);
        const stmtOrigLang =
          canonicalizeLocale(typeof rows[0]!.original_lang === "string" ? rows[0]!.original_lang : null) ??
          defaultOrigLang;
        const nextStatus = item.action === "approve" ? "approved" : "rejected";
        if (prevStatus === nextStatus) continue;
        if (nextStatus === "approved") {
          if (approvedCount >= MAX_APPROVED_STATEMENTS) {
            skipped++;
            continue;
          }
          approvedCount++;
          approvedSids.push(item.sid);
          approvedAny = true;
        } else {
          rejectedAny = true;
          if (prevStatus === "approved") {
            approvedCount = Math.max(0, approvedCount - 1);
            rejectedApproved = true;
          }
        }
        addPair(item.sid, stmtOrigLang);
        const trLangs = this.sql()
          .exec(`SELECT lang FROM statement_translations WHERE sid = ?`, item.sid)
          .toArray();
        for (const tr of trLangs) addPair(item.sid, String(tr.lang));
        this.sql().exec(`UPDATE statements SET status = ? WHERE sid = ?`, nextStatus, item.sid);
        updated++;
      }
      if (rejectedAny) {
        this.pruneRejectedStatements();
      }
      if (rejectedApproved) {
        bumpedCloseGen = this.bumpCloseGeneration();
      }
      if (approvedAny || rejectedApproved) {
        this.markDirty(now, true);
        if (rejectedApproved) {
          this.clearSynthesisForModeration();
          // L05-F2: drop the math snapshot together with the synthesis (see moderateStatement).
          this.setMeta("mathCache", "");
        } else {
          this.setMeta(SYNTHESIS_ENQUEUED_REVISION_KEY, "");
        }
      }
    });

    if (bumpedCloseGen !== null) {
      await this.pushCloseGenerationToShards(bumpedCloseGen);
    }
    if (approvedAny || rejectedApproved) {
      await this.scheduleMathAlarmIfNeeded(now);
    }
    const langs = this.getAvailableLanguages(defaultOrigLang);
    return {
      ok: true,
      updated,
      skipped,
      langs,
      approvedSids,
      translatedPairs,
      synthesisRev: rejectedApproved ? prevSynthesisRev : null,
    };
  }

  async addSeedStatement(
    token: string,
    text: string,
    now: number,
    trusted = false,
  ): Promise<{ ok: true; sid?: number; langs?: string[]; synthesisRev?: number | null } | { ok: false; error: string; status?: number }> {
    if (!this.isInitialized()) return { ok: false, error: "not found" };
    if (!trusted && !(await this.verifyAdmin(token))) return { ok: false, error: "unauthorized" };
    if (this.takedownBlocks(trusted)) return { ok: false, error: "conversation taken down", status: 403 };
    const settings = this.settings();
    if (!settings) return { ok: false, error: "not found" };
    const trimmed = sanitizeStatementInput(text);
    if (!trimmed || trimmed.length > MAX_STATEMENT_LENGTH) {
      return { ok: false, error: "invalid statement" };
    }
    const approvedCount = Number(
      this.sql().exec(`SELECT COUNT(*) AS n FROM statements WHERE status = 'approved'`).one().n,
    );
    if (approvedCount >= MAX_APPROVED_STATEMENTS) {
      return { ok: false, error: "approved statement limit reached" };
    }
    this.migrate();
    const stmtLang =
      inferSourceLanguage(trimmed, "", [{ text: trimmed }]) === "zh"
        ? "zh-TW"
        : this.getOriginalLang(settings);
    let insertedSid = 0;
    this.ctx.storage.transactionSync(() => {
      const inserted = this.sql()
        .exec(
          `INSERT INTO statements (text, submitter_pid, status, is_seed, created_at, original_lang)
           VALUES (?, NULL, 'approved', 1, ?, ?) RETURNING sid`,
          trimmed,
          now,
          stmtLang,
        )
        .one();
      insertedSid = Number(inserted.sid);
      this.markDirty(now, true);
      // 新增種子陳述不會讓既有綜整引用遭撤銷內容：保留現有 AI 綜整與多語翻譯直到下次冷卻期滿刷新。
      this.setMeta(SYNTHESIS_ENQUEUED_REVISION_KEY, "");
    });
    await this.scheduleMathAlarmIfNeeded(now);
    const langs = this.getAvailableLanguages(this.getOriginalLang(settings));
    return { ok: true, sid: insertedSid, langs, synthesisRev: null };
  }

  async forceSynthesisRefresh(
    token: string,
    conversationId: string,
    now: number,
    trusted = false,
  ): Promise<
    | (CheckSynthesisResult & { ok: true; synthesisRev?: number | null })
    | { ok: false; error: string; code?: string; status?: number; retryAfter?: number }
  > {
    if (!this.isInitialized()) return { ok: false, error: "not found", status: 404 };
    if (!trusted && !(await this.verifyAdmin(token))) return { ok: false, error: "unauthorized", status: 401 };
    if (this.takedownBlocks(trusted)) return { ok: false, error: "conversation taken down", status: 403 };
    if (!this.settings()) return { ok: false, error: "not found", status: 404 };

    // M-12: Enforce per-poll 60-second cooldown on forced synthesis refresh.
    const lastRefreshAt = Number(this.getMeta("lastSynthesisForceRefreshAt") ?? "0");
    if (lastRefreshAt > 0 && now - lastRefreshAt < SYNTHESIS_FORCE_REFRESH_COOLDOWN_MS) {
      return {
        ok: false,
        error: "synthesis refresh cooldown active, please wait",
        code: "rate_limited",
        status: 429,
        retryAfter: lastRefreshAt + SYNTHESIS_FORCE_REFRESH_COOLDOWN_MS,
      };
    }

    const prevSynthesisRev = this.readReadySynthesis()?.generatedAt ?? null;
    this.setMeta("lastSynthesisForceRefreshAt", String(now));
    this.setMeta(SYNTHESIS_AI_CLAIM_KEY, "");
    this.clearSynthesisForModeration();
    const res = await this.checkOrStartSynthesis(conversationId, now);
    return { ok: true, ...res, synthesisRev: prevSynthesisRev };
  }

  async updateSettings(
    token: string,
    patch: Partial<ConversationSettings>,
    trusted = false,
    now = Date.now(),
  ): Promise<
    | { ok: true; settings: ConversationSettings; synthesisRev?: number | null }
    | { ok: false; error: string; status?: number }
  > {
    if (!this.isInitialized()) return { ok: false, error: "not found" };
    if (!trusted && !(await this.verifyAdmin(token))) return { ok: false, error: "unauthorized" };
    if (this.takedownBlocks(trusted)) return { ok: false, error: "conversation taken down", status: 403 };
    const current = this.settings();
    if (!current) return { ok: false, error: "not found" };
    // L10-F3 remainder: sanitize/clamp a new title and description exactly as creation does.
    const nextTitle =
      typeof patch.title === "string"
        ? clampUtf16Clean(sanitizeStatementInput(patch.title), MAX_TITLE_LENGTH)
        : current.title;
    if (typeof patch.title === "string" && !nextTitle) {
      return { ok: false, error: "title is required", status: 400 };
    }
    const nextDescription =
      typeof patch.description === "string"
        ? clampUtf16Clean(sanitizeStatementInput(patch.description, { preserveLineBreaks: true }), MAX_DESCRIPTION_LENGTH)
        : current.description;
    const next: ConversationSettings = {
      title: nextTitle,
      description: nextDescription,
      autoApprove: typeof patch.autoApprove === "boolean" ? patch.autoApprove : current.autoApprove,
      allowSubmissions:
        typeof patch.allowSubmissions === "boolean" ? patch.allowSubmissions : current.allowSubmissions,
      openData: typeof patch.openData === "boolean" ? patch.openData : current.openData,
      status: patch.status === "open" || patch.status === "closed" ? patch.status : current.status,
      aiModeration:
        normalizeAiModerationMode(patch.aiModeration) ??
        normalizeAiModerationMode(current.aiModeration) ??
        "off",
      altUrl: typeof patch.altUrl === "string" ? sanitizeAltUrl(patch.altUrl) : current.altUrl,
    };

    const prevSynthesisRev =
      next.title !== current.title || next.description !== current.description
        ? (this.readReadySynthesis()?.generatedAt ?? null)
        : null;

    let closeGenToPush: { gen: number; closed: boolean } | null = null;
    let exportGenToPush: { gen: number; openData: boolean } | null = null;

    this.setMeta("settings", JSON.stringify(next));
    // L06-F1: only a trusted "open" lifts a takedown.
    if (trusted && patch.status === "open") {
      this.setMeta("takenDownAt", "");
    }
    // M-58: Increment settingsRevision on every settings update so mid-flight submissions detect policy drift.
    this.bumpSettingsRevision();

    // M-23: Increment monotonic closeGeneration whenever status changes (open <-> closed).
    if (next.status !== current.status) {
      const gen = this.bumpCloseGeneration();
      closeGenToPush = { gen, closed: next.status === "closed" };
    }

    // M-15 & C-F7: Track openDataEnabledAt and increment exportPolicyGen whenever openData toggles.
    if (next.openData !== current.openData) {
      const gen = this.bumpExportPolicyGen();
      if (next.openData) {
        this.setMeta("openDataEnabledAt", String(now));
      } else {
        // Once openData has been turned off, later re-enabling must enforce openDataEnabledAt
        // so votes cast during the private period are never retroactively exported (M-15).
        this.setMeta("openDataInitiallyEnabled", "0");
      }
      exportGenToPush = { gen, openData: next.openData };
    }

    // 只有影響綜整內容的欄位（標題、說明）實際變更才失效綜整；
    // openData / status / allowSubmissions 等營運開關不得清掉有效報告（24h claim 仍在，清掉只會換成統計摘要）
    if (next.title !== current.title) {
      this.setMeta("titleTranslations", "{}");
    }
    if (next.description !== current.description) {
      this.setMeta("descriptionTranslations", "{}");
    }
    if (next.title !== current.title || next.description !== current.description) {
      this.setMeta("synthesis_failure", "");
      this.setMeta("synthesis_data", "");
      this.setMeta("synthesis_pending", "");
      // 讓新修訂的快照可被重新送件（否則舊的 enqueued_revision 會使下一次 GET 直接以確定性摘要結案）
      this.setMeta(SYNTHESIS_ENQUEUED_REVISION_KEY, "");
      this.sql().exec(`DELETE FROM synthesis_translations`);
    }

    if (closeGenToPush) {
      await this.pushCloseGenerationToShards(closeGenToPush.gen, closeGenToPush.closed);
    }
    if (exportGenToPush) {
      await this.pushExportPolicyToShards(exportGenToPush.gen, exportGenToPush.openData);
    }
    await this.syncRegistry(true);
    return { ok: true, settings: next, ...(prevSynthesisRev !== null ? { synthesisRev: prevSynthesisRev } : {}) };
  }

  /**
   * M-35: Global-admin takedown RPC — closes the poll, disables openData & submissions,
   * invalidates shards & synthesis, syncs registry, and delists it from the directory.
   */
  async takedownConversation(
    reason: string,
    now: number,
  ): Promise<{ ok: true; delisted: boolean; synthesisRev?: number | null } | { ok: false; error: string }> {
    if (!this.isInitialized()) return { ok: false, error: "not found" };
    const id = this.getMeta("id");
    const current = this.settings();
    if (!id || !current) return { ok: false, error: "not found" };

    this.migrate();
    const cleanReason = String(reason ?? "").trim().slice(0, 300);
    const prevSynthesisRev = this.readReadySynthesis()?.generatedAt ?? null;
    let newCloseGen = 0;
    let newExportGen = 0;

    this.ctx.storage.transactionSync(() => {
      const next: ConversationSettings = {
        ...current,
        status: "closed",
        openData: false,
        allowSubmissions: false,
      };
      this.setMeta("settings", JSON.stringify(next));
      this.bumpSettingsRevision();
      newCloseGen = this.bumpCloseGeneration();
      newExportGen = this.bumpExportPolicyGen();
      this.setMeta("openDataInitiallyEnabled", "0");
      this.setMeta("takedownReason", cleanReason);
      this.setMeta("takenDownAt", String(now));
      this.clearSynthesisForModeration();
    });

    await this.pushCloseGenerationToShards(newCloseGen, true);
    await this.pushExportPolicyToShards(newExportGen, false);
    await this.syncRegistry(true);

    let delisted = false;
    if (this.env?.CONVERSATION) {
      try {
        const registry = this.env.CONVERSATION.getByName(REGISTRY_OBJECT_NAME);
        const listed = await registry.setConversationListing(id, true, cleanReason || "takedown", now);
        delisted = listed.ok && listed.delisted;
        this.setMeta("delist_sync_pending", "");
      } catch (err) {
        logEvent("warn", "conversation.takedown_delist_error", {
          conversationId: id,
          error: err,
        });
        this.setMeta("delist_sync_pending", "1");
        await this.scheduleRegistryRetryAlarm(now);
      }
    }
    return { ok: true, delisted, synthesisRev: prevSynthesisRev };
  }

  /**
   * M-38: Rotate a conversation's admin token hash (requires valid current token or trusted global admin).
   */
  async rotateAdminToken(
    currentToken: string,
    newTokenHash: string,
    now: number,
    trusted = false,
  ): Promise<{ ok: true } | { ok: false; error: string; status?: number }> {
    if (!this.isInitialized()) return { ok: false, error: "not found" };
    if (!trusted && !(await this.verifyAdmin(currentToken))) return { ok: false, error: "unauthorized" };
    if (this.takedownBlocks(trusted)) return { ok: false, error: "conversation taken down", status: 403 };
    if (!this.settings()) return { ok: false, error: "not found" };
    if (typeof newTokenHash !== "string" || !/^[0-9a-f]{64}$/.test(newTokenHash)) {
      return { ok: false, error: "invalid new token hash" };
    }
    this.setMeta("adminTokenHash", newTokenHash);
    this.setMeta("adminTokenRotatedAt", String(now));
    return { ok: true };
  }

  // ---- data export ----

  private async resolveExportAuth(
    token: string | null,
    trusted = false,
  ): Promise<{ allowed: true; isAdmin: boolean } | { allowed: false }> {
    if (!this.isInitialized()) return { allowed: false };
    const settings = this.settings();
    if (!settings) return { allowed: false };
    if (trusted) return { allowed: true, isAdmin: true };
    if (token !== null && (await this.verifyAdmin(token))) {
      return { allowed: true, isAdmin: true };
    }
    if (settings.openData) return { allowed: true, isAdmin: false };
    return { allowed: false };
  }

  async exportStatementsCsv(token: string | null, trusted = false): Promise<string | null> {
    const auth = await this.resolveExportAuth(token, trusted);
    if (!auth.allowed) return null;
    // M-14: Public openData CSVs only export approved statements; authenticated admins still see all statuses.
    const rows = this.listStatements(auth.isAdmin);
    const header = "statement_id,text,status,is_seed,agrees,disagrees,passes,created_at";
    const lines = rows.map((r) =>
      [r.sid, csvEscape(r.text), r.status, r.isSeed ? 1 : 0, r.agrees, r.disagrees, r.passes, new Date(r.createdAt).toISOString()].join(","),
    );
    return [header, ...lines].join("\n") + "\n";
  }

  /**
   * pol.is 相容的 comments.csv（issue #1，供 Sensemaker 等工具直接讀取）。
   * author-id 用參與者加入順序流水號（同 votes.csv 的 p1、p2⋯ 去掉前綴），種子意見（主持人建立）為 0；
   * M-14: 公開 openData 匯出僅含已核准意見（moderated = 1）；持有效管理金鑰者仍可取得全部審核狀態。
   */
  async exportCommentsCsv(token: string | null, trusted = false): Promise<string | null> {
    const auth = await this.resolveExportAuth(token, trusted);
    if (!auth.allowed) return null;
    const where = auth.isAdmin ? "" : `WHERE s.status = 'approved'`;
    const rows = this.sql()
      .exec(
        `SELECT s.sid, s.text, s.status, s.created_at, s.agrees, s.disagrees, COALESCE(p.seq, 0) AS author
         FROM statements s LEFT JOIN participants p ON p.pid = s.submitter_pid
         ${where}
         ORDER BY s.sid`,
      )
      .toArray()
      .map((r) => ({
        sid: Number(r.sid),
        text: String(r.text),
        status: String(r.status),
        authorId: Number(r.author),
        agrees: Number(r.agrees),
        disagrees: Number(r.disagrees),
        createdAt: Number(r.created_at),
      }));
    return formatCommentsCsv(rows);
  }

  /** Talk to the City 匯入格式（id,interview,comment）。只含已核准意見；interview 與 votes.csv 同一套 pN 匿名代號，種子為 host。 */
  async exportTttcCsv(token: string | null, trusted = false): Promise<string | null> {
    const auth = await this.resolveExportAuth(token, trusted);
    if (!auth.allowed) return null;
    const rows = this.sql()
      .exec(
        `SELECT s.sid, s.text, s.is_seed, COALESCE(p.seq, 0) AS author
         FROM statements s LEFT JOIN participants p ON p.pid = s.submitter_pid
         WHERE s.status = 'approved' ORDER BY s.sid`,
      )
      .toArray()
      .map((r) => ({ sid: Number(r.sid), text: String(r.text), isSeed: Number(r.is_seed) === 1, authorId: Number(r.author) }));
    return formatTttcCsv(rows);
  }

  async prepareVotesExport(
    token: string | null,
    trusted = false,
  ): Promise<PrepareVotesExportResult | null> {
    const auth = await this.resolveExportAuth(token, trusted);
    if (!auth.allowed) return null;
    const activeShardIds = this.sql()
      .exec(`SELECT DISTINCT shard_id FROM shard_totals ORDER BY shard_id`)
      .toArray()
      .map((r) => Number(r.shard_id));
    const hasLocalVotes = Number(this.sql().exec(`SELECT COUNT(*) AS n FROM votes LIMIT 1`).one().n) > 0;

    // M-15: If poll started private and later enabled openData, public exports only include votes updated at/after openDataEnabledAt.
    let openDataEnabledAt: number | null = null;
    if (!auth.isAdmin && this.getMeta("openDataInitiallyEnabled") !== "1") {
      const rawEnabledAt = this.getMeta("openDataEnabledAt");
      if (rawEnabledAt) {
        const parsed = Number(rawEnabledAt);
        if (Number.isFinite(parsed) && parsed > 0) openDataEnabledAt = parsed;
      }
    }

    // X03-F4: snapshot the currently-approved sid set once for non-admin exports.
    const approvedSids = auth.isAdmin
      ? null
      : this.sql()
          .exec(`SELECT sid FROM statements WHERE status = 'approved' ORDER BY sid`)
          .toArray()
          .map((r) => Number(r.sid));
    return {
      ok: true,
      shardCount: this.shardCount(),
      activeShardIds,
      hasLocalVotes,
      isAdmin: auth.isAdmin,
      exportPolicyGen: this.exportPolicyGen(),
      openDataEnabledAt,
      coarsenTimestamps: !auth.isAdmin,
      approvedSids,
    };
  }

  /** C-F7: Verify an in-flight public paginated vote export's policy generation is still active. */
  async checkExportPolicyGen(expectedGen: number): Promise<boolean> {
    if (!this.isInitialized()) return false;
    const settings = this.settings();
    if (!settings || !settings.openData) return false;
    return this.exportPolicyGen() === expectedGen;
  }

  async dumpLocalVotesBatch(
    lastRowId = 0,
    limit = 2000,
    options?: DumpVotesBatchOptions,
  ): Promise<{
    votes: Array<{ rowId: number; pid: string; participantSeq: number; sid: number; value: VoteValue; updatedAt: number }>;
    nextCursor: number | null;
    revoked?: boolean;
  }> {
    if (!this.isInitialized()) return { votes: [], nextCursor: null };

    // C-F7 & M-59: Defense-in-depth revocation & policy check when export policy options are supplied.
    if (options && !options.isAdmin) {
      const settings = this.settings();
      if (!settings?.openData) {
        return { votes: [], nextCursor: null, revoked: true };
      }
      if (
        typeof options.expectedExportPolicyGen === "number" &&
        this.exportPolicyGen() !== options.expectedExportPolicyGen
      ) {
        return { votes: [], nextCursor: null, revoked: true };
      }
    }

    const clamped = Math.min(10_000, Math.max(1, Math.floor(limit)));
    const minUpdatedAt =
      options && !options.isAdmin && typeof options.minUpdatedAt === "number" && options.minUpdatedAt > 0
        ? options.minUpdatedAt
        : null;
    const rows = (
      minUpdatedAt !== null
        ? this.sql().exec(
            `SELECT v.rowid AS row_id, v.pid, p.seq AS participant_seq, v.sid, v.value, v.updated_at
             FROM votes v
             JOIN participants p ON p.pid = v.pid
             WHERE v.rowid > ? AND v.updated_at >= ?
             ORDER BY v.rowid ASC
             LIMIT ?`,
            lastRowId,
            minUpdatedAt,
            clamped,
          )
        : this.sql().exec(
            `SELECT v.rowid AS row_id, v.pid, p.seq AS participant_seq, v.sid, v.value, v.updated_at
             FROM votes v
             JOIN participants p ON p.pid = v.pid
             WHERE v.rowid > ?
             ORDER BY v.rowid ASC
             LIMIT ?`,
            lastRowId,
            clamped,
          )
    ).toArray();
    if (rows.length === 0) return { votes: [], nextCursor: null };
    const shouldCoarsen = Boolean(options?.coarsenTimestamps && !options?.isAdmin);
    const mapped = rows.map((r) => ({
      rowId: Number(r.row_id),
      pid: String(r.pid),
      participantSeq: Number(r.participant_seq),
      sid: Number(r.sid),
      value: Number(r.value) as VoteValue,
      updatedAt: shouldCoarsen ? coarsenVoteTimestamp(Number(r.updated_at), "day") : Number(r.updated_at),
    }));
    const approvedFilter =
      options && !options.isAdmin && Array.isArray(options.approvedSids) ? new Set(options.approvedSids) : null;
    const votes = approvedFilter ? mapped.filter((v) => approvedFilter.has(v.sid)) : mapped;
    return {
      votes,
      nextCursor: rows.length < clamped ? null : mapped[mapped.length - 1]!.rowId,
    };
  }

  /** 長格式投票匯出（MCP 與相容介面用；HTTP 端點走 ReadableStream 分頁串流）。參與者匿名化為 p1、p2⋯，不輸出 pid。 */
  async exportVotesCsv(token: string | null, trusted = false): Promise<string | null> {
    const prep = await this.prepareVotesExport(token, trusted);
    if (!prep) return null;
    const id = this.getMeta("id");
    const chunks: string[] = [POLIS_VOTES_HEADER + "\n"];
    const pidSeq = new Map<string, number>();
    let nextSeq = 1;
    const labelFor = (pid: string): string => {
      let s = pidSeq.get(pid);
      if (s === undefined) {
        s = nextSeq++;
        pidSeq.set(pid, s);
      }
      return `p${s}`;
    };

    const batchOptions: DumpVotesBatchOptions = {
      expectedExportPolicyGen: prep.exportPolicyGen,
      isAdmin: prep.isAdmin,
      minUpdatedAt: prep.openDataEnabledAt,
      coarsenTimestamps: prep.coarsenTimestamps,
      ...(prep.approvedSids ? { approvedSids: prep.approvedSids } : {}),
    };

    if (prep.hasLocalVotes) {
      let cursor = 0;
      for (;;) {
        const batch = await this.dumpLocalVotesBatch(cursor, 2000, batchOptions);
        if (batch.revoked) return null;
        if (batch.votes.length > 0) {
          chunks.push(
            formatVotesCsvRows(
              batch.votes.map((v) => ({
                participantLabel: labelFor(v.pid),
                sid: v.sid,
                value: v.value,
                updatedAt: v.updatedAt,
              })),
            ),
          );
        }
        if (batch.nextCursor === null) break;
        cursor = batch.nextCursor;
      }
    }

    const shardNs = this.env?.VOTE_SHARD;
    if (id && shardNs) {
      for (const shardId of prep.activeShardIds) {
        const stub = shardNs.getByName(voteShardName(id, shardId));
        let cursor = 0;
        const shardBase = nextSeq - 1;
        let maxShardSeq = 0;
        for (;;) {
          // C-F7: Re-verify public export policy before every shard page.
          if (!prep.isAdmin && !(await this.checkExportPolicyGen(prep.exportPolicyGen))) {
            return null;
          }
          const batch = await stub.dumpVotesBatch(cursor, 2000, batchOptions);
          if (batch.revoked) return null;
          if (batch.votes.length === 0) {
            if (batch.nextCursor === null) break;
            cursor = batch.nextCursor;
            continue;
          }
          chunks.push(
            formatVotesCsvRows(
              batch.votes.map((v) => {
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
          );
          if (batch.nextCursor === null) break;
          cursor = batch.nextCursor;
        }
        if (!prep.hasLocalVotes && maxShardSeq > 0) {
          nextSeq = shardBase + maxShardSeq + 1;
        }
      }
    }
    return chunks.join("");
  }

  // ---- 全站建立頻率限制（singleton DO，getByName("creation-limiter")） ----

  async reserveCreation(
    now: number,
    options?: ReserveCreationOptions,
  ): Promise<{ ok: boolean; error?: string }> {
    // M-05: Trusted operators (e.g. MCP_ADMIN_TOKEN) bypass anonymous global/per-IP caps.
    if (options?.trusted === true) {
      return { ok: true };
    }
    this.migrate();
    const hourMs = 60 * 60 * 1000;
    const dayMs = 24 * hourMs;
    const hourAgo = now - hourMs;
    const dayAgo = now - dayMs;
    const ipHash = typeof options?.ipHash === "string" && options.ipHash.trim() ? options.ipHash.trim() : null;

    return this.ctx.storage.transactionSync(() => {
      const sql = this.sql();
      sql.exec(`DELETE FROM creation_log WHERE ts < ?`, dayAgo);
      sql.exec(`DELETE FROM rate_limits WHERE bucket_key LIKE 'create_ip_h:%' AND window_start < ?`, hourAgo);
      sql.exec(`DELETE FROM rate_limits WHERE bucket_key LIKE 'create_ip_d:%' AND window_start < ?`, dayAgo);

      // M-05: Enforce per-IP caps (3/hour, 8/day) BEFORE checking/consuming the global cap (10/hour, 50/day).
      let ipHourKey: string | null = null;
      let ipHourCount = 0;
      let ipHourStart = now;
      let ipDayKey: string | null = null;
      let ipDayCount = 0;
      let ipDayStart = now;

      if (ipHash) {
        ipHourKey = `create_ip_h:${ipHash}`;
        const hRow = sql
          .exec(`SELECT count, window_start FROM rate_limits WHERE bucket_key = ?`, ipHourKey)
          .toArray()[0] as { count?: number; window_start?: number } | undefined;
        if (hRow && now - Number(hRow.window_start ?? 0) < hourMs) {
          ipHourCount = Number(hRow.count ?? 0);
          ipHourStart = Number(hRow.window_start ?? now);
        }
        if (ipHourCount >= CREATE_IP_PER_HOUR) {
          return { ok: false, error: "creation rate limit reached for this network, try again later" };
        }

        ipDayKey = `create_ip_d:${ipHash}`;
        const dRow = sql
          .exec(`SELECT count, window_start FROM rate_limits WHERE bucket_key = ?`, ipDayKey)
          .toArray()[0] as { count?: number; window_start?: number } | undefined;
        if (dRow && now - Number(dRow.window_start ?? 0) < dayMs) {
          ipDayCount = Number(dRow.count ?? 0);
          ipDayStart = Number(dRow.window_start ?? now);
        }
        if (ipDayCount >= CREATE_IP_PER_DAY) {
          return { ok: false, error: "daily creation rate limit reached for this network, try again later" };
        }
      }

      const lastHour = Number(
        sql.exec(`SELECT COUNT(*) AS n FROM creation_log WHERE ts >= ?`, hourAgo).one().n,
      );
      const lastDay = Number(sql.exec(`SELECT COUNT(*) AS n FROM creation_log`).one().n);
      if (lastHour >= CREATE_PER_HOUR || lastDay >= CREATE_PER_DAY) {
        return { ok: false, error: "creation rate limit reached, try again later" };
      }

      sql.exec(`INSERT INTO creation_log (ts) VALUES (?)`, now);
      if (ipHourKey && ipDayKey) {
        sql.exec(
          `INSERT INTO rate_limits (bucket_key, count, window_start, total) VALUES (?, ?, ?, ?)
           ON CONFLICT(bucket_key) DO UPDATE SET
             count = excluded.count,
             window_start = excluded.window_start,
             total = excluded.total`,
          ipHourKey,
          ipHourCount + 1,
          ipHourStart,
          ipHourCount + 1,
        );
        sql.exec(
          `INSERT INTO rate_limits (bucket_key, count, window_start, total) VALUES (?, ?, ?, ?)
           ON CONFLICT(bucket_key) DO UPDATE SET
             count = excluded.count,
             window_start = excluded.window_start,
             total = excluded.total`,
          ipDayKey,
          ipDayCount + 1,
          ipDayStart,
          ipDayCount + 1,
        );
      }
      return { ok: true };
    });
  }

  // ---- 全站討論 registry（只在 getByName("conversation-registry") 上使用） ----

  async registerConversation(info: PublicInfo, now: number): Promise<void> {
    this.sql().exec(
      `INSERT INTO conversation_registry (
         id, title, description, status, allow_submissions, auto_approve, open_data, alt_url,
         statement_count, participant_count, vote_count, created_at, indexed_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         description = excluded.description,
         status = excluded.status,
         allow_submissions = excluded.allow_submissions,
         auto_approve = excluded.auto_approve,
         open_data = excluded.open_data,
         alt_url = excluded.alt_url,
         statement_count = excluded.statement_count,
         participant_count = excluded.participant_count,
         vote_count = excluded.vote_count,
         updated_at = excluded.updated_at`,
      info.id,
      info.title,
      info.description,
      info.status,
      info.allowSubmissions ? 1 : 0,
      info.autoApprove ? 1 : 0,
      info.openData ? 1 : 0,
      info.altUrl,
      info.counts.statements,
      info.counts.participants,
      info.counts.votes,
      info.createdAt,
      now,
      now,
    );
  }

  async listRegisteredConversations(options: {
    status?: "open" | "closed";
    includePrivate: boolean;
    /** 只有全域管理者會看到已下架的討論；公開列表一律排除。 */
    includeDelisted?: boolean;
    query?: string;
    limit: number;
    cursor?: string;
  }): Promise<ConversationRegistryPage> {
    if (!this.isInitialized()) {
      return { conversations: [], total: 0, nextCursor: null };
    }
    const limit = Math.max(1, Math.min(100, Math.floor(options.limit)));
    const offset = parseRegistryCursor(options.cursor);
    const conditions: string[] = [];
    const params: (string | number)[] = [];
    if (options.status) {
      conditions.push("status = ?");
      params.push(options.status);
    }
    if (!options.includePrivate) conditions.push("open_data = 1");
    if (!options.includeDelisted) conditions.push("delisted = 0");
    const query = options.query?.trim().slice(0, 120);
    const escapedQuery = query ? escapeLike(query) : "";
    // M-56: Cloudflare SQLite LIKE has a 50-byte pattern limit. Fall back to JS substring filtering when > 44 UTF-8 bytes.
    const useJsQueryFilter = Boolean(query && utf8ByteLength(escapedQuery) > REGISTRY_LIKE_MAX_UTF8_BYTES);

    if (query && !useJsQueryFilter) {
      conditions.push("(title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')");
      const pattern = `%${escapedQuery}%`;
      params.push(pattern, pattern);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    if (useJsQueryFilter && query) {
      const needle = query.toLowerCase();
      const allRows = this.sql()
        .exec(
          `SELECT * FROM conversation_registry ${where}
           ORDER BY created_at DESC, id ASC`,
          ...params,
        )
        .toArray()
        .map(registryRowToEntry);
      const matched = allRows.filter(
        (entry) =>
          entry.title.toLowerCase().includes(needle) ||
          entry.description.toLowerCase().includes(needle),
      );
      const total = matched.length;
      const conversations = matched.slice(offset, offset + limit);
      const nextOffset = offset + conversations.length;
      return {
        conversations,
        total,
        nextCursor: nextOffset < total ? String(nextOffset) : null,
      };
    }

    const total = Number(
      this.sql()
        .exec(`SELECT COUNT(*) AS n FROM conversation_registry ${where}`, ...params)
        .one().n,
    );
    const rows = this.sql()
      .exec(
        `SELECT * FROM conversation_registry ${where}
         ORDER BY created_at DESC, id ASC LIMIT ? OFFSET ?`,
        ...params,
        limit,
        offset,
      )
      .toArray();
    const conversations = rows.map(registryRowToEntry);
    const nextOffset = offset + conversations.length;
    return {
      conversations,
      total,
      nextCursor: nextOffset < total ? String(nextOffset) : null,
    };
  }

  /**
   * 行為準則下架：把討論移出公開列表。討論本身與原網址不受影響——刪資料是另一件事，
   * 這裡只撤回「站方替它公開曝光」。之後的 registerConversation 不會把它重新掛回去。
   */
  async setConversationListing(
    id: string,
    delisted: boolean,
    reason: string,
    now: number,
  ): Promise<{ ok: true; delisted: boolean } | { ok: false; error: string }> {
    if (!this.isInitialized()) return { ok: false, error: "conversation is not in the registry" };
    const rows = this.sql().exec(`SELECT id FROM conversation_registry WHERE id = ?`, id).toArray();
    if (rows.length === 0) return { ok: false, error: "conversation is not in the registry" };
    this.sql().exec(
      `UPDATE conversation_registry
         SET delisted = ?, delisted_reason = ?, delisted_at = ?, updated_at = ?
       WHERE id = ?`,
      delisted ? 1 : 0,
      delisted ? reason.trim().slice(0, 300) : "",
      delisted ? now : 0,
      now,
      id,
    );
    return { ok: true, delisted };
  }

  /** 已知官方 demo 在第一次列舉時補進 registry；不存在時安靜略過。 */
  async bootstrapKnownConversations(ids: string[]): Promise<void> {
    if (this.getMeta("knownRegistryBootstrap") === REGISTRY_VERSION) return;
    for (const id of ids) {
      const info = await this.env.CONVERSATION.getByName(`conv:${id}`).publicInfo();
      if (info) await this.registerConversation(info, Date.now());
    }
    this.setMeta("knownRegistryBootstrap", REGISTRY_VERSION);
  }
}

function normalizeStatementText(text: string): string {
  return text
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\u3000]+/g, " ")
    .replace(/[.!?。！？…、,;；:：]+$/g, "")
    .trim();
}

export function projectParticipantPoint(
  votes: Map<number, VoteValue>,
  model: PcaModel,
  inclusionThreshold: number,
): OpinionPoint | null {
  return projectSingleParticipant(votes, model, inclusionThreshold);
}

/**
 * M-24: Only accept safe site-relative paths (`/...`, rejecting `//host` and `/\host`)
 * or trusted `https://polis.tw/...` / `https://*.polis.tw/...` URLs; otherwise clear.
 */
export function sanitizeAltUrl(raw: string): string {
  const trimmed = raw.trim().slice(0, 300);
  if (!trimmed || /[\u0000-\u001f\u007f\s]/.test(trimmed)) return "";
  if (/^\/(?!\/|\\)\S*$/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return "";
    if (parsed.username || parsed.password) return "";
    const host = parsed.hostname.toLowerCase();
    if (host === "polis.tw" || host.endsWith(".polis.tw")) {
      return parsed.toString();
    }
    return "";
  } catch {
    return "";
  }
}

function generateRandomHex(numBytes: number): string {
  const bytes = new Uint8Array(numBytes);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array | null {
  if (typeof hex !== "string" || hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * M-52: Timing-safe comparison of equal-length byte buffers using Cloudflare Workers'
 * `crypto.subtle.timingSafeEqual()` when available, with a constant-time byte-XOR fallback
 * for Node unit-test runtimes that do not expose `SubtleCrypto.timingSafeEqual`.
 */
function timingSafeBytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (left: ArrayBufferView | ArrayBuffer, right: ArrayBufferView | ArrayBuffer) => boolean;
  };
  if (typeof subtle.timingSafeEqual === "function") {
    return subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(input: string): Uint8Array | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  try {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function resolveAdmissionKeyMaterial(admissionSecret: string, envSecret?: string | null): string {
  const trimmedGlobal = typeof envSecret === "string" ? envSecret.trim() : "";
  return trimmedGlobal ? `${admissionSecret}:${trimmedGlobal}` : admissionSecret;
}

async function hmacSha256(keyMaterial: string, message: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(keyMaterial),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return new Uint8Array(sig);
}

/**
 * H1 / M-01: Sign compact per-conversation admission token:
 * `v1.<convId>.<pid>.<expSec>.<sigB64Url>` (HMAC-SHA256, unpadded base64url).
 */
export async function signAdmissionToken(
  convId: string,
  pid: string,
  expSec: number,
  admissionSecret: string,
  envSecret?: string | null,
): Promise<string> {
  const payload = `${ADMISSION_TOKEN_VERSION}.${convId}.${pid}.${expSec}`;
  const sig = await hmacSha256(resolveAdmissionKeyMaterial(admissionSecret, envSecret), payload);
  return `${payload}.${toBase64Url(sig)}`;
}

/**
 * H1 / M-01: Pure verification helper for edge workers & DOs using a known `admissionSecret`.
 */
export async function verifyAdmissionTokenWithSecret(
  token: string,
  expectedConvId: string,
  expectedPid: string,
  admissionSecret: string,
  now = Date.now(),
  envSecret?: string | null,
): Promise<boolean> {
  if (typeof token !== "string" || !token || !admissionSecret) return false;
  const parts = token.split(".");
  if (parts.length !== 5) return false;
  const [ver, convId, pid, expStr, sigB64Url] = parts;
  if (ver !== ADMISSION_TOKEN_VERSION) return false;
  if (convId !== expectedConvId || pid !== expectedPid) return false;
  if (!expStr || !/^\d{1,12}$/.test(expStr)) return false;
  const expSec = Number(expStr);
  if (!Number.isSafeInteger(expSec) || expSec * 1000 <= now) return false;
  if (!sigB64Url) return false;
  const providedSig = fromBase64Url(sigB64Url);
  if (!providedSig || providedSig.byteLength !== 32) return false;
  const expectedSig = await hmacSha256(
    resolveAdmissionKeyMaterial(admissionSecret, envSecret),
    `${ver}.${convId}.${pid}.${expStr}`,
  );
  return timingSafeBytesEqual(providedSig, expectedSig);
}

function parseRegistryCursor(cursor: string | undefined): number {
  if (!cursor || !/^\d+$/.test(cursor)) return 0;
  const parsed = Number(cursor);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function registryRowToEntry(row: Record<string, SqlStorageValue>): ConversationRegistryEntry {
  return {
    id: String(row.id),
    title: String(row.title),
    description: String(row.description),
    status: String(row.status) as "open" | "closed",
    allowSubmissions: Number(row.allow_submissions) === 1,
    autoApprove: Number(row.auto_approve) === 1,
    openData: Number(row.open_data) === 1,
    altUrl: String(row.alt_url),
    counts: {
      statements: Number(row.statement_count),
      participants: Number(row.participant_count),
      votes: Number(row.vote_count),
    },
    createdAt: Number(row.created_at),
    indexedAt: Number(row.indexed_at),
    updatedAt: Number(row.updated_at),
    delisted: Number(row.delisted ?? 0) === 1,
    delistedReason: String(row.delisted_reason ?? ""),
  };
}
