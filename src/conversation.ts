import { DurableObject } from "cloudflare:workers";
import { computeMath, privacySafeMathResult } from "./math/pipeline";
import { projectSingleParticipant } from "./math/pca";
import { csvEscape, formatCommentsCsv, formatTttcCsv, formatVotesCsvRows, POLIS_VOTES_HEADER } from "./export";
import type { MathResult, OpinionPoint, PcaModel, VoteRow, VoteValue } from "./math/types";
import {
  AI_ATTEMPT_WINDOW_MS,
  resolveDailyNeuronCeiling,
  resolveSynthesisCooldownMs,
  resolveVoteShardCount,
  SYNTHESIS_AI_CLAIM_KEY,
} from "./ai-budget";
import {
  CANONICAL_LOCALES,
  canonicalizeLocale,
  clampUtf16Clean,
  sanitizeStatementInput,
  type CanonicalLocale,
} from "./cache";
import {
  normalizeAiModerationMode,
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
import { shardIndexForPid, voteShardName, type ShardStatementTotal } from "./vote-shard";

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
const MAX_STATEMENT_LENGTH = 280;
const RATE_WINDOW_MS = 5 * 60 * 1000;
const PID_MAX_PER_WINDOW = 3;
const PID_MAX_TOTAL = 10;
const IP_MAX_PER_WINDOW = 5;
const SHARD_DUMP_BATCH_SIZE = 5000;
const SHARD_COLLECT_CONCURRENCY = 4;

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
/** 已為此 revision 送過 Queue 訊息（送件失敗時清除）。防止逾時任務被同一 revision 重複送件。 */
const SYNTHESIS_ENQUEUED_REVISION_KEY = "synthesis_enqueued_revision";
const MATH_CACHE_SCHEMA_VERSION = 5;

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
  private inflightSynthesisTranslations = new Map<
    string,
    Promise<TranslateSynthesisResult & { fallback?: boolean }>
  >();
  private lastRevisionPersistAt = 0;
  private lastIpLimitPruneDay = "";
  /** pid → 上次 touch 時間（省去重複的 participants 讀寫） */
  private touchCache = new Map<string, number>();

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
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const salt = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    this.setMeta("dailySalt", JSON.stringify({ day, salt }));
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

  private async scheduleMathAlarmIfNeeded(now: number, urgent = false): Promise<void> {
    if (typeof this.ctx.storage?.setAlarm !== "function") return;
    if (!urgent && this.alarmScheduled) return;
    const nVotes = this.countApprovedVotes();
    const lastAt = Number(this.getMeta("mathComputedAt") ?? "0");
    const minInterval = urgent ? 100 : adaptiveMathAlarmDelayMs(nVotes);
    const targetAt = Math.max(now + 50, lastAt + minInterval);
    this.alarmScheduled = true;
    try {
      const existing =
        typeof this.ctx.storage.getAlarm === "function" ? await this.ctx.storage.getAlarm() : null;
      if (existing === null || (urgent && existing > targetAt + 2000)) {
        await this.ctx.storage.setAlarm(targetAt);
      }
    } catch (error) {
      this.alarmScheduled = false;
      throw error;
    }
  }

  async alarm(): Promise<void> {
    this.alarmScheduled = false;
    const id = this.getMeta("id");
    if (!id) return;
    const now = Date.now();
    const cache = this.readMathCache();
    const liveVotes = this.countApprovedVotes();
    const needsRecompute =
      this.dirty ||
      !cache ||
      cache.revision !== this.revision() ||
      cache.publicResult.nVotes !== liveVotes;
    if (!needsRecompute) return;
    await this.recomputeOnce(id, now);
    if (this.dirty) {
      await this.scheduleMathAlarmIfNeeded(Date.now());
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
    const inferredLang: CanonicalLocale =
      canonicalizeLocale(translations?.originalLang) ??
      (inferSourceLanguage(
        settings.title,
        settings.description,
        seedStatements.map((text, idx) => ({ sid: idx + 1, text })),
      ) === "zh"
        ? "zh-TW"
        : "en");

    this.ctx.storage.transactionSync(() => {
      this.setMeta("id", id);
      this.setMeta("settings", JSON.stringify(settings));
      this.setMeta("adminTokenHash", adminTokenHash);
      this.setMeta("createdAt", String(now));
      this.setMeta("revision", "0");
      this.setMeta("participantCount", "0");
      this.setMeta("originalLang", inferredLang);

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
    await this.syncRegistry(true);
    return { ok: true };
  }

  async isConversation(): Promise<boolean> {
    const exists = this.getMeta("id") !== null;
    if (exists) await this.syncRegistry(false);
    return exists;
  }

  async getHotMetadata(now = Date.now()): Promise<HotConversationMeta | null> {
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
    };
  }

  /**
   * 新討論建立時立即登錄；舊討論第一次被存取時補登。registry marker 留在各場
   * DO，避免每一票都再打一次 registry RPC。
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
    // 先寫時間戳再送 RPC：登錄失敗時也不會讓每個請求都重試一次跨 DO 呼叫
    this.setMeta("registrySyncedAt", String(now));
    const info = await this.publicInfo();
    if (!info) return;
    const registry = this.env.CONVERSATION.getByName(REGISTRY_OBJECT_NAME);
    await registry.registerConversation(info, now);
    this.setMeta("registryVersion", REGISTRY_VERSION);
  }

  async publicInfo(requestedLang?: string | null): Promise<PublicInfo | null> {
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
    this.touchCache.set(pid, now);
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
    const settings = this.settings();
    if (!settings) return { ok: false, error: "not found" };
    if (settings.status !== "open") return { ok: false, error: "conversation closed" };
    const stmt = this.sql().exec(`SELECT status FROM statements WHERE sid = ?`, sid).toArray();
    if (stmt.length === 0 || stmt[0]!.status !== "approved") {
      return { ok: false, error: "statement not available" };
    }
    let changed = false;
    this.ctx.storage.transactionSync(() => {
      this.touchParticipant(pid, now);

      const prevRows = this.sql().exec(`SELECT value FROM votes WHERE pid = ? AND sid = ?`, pid, sid).toArray();
      const prev = prevRows.length > 0 ? (Number(prevRows[0]!.value) as VoteValue) : null;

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

  private checkSubmissionEligibility(
    pid: string,
    text: string,
    now: number,
    ipHash?: string | null,
    targetStatusOverride?: "approved" | "pending" | "rejected",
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
      this.sql().exec(`DELETE FROM rate_limits WHERE bucket_key LIKE 'ip:%' AND window_start < ?`, now - 24 * 60 * 60 * 1000);
      this.lastIpLimitPruneDay = utcDay;
    }

    // 1. Per-pid rate limit: max 3 / 5min & max 10 total
    const pidKey = `pid:${pid}`;
    const pidRow = this.sql()
      .exec(`SELECT count, window_start, total FROM rate_limits WHERE bucket_key = ?`, pidKey)
      .toArray()[0] as { count?: number; window_start?: number; total?: number } | undefined;
    const pidTotal = Number(pidRow?.total ?? 0);
    if (pidTotal >= PID_MAX_TOTAL) {
      return {
        ok: false,
        error: "submission limit reached for this participant",
        code: "rate_limited",
        status: 429,
      };
    }
    const pidWindowStart = Number(pidRow?.window_start ?? now);
    const pidInWindow = now - pidWindowStart < RATE_WINDOW_MS;
    const pidWindowCount = pidInWindow ? Number(pidRow?.count ?? 0) : 0;
    if (pidWindowCount >= PID_MAX_PER_WINDOW) {
      return {
        ok: false,
        error: "too many submissions, please wait a few minutes",
        code: "rate_limited",
        status: 429,
      };
    }

    // 2. Salted daily-ephemeral hashed-IP rate limit: max 5 / 5min
    const ipKey = ipHash ? `ip:${utcDay}:${ipHash}` : null;
    let ipWindowCount = 0;
    let ipWindowStart = now;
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

    // 3. Separate caps for approved (500) and pending (500), never counting rejected
    const aiMod = normalizeAiModerationMode(settings.aiModeration) ?? "off";
    const expectedStatus =
      targetStatusOverride ?? (settings.autoApprove || aiMod === "auto" ? "approved" : "pending");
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

  /** 提交前由無狀態 Worker 呼叫：先做確定性限流／重覆檢查並取回核准上下文，避免在 DO 內等待 AI RPC。 */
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
      }
    | { ok: false; error: string; code?: string; status?: number }
  > {
    const check = this.checkSubmissionEligibility(pid, text, now, ipHash);
    if (!check.ok) return check;
    const aiModeration = normalizeAiModerationMode(check.settings.aiModeration) ?? "off";
    const approvedTexts =
      aiModeration === "off"
        ? []
        : this.sql()
            .exec(`SELECT text FROM statements WHERE status = 'approved' ORDER BY sid DESC LIMIT 60`)
            .toArray()
            .map((r) => String(r.text));
    return {
      ok: true,
      aiModeration,
      topic: check.settings.title,
      description: check.settings.description,
      originalLang: this.getOriginalLang(check.settings),
      approvedTexts,
    };
  }

  async submitStatement(
    pid: string,
    text: string,
    now: number,
    ipHash?: string | null,
    langHint?: string | null,
    aiDecision?: ModerationDecisionResult,
  ): Promise<
    | { ok: true; status: "approved" | "pending"; sid: number; originalLang?: CanonicalLocale }
    | { ok: false; error: string; code?: string; status?: number }
  > {
    const settingsPreview = this.settings();
    const aiMod = normalizeAiModerationMode(settingsPreview?.aiModeration) ?? "off";
    const targetStatus: "approved" | "pending" | "rejected" = aiDecision
      ? aiDecision.decision === "approve"
        ? "approved"
        : aiDecision.decision === "reject"
          ? "rejected"
          : "pending"
      : settingsPreview?.autoApprove
        ? "approved"
        : "pending";

    const check = this.checkSubmissionEligibility(pid, text, now, ipHash, targetStatus);
    if (!check.ok) return check;

    const { settings, trimmed, pidKey, pidTotal, pidWindowCount, pidInWindow, pidWindowStart, ipKey, ipWindowCount, ipWindowStart } = check;
    const inferredLang =
      canonicalizeLocale(langHint) ??
      (inferSourceLanguage(trimmed, "", [{ text: trimmed }]) === "zh" ? "zh-TW" : this.getOriginalLang(settings));
    const stmtLang: CanonicalLocale =
      aiDecision?.detectedLang ??
      (aiMod !== "off" && !aiDecision ? inferredLang : inferredLang);
    const moderationNote = aiDecision?.moderationNote ? aiDecision.moderationNote : null;

    let insertedSid = 0;
    this.ctx.storage.transactionSync(() => {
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
      this.touchParticipant(pid, now);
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
      insertedSid = Number(inserted.sid);
      if (targetStatus === "approved") {
        this.markDirty(now, true);
        this.clearSynthesisForModeration();
      }
    });
    if (targetStatus === "rejected") {
      return {
        ok: false,
        error: aiDecision?.error || "statement rejected by moderation",
        code: aiDecision?.code || "moderation_rejected",
        status: aiDecision?.httpStatus || 422,
      };
    }
    if (targetStatus === "approved") {
      await this.scheduleMathAlarmIfNeeded(now);
    }
    return { ok: true, status: targetStatus, sid: insertedSid, originalLang: stmtLang };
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

    if (!fresh) {
      // 冷啟動尚無任何快取快照時才同步重算一次
      fresh = await this.recomputeOnce(id, now);
    } else if (stale) {
      if (typeof this.ctx.storage?.setAlarm === "function") {
        // Stale-while-revalidate：立刻回傳現有快照，重算交給背景 alarm()，絕不阻塞投票與讀取
        await this.scheduleMathAlarmIfNeeded(now);
      } else {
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

  private async collectAllApprovedVotes(id: string, approvedSet: Set<number>): Promise<VoteRow[]> {
    const localVotes: VoteRow[] = this.sql()
      .exec(
        `SELECT v.pid, v.sid, v.value FROM votes v JOIN statements s ON s.sid = v.sid
         WHERE s.status = 'approved'`,
      )
      .toArray()
      .map((r) => ({ pid: String(r.pid), sid: Number(r.sid), value: Number(r.value) as VoteValue }));

    const shardNs = this.env?.VOTE_SHARD;
    if (!shardNs) return localVotes;

    const shardIds = this.sql()
      .exec(`SELECT DISTINCT shard_id FROM shard_totals ORDER BY shard_id`)
      .toArray()
      .map((r) => Number(r.shard_id));
    if (shardIds.length === 0) return localVotes;

    const hasLocalVotes = localVotes.length > 0;
    const out: VoteRow[] = [];
    const merged = hasLocalVotes ? new Map<string, VoteRow>() : null;
    if (merged) {
      for (const v of localVotes) merged.set(`${v.pid}\0${v.sid}`, v);
    }

    // 限制併發數為 4 並直接串流進單一陣列／Map，避免同時展開 16 份分片與 .flat() 造成 2 倍記憶體峰值。
    // 當純走分片（hasLocalVotes=false）且 includePidPoints=false 時，以 `s${shardId}:${participantSeq}`
    // 駐留短字串，避免 36-byte UUID 在每位參與者 30 票中重複佔用堆疊。
    let nextIdx = 0;
    const workerCount = Math.min(SHARD_COLLECT_CONCURRENCY, shardIds.length);
    const workers = Array.from({ length: workerCount }, async () => {
      for (;;) {
        const idx = nextIdx++;
        if (idx >= shardIds.length) return;
        const shardId = shardIds[idx]!;
        const stub = shardNs.getByName(voteShardName(id, shardId));
        const pidCache = hasLocalVotes ? null : new Map<number, string>();
        let cursor = 0;
        for (;;) {
          const batch = await stub.dumpVotesBatch(cursor, SHARD_DUMP_BATCH_SIZE);
          for (const item of batch.votes) {
            if (!approvedSet.has(item.sid)) continue;
            if (merged) {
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

  private persistDeterministicReady(
    lang: "zh" | "en",
    title: string,
    mathResult: MathResult,
    statements: { sid: number; text: string }[],
    mathRevision: number,
    now: number,
  ): SensemakingSynthesis {
    const existing = this.readReadySynthesis();
    if (existing && existing.mathRevision === mathRevision && isSynthesisPrivacyCurrent(existing)) {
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
          // 當前版本仍需深層隱私再驗證（keyStance、張力引用、Distinctive 主題）
          cached = dropUnreportableGroups(cached, math.result);
        }
      } catch {
        cached = null;
      }
    }

    // 1. 若已有快取
    if (cached && cached.status === "ready") {
      // 資料完全未變更：快取永遠有效且為最新 (isStale = false)
      if (cached.mathRevision === currentRevision) {
        return { response: { ...cached, isStale: false } };
      }

      // 資料有變動：未滿冷卻時間（預設 24 小時）前，正常走 stale，但若舊綜整引用已被審核撤銷的陳述，
      // 不應繼續公開該 prose / citations（且 citation 按鈕已無法定位），直接跳過 stale 並讓後續邏輯重建
      const cooldownMs = resolveSynthesisCooldownMs(this.env?.SYNTHESIS_COOLDOWN_MS);
      if (now - cached.generatedAt < cooldownMs) {
        const currentSids = new Set(statements.map((s) => s.sid));
        const citesRejected = (() => {
          const allCited: number[] = [];
          if (Array.isArray(cached.overview?.citedStatementIds)) allCited.push(...cached.overview.citedStatementIds);
          if (Array.isArray(cached.themes)) {
            for (const th of cached.themes as { statementIds?: number[]; primaryStatementIds?: number[]; secondaryStatementIds?: number[] }[]) {
              if (Array.isArray(th.statementIds)) allCited.push(...th.statementIds);
              if (Array.isArray(th.primaryStatementIds)) allCited.push(...th.primaryStatementIds);
              if (Array.isArray(th.secondaryStatementIds)) allCited.push(...th.secondaryStatementIds);
            }
          }
          if (Array.isArray(cached.commonGround?.keyPoints)) {
            for (const kp of cached.commonGround.keyPoints as { citedStatementIds?: number[] }[]) {
              if (Array.isArray(kp.citedStatementIds)) allCited.push(...kp.citedStatementIds);
            }
          }
          if (Array.isArray(cached.groupPortraits)) {
            for (const gp of cached.groupPortraits as { citedStatementIds?: number[]; keyStances?: { sid: number }[] }[]) {
              if (Array.isArray(gp.citedStatementIds)) allCited.push(...gp.citedStatementIds);
              if (Array.isArray(gp.keyStances)) allCited.push(...gp.keyStances.map((k) => k.sid));
            }
          }
          if (Array.isArray(cached.tensions)) {
            for (const t of cached.tensions as { citedStatementIds?: number[] }[]) {
              if (Array.isArray(t.citedStatementIds)) allCited.push(...t.citedStatementIds);
            }
          }
          return allCited.some((sid) => !currentSids.has(sid));
        })();
        if (!citesRejected) {
          return { response: { ...cached, isStale: true } };
        }
        // 引用已被撤銷的內容：不回傳 stale，下方將依當前公開結果重建（不再走 24 小時寬限）
      }

      // 已滿 24 小時：可進行一次每日刷新
    }

    // 2. 檢查失敗退避（若先前失敗且未過 retryAfter，回傳 unavailable 或舊快取）
    const rawFailure = this.getMeta("synthesis_failure");
    if (rawFailure) {
      try {
        const failure = JSON.parse(rawFailure) as { failedAt: number; retryAfter: number; reason: string };
        if (now < failure.retryAfter) {
          if (cached) {
            return { response: { ...cached, isStale: true } };
          }
          return {
            response: {
              status: "unavailable",
              reason: failure.reason || "AI synthesis is temporarily unavailable.",
              retryAfter: failure.retryAfter,
            },
          };
        }
      } catch {
        this.setMeta("synthesis_failure", "");
      }
    }

    // 3. 檢查進行中任務（Pending 狀態持久化於 SQLite 防止重啟雪崩）
    const rawPending = this.getMeta("synthesis_pending");
    if (rawPending) {
      try {
        const pending = JSON.parse(rawPending) as { jobId: string; sourceRevision: number; startedAt: number };
        const PENDING_TIMEOUT_MS = 15 * 60 * 1000;
        if (now - pending.startedAt < PENDING_TIMEOUT_MS) {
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
    // 已送件但 15 分鐘逾時的任務（consumer 延遲、重試耗盡）不再重送：直接以確定性摘要結案。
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

    const claimRaw = this.getMeta(SYNTHESIS_AI_CLAIM_KEY);
    const claim = parseAiClaim(claimRaw);
    if (claim === "malformed") {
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

    this.setMeta(SYNTHESIS_AI_CLAIM_KEY, JSON.stringify({ claimedAt: now, jobId }));

    try {
      const response = await generateSensemaking({
        ai: this.env.AI,
        gatewayId: this.env.AI_GATEWAY_ID,
        primaryModel: this.env.SENSEMAKING_MODEL || this.env.TRANSLATION_MODEL,
        backupModel: this.env.SENSEMAKING_FALLBACK_MODEL || this.env.TRANSLATION_FALLBACK_MODEL,
        reasoningEffort: this.env.SENSEMAKING_REASONING_EFFORT,
        reserveGlobal: async (neurons: number) => {
          try {
            return await coordinatorNs.getByName(NEURON_COORDINATOR_INSTANCE).reserve(neurons);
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
        this.setMeta("synthesis_data", JSON.stringify(response));
        this.setMeta("synthesis_pending", "");
        this.setMeta("synthesis_failure", "");
        this.sql().exec(`DELETE FROM synthesis_translations`);
        return { ok: true };
      }

      if (response.status === "insufficient") {
        this.setMeta("synthesis_pending", "");
        return { ok: true };
      }
      console.error("AI synthesis unavailable:", response.status === "unavailable" ? response.reason : response);
      return finishDeterministic();
    } catch (error) {
      console.error("AI synthesis job error:", error);
      return finishDeterministic();
    }
  }

  // ---- admin ----

  private async verifyAdmin(token: string): Promise<boolean> {
    const expected = this.getMeta("adminTokenHash");
    if (!expected || !token) return false;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const actual = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
  }

  /** 只讀 statements（計數欄反正規化，不掃 votes） */
  private listStatements(includeAll: boolean): StatementView[] {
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

    const inflightKey = `${sid}:${lang}`;
    let pending = this.inflightTranslations.get(inflightKey);
    if (!pending) {
      pending = this.runAiStatementTranslation(sid, originalText, originalLang, lang, now).finally(() => {
        this.inflightTranslations.delete(inflightKey);
      });
      this.inflightTranslations.set(inflightKey, pending);
    }
    const resolved = await pending;
    const { fallback, ...result } = resolved;
    return { ok: true, result, ...(fallback ? { fallback: true } : {}) };
  }

  private async runAiStatementTranslation(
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

    const translated = await translateSingleLocale(this.env, {
      text: originalText,
      originalLang,
      targetLang,
      topic: settings?.title,
    });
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

  async translateSynthesis(
    rawLang: string,
    now: number,
  ): Promise<
    | { ok: true; result: TranslateSynthesisResult; fallback?: boolean }
    | { ok: false; error: string; status: number }
  > {
    const id = this.getMeta("id");
    const settings = this.settings();
    if (!id || !settings) return { ok: false, error: "conversation not found", status: 404 };
    const lang = canonicalizeLocale(rawLang);
    if (!lang) return { ok: false, error: "unsupported language", status: 400 };

    const ready = this.readReadySynthesis();
    if (!ready || !isSynthesisPrivacyCurrent(ready)) {
      return { ok: false, error: "synthesis not ready", status: 404 };
    }

    const math = await this.getResults(null, now);
    const synthesis = math ? dropUnreportableGroups(ready, math.result) : ready;

    if ((synthesis.lang === "en" && lang === "en") || (synthesis.lang === "zh" && lang === "zh-TW")) {
      return {
        ok: true,
        result: { ...synthesis, translated: false, cached: true },
      };
    }

    const cachedRow = this.sql()
      .exec(
        `SELECT payload_json, source FROM synthesis_translations WHERE generated_at = ? AND lang = ?`,
        synthesis.generatedAt,
        lang,
      )
      .toArray()[0] as { payload_json?: unknown; source?: unknown } | undefined;
    if (typeof cachedRow?.payload_json === "string" && cachedRow.payload_json) {
      try {
        const parsed = JSON.parse(cachedRow.payload_json) as SensemakingSynthesis;
        const safeCached = math ? dropUnreportableGroups(parsed, math.result) : parsed;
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
      } catch {
        // Corrupted cache row: re-translate below.
      }
    }

    const inflightKey = `${synthesis.generatedAt}:${lang}`;
    let pending = this.inflightSynthesisTranslations.get(inflightKey);
    if (!pending) {
      pending = this.runAiSynthesisTranslation(synthesis, lang, settings.title, now).finally(() => {
        this.inflightSynthesisTranslations.delete(inflightKey);
      });
      this.inflightSynthesisTranslations.set(inflightKey, pending);
    }
    const resolved = await pending;
    const { fallback, ...result } = resolved;
    return { ok: true, result, ...(fallback ? { fallback: true } : {}) };
  }

  private async runAiSynthesisTranslation(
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

    const translated = await translateSynthesisPayload(this.env, {
      synthesis,
      targetLang,
      topic,
    });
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
    force = true,
    trusted = false,
  ): Promise<{ ok: true; sids: number[] } | { ok: false; error: string }> {
    if (!trusted && !(await this.verifyAdmin(token))) return { ok: false, error: "unauthorized" };
    const settings = this.settings();
    if (!settings) return { ok: false, error: "not found" };

    const approvedRows = this.sql()
      .exec(`SELECT sid, text, original_lang FROM statements WHERE status = 'approved' ORDER BY sid`)
      .toArray();

    if (Array.isArray(requestedSids) && requestedSids.length > 0) {
      const requestedSet = new Set(
        requestedSids.filter((s) => typeof s === "number" && Number.isInteger(s) && s > 0),
      );
      const sids = approvedRows.map((r) => Number(r.sid)).filter((sid) => requestedSet.has(sid));
      return { ok: true, sids };
    }

    const fallbackLang = this.getOriginalLang(settings);
    const sids: number[] = [];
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
    return { ok: true, sids };
  }

  /** Queue 消費者用：批次寫入 29 語系 AI 翻譯，保留既有人工作業翻譯不被覆蓋 */
  async saveAiStatementTranslations(
    sid: number,
    translations: Record<string, string>,
    source: string,
    now: number,
  ): Promise<{ ok: true; savedCount: number; langs: string[] }> {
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
    | { ok: false; error: string }
  > {
    if (!trusted && !(await this.verifyAdmin(token))) return { ok: false, error: "unauthorized" };
    const settings = this.settings();
    if (!settings) return { ok: false, error: "not found" };

    let updatedStatements = 0;
    const touchedLangs = new Set<string>();
    this.ctx.storage.transactionSync(() => {
      if (input.titleTranslations && typeof input.titleTranslations === "object") {
        const cur = this.parseTranslationRecord("titleTranslations");
        for (const [k, v] of Object.entries(input.titleTranslations)) {
          const loc = canonicalizeLocale(k);
          const trimmed = typeof v === "string" ? v.trim().slice(0, 120) : "";
          if (loc && trimmed) {
            cur[loc] = trimmed;
            touchedLangs.add(loc);
          }
        }
        this.setMeta("titleTranslations", JSON.stringify(cur));
      }

      if (input.descriptionTranslations && typeof input.descriptionTranslations === "object") {
        const cur = this.parseTranslationRecord("descriptionTranslations");
        for (const [k, v] of Object.entries(input.descriptionTranslations)) {
          const loc = canonicalizeLocale(k);
          const trimmed = typeof v === "string" ? v.trim().slice(0, 2000) : "";
          if (loc && trimmed) {
            cur[loc] = trimmed;
            touchedLangs.add(loc);
          }
        }
        this.setMeta("descriptionTranslations", JSON.stringify(cur));
      }

      const validSids = new Set(
        this.sql()
          .exec(`SELECT sid FROM statements`)
          .toArray()
          .map((r) => Number(r.sid)),
      );

      const upsertStmt = (sid: number, rawLang: string, rawText: string) => {
        if (!validSids.has(sid)) return;
        const loc = canonicalizeLocale(rawLang);
        const trimmed = clampUtf16Clean(sanitizeStatementInput(rawText), MAX_STATEMENT_LENGTH);
        if (!loc || !trimmed) return;
        this.sql().exec(
          `INSERT INTO statement_translations (sid, lang, text, source, updated_at)
           VALUES (?, ?, ?, 'manual', ?)
           ON CONFLICT(sid, lang) DO UPDATE SET text = excluded.text, source = 'manual', updated_at = excluded.updated_at`,
          sid,
          loc,
          trimmed,
          now,
        );
        touchedLangs.add(loc);
        updatedStatements++;
      };

      if (Array.isArray(input.statementTranslations)) {
        for (const item of input.statementTranslations) {
          if (item && typeof item.sid === "number" && typeof item.lang === "string" && typeof item.text === "string") {
            upsertStmt(item.sid, item.lang, item.text);
          }
        }
      } else if (input.statementTranslations && typeof input.statementTranslations === "object") {
        for (const [langKey, sidMap] of Object.entries(input.statementTranslations)) {
          if (!sidMap || typeof sidMap !== "object") continue;
          for (const [sidKey, txt] of Object.entries(sidMap)) {
            const sid = Number(sidKey);
            if (Number.isInteger(sid) && sid > 0 && typeof txt === "string") {
              upsertStmt(sid, langKey, txt);
            }
          }
        }
      }

      if (input.seedTranslations && typeof input.seedTranslations === "object") {
        const seedSids = this.sql()
          .exec(`SELECT sid FROM statements WHERE is_seed = 1 ORDER BY sid`)
          .toArray()
          .map((r) => Number(r.sid));
        for (const [langKey, arr] of Object.entries(input.seedTranslations)) {
          if (!Array.isArray(arr)) continue;
          for (let i = 0; i < Math.min(seedSids.length, arr.length); i++) {
            const txt = arr[i];
            if (typeof txt === "string") upsertStmt(seedSids[i]!, langKey, txt);
          }
        }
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

  async adminOverview(
    token: string,
    trusted = false,
  ): Promise<{ settings: ConversationSettings; statements: StatementView[]; stats: AdminStats } | { error: string }> {
    if (!trusted && !(await this.verifyAdmin(token))) return { error: "unauthorized" };
    const settings = this.settings();
    if (!settings) return { error: "not found" };
    return {
      settings: {
        ...settings,
        aiModeration: normalizeAiModerationMode(settings.aiModeration) ?? "off",
      },
      statements: this.listStatements(true),
      stats: this.computeAdminStats(),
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
  ): Promise<{ ok: true; langs?: string[]; translatedLangs?: string[] } | { ok: false; error: string }> {
    if (!trusted && !(await this.verifyAdmin(token))) return { ok: false, error: "unauthorized" };
    const settings = this.settings();
    if (!settings) return { ok: false, error: "not found" };
    const rows = this.sql().exec(`SELECT status FROM statements WHERE sid = ?`, sid).toArray();
    if (rows.length === 0) return { ok: false, error: "not found" };
    const prevStatus = (rows[0] as { status: string }).status;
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
    const now = Date.now();
    this.ctx.storage.transactionSync(() => {
      this.sql().exec(`UPDATE statements SET status = ? WHERE sid = ?`, status, sid);
      this.markDirty(now, true);
      // 審核狀態變更會立即影響 publicStatements()，但舊綜整的 prose / citations 仍可能引用已撤銷內容：
      // 不應走 24 小時 stale 快取，直接失效並讓下次 GET 依當前公開結果重建（確定性或重送）。
      this.clearSynthesisForModeration();
    });
    await this.scheduleMathAlarmIfNeeded(now);
    const langs = this.getAvailableLanguages(this.getOriginalLang(settings));
    const translatedLangs = this.sql()
      .exec(`SELECT lang FROM statement_translations WHERE sid = ?`, sid)
      .toArray()
      .map((r) => String(r.lang));
    return { ok: true, langs, translatedLangs };
  }

  async bulkModerateStatements(
    token: string,
    actions: Array<{ sid: number; action: "approve" | "reject" }>,
    trusted = false,
  ): Promise<
    | { ok: true; updated: number; skipped: number; langs: string[]; approvedSids: number[] }
    | { ok: false; error: string }
  > {
    if (!trusted && !(await this.verifyAdmin(token))) return { ok: false, error: "unauthorized" };
    const settings = this.settings();
    if (!settings) return { ok: false, error: "not found" };
    if (!Array.isArray(actions)) return { ok: false, error: "actions array required" };

    const now = Date.now();
    let updated = 0;
    let skipped = 0;
    const approvedSids: number[] = [];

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
        const rows = this.sql().exec(`SELECT status FROM statements WHERE sid = ?`, item.sid).toArray();
        if (rows.length === 0) {
          skipped++;
          continue;
        }
        const prevStatus = String(rows[0]!.status);
        const nextStatus = item.action === "approve" ? "approved" : "rejected";
        if (prevStatus === nextStatus) continue;
        if (nextStatus === "approved") {
          if (approvedCount >= MAX_APPROVED_STATEMENTS) {
            skipped++;
            continue;
          }
          approvedCount++;
          approvedSids.push(item.sid);
        } else if (prevStatus === "approved") {
          approvedCount = Math.max(0, approvedCount - 1);
        }
        this.sql().exec(`UPDATE statements SET status = ? WHERE sid = ?`, nextStatus, item.sid);
        updated++;
      }
      if (updated > 0) {
        this.markDirty(now, true);
        this.clearSynthesisForModeration();
      }
    });

    if (updated > 0) {
      await this.scheduleMathAlarmIfNeeded(now);
    }
    const langs = this.getAvailableLanguages(this.getOriginalLang(settings));
    return { ok: true, updated, skipped, langs, approvedSids };
  }

  async addSeedStatement(
    token: string,
    text: string,
    now: number,
    trusted = false,
  ): Promise<{ ok: true; sid?: number; langs?: string[] } | { ok: false; error: string }> {
    if (!trusted && !(await this.verifyAdmin(token))) return { ok: false, error: "unauthorized" };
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
      // 新增公開陳述同樣影響 synthesis citations / 主題，應立即失效而非走 24 小時 stale
      this.clearSynthesisForModeration();
    });
    await this.scheduleMathAlarmIfNeeded(now);
    const langs = this.getAvailableLanguages(this.getOriginalLang(settings));
    return { ok: true, sid: insertedSid, langs };
  }

  async forceSynthesisRefresh(
    token: string,
    conversationId: string,
    now: number,
    trusted = false,
  ): Promise<(CheckSynthesisResult & { ok: true }) | { ok: false; error: string }> {
    if (!trusted && !(await this.verifyAdmin(token))) return { ok: false, error: "unauthorized" };
    if (!this.settings()) return { ok: false, error: "not found" };
    this.setMeta(SYNTHESIS_AI_CLAIM_KEY, "");
    this.clearSynthesisForModeration();
    const res = await this.checkOrStartSynthesis(conversationId, now);
    return { ok: true, ...res };
  }

  async updateSettings(
    token: string,
    patch: Partial<ConversationSettings>,
    trusted = false,
  ): Promise<{ ok: true; settings: ConversationSettings } | { ok: false; error: string }> {
    if (!trusted && !(await this.verifyAdmin(token))) return { ok: false, error: "unauthorized" };
    const current = this.settings();
    if (!current) return { ok: false, error: "not found" };
    const next: ConversationSettings = {
      title: typeof patch.title === "string" && patch.title.trim() ? patch.title.trim().slice(0, 120) : current.title,
      description:
        typeof patch.description === "string" ? patch.description.trim().slice(0, 2000) : current.description,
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
    this.setMeta("settings", JSON.stringify(next));
    // 只有影響綜整內容的欄位（標題、說明）實際變更才失效綜整；
    // openData / status / allowSubmissions 等營運開關不得清掉有效報告（24h claim 仍在，清掉只會換成統計摘要）
    if (next.title !== current.title || next.description !== current.description) {
      this.setMeta("synthesis_failure", "");
      this.setMeta("synthesis_data", "");
      this.setMeta("synthesis_pending", "");
      // 讓新修訂的快照可被重新送件（否則舊的 enqueued_revision 會使下一次 GET 直接以確定性摘要結案）
      this.setMeta(SYNTHESIS_ENQUEUED_REVISION_KEY, "");
      this.sql().exec(`DELETE FROM synthesis_translations`);
    }
    await this.syncRegistry(true);
    return { ok: true, settings: next };
  }
  // ---- data export ----

  private async canExport(token: string | null, trusted = false): Promise<boolean> {
    if (trusted) return true;
    const settings = this.settings();
    if (!settings) return false;
    if (settings.openData) return true;
    return token !== null && (await this.verifyAdmin(token));
  }

  async exportStatementsCsv(token: string | null, trusted = false): Promise<string | null> {
    if (!(await this.canExport(token, trusted))) return null;
    const rows = this.listStatements(true);
    const header = "statement_id,text,status,is_seed,agrees,disagrees,passes,created_at";
    const lines = rows.map((r) =>
      [r.sid, csvEscape(r.text), r.status, r.isSeed ? 1 : 0, r.agrees, r.disagrees, r.passes, new Date(r.createdAt).toISOString()].join(","),
    );
    return [header, ...lines].join("\n") + "\n";
  }

  /**
   * pol.is 相容的 comments.csv（issue #1，供 Sensemaker 等工具直接讀取）。
   * author-id 用參與者加入順序流水號（同 votes.csv 的 p1、p2⋯ 去掉前綴），種子意見（主持人建立）為 0；
   * 含全部審核狀態，以 moderated 欄區分（1 / 0 / -1），與 statements.csv 一致。
   */
  async exportCommentsCsv(token: string | null, trusted = false): Promise<string | null> {
    if (!(await this.canExport(token, trusted))) return null;
    const rows = this.sql()
      .exec(
        `SELECT s.sid, s.text, s.status, s.created_at, s.agrees, s.disagrees, COALESCE(p.seq, 0) AS author
         FROM statements s LEFT JOIN participants p ON p.pid = s.submitter_pid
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
    if (!(await this.canExport(token, trusted))) return null;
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
  ): Promise<{ ok: true; shardCount: number; activeShardIds: number[]; hasLocalVotes: boolean } | null> {
    if (!(await this.canExport(token, trusted))) return null;
    const activeShardIds = this.sql()
      .exec(`SELECT DISTINCT shard_id FROM shard_totals ORDER BY shard_id`)
      .toArray()
      .map((r) => Number(r.shard_id));
    const hasLocalVotes = Number(this.sql().exec(`SELECT COUNT(*) AS n FROM votes LIMIT 1`).one().n) > 0;
    return {
      ok: true,
      shardCount: this.shardCount(),
      activeShardIds,
      hasLocalVotes,
    };
  }

  async dumpLocalVotesBatch(
    lastRowId = 0,
    limit = 2000,
  ): Promise<{
    votes: Array<{ rowId: number; pid: string; participantSeq: number; sid: number; value: VoteValue; updatedAt: number }>;
    nextCursor: number | null;
  }> {
    const clamped = Math.min(10_000, Math.max(1, Math.floor(limit)));
    const rows = this.sql()
      .exec(
        `SELECT v.rowid AS row_id, v.pid, p.seq AS participant_seq, v.sid, v.value, v.updated_at
         FROM votes v
         JOIN participants p ON p.pid = v.pid
         WHERE v.rowid > ?
         ORDER BY v.rowid ASC
         LIMIT ?`,
        lastRowId,
        clamped,
      )
      .toArray();
    if (rows.length === 0) return { votes: [], nextCursor: null };
    const votes = rows.map((r) => ({
      rowId: Number(r.row_id),
      pid: String(r.pid),
      participantSeq: Number(r.participant_seq),
      sid: Number(r.sid),
      value: Number(r.value) as VoteValue,
      updatedAt: Number(r.updated_at),
    }));
    return {
      votes,
      nextCursor: rows.length < clamped ? null : votes[votes.length - 1]!.rowId,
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

    if (prep.hasLocalVotes) {
      let cursor = 0;
      for (;;) {
        const batch = await this.dumpLocalVotesBatch(cursor, 2000);
        if (batch.votes.length === 0) break;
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
          const batch = await stub.dumpVotesBatch(cursor, 2000);
          if (batch.votes.length === 0) break;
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

  async reserveCreation(now: number): Promise<{ ok: boolean; error?: string }> {
    const hourAgo = now - 60 * 60 * 1000;
    const dayAgo = now - 24 * 60 * 60 * 1000;
    this.sql().exec(`DELETE FROM creation_log WHERE ts < ?`, dayAgo);
    const lastHour = Number(
      this.sql().exec(`SELECT COUNT(*) AS n FROM creation_log WHERE ts >= ?`, hourAgo).one().n,
    );
    const lastDay = Number(this.sql().exec(`SELECT COUNT(*) AS n FROM creation_log`).one().n);
    if (lastHour >= CREATE_PER_HOUR || lastDay >= CREATE_PER_DAY) {
      return { ok: false, error: "creation rate limit reached, try again later" };
    }
    this.sql().exec(`INSERT INTO creation_log (ts) VALUES (?)`, now);
    return { ok: true };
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
    if (query) {
      conditions.push("(title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')");
      const pattern = `%${escapeLike(query)}%`;
      params.push(pattern, pattern);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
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

/** 只接受 https:// 或站內相對路徑，其餘視為清空 */
function sanitizeAltUrl(raw: string): string {
  const trimmed = raw.trim().slice(0, 300);
  if (/^https:\/\/\S+$/.test(trimmed) || /^\/\S*$/.test(trimmed)) return trimmed;
  return "";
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
