# AGENT.md — operating manual for AI agents

You are a coding agent. The user wants "their own Polis". This document lets you do everything for them while the user does exactly **one** thing: log into their own Cloudflare account in the browser.

polis-serverless runs a complete Polis-style wikisurvey round (statement submission → agree/disagree/pass voting → PCA + k-means opinion clustering → representative statements & cross-group consensus) on a single Cloudflare Worker with Durable Object SQLite (`Conversation`, `NeuronCoordinator`, `VoteShard`) and Cloudflare Queues for asynchronous AI sensemaking and translation.

- **Default self-hosted environment (free tier):** operates within Cloudflare free allocations (100k requests/day, 10k AI neurons/day, 10k queue operations/day, 5 GB storage) using native Workers AI (`@cf/google/gemma-4-26b-a4b-it`), a **9,000-neuron** UTC-day ledger (`DAILY_NEURON_CEILING` default), and a **24h** per-conversation synthesis cooldown (`SYNTHESIS_COOLDOWN_MS` default). Queues isolate durability/latency; they do not save neurons. Each synthesis generation reserves worst-case UTF-8 byte-estimated neurons before model calls.
- **Production environment (`env.production` / `polis.tw`):** configured for paid live-event scale — sets `workers_dev: false`, `preview_urls: false`, `CANONICAL_HOST="polis.tw"`, `DAILY_NEURON_CEILING="50000000"`, `PER_POLL_DAILY_NEURON_CEILING="40000000"`, `SYNTHESIS_COOLDOWN_MS="1800000"` (30 min), and Cloudflare AI Gateway Unified Billing (`meta/muse-ember-1.1` primary, reasoning effort `"max"` for sensemaking and `"low"` for translation, falling back to native Workers AI open-weight models `@cf/thinkingmachines/inkling-2-small` and `@cf/google/gemma-4-26b-a4b-it`). Review these vars before running `npm run deploy:production` on a self-hosted account.
- **External AI moderation disclosure:** `aiModeration` defaults to `"off"`. When enabled (`"assist"` or `"auto"`), unpublished candidate statement text (plus conversation title, description, and up to 60 approved context statements; never participant IDs, IPs, or HTTP headers) is sent to external AI moderation providers before approval. Configure AI Gateway ZDR / disable payload logging per [docs/security-ops.md](docs/security-ops.md).

（中文使用者：人類讀的說明在 [README.md](README.md)；本檔案是給 agent 的，你的 agent 讀英文即可。）

## Deployment (the user only logs in)

```bash
git clone https://github.com/audreyt/pocket-polis.git
cd pocket-polis
npm ci
npx wrangler login   # ← the ONE user step: a browser opens for Cloudflare OAuth
npm run check        # tsc + tests + dry-run; deploy only when green
npm run deploy       # prints https://polis-serverless.<subdomain>.workers.dev
```

- `npx wrangler login` opens a browser for OAuth. **The user themselves** completes the login and authorization; you only run commands and wait. Never ask the user for API tokens or passwords. In a headless environment, ask the user to create a minimally scoped API Token (Workers Scripts Edit, Queues Edit, Workers Routes Edit) in the Cloudflare dashboard and export `CLOUDFLARE_API_TOKEN` themselves.
- No Cloudflare account? Send the user to <https://dash.cloudflare.com/sign-up> (free plan is enough). You cannot register on their behalf.
- Success criteria: `npm run deploy` prints a workers.dev URL and `GET <url>/api/health` returns `{"ok":true,...}`.

### Custom domain (optional)

The user's domain must already be on their Cloudflare account. Edit `env.production` in `wrangler.jsonc`:

```jsonc
"workers_dev": false,
"preview_urls": false,
"vars": {
  "CANONICAL_HOST": "polis.example.com"
  // Also review DAILY_NEURON_CEILING, SYNTHESIS_COOLDOWN_MS, and AI Gateway model vars
  // before deploying env.production on a free-tier account.
},
"routes": [{ "pattern": "polis.example.com", "custom_domain": true }]
```

Then run `npm run check && npx wrangler types --check` and `npm run deploy:production`. Cloudflare creates DNS and certificates automatically. See [docs/security-ops.md](docs/security-ops.md) for Cloudflare IAM, Turnstile, WAF rate limits, AI Gateway spend limits, Audit Log alerts, and rollback procedures.

## Running a full round via the API

`BASE` is the deployment URL.

```bash
# 1. Create a conversation (returns a one-time adminToken — hand it to the user
#    privately; do not print it into shared logs)
curl -X POST $BASE/api/conversations -H 'Content-Type: application/json' -d '{
  "title": "…", "description": "…",
  "seedStatements": ["…", "…"],
  "autoApprove": true, "allowSubmissions": true, "openData": false
}'
# → {conversationId, adminToken, urls:{participate, report, admin}}
```

