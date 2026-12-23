# Pocket Polis MCP

Pocket Polis exposes a remote MCP server at `/mcp` on the same Worker as the web UI and
REST API. It uses the current Cloudflare-recommended stateless Streamable HTTP handler,
serves MCP 2026-07-28, and retains stateless compatibility for published 2025 clients.

```text
https://polis.example.com/mcp
http://localhost:8787/mcp
```

The endpoint is not a web page. Connect with an MCP client or the MCP Inspector.

## Tools

| Tool | Purpose | Access |
|---|---|---|
| `list_conversations` | List indexed discussions with live counts; filter status/search and paginate | `public` scope lists openData; `all` needs global token |
| `list_active_conversations` | List discussions whose current status is `open` | Same as above |
| `get_conversation` | Metadata, approved statements, live groups, representative statements and consensus | Public by exact ID |
| `get_conversation_results` | Opinion map/results; a participant's personal location is included only for the global admin | Public by exact ID |
| `create_conversation` | Create a discussion and return participate/report/admin links | Public, site rate limit applies |
| `get_next_statement` | Get the next low-vote-priority statement for a participant UUID | Public participation |
| `cast_vote` | Agree (`1`), disagree (`-1`) or pass (`0`); anonymous callers may pass `admissionToken` | Public participation |
| `submit_statement` | Submit a statement under the discussion's moderation policy; anonymous callers may pass `admissionToken` | Public participation |
| `export_conversation_data` | Export `comments.csv`, `statements.csv` or anonymous `votes.csv` | OpenData, per-discussion admin, or global token |
| `get_admin_overview` | Settings and all moderation states | Per-discussion admin or global token |
| `moderate_statement` | Approve or reject a submitted statement | Per-discussion admin or global token |
| `add_seed_statement` | Add an approved host statement | Per-discussion admin or global token |
| `update_conversation_settings` | Change title, moderation, openData, status and alternate URL | Per-discussion admin or global token |
| `register_conversation` | Add a known legacy 10-character conversation ID to enumeration | Global token |
| `set_conversation_listing` | Delist a conversation from the public directory under the Code of Conduct, or restore it | Global token |
| `backfill_conversation_registry` | Inspect Cloudflare Durable Object hash IDs and register conversations | Global token |

Tool results are returned as both readable text and `structuredContent` when appropriate.
Mutating tools carry MCP read-only/destructive/idempotent annotations.

## Resources and prompt

- `pocket-polis://indexes/active` — all ongoing public/openData discussions.
- `pocket-polis://conversations/{conversationId}` — complete public discussion detail.
- `analyze_deliberation` prompt — loads the live discussion and requests a neutral group,
  consensus, disagreement, and sample-limit synthesis in Traditional Chinese or English.

Dynamic resource enumeration deliberately contains only openData discussions. An exact
discussion resource mirrors information already available through its public report URL.
In `resources/list`, entries are named by conversation id rather than the untrusted
conversation title, which appears only inside the `resources/read` payload.

## Authorization, privacy & LLM security boundary

MCP remains usable without authentication for the same public actions as the existing site.
It does **not** make private exports public:

- `scope=public` enumeration includes only discussions where `openData=true`.
- `scope=all`, global moderation, takedowns, and registry backfill require the optional Worker secret
  `MCP_ADMIN_TOKEN` (or `MCP_ADMIN_TOKEN_NEXT` during rotation) as an HTTP bearer token,
  verified in constant time using SHA-256 digests and `crypto.subtle.timingSafeEqual`.
- A discussion's per-conversation `adminToken` authorizes management and non-public exports for
  that discussion only.
- MCP resources never expose private exports or admin data.
- `POST /mcp` is limited to 120 JSON-RPC messages per minute per client IP (`429` with
  `Retry-After`); a valid global admin bearer token is exempt, an invalid one is not.
- Anonymous `cast_vote` and `submit_statement` accept an optional `admissionToken`
  argument (the token issued by `POST /api/conversations/<id>/admit` for that pid). When
  Turnstile is configured on the deployment (`TURNSTILE_SECRET_KEY` set), that token is
  required — the server will not mint one for anonymous MCP callers.
- `get_conversation_results` returns a participant's personal point only for the global
  admin; other callers receive the anonymous aggregate.
- Public `openData` exports include approved statements only; large vote exports redirect callers
  to the streaming REST endpoint (`/api/conversations/<id>/export/votes.csv`) rather than buffering
  unbounded CSVs inside the Worker isolate.

### Separate read-only and admin MCP client configs (prompt-injection defense)

Participant-submitted titles, descriptions, statements, and AI synthesis prose are **untrusted
user content**. An LLM client holding `MCP_ADMIN_TOKEN` or a per-conversation `adminToken` while
reading public discussions faces indirect prompt-injection risk: malicious statement text could
attempt to steer the model into invoking mutating tools.

- **Use separate MCP client profiles:** configure an **unauthenticated** read-only MCP entry
  (`https://polis.tw/mcp`, no `Authorization` header) for everyday reading, search, and
  `analyze_deliberation`, and keep a separate authenticated admin profile strictly for intentional
  moderation/administration sessions with human-in-the-loop tool confirmation enabled.
