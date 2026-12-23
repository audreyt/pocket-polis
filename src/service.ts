import { decimalUnits, door, optionalFlag, publicEntry } from "./core/door";
import { nat } from "./core/host";
import {
  canonicalizeLocale,
  clampUtf16Clean,
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
  sanitizeStatementInput,
} from "./cache";
import { logEvent } from "./log";
import type {
  Conversation,
  ConversationRegistryEntry,
  ConversationRegistryPage,
  ConversationSettings,
  InitTranslationsInput,
} from "./conversation";

const MAX_SEED_STATEMENTS = door.cap({ $: "Seeds" });
const MAX_STATEMENT_LENGTH = door.seed_length();
export const REGISTRY_OBJECT_NAME = "conversation-registry";
/** 官方示範場次建站時早於 registry，第一次列舉時補登。 */
export const KNOWN_CONVERSATION_IDS = ["o56v53wbwv", "hc4jr84mya"];

export interface CreatedConversation {
  conversationId: string;
  adminToken: string;
  urls: { participate: string; report: string; admin: string };
}

export type CreateConversationResult =
  | { ok: true; value: CreatedConversation }
  | { ok: false; error: string; status: number };

export function normalizeTextTranslations(
  raw: unknown,
  maxLen: number,
  options?: { preserveLineBreaks?: boolean },
): Record<string, string> {
  if (!isRecord(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw)) {
    const loc = canonicalizeLocale(key);
    if (!loc || typeof val !== "string") continue;
    const trimmed = clampUtf16Clean(
      sanitizeStatementInput(val, options),
      maxLen,
    );
    if (trimmed) out[loc] = trimmed;
  }
  return out;
}

export interface CreateConversationOptions {
  ipHash?: string | null;
  trusted?: boolean;
}

type CreationLimiterStub = DurableObjectStub<Conversation> & {
  reserveCreation(
    now: number,
    options?: CreateConversationOptions,
  ): Promise<{ ok: boolean; error?: string }>;
};

export async function createConversationFromInput(
  env: Env,
  input: unknown,
  options?: CreateConversationOptions,
): Promise<CreateConversationResult> {
  if (!isRecord(input)) return { ok: false, error: "invalid body", status: 400 };
  const title = typeof input.title === "string" ? clampUtf16Clean(sanitizeStatementInput(input.title), MAX_TITLE_LENGTH) : "";
  if (!title) return { ok: false, error: "title is required", status: 400 };
  const description =
    typeof input.description === "string"
      ? clampUtf16Clean(sanitizeStatementInput(input.description, { preserveLineBreaks: true }), MAX_DESCRIPTION_LENGTH)
      : "";

  const rawSeeds = Array.isArray(input.seedStatements) ? input.seedStatements.slice(0, MAX_SEED_STATEMENTS) : [];
  const keptIndices: number[] = [];
  const seedStatements: string[] = [];
  for (let i = 0; i < rawSeeds.length; i++) {
    const item = rawSeeds[i];
    if (typeof item !== "string") continue;
    const trimmed = clampUtf16Clean(sanitizeStatementInput(item), MAX_STATEMENT_LENGTH);
    if (!trimmed) continue;
    keptIndices.push(i);
    seedStatements.push(trimmed);
  }

  const titleTranslations = normalizeTextTranslations(input.titleTranslations, MAX_TITLE_LENGTH);
  const descriptionTranslations = normalizeTextTranslations(input.descriptionTranslations, MAX_DESCRIPTION_LENGTH, {
    preserveLineBreaks: true,
  });
  const seedTranslations: Record<string, string[]> = {};
  if (isRecord(input.seedTranslations)) {
    for (const [key, arr] of Object.entries(input.seedTranslations)) {
      const loc = canonicalizeLocale(key);
      if (!loc || !Array.isArray(arr)) continue;
      seedTranslations[loc] = keptIndices.map((idx) => {
        const val = arr[idx];
        return typeof val === "string" ? clampUtf16Clean(sanitizeStatementInput(val), MAX_STATEMENT_LENGTH) : "";
      });
    }
  }
  const originalLang = canonicalizeLocale(typeof input.originalLang === "string" ? input.originalLang : null);

  const creation = door.create(
    optionalFlag(input.autoApprove),
    optionalFlag(input.allowSubmissions),
    optionalFlag(input.openData),
    typeof input.aiModeration === "string" ? input.aiModeration.slice(0, 7) : "",
  );
  const settings: ConversationSettings = {
    title,
    description,
    autoApprove: creation.approval,
    allowSubmissions: creation.submissions,
    openData: creation.public_data,
    status: creation.status,
    aiModeration: creation.mode,
  };

  const now = Date.now();
  const limiter = env.CONVERSATION.getByName("creation-limiter") as CreationLimiterStub;
  const reservation = options
    ? await limiter.reserveCreation(now, options)
    : await limiter.reserveCreation(now);
  if (!reservation.ok) return { ok: false, error: reservation.error ?? "rate limited", status: 429 };

  const conversationId = randomId();
  const adminToken = randomToken();
  const adminTokenHash = await sha256Hex(adminToken);
  const stub = env.CONVERSATION.getByName(`conv:${conversationId}`);
  const translations: InitTranslationsInput = {
    ...(originalLang ? { originalLang } : {}),
    titleTranslations,
    descriptionTranslations,
    seedTranslations,
  };
  const result = await stub.initConversation(conversationId, settings, seedStatements, adminTokenHash, now, translations);
  if (!result.ok) return { ok: false, error: result.error, status: 500 };

  return {
    ok: true,
    value: {
      conversationId,
      adminToken,
      urls: {
        participate: `/c/${conversationId}`,
        report: `/r/${conversationId}`,
        admin: `/a/${conversationId}#token=${adminToken}`,
      },
    },
  };
}

