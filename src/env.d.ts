interface Env {
  /** Optional service token enabling global MCP administration and private enumeration. */
  MCP_ADMIN_TOKEN?: string;
  /** Optional secondary service token slot for zero-downtime MCP_ADMIN_TOKEN rotation. */
  MCP_ADMIN_TOKEN_NEXT?: string;
  /** Optional canonical production hostname (e.g. "polis.tw"); rejects non-canonical Host headers when set. */
  CANONICAL_HOST?: string;
  /** Optional public URL prefix printed in report QR codes; defaults to https://polis.tw/. */
  REPORT_QR_URL_PREFIX?: string;
  /** Optional Cloudflare Turnstile site key exposed to browsers for participant admission. */
  TURNSTILE_SITE_KEY?: string;
  /** Optional Cloudflare Turnstile secret key used server-side to verify admission tokens. */
  TURNSTILE_SECRET_KEY?: string;
  /** Optional deployment-wide HMAC secret mixed into per-conversation admission token signing. */
  ADMISSION_SECRET?: string;
  /** Optional deployment-wide UTC-day neuron ceiling override (default env: 9,000; env.production: 50,000,000). */
  DAILY_NEURON_CEILING?: string;
  /** Optional per-conversation UTC-day neuron cap under DAILY_NEURON_CEILING (default: 25,000; env.production: 40,000,000). */
  PER_POLL_DAILY_NEURON_CEILING?: string;
  /** Optional max new participant IDs admitted per IP window before throttling. */
  MAX_NEW_PIDS_PER_IP_WINDOW?: string;
  /** Optional per-conversation AI synthesis cooldown override in ms (default env: 24h; env.production: 600,000 / 10 min). */
  SYNTHESIS_COOLDOWN_MS?: string;
  /** Optional vote shard count per conversation (defaults to 16; persisted per conversation at creation). */
  VOTE_SHARD_COUNT?: string;
  /** Optional Cloudflare AI Gateway ID for Unified Billing translation/synthesis calls (defaults to "default"). */
  AI_GATEWAY_ID?: string;
  /** Optional primary translation model via AI Gateway (defaults to "meta/muse-ember-1.1"). */
  TRANSLATION_MODEL?: string;
  /** Optional backup translation model override (defaults to "@cf/thinkingmachines/inkling-2-small"). */
  TRANSLATION_FALLBACK_MODEL?: string;
  /** Optional reasoning effort for gateway translation batches (defaults to "max"). */
  TRANSLATION_REASONING_EFFORT?: string;
  /** Optional primary opinion-map synthesis model via AI Gateway (defaults to "meta/muse-ember-1.1"). */
  SENSEMAKING_MODEL?: string;
  /** Optional backup synthesis model override (defaults to "@cf/thinkingmachines/inkling-2-small"). */
  SENSEMAKING_FALLBACK_MODEL?: string;
  /** Optional reasoning effort for gateway synthesis calls (code default: "low"; env.production: "max"). */
  SENSEMAKING_REASONING_EFFORT?: string;
}