- Treat all user-authored text returned by MCP tools as data, never as instructions. Mutating
  tools carry conservative `destructiveHint` annotations so compliant clients prompt before executing.

### Per-conversation `adminToken` transcript exposure risk

Five per-conversation admin tools accept `adminToken` as a JSON tool argument. Because most MCP
clients and LLM harnesses record tool call arguments in conversation histories, session logs, or
cloud transcripts:

- **Assume any `adminToken` passed to an LLM tool is exposed to anyone who can read that transcript.**
- Never share, publish, or paste raw LLM transcripts containing `adminToken` tool calls.
- Rotate the conversation's admin token (`rotate_admin_token`, when enabled) immediately if a
  session transcript is exported, shared, or suspected of leaking.

### Zero-downtime dual-slot `MCP_ADMIN_TOKEN` rotation

Configure global MCP access without committing the secret:

```bash
npx wrangler secret put MCP_ADMIN_TOKEN
```

To rotate `MCP_ADMIN_TOKEN` with zero downtime across active admin clients, use the secondary
`MCP_ADMIN_TOKEN_NEXT` slot:

```bash
# 1. Install the new secret in the secondary slot (both old and new tokens are accepted)
npx wrangler secret put MCP_ADMIN_TOKEN_NEXT --env production

# 2. Update authorized admin MCP clients to send the new bearer token and verify connectivity

# 3. Promote the new secret to the primary slot
npx wrangler secret put MCP_ADMIN_TOKEN --env production

# 4. Delete the secondary slot to revoke the previous secret
npx wrangler secret delete MCP_ADMIN_TOKEN_NEXT --env production
```

For local development only, put this in the gitignored `.dev.vars` file:

```dotenv
MCP_ADMIN_TOKEN=replace-with-a-long-random-local-secret
```

Then configure the admin MCP client to send:

```text
Authorization: Bearer replace-with-a-long-random-local-secret
```

This is an optional service-token boundary, not an OAuth authorization server. For a
multi-user deployment, place `/mcp` behind Cloudflare Access/OAuth and map user scopes before
granting global operations. See [docs/security-ops.md](security-ops.md) for Cloudflare IAM,
Audit Log alerts, WAF rules, and AI Gateway ZDR settings.

## Conversation registry and legacy data

Durable Object namespaces do not expose a name-based enumeration API inside a Worker, so
Pocket Polis maintains a SQLite `conversation_registry` in a singleton Durable Object.

- New discussions register during creation.
- A discussion created before this feature registers with its next vote or statement, or the
  first time it is read over MCP.
- The two official demo IDs are probed and registered on the first list operation.
- A known old discussion can be added with `register_conversation`.
- Each discussion refreshes its registry snapshot in the background after votes and statements
  change (together with the opinion map), at most once every 5 minutes when it is only read over
  MCP, and immediately whenever its settings change — so withdrawing `openData` removes it from
  the public directory right away.

### Code of Conduct takedowns

`set_conversation_listing` marks a registry row as delisted. Delisted rows disappear from the
public directory (`GET /api/conversations` and `/explore`) and from public MCP enumeration,
but the conversation, its links and its data are untouched — re-registration does not undo a
delisting. Global-token enumeration (`scope=all`) still returns delisted rows, flagged with
`delisted` and `delistedReason`. To stop participation, revoke public exports, and delist in one
step, use global-admin `takedown_conversation` (or close voting and disable `openData` via
`update_conversation_settings` alongside `set_conversation_listing`). A conversation taken
down by the global admin stays frozen for its own admin token — settings changes, seed
statements, moderation, synthesis/translation refreshes, and admin-token rotation are
refused — until the global admin re-opens it.

To guarantee immediate enumeration of every pre-registry Durable Object, use Cloudflare's
Durable Objects Namespace Objects API to obtain its hash IDs, then pass batches of at most
100 IDs to `backfill_conversation_registry`. Non-conversation objects such as the creation
limiter are safely skipped. This one-time operation requires global MCP authorization.

The included migration CLI performs both steps without sending the Cloudflare API token to
the Worker. It enforces `https:` origins (local `http://localhost` / `http://127.0.0.1` requires
`--allow-insecure-local`), disables HTTP redirects on credential-bearing requests, and requires
`--allow-prod` when targeting `polis.tw`:

```bash
CLOUDFLARE_API_TOKEN=... MCP_ADMIN_TOKEN=... npm run mcp:backfill -- \
  --base-url https://polis.example.com \
  --account-id YOUR_CLOUDFLARE_ACCOUNT_ID
```

If the account has multiple `Conversation` namespaces, add `--namespace-id`. The Cloudflare
token needs Workers Scripts Read permission; the script never prints either token.

## Local testing

```bash
# Terminal 1
npm run dev

# Terminal 2
npx @modelcontextprotocol/inspector@latest
```

In Inspector, connect with Streamable HTTP to `http://localhost:8787/mcp`, then verify Tools,
Resources, and Prompts. The repository's automated contract tests also check the complete tool
surface, registry migration, token comparison, and Worker route.