export function registryStub(env: Env): DurableObjectStub<Conversation> {
  return env.CONVERSATION.getByName(REGISTRY_OBJECT_NAME);
}

export interface DirectoryQuery {
  status: "all" | "open" | "closed";
  query: string;
  limit: number;
  cursor?: string;
}

/**
 * 公開議題列表的查詢參數。全部給預設值，壞參數一律退回預設而不是報錯——
 * 這個端點會被人手貼網址，不該因為一個 typo 就 400。
 */
export function parseDirectoryQuery(params: URLSearchParams): DirectoryQuery {
  const status = door.status((params.get("status") ?? "").slice(0, 7));
  const text = (params.get("q") ?? "").trim();
  const query = text.slice(0, door.query_size(text.length));
  const rawLimit = Number(params.get("limit"));
  const limit = door.page(Number.isFinite(rawLimit) ? nat(rawLimit) : 0);
  const rawCursor = params.get("cursor") ?? "";
  const cursor = door.cursor(decimalUnits(rawCursor)) ? rawCursor : undefined;
  return { status, query, limit, cursor };
}

/** 正規化後的快取鍵值：同一組查詢條件共用一份邊緣快取，順序與雜訊參數不會讓快取分裂。 */
export function directoryCacheKeySuffix(query: DirectoryQuery): string {
  const params = new URLSearchParams();
  params.set("status", query.status);
  params.set("limit", String(query.limit));
  if (query.query) params.set("q", query.query);
  if (query.cursor) params.set("cursor", query.cursor);
  return params.toString();
}

/**
 * 公開議題列表：只列出建立者勾選「公開資料」的討論，且排除依行為準則下架者。
 * 直接讀 registry 快照（各場討論在票數或意見變動後由 alarm 回寫），不對每一場再打一次 RPC——
 * 列表頁是任何人都打得到的端點，扇出查詢會把免費額度的讀取列數燒光。
 */
export async function listPublicConversations(
  env: Env,
  query: DirectoryQuery,
): Promise<ConversationRegistryPage> {
  const registry = registryStub(env);
  await registry.bootstrapKnownConversations(KNOWN_CONVERSATION_IDS);
  const view = door.listing(false, false);
  const scope: { readonly includePrivate: false; readonly includeDelisted: false } = {
    includePrivate: view.private_polls,
    includeDelisted: view.delisted,
  };
  const page = await registry.listRegisteredConversations({
    status: query.status === "all" ? undefined : query.status,
    ...scope,
    query: query.query || undefined,
    limit: query.limit,
    cursor: query.cursor,
  });
  return { ...page, conversations: page.conversations.map(toDirectoryEntry) };
}

/** 列表只需要展示欄位；下架理由與管理旗標不外流。 */
function toDirectoryEntry(entry: ConversationRegistryEntry) {
  const { indexedAt, ...rest } = publicEntry(entry);
  return { ...rest, indexedAt } as ConversationRegistryEntry;
}

