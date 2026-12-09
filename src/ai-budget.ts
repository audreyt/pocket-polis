/**
 * Hard free-tier neuron contract for @cf/google/gemma-4-26b-a4b-it.
 *
 * Official Workers AI pricing (2026-08-28):
 *   9091 neurons / M input tokens
 *   27273 neurons / M output tokens
 *   10_000 free neurons / day (resets 00:00 UTC)
 *
 * Input tokens are NOT counted with JS string.length. The hard upper bound is
 * UTF-8 bytes of the messages plus a conservative chat-template overhead:
 * each tokenizer token consumes ≥ 1 content byte; special-token wrappers are
 * covered by CHAT_TEMPLATE_OVERHEAD_TOKENS. This is an upper bound, not an
 * exact token count.
 *
 * Queues are a separate meter (operations), not neurons.
 */

export const NEURONS_PER_M_INPUT = 9091;
export const NEURONS_PER_M_OUTPUT = 27273;
export const FREE_NEURONS_PER_DAY = 10_000;
/** Per-generation and deployment-wide UTC-day ceiling (1,000 headroom below 10k free). */
export const GENERATION_NEURON_CEILING = 9_000;
/** Per-generation local ceiling when multi-tier AI Gateway cascade is enabled. */
export const GATEWAY_GENERATION_NEURON_CEILING = 25_000;
/** Hard upper bound for deployment-configured daily neuron ceilings (safe positive integer). */
export const MAX_DAILY_NEURON_CEILING = 10_000_000;
/** Default per-conversation UTC-day neuron ceiling under the global pool (clamped to global ceiling). */
export const DEFAULT_PER_POLL_DAILY_NEURON_CEILING = 25_000;
/** Per-conversation rolling window: at most one AI-backed generateSensemaking. */
export const AI_ATTEMPT_WINDOW_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_VOTE_SHARD_COUNT = 16;
export const MAX_VOTE_SHARD_COUNT = 64;
export const NEURON_COORDINATOR_INSTANCE = "app";
export const SYNTHESIS_AI_CLAIM_KEY = "synthesis_ai_claim";
/** Conservative special-token / chat-template overhead (not content bytes). */
export const CHAT_TEMPLATE_OVERHEAD_TOKENS = 256;
/** Conservative response token allowance for typed moderation calls (decisions / spans). */
export const MODERATION_OUTPUT_OVERHEAD_TOKENS = 256;

export interface ModelNeuronRates {
  inputPerM: number;
  outputPerM: number;
  /** Minimum per-call base neuron overhead (e.g. typed moderation RPC calls). */
  basePerCall?: number;
}

/**
 * Model-tier-accurate neuron-equivalent rates ($0.011 / 1,000 neurons).
 * Official Workers AI rates and AI Gateway Unified Billing equivalents.
 */
export const MODEL_NEURON_RATES: Readonly<Record<string, ModelNeuronRates>> = {
  "@cf/google/gemma-4-26b-a4b-it": {
    inputPerM: NEURONS_PER_M_INPUT,
    outputPerM: NEURONS_PER_M_OUTPUT,
  },
  "@cf/thinkingmachines/inkling-2-small": {
    inputPerM: 27_273,
    outputPerM: 90_909,
  },
  "meta/muse-ember-1.1": {
    inputPerM: 6_364,
    outputPerM: 31_819,
  },
  "google/gemini-4-hydrogen": {
    inputPerM: 136_364,
    outputPerM: 681_819,
  },
  "google/gemini-decision-1": {
    inputPerM: 27_273,
    outputPerM: 27_273,
    basePerCall: 1,
  },
  "openai/decisions": {
    inputPerM: 45_455,
    outputPerM: 45_455,
    basePerCall: 1,
  },
  "@cf/cloudflare/clef": {
    inputPerM: 21_819,
    outputPerM: 21_819,
    basePerCall: 1,
  },
  "@cf/cloudflare/clef-flash": {
    inputPerM: 3_455,
    outputPerM: 3_455,
    basePerCall: 1,
  },
  "@cf/cloudflare/clairic": {
    inputPerM: 21_819,
    outputPerM: 21_819,
    basePerCall: 1,
  },
  "@cf/cloudflare/clairic-flash": {
    inputPerM: 9_091,
    outputPerM: 9_091,
    basePerCall: 1,
  },
};

const CONSERVATIVE_WORKERS_AI_RATES: ModelNeuronRates = {
  inputPerM: 27_273,
  outputPerM: 90_909,
};

const CONSERVATIVE_GATEWAY_RATES: ModelNeuronRates = {
  inputPerM: 136_364,
  outputPerM: 681_819,
};

function parseBoundedPositiveInt(raw?: string, max = MAX_DAILY_NEURON_CEILING): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) return null;
  return parsed;
}

export function resolveDailyNeuronCeiling(raw?: string): number {
  return parseBoundedPositiveInt(raw, MAX_DAILY_NEURON_CEILING) ?? GENERATION_NEURON_CEILING;
}

