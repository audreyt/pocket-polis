# Pocket Polis Production Security & Operations Runbook

This runbook covers the Cloudflare control-plane, GitHub governance, secret rotation, and incident-response steps that live outside the repository codebase.

---

## 1. Cloudflare Dashboard & Zone Controls (`polis.tw`)

### 1.1 Verify `workers.dev` & Version URLs are Disabled (M-03)

`wrangler.jsonc` explicitly sets `"workers_dev": false`, `"preview_urls": false`, and `"CANONICAL_HOST": "polis.tw"` under `env.production`. After every production deploy:

1. Open **Cloudflare Dashboard → Workers & Pages → `polis-serverless-production` → Settings → Domains & Routes**.
2. Confirm **`workers.dev` is Disabled** and only `polis.tw/*` is active.
3. Confirm requests to `https://polis-serverless-production.<subdomain>.workers.dev` do not serve live traffic or bypass `polis.tw` zone rules.

### 1.2 Cloudflare Turnstile & Admission Signing (H1 / M-01)

To harden participant voting against automated Sybil floods on public polls:

1. Open **Cloudflare Dashboard → Turnstile → Add widget**.
   - Hostname: `polis.tw`
   - Widget mode: **Managed** (or Invisible for low-friction sessions).
2. Store the site key and secret key on the production Worker (never commit secrets):
   ```bash
   npx wrangler secret put TURNSTILE_SITE_KEY --env production
   npx wrangler secret put TURNSTILE_SECRET_KEY --env production
   ```
   *(Alternatively set `TURNSTILE_SITE_KEY` as a non-secret Dashboard variable if preferred; keep `TURNSTILE_SECRET_KEY` strictly as a Worker secret.)*
3. Configure a deployment-wide admission HMAC secret mixed into per-conversation admission keys:
   ```bash
   openssl rand -hex 32 | npx wrangler secret put ADMISSION_SECRET --env production
   ```
   `POST /api/conversations/*/statements` requires the same `X-Polis-Admission` token as
   `POST /api/conversations/*/votes` — the token issued by `POST /api/conversations/<id>/admit`
   for that pid — verified before any slot claim or moderation spend.
4. Optional tuning vars (`env.production.vars` or Dashboard variables):
   - `MAX_NEW_PIDS_PER_IP_WINDOW`: override per-IP new participant admission threshold when running a large NAT/workshop room behind a single venue IP.
   - `PER_POLL_DAILY_NEURON_CEILING`: cap daily AI spend attributable to any single conversation inside `DAILY_NEURON_CEILING`.

### 1.3 Zone WAF & Rate-Limiting Rules (`polis.tw`)

Configure **Security → WAF → Rate limiting rules** on the `polis.tw` zone as edge defense-in-depth in front of Worker / Durable Object counters:

| Endpoint pattern | Method | Suggested starting threshold | Action | Notes |
|---|---|---|---|---|
| `/api/conversations` | `POST` | 5 req / 10 min per IP | Block / Managed Challenge | Protects site-wide creation quota |
| `/api/conversations/*/admit` | `POST` | 20 req / 10 min per IP | Managed Challenge | Raise temporarily for known NAT event venues |
| `/api/conversations/*/votes` | `POST` | 120 req / 1 min per IP | Block (`429`) | Accommodates shared classroom/office NAT |
| `/api/conversations/*/statements` | `POST` | 10 req / 5 min per IP | Block (`429`) | Backstops DO `5/5m` submission limiter |
| `/mcp` | `POST` | 60 req / 1 min per IP | Block (`429`) | Pair with WAF rule blocking `http.request.body.size > 262144` |

The Worker additionally enforces per-IP limits in code, each returning `429` with a
`Retry-After` header: translation reads 120 per minute, CSV exports 12 per minute,
`/results` requests carrying a pid 60 per minute, and Turnstile verification attempts
30 per minute on `/admit`. `POST /mcp` is limited to 120 JSON-RPC messages per minute
per client IP in the Worker (valid global admins exempt; see [mcp.md](mcp.md)). IPv6
clients are counted per /64 prefix, so rotating addresses within one allocation does
not mint a fresh limiter bucket.

Also verify under **SSL/TLS → Edge Certificates**:
- **Always Use HTTPS**: Enabled
- **Minimum TLS Version**: TLS 1.2
- **HSTS**: Enabled (`max-age=31536000; includeSubDomains`)

### 1.4 AI Gateway Spending Cap, Auto Top-Up & Zero Data Retention (M-02, M-11, M-64)

Production (`env.production`) routes AI moderation, translation, and synthesis through Cloudflare AI Gateway (`AI_GATEWAY_ID="default"`) with Unified Billing models (`meta/muse-ember-1.1`, `google/gemini-4-hydrogen`) alongside native Workers AI fallbacks:

1. **Spending cap & billing alerts:** In **Cloudflare Dashboard → AI → AI Gateway → Billing / Limits**, set a hard monthly Unified Billing spend ceiling and configure email/webhook alerts at 50% and 80%. Disable unattended auto top-up unless a live event explicitly requires continuous headroom.
2. **Zero Data Retention (ZDR) & payload logging (M-64):** When a conversation enables AI moderation (`aiModeration: "assist"` or `"auto"`), unpublished candidate statement text (plus conversation title, description, and up to 60 approved context statements; no participant IDs, IPs, or HTTP headers) is sent to configured external AI providers before approval.
   - Disable persistent prompt/response payload logging on the `default` AI Gateway (or set retention to minimum / ZDR-compliant providers) so rejected or PII-containing candidate statements are not stored at rest in gateway logs.

### 1.5 Workers Logs & Tail/Logpush Privacy Hygiene (M-20)

