interface Env {
  /** Optional service token enabling global MCP administration and private enumeration. */
  MCP_ADMIN_TOKEN?: string;
  /** Optional deployment-wide UTC-day neuron ceiling override (defaults to 9,000). */
  DAILY_NEURON_CEILING?: string;
  /** Optional per-conversation AI synthesis cooldown override in ms (defaults to 24h). */
  SYNTHESIS_COOLDOWN_MS?: string;
  /** Optional vote shard count per conversation (defaults to 16). */
  VOTE_SHARD_COUNT?: string;
  /** Optional Cloudflare AI Gateway ID for Unified Billing translation calls (defaults to "default"). */
  AI_GATEWAY_ID?: string;
  /** Optional primary translation model via AI Gateway (defaults to "meta/muse-ember-1.1"). */
  TRANSLATION_MODEL?: string;
  /** Optional backup gateway translation model (defaults to "google/gemini-4-hydrogen"). */
  TRANSLATION_FALLBACK_MODEL?: string;
  /** Optional reasoning effort for gateway translation batches (defaults to "max"). */
  TRANSLATION_REASONING_EFFORT?: string;
  /** Optional primary opinion-map synthesis model via AI Gateway (defaults to "meta/muse-ember-1.1"). */
  SENSEMAKING_MODEL?: string;
  /** Optional backup gateway synthesis model (defaults to "google/gemini-4-hydrogen"). */
  SENSEMAKING_FALLBACK_MODEL?: string;
  /** Optional reasoning effort for gateway synthesis calls (defaults to "low"). */
  SENSEMAKING_REASONING_EFFORT?: string;
}