export function resolvePerPollDailyNeuronCeiling(
  raw?: string,
  globalCeiling?: number,
): number {
  const hasValidGlobal =
    typeof globalCeiling === "number" &&
    Number.isSafeInteger(globalCeiling) &&
    globalCeiling >= 1 &&
    globalCeiling <= MAX_DAILY_NEURON_CEILING;
  const cap = hasValidGlobal ? globalCeiling : MAX_DAILY_NEURON_CEILING;
  const fallback = hasValidGlobal
    ? Math.min(DEFAULT_PER_POLL_DAILY_NEURON_CEILING, globalCeiling)
    : DEFAULT_PER_POLL_DAILY_NEURON_CEILING;
  const parsed = parseBoundedPositiveInt(raw, MAX_DAILY_NEURON_CEILING);
  if (parsed === null) return fallback;
  return Math.min(parsed, cap);
}

export function resolveModelNeuronRates(model: string): ModelNeuronRates {
  const key = model.trim();
  const exact = MODEL_NEURON_RATES[key];
  if (exact) return exact;
  if (key.startsWith("meta/muse-")) return MODEL_NEURON_RATES["meta/muse-ember-1.1"]!;
  if (key.startsWith("google/gemini-decision")) return MODEL_NEURON_RATES["google/gemini-decision-1"]!;
  if (key.startsWith("google/gemini-")) return MODEL_NEURON_RATES["google/gemini-4-hydrogen"]!;
  if (key.startsWith("@cf/")) return CONSERVATIVE_WORKERS_AI_RATES;
  return CONSERVATIVE_GATEWAY_RATES;
}

export function resolveSynthesisCooldownMs(raw?: string): number {
  if (typeof raw !== "string" || !raw.trim()) return AI_ATTEMPT_WINDOW_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : AI_ATTEMPT_WINDOW_MS;
}

export function resolveVoteShardCount(raw?: string): number {
  if (typeof raw !== "string" || !raw.trim()) return DEFAULT_VOTE_SHARD_COUNT;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_VOTE_SHARD_COUNT;
  const n = Math.floor(parsed);
  return n >= 1 && n <= MAX_VOTE_SHARD_COUNT ? n : DEFAULT_VOTE_SHARD_COUNT;
}

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** 32-bit FNV-1a over the UTF-16 code units of `input`. */
export function fnv1a(input: string): number {
  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME);
  }
  return hash >>> 0;
}

export function shardIndexForPid(pid: string, shardCount = DEFAULT_VOTE_SHARD_COUNT): number {
  return fnv1a(pid) % Math.max(1, Math.floor(shardCount));
}

export function voteShardName(conversationId: string, shardId: number): string {
  return `shard:${conversationId}:${shardId}`;
}

/** Smallest output ceilings that can represent the validated JSON schemas. */
export const DISCOVER_MAX_OUTPUT_TOKENS = 2048;
/** 50-record JSON {sid, primaryTopicId, secondaryTopicId}. 1024 is not proven against Gemma. */
export const CATEGORIZE_MAX_OUTPUT_TOKENS = 1536;
export const SYNTHESIS_MAX_OUTPUT_TOKENS = 4096;

/**
 * Combined UTF-8 byte caps for system+user prompts (content only).
 * Sized so worst-case 800 statements × 16 categorize batches + synthesis
 * cannot exceed GENERATION_NEURON_CEILING even with full output tokens.
 */
export const DISCOVERY_PROMPT_MAX_BYTES = 240_000;
export const CATEGORIZE_BATCH_PROMPT_MAX_BYTES = 32_000;
export const SYNTHESIS_PROMPT_MAX_BYTES = 48_000;

export const MAX_CONSENSUS_PROMPT_STATEMENTS = 24;
export const MAX_TENSION_PROMPT_STATEMENTS = 24;
export const CATEGORIZE_BATCH_SIZE = 50;
export const CATEGORIZE_CONCURRENCY = 3;

/** Cloudflare Queues: 1 operation per 64 KB chunk written, read, or deleted. */
export const QUEUE_CHUNK_BYTES = 64_000;
export const QUEUE_MAX_RETRIES = 1;
/**
 * One source revision, message < 64 KB, no DLQ:
 * 1 write + (1 + max_retries) reads + 1 delete = 4 operations.
 * Success path is 3. This is Queue ops, not neurons.
 */
export const QUEUE_OPS_UPPER_BOUND_ONE_REVISION = 1 + (1 + QUEUE_MAX_RETRIES) + 1;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

export function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).length;
}

/** ES2022-compatible equivalent of String.prototype.toWellFormed (replaces lone UTF-16 surrogates with U+FFFD). */
export function toWellFormedUtf16(text: string): string {
  let hasLone = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= text.length) {
        hasLone = true;
        break;
      }
      const next = text.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) {
        hasLone = true;
        break;
      }
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      hasLone = true;
      break;
    }
  }
  if (!hasLone) return text;
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < text.length) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          out += text[i]! + text[i + 1]!;
          i++;
          continue;
        }
      }
      out += "\uFFFD";
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      out += "\uFFFD";
    } else {
      out += text[i]!;
    }
  }
  return out;
}