| Endpoint | Purpose |
|---|---|
| `GET /api/conversations?status=&q=&limit=&cursor=` | public directory: conversations whose creator set `openData`, minus any delisted under the Code of Conduct |
| `GET /api/conversations/:id` | public info & counts |
| `GET /api/conversations/:id/next?pid=<uuid>` | next statement for a participant to vote on |
| `POST /api/conversations/:id/votes` `{pid,sid,value:1\|-1\|0}` | cast a vote (1 = agree); requires the `X-Polis-Admission` token issued by `POST /api/conversations/:id/admit` for that pid |
| `POST /api/conversations/:id/statements` `{pid,text}` | submit a statement (≤280 chars); requires the same `X-Polis-Admission` token as `/votes` |
| `GET /api/conversations/:id/results` | clustering, representative statements, consensus (JSON); the personal "you" point for a pid is returned only with a valid admission token for that pid |
| `GET /api/conversations/:id/synthesis` | async AI deliberation synthesis, themes, common ground, tensions (JSON) |
| `GET /api/conversations/:id/export/{comments,votes,statements}.csv` | anonymized export (`Authorization: Bearer <adminToken>`, or public when `openData` — approved rows only for public callers; do not pass tokens in query strings). `comments.csv` has the same header as a pol.is report export, so tools like [Sensemaker](https://make.vtaiwan.tw/) read it as-is |
| `GET/POST /api/conversations/:id/admin*` | moderation & settings (`Authorization: Bearer <adminToken>`) |

- `pid` is a participant-generated UUID (the web UI stores it in localStorage). When driving multiple simulated participants, use one fixed UUID per participant. Get the admission token first via `POST /api/conversations/:id/admit` for that pid, then send it as the `X-Polis-Admission` header on both `/votes` and `/statements`.
- Share links: participate `/c/:id`, report `/r/:id`, admin `/a/:id#token=…` (the token lives in the URL fragment and never reaches server logs).
- Clustering appears once 4+ participants have each voted on min(7, statement count) statements.

## MCP

The deployment also exposes a stateless Streamable HTTP MCP server at `/mcp`, supporting
the MCP 2026-07-28 protocol and stateless 2025 clients. Prefer MCP when the host supports
remote MCP; the REST API remains the fallback and browser-facing interface.

- Public enumeration includes only `openData=true` conversations.
- Exact public conversation details remain readable by ID, matching the web report.
- **Separate read-only vs admin MCP configs:** participant-submitted text is untrusted input. Keep general browsing/analysis MCP clients unauthenticated (read-only), and attach admin credentials only in dedicated moderation/admin sessions.
- **Anonymous MCP participation:** `cast_vote` and `submit_statement` accept an optional `admissionToken` argument (the `X-Polis-Admission` token from `POST /api/conversations/:id/admit`); when Turnstile is configured on the deployment it is required. `get_conversation_results` returns a participant's personal point only for the global admin.
- **Per-conversation `adminToken` transcript risk:** per-conversation admin tools accept `adminToken` as a tool argument, which is recorded in LLM client transcripts. Rotate the token if a transcript is shared or persisted.
- **Global MCP token & dual-slot rotation:** private enumeration, global admin, takedowns, and registry backfill require a bearer token matching `MCP_ADMIN_TOKEN` (or secondary slot `MCP_ADMIN_TOKEN_NEXT` during zero-downtime rotation). Never print or commit either secret.
- Full tool/resource/prompt, security boundary, rotation, and registry migration instructions: [docs/mcp.md](docs/mcp.md) and [docs/security-ops.md](docs/security-ops.md).

## Safety and etiquette

- **Admin tokens**: hand the adminToken only to the user (or their designated secret store). Never print it into shareable output, never commit it, and never put it in URL query strings.
- **Never flood someone else's deployment**: only create conversations or seed simulated votes on the user's own deployment (or one they explicitly authorized). The public demo site polis.tw rate-limits creation (per-IP + 10/hour, 50/day global). Local ops scripts refuse to target `polis.tw` unless `--allow-prod` is explicitly passed.
- **Label simulations**: simulated samples (see `scripts/seed-demo-legislature.mjs` as a template) must state "simulated/fictional" in the title and description, and use pseudonyms only.
- Do not make the user's fork public and do not touch DNS unless explicitly asked.
- Upgrade path: `git pull && npm ci && npm run check && npx wrangler types --check && npm run deploy` (Durable Object data lives on Cloudflare and survives redeploys).

## For humans instead

Users who don't want an agent can click the **Deploy to Cloudflare** button in the README (Cloudflare forks the repo and builds it automatically), or run the six commands above by hand.
