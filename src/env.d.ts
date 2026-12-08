interface Env {
  /** Optional service token enabling global MCP administration and private enumeration. */
  MCP_ADMIN_TOKEN?: string;
  /** Optional deployment-wide UTC-day neuron ceiling override (defaults to 9,000). */
  DAILY_NEURON_CEILING?: string;
  /** Optional per-conversation AI synthesis cooldown override in ms (defaults to 24h). */
  SYNTHESIS_COOLDOWN_MS?: string;
  /** Optional vote shard count per conversation (defaults to 16). */
  VOTE_SHARD_COUNT?: string;
}
