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

import { type BendMaybe, codeUnits, listOf } from "./core/host";
import { count, MICROS_PER_NEURON, microsDown, microsUp, NONE } from "./core/ledger";
import ledger from "./core/ledger.generated.mjs";
import random from "./core/random.generated.mjs";

export const NEURONS_PER_M_INPUT = 9091;
export const NEURONS_PER_M_OUTPUT = 27273;
export const FREE_NEURONS_PER_DAY = 10_000;
/** Per-generation and deployment-wide UTC-day ceiling (1,000 headroom below 10k free). */
export const GENERATION_NEURON_CEILING = 9_000;
/** Per-generation local ceiling when multi-tier AI Gateway cascade is enabled. */
export const GATEWAY_GENERATION_NEURON_CEILING = 25_000;
/** Hard upper bound for deployment-configured daily neuron ceilings (safe positive integer). */
export const MAX_DAILY_NEURON_CEILING = 50_000_000;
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
const GEMMA_RATES: ModelNeuronRates = {
  inputPerM: NEURONS_PER_M_INPUT,
  outputPerM: NEURONS_PER_M_OUTPUT,
};

export const MODEL_NEURON_RATES: Readonly<Record<string, ModelNeuronRates>> = {
  "@cf/google/gemma-4-26b-a4b-it": GEMMA_RATES,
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

/** A setting written in plain digits. Which numbers are usable is the kernel's call (core/ledger). */
function digits(raw?: string): BendMaybe<number> {
  if (typeof raw !== "string") return NONE;
  const trimmed = raw.trim();
  return /^\d+$/.test(trimmed) ? count(Number(trimmed)) : NONE;
}

export function resolveDailyNeuronCeiling(raw?: string): number {
  return ledger.bounded(digits(raw), GENERATION_NEURON_CEILING, MAX_DAILY_NEURON_CEILING);
}

export function resolvePerPollDailyNeuronCeiling(
  raw?: string,
  globalCeiling?: number,
): number {
  return ledger.poll_ceiling(
    digits(raw),
    globalCeiling === undefined ? NONE : count(globalCeiling),
    DEFAULT_PER_POLL_DAILY_NEURON_CEILING,
    MAX_DAILY_NEURON_CEILING,
  );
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
  const asked = typeof raw === "string" ? count(Math.floor(Number(raw))) : NONE;
  return ledger.bounded(asked, DEFAULT_VOTE_SHARD_COUNT, MAX_VOTE_SHARD_COUNT);
}

/** 32-bit FNV-1a over the UTF-16 code units of `input` (core/random). */
export function fnv1a(input: string): number {
  return random.hash(codeUnits(input));
}

export function shardIndexForPid(pid: string, shardCount = DEFAULT_VOTE_SHARD_COUNT): number {
  return random.shard(codeUnits(pid), Math.max(0, Math.floor(shardCount)));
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
  const idOnly = statements.map((s) => `[#${s.sid}]`).join("\n");
  const idOnlyBytes = utf8ByteLength(idOnly);
  const headers = statements.map((s) => `[#${s.sid}] `);
  // A cap that is not a size (NaN, a negative number) allows nothing.
  const cap = maxBytes > 0 ? Math.min(Math.floor(maxBytes), Number.MAX_SAFE_INTEGER) : 0;
  const plan = ledger.plan(statements.length, idOnlyBytes, utf8ByteLength(headers.join("\n")), cap);
  switch (plan.$) {
    case "Unfit":
      throw new Error(
        `formatStatementsUtf8: ${statements.length} statement IDs require ${idOnlyBytes} bytes which exceeds cap ${maxBytes}`,
      );
    case "Bare":
      return idOnly;
    case "Texts":
      return statements.map((s, i) => headers[i]! + truncateUtf8(s.text, plan.each)).join("\n");
  }
}

/** A token count as the kernel takes it: whole, rounded up. Null for what is not a count at all. */
function tokenCount(tokens: number): number | null {
  if (!Number.isFinite(tokens) || tokens < 0) return null;
  return Math.min(Math.ceil(tokens), Number.MAX_SAFE_INTEGER);
}

/**
 * Neurons for one call, priced by the kernel in millionths. NaN when a count is
 * missing and Infinity past what the kernel counts: every ledger refuses both.
 */
function neuronsAt(rates: ModelNeuronRates, input: number | null, output: number | null): number {
  if (input === null || output === null) return Number.NaN;
  const price = ledger.cost(
    { $: "Tier", input: rates.inputPerM, output: rates.outputPerM, fee: rates.basePerCall ?? 0 },
    input,
    output,
  );
  return price.$ === "Priced" ? price.micro / MICROS_PER_NEURON : Number.POSITIVE_INFINITY;
}

function tokenUpperBound(partBytes: readonly number[]): number {
  return ledger.tokens(listOf(partBytes), CHAT_TEMPLATE_OVERHEAD_TOKENS);
}

export function inputTokenUpperBound(systemPrompt: string, userPrompt: string): number {
  return tokenUpperBound([utf8ByteLength(systemPrompt), utf8ByteLength(userPrompt)]);
}

export function neuronsForCall(inputTokenUpper: number, maxOutputTokens: number): number {
  return neuronsAt(GEMMA_RATES, tokenCount(inputTokenUpper), tokenCount(maxOutputTokens));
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
  return neuronsAt(
    resolveModelNeuronRates(model),
    tokenCount(inputTokenUpper) ?? 0,
    tokenCount(maxOutputTokens) ?? 0,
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
  return neuronsForModelCall(
    model,
    tokenUpperBound(payloadParts.map((part) => utf8ByteLength(part))),
    MODERATION_OUTPUT_OVERHEAD_TOKENS,
  );
}

/** Worst-case hold for the final synthesis phase (max prompt bytes + max output tokens). */
export function synthesisPhaseHoldNeurons(): number {
  return neuronsForCall(tokenUpperBound([SYNTHESIS_PROMPT_MAX_BYTES]), SYNTHESIS_MAX_OUTPUT_TOKENS);
}

export class NeuronLedger {
  readonly ceiling: number;
  reserved = 0;

  constructor(ceiling = GENERATION_NEURON_CEILING) {
    this.ceiling = ceiling;
  }

  remaining(): number {
    const ceiling = microsDown(this.ceiling);
    const held = microsUp(this.reserved);
    if (ceiling === null || held === null) return 0;
    return ledger.left(ceiling, held) / MICROS_PER_NEURON;
  }

  /** Synchronous reservation. Concurrent batches must call this before every ai.run. */
  tryReserve(neurons: number): boolean {
    const ask = microsUp(neurons);
    const ceiling = microsDown(this.ceiling);
    const held = microsUp(this.reserved);
    if (ask === null || ceiling === null || held === null) return false;
    const grant = ledger.spend(held, ceiling, ask);
    if (grant.$ === "Refused") return false;
    this.reserved = grant.reserved / MICROS_PER_NEURON;
    return true;
  }
}