/** Truncate to max UTF-8 bytes on a code-unit boundary. Never uses string.length as a byte budget. */
export function truncateUtf8(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  const bytes = utf8Encoder.encode(text);
  if (bytes.length <= maxBytes) return text;
  let end = maxBytes;
  while (end > 0 && (bytes[end]! & 0b1100_0000) === 0b1000_0000) {
    end--;
  }
  return utf8Decoder.decode(bytes.slice(0, end));
}

/**
 * Include every statement ID. Truncate each statement's text so the joined
 * payload is ≤ maxBytes. IDs are never dropped. Throws if even the ID-only
 * payload cannot fit — callers must not send an over-budget prompt.
 */
export function formatStatementsUtf8(
  statements: { sid: number; text: string }[],
  maxBytes: number,
): string {
  if (statements.length === 0) return "";
  const idOnly = statements.map((s) => `[#${s.sid}]`).join("\n");
  const idOnlyBytes = utf8ByteLength(idOnly);
  if (idOnlyBytes > maxBytes) {
    throw new Error(
      `formatStatementsUtf8: ${statements.length} statement IDs require ${idOnlyBytes} bytes which exceeds cap ${maxBytes}`,
    );
  }
  const headers = statements.map((s) => `[#${s.sid}] `);
  const newlineBytes = statements.length > 1 ? utf8ByteLength("\n") * (statements.length - 1) : 0;
  const headerBytes = headers.reduce((n, h) => n + utf8ByteLength(h), 0) + newlineBytes;
  if (headerBytes > maxBytes) {
    return idOnly;
  }
  const per = Math.floor((maxBytes - headerBytes) / statements.length);
  return statements.map((s, i) => headers[i]! + (per > 0 ? truncateUtf8(s.text, per) : "")).join("\n");
}

export function inputTokenUpperBound(systemPrompt: string, userPrompt: string): number {
  return utf8ByteLength(systemPrompt) + utf8ByteLength(userPrompt) + CHAT_TEMPLATE_OVERHEAD_TOKENS;
}

export function neuronsForCall(inputTokenUpper: number, maxOutputTokens: number): number {
  return (inputTokenUpper / 1_000_000) * NEURONS_PER_M_INPUT + (maxOutputTokens / 1_000_000) * NEURONS_PER_M_OUTPUT;
}

export function neuronsForPrompts(
  systemPrompt: string,
  userPrompt: string,
  maxOutputTokens: number,
): number {
  return neuronsForCall(inputTokenUpperBound(systemPrompt, userPrompt), maxOutputTokens);
}

/** Model-tier-accurate conservative neuron upper bound using UTF-8 input token bound. */
export function neuronsForModelCall(
  model: string,
  inputTokenUpper: number,
  maxOutputTokens: number,
): number {
  const rates = resolveModelNeuronRates(model);
  const safeInput = Number.isFinite(inputTokenUpper) && inputTokenUpper > 0 ? inputTokenUpper : 0;
  const safeOutput = Number.isFinite(maxOutputTokens) && maxOutputTokens > 0 ? maxOutputTokens : 0;
  const base = rates.basePerCall ?? 0;
  return (
    base +
    (safeInput / 1_000_000) * rates.inputPerM +
    (safeOutput / 1_000_000) * rates.outputPerM
  );
}

export function neuronsForModelPrompts(
  model: string,
  systemPrompt: string,
  userPrompt: string,
  maxOutputTokens: number,
): number {
  return neuronsForModelCall(model, inputTokenUpperBound(systemPrompt, userPrompt), maxOutputTokens);
}

/** Conservative UTF-8-byte neuron estimate for typed moderation calls (decisions or span extraction). */
export function neuronsForModerationPayload(model: string, payloadParts: readonly string[]): number {
  let bytes = CHAT_TEMPLATE_OVERHEAD_TOKENS;
  for (const part of payloadParts) {
    bytes += utf8ByteLength(part);
  }
  return neuronsForModelCall(model, bytes, MODERATION_OUTPUT_OVERHEAD_TOKENS);
}

/** Worst-case hold for the final synthesis phase (max prompt bytes + max output tokens). */
export function synthesisPhaseHoldNeurons(): number {
  return neuronsForCall(SYNTHESIS_PROMPT_MAX_BYTES + CHAT_TEMPLATE_OVERHEAD_TOKENS, SYNTHESIS_MAX_OUTPUT_TOKENS);
}

export class NeuronLedger {
  readonly ceiling: number;
  reserved = 0;

  constructor(ceiling = GENERATION_NEURON_CEILING) {
    this.ceiling = ceiling;
  }

  remaining(): number {
    return this.ceiling - this.reserved;
  }

  /** Synchronous reservation. Concurrent batches must call this before every ai.run. */
  tryReserve(neurons: number): boolean {
    if (!Number.isFinite(neurons) || neurons < 0) return false;
    if (this.reserved + neurons > this.ceiling) return false;
    this.reserved += neurons;
    return true;
  }
}