export async function getConversation(env: Env, conversationId: string): Promise<DurableObjectStub<Conversation> | null> {
  if (!/^[a-z0-9]{10}$/.test(conversationId)) return null;
  const stub = env.CONVERSATION.getByName(`conv:${conversationId}`);
  return (await stub.isConversation()) ? stub : null;
}

export function randomId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  return n.toString(36).padStart(10, "0").slice(-10);
}

export function randomToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Canonical rate-limit identity for a client address: an IPv6 address collapses to its
 * /64 prefix (a normal home/hosting allocation would otherwise mint a fresh bucket per
 * address), an IPv4-mapped IPv6 address collapses to the IPv4 address, and IPv4 or
 * unparseable input is returned trimmed and unchanged.
 */
export function canonicalizeClientIp(ip: string): string {
  const trimmed = ip.trim();
  if (!trimmed || !trimmed.includes(":") || trimmed.includes("%")) return trimmed;
  let candidate = trimmed;
  if (candidate.startsWith("[") && candidate.endsWith("]")) {
    candidate = candidate.slice(1, -1);
  } else if (candidate.startsWith("[") || candidate.endsWith("]")) {
    return trimmed;
  }
  const parseIpv4Tail = (value: string): number[] | null => {
    const octets = value.split(".");
    if (octets.length !== 4) return null;
    const parsed: number[] = [];
    for (const octet of octets) {
      if (!/^\d+$/.test(octet)) return null;
      const n = Number(octet);
      if (n > 255) return null;
      parsed.push(n);
    }
    return [(parsed[0]! << 8) | parsed[1]!, (parsed[2]! << 8) | parsed[3]!];
  };
  const toHextets = (parts: string[]): number[] | null => {
    const out: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      if (part.includes(".")) {
        if (i !== parts.length - 1) return null;
        const tail = parseIpv4Tail(part);
        if (!tail) return null;
        out.push(...tail);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(part)) return null;
        out.push(Number.parseInt(part, 16));
      }
    }
    return out;
  };
  const halves = candidate.split("::");
  if (halves.length > 2) return trimmed;
  const head = toHextets(halves[0] ? halves[0]!.split(":") : []);
  if (!head) return trimmed;
  let hextets: number[];
  if (halves.length === 2) {
    const tail = toHextets(halves[1] ? halves[1]!.split(":") : []);
    if (!tail) return trimmed;
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return trimmed;
    hextets = [...head, ...Array.from({ length: missing }, () => 0), ...tail];
  } else {
    if (head.length !== 8) return trimmed;
    hextets = head;
  }
  if (hextets.length !== 8) return trimmed;
  const isMapped = hextets.slice(0, 5).every((v) => v === 0) && hextets[5] === 0xffff;
  if (isMapped) {
    return `${hextets[6]! >> 8}.${hextets[6]! & 0xff}.${hextets[7]! >> 8}.${hextets[7]! & 0xff}`;
  }
  return `${hextets.slice(0, 4).map((v) => v.toString(16)).join(":")}::/64`;
}

export async function hashClientIpForDay(
  clientIp: string | null | undefined,
  salt: string,
  now = Date.now(),
): Promise<string | null> {
  const ip = typeof clientIp === "string" ? canonicalizeClientIp(clientIp) : "";
  if (!ip) return null;
  const utcDay = new Date(now).toISOString().slice(0, 10);
  return (await sha256Hex(`${salt}:${utcDay}:${ip}`)).slice(0, 32);
}

export async function enqueueTranslationJobs(
  env: Env,
  conversationId: string,
  sids: number[],
  origin: string,
  options?: { force?: boolean },
): Promise<void> {
  if (!env.SENSEMAKING_QUEUE || sids.length === 0) return;
  const force = options?.force === true;
  for (const sid of sids) {
    if (!Number.isInteger(sid) || sid <= 0) continue;
    try {
      await env.SENSEMAKING_QUEUE.send({
        kind: "translate_statement",
        conversationId,
        sid,
        origin,
        ...(force ? { force: true } : {}),
      });
    } catch (err) {
      // Queue 無法使用時絕不中斷意見送出；參與與結果頁仍會透過 /translate 即時翻譯並邊緣快取
      logEvent("warn", "queue.enqueue_skipped", {
        conversationId,
        kind: "translate_statement",
        sid,
        error: err,
      });
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
