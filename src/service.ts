import { normalizeAiModerationMode } from "./ai-moderation-translate";
import { canonicalizeLocale } from "./cache";
import type { Conversation, ConversationSettings, InitTranslationsInput } from "./conversation";

const MAX_SEED_STATEMENTS = 50;
const MAX_TITLE_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_STATEMENT_LENGTH = 280;

export interface CreatedConversation {
  conversationId: string;
  adminToken: string;
  urls: { participate: string; report: string; admin: string };
}

export type CreateConversationResult =
  | { ok: true; value: CreatedConversation }
  | { ok: false; error: string; status: number };

export function normalizeTextTranslations(raw: unknown, maxLen: number): Record<string, string> {
  if (!isRecord(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw)) {
    const loc = canonicalizeLocale(key);
    if (!loc || typeof val !== "string") continue;
    const trimmed = val.trim().slice(0, maxLen);
    if (trimmed) out[loc] = trimmed;
  }
  return out;
}

export async function createConversationFromInput(env: Env, input: unknown): Promise<CreateConversationResult> {
  if (!isRecord(input)) return { ok: false, error: "invalid body", status: 400 };
  const title = typeof input.title === "string" ? input.title.trim().slice(0, MAX_TITLE_LENGTH) : "";
  if (!title) return { ok: false, error: "title is required", status: 400 };
  const description =
    typeof input.description === "string" ? input.description.trim().slice(0, MAX_DESCRIPTION_LENGTH) : "";

  const rawSeeds = Array.isArray(input.seedStatements) ? input.seedStatements.slice(0, MAX_SEED_STATEMENTS) : [];
  const keptIndices: number[] = [];
  const seedStatements: string[] = [];
  for (let i = 0; i < rawSeeds.length; i++) {
    const item = rawSeeds[i];
    if (typeof item !== "string") continue;
    const trimmed = item.trim().slice(0, MAX_STATEMENT_LENGTH);
    if (!trimmed) continue;
    keptIndices.push(i);
    seedStatements.push(trimmed);
  }

  const titleTranslations = normalizeTextTranslations(input.titleTranslations, MAX_TITLE_LENGTH);
  const descriptionTranslations = normalizeTextTranslations(input.descriptionTranslations, MAX_DESCRIPTION_LENGTH);
  const seedTranslations: Record<string, string[]> = {};
  if (isRecord(input.seedTranslations)) {
    for (const [key, arr] of Object.entries(input.seedTranslations)) {
      const loc = canonicalizeLocale(key);
      if (!loc || !Array.isArray(arr)) continue;
      seedTranslations[loc] = keptIndices.map((idx) => {
        const val = arr[idx];
        return typeof val === "string" ? val.trim().slice(0, MAX_STATEMENT_LENGTH) : "";
      });
    }
  }
  const originalLang = canonicalizeLocale(typeof input.originalLang === "string" ? input.originalLang : null);

  const aiModeration = normalizeAiModerationMode(input.aiModeration) ?? "off";
  const settings: ConversationSettings = {
    title,
    description,
    autoApprove: input.autoApprove !== false,
    allowSubmissions: input.allowSubmissions !== false,
    openData: input.openData === true,
    status: "open",
    aiModeration,
  };

  const now = Date.now();
  const limiter = env.CONVERSATION.getByName("creation-limiter");
  const reservation = await limiter.reserveCreation(now);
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