- `wrangler.jsonc` sets `"observability": { "enabled": true, "logs": { "head_sampling_rate": 0.1, "invocation_logs": false } }` so Cloudflare Workers Logs does **not** retain request headers (`cf-connecting-ip`) or URLs for 7 days.
- Confirm no unredacted **Tail Workers** (`TailRequest.getUnredacted()`) or **Logpush** jobs are attached to `polis-serverless-production` that store `cf-connecting-ip` alongside `/api/conversations/<id>/*` paths.

---

## 2. Secret Management & Dual-Slot `MCP_ADMIN_TOKEN` Rotation (M-38, M-39)

### 2.1 Zero-Downtime `MCP_ADMIN_TOKEN` Rotation

Global MCP administration supports dual-slot validation (`MCP_ADMIN_TOKEN` and `MCP_ADMIN_TOKEN_NEXT`, compared via SHA-256 + `crypto.subtle.timingSafeEqual`):

```bash
# 1. Generate a fresh 256-bit secret and install it in the secondary slot
NEW_TOKEN="$(openssl rand -hex 32)"
printf '%s' "$NEW_TOKEN" | npx wrangler secret put MCP_ADMIN_TOKEN_NEXT --env production

# 2. Update every authorized admin MCP client to use NEW_TOKEN and verify access.
#    (Keep read-only MCP clients unauthenticated; never attach global admin tokens to read-only agents.)

# 3. Promote NEW_TOKEN to the primary slot
printf '%s' "$NEW_TOKEN" | npx wrangler secret put MCP_ADMIN_TOKEN --env production

# 4. Revoke the previous token by deleting the secondary slot
npx wrangler secret delete MCP_ADMIN_TOKEN_NEXT --env production
unset NEW_TOKEN
```

### 2.2 Per-Conversation `adminToken` Hygiene (M-38)

- Never paste per-conversation `adminToken` values into shared chat, PRs, commit messages, or unencrypted disk logs.
- When using MCP tools that accept `adminToken`, remember that tool arguments are recorded in your LLM client's conversation transcript. Rotate the conversation's admin token immediately if a transcript is shared or exported, and prefer dedicated admin sessions over general browsing agents (see [docs/mcp.md](mcp.md)).

---

## 3. Cloudflare IAM, Audit Log Alerts & Incident Rollback (M-18)

### 3.1 Least-Privilege IAM & Scoped Deploy Tokens

Any user or token with `Workers Scripts: Edit` on the production Cloudflare account can deploy code that reads all Durable Object SQLite storage and Worker secrets.

1. **Minimize account membership:** Audit **Manage Account → Members** quarterly; remove unused accounts and avoid granting standing `Administrator` or `Workers Edit` roles where read-only access suffices.
2. **Account separation:** Where feasible, separate staging/testing Workers into a dedicated Cloudflare account distinct from `polis.tw` production.
3. **Scoped API tokens for CI/deploy:** Prefer a dedicated, short-lived or environment-gated Cloudflare API token scoped strictly to:
   - `Account → Workers Scripts: Edit`
   - `Account → Queues: Edit`
   - `Zone (polis.tw) → Workers Routes: Edit`
   - `Account → Account Settings: Read`
   Do **not** reuse Global API Keys or account-wide super-admin tokens.

### 3.2 Cloudflare Audit Log Alerts

In **Manage Account → Notifications → Add → Audit Log / Security**, configure alerts to the owner's email/incident channel for:
- Worker script uploads, version deployments, and route edits (`polis-serverless-production`)
- Worker secret creation, update, or deletion
- Durable Object namespace or Queue modifications
- Cloudflare API token creation/modification and account member role changes
- DNS or WAF rule changes on `polis.tw`

### 3.3 Emergency Rollback & Takedown Playbook

For the [versioned recount](recount-release.md), use a known-good build
that preserves the shard protocol. A code rollback does not restore SQLite.
Drain writes first; an unversioned receiver cannot fence off a late summary.

**If a bad or unauthorized deployment reaches production:**
```bash
# 1. Inspect recent deployed versions
npx wrangler versions list --env production

# 2. Select the verified protocol-compatible version explicitly
npx wrangler rollback "$KNOWN_GOOD_VERSION_ID" --env production

# 3. Rotate MCP_ADMIN_TOKEN, ADMISSION_SECRET, TURNSTILE_SECRET_KEY, and revoke suspect API tokens
```

**If an abusive or violating conversation must be taken down immediately (M-35):**
- Use an authenticated global-admin MCP session to call `takedown_conversation` (closes voting, sets `openData: false`, and delists the conversation from `/explore` and public MCP listings), or close and delist via `update_conversation_settings` + `set_conversation_listing`. A conversation taken down by the global admin stays frozen for its own admin token until the global admin re-opens it: the conversation admin cannot change settings, add seed statements, moderate, refresh synthesis or translations, or rotate the admin token while the takedown is in effect.

---

## 4. GitHub Repository Governance (M-17, M-18)

Configure a GitHub **Repository Ruleset** on `main`:
- **Require pull request before merging** with **CODEOWNERS review** (`.github/CODEOWNERS` assigns `@audreyt`).
- **Require status checks to pass**: `CI / check` (`.github/workflows/ci.yml`, which runs `npm ci`, `npm run check`, `node scripts/validate-i18n.mjs`, and `npx wrangler types --check`).
- **Require signed commits** (GPG or SSH commit signing).
- **Block force pushes and direct pushes to `main`**, including automation — `.github/workflows/archive-demo-data.yml` opens Pull Requests on `chore/demo-snapshot-*` branches instead of pushing directly to `main`.
- **Keep all workflow `uses:` pinned to verified 40-char commit SHAs** with `permissions: {}` at top level, `persist-credentials: false`, and explicit `timeout-minutes`.
