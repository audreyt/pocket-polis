# Pocket Polis 10k-Scale & 30-Locale Hardening Report

**Date:** December 9, 2026  
**Target Event:** *"Let Humanity Set the Pace of AI"* Global Webinar (`polis.tw`, December 10, 2026, 15:00–16:00 UTC)  
**Integrated Branch:** `harden/10k-scale-i18n`  
**Staging Deployment Verified:** `https://polis-serverless.audreyt.workers.dev` (Workers Paid Plan)

---

## 1. Executive Summary

Pocket Polis (`polis.tw`) was hardened across math, Durable Object storage, edge caching, frontend UX/RTL rendering, and 30-locale deliberation content to sustain **5,000–10,000+ concurrent global participants** with zero server errors.

Key verified outcomes on live Cloudflare Workers staging (`https://polis-serverless.audreyt.workers.dev`) and local verification:

- **10,000-user live staging burst (`scripts/stress-test-10k.mjs`, 184,606 total requests in 51.2s):**
  - **Phase 1 (T=0 thundering herd, 10,000 users × 3 GETs, concurrency 600, 12 random locales):** `30,000 / 30,000` `200 OK` in **3.7s** (**8,181 RPS**, p50 `55–59 ms`, `CF-Cache-Status: HIT` `94%–100%`).
  - **Phase 2 (10,000 users × 15 votes = 150,000 `skipNext: true` votes, concurrency 400):** `149,738 / 150,000` `200 OK` (**99.83%**, **4,439 votes/sec**, p50 `78 ms`, p95 `126 ms`, p99 `172 ms`), **0 HTTP 5xx**, clean `409 duplicate_statement` and `429 rate_limited` abuse isolation, and `200 OK` canary voter pass-through. (The `262` `status=0` `UND_ERR_INFO` events were Node `undici` HTTP/1.1 keep-alive connection-recycle races at 400 concurrency; browser clients recover automatically via `api()` jittered retry + `localStorage` vote queue.)
  - **Phase 3 (`/results` + `/synthesis` burst, 1,000 requests, concurrency 400):** `1,000 / 1,000` `200 OK` (**1,563 RPS**), `k=3`, `pointsTotal=9,978`, `points.length=1,500` (`pointsDownsampled=true`), max `/results` JSON **61,116 bytes** (`< 100 KB`), **0 `SQLITE_TOOBIG`**, and `3/3` `/results?pid=` probes `200 OK` (p50 `75 ms`). Post-storm convergence stabilized at `9,978 / 9,984` clustered participants (`61,138 bytes`).
  - **Phase 4 (Admin ops under 482 RPS background load):** `GET /admin` (`10,001` participants, `149,739` votes, `16` shards), `POST /admin/statements/bulk` (`200 OK`, `updated: 5`), `POST /admin/synthesis/refresh` (`200 OK`), and streaming `votes.csv` (**5,393,693 bytes**, `149,743` rows, `6.8 s`) + `comments.csv` (`4,224` bytes, `25` rows, no UTF-8 BOM).
- **Math engine (`test/math-scale-10k.test.ts`):** `10,000` participants × `30` statements (`300,000` votes) completes in **42.8 ms** (`64.82 KB` JSON); `50,000` participants × `20` statements (`1,000,000` votes) completes in **152.7 ms** (`61.09 KB` JSON).
- **Linguistic quality (`xai/grok-4.7` independent judge):** **30/30 locales PASS** for both UI (`public/locales/*.json` + `i18n.js`) and Hélène Landemore's canonical 14 webinar seed pack (`data/webinar-humanity-pace/seed-pack.json` v3.0.0: **30/30 PASS**, min `9.0`, median `9.6`, avg **`9.58`**, max `10.0`, **0 critical/major defects**).
- **Resilient multi-provider Option B AI moderation & translation (`src/ai-moderation-translate.ts`):**
  - **System One glass-box moderation (`aiModeration: "auto"`):** Parallel typed decision classifier (**`google/gemini-decision-1` → `@cf/cloudflare/clef` → `openai/decisions` → `@cf/cloudflare/clef-flash`**) + span extractor (**`@cf/cloudflare/clairic` → `@cf/cloudflare/clairic-flash`**), 8s per-tier timeout, failing closed to human moderation queue (`pending`) whenever uncertain or unavailable.
  - **4-tier 30-language auto-translation (Workers Queue):** **`meta/muse-ember-1.1` Max → `google/gemini-4-hydrogen` → `@cf/thinkingmachines/inkling-2-small` → `@cf/google/gemma-4-26b-a4b-it`** (protected by `NeuronCoordinator` on Workers AI tiers; pre-translated manual seeds preserved).
- **Browser QA (Headless Chromium):** **0 console errors, 0 page errors, 0 CSP violations, 0 horizontal overflows** across `en`, `zh-TW`, `ja`, `hi`, `es` (LTR) and `ar`, `he`, `ur` (RTL) in light & dark themes on desktop (`1280×800`) and mobile (`390×844`).

---

## 2. Architecture Hardening Summary

| Layer | Bottleneck Before | Hardening Applied | Verification |
|---|---|---|---|
| **Write Path (`VoteShard` DO)** | Single `Conversation` DO serialized all `/next` and `/votes` writes | `VoteShard` (`src/vote-shard.ts`, migration `v3`) hashes `fnv1a(pid) % 16` shards; idempotent `alarm()` every 3s pushes full shard statement summaries to `Conversation`; `POST /votes` with `skipNext: true` + 5s isolate metadata cache makes **0 coordinator DO RPCs** and **1 shard RPC** | `149,738 / 150,000` votes @ **4,439 votes/s** (`p50=78 ms`), 0 5xx |
| **Read Path (`/c/:id`, `/statements-public`, `/results`)** | Uncached `/next?pid=` and `?pid=`-fragmented `/results` | `participate.js` loads edge-cached conversation + `statements-public?lang=<loc>` and picks next statement locally via Polis `1/(1+voteCount)` weighting; `report.js` fetches un-parameterized edge-cached `/results` (`s-maxage=15, stale-while-revalidate=60`) and projects `"You"` locally using `pcaModel` | Phase 1 herd **8,181 RPS** (`94–100%` edge cache HIT); Phase 3 **1,563 RPS** |
| **Math & Storage (`SQLITE_TOOBIG` fix)** | Dense PCA matrices + storing `pidPoints` in DO `meta` risked >1–2 MB SQLite row limits | Compact TypedArray CSR `VoteMatrix`, zero-alloc sparse CSR `powerPCA`, `spatialBin` + incremental k-means++ in `chooseGroups()`, `includePidPoints: false` in `Conversation.recompute()`, adaptive `10–30s` `alarm()` SWR, and Andrew-chain hull-preserving stratified downsampling (`MAX_DISPLAY_POINTS = 1500`) | 10k math **42.8 ms**, 50k math **152.7 ms**, `/results` JSON **61.1 KB** (`0 SQLITE_TOOBIG`) |
| **10k UI Rendering & Resilience** | SVG DOM lag at >400 dots, directional CSS breaking RTL, `Math.max(...xs)` spread risk | High-DPI `<canvas>` participant layer under transparent SVG hull/label/You overlay (`>400` points); explicit min/max loops; CSS logical properties + `[dir="rtl"]` + 30-script typography; `api()` jittered retry + `localStorage` vote queue + non-blocking sync badge | 450-point seeded `<canvas>`+SVG map + 0 layout/CSP errors across 8 LTR/RTL locales |
| **Abuse & Moderation Controls** | No per-IP/per-pid submission rate limit or bulk moderation | Migration `v4` (`statement_translations`, `shard_totals`, `rate_limits`); separate `500` approved / `500` pending caps; salted daily hashed-IP (`5/5m`) + pid (`3/5m`, `10` total) `429 rate_limited`; normalized `409 duplicate_statement`; bulk moderation (`j/k/a/r` shortcuts), SVG QR export, 1-click Live Vote-Only Mode, and streaming `ReadableStream` `votes.csv` | `409` duplicate + `429×8` flood verified under load; `5.14 MB` `votes.csv` streamed cleanly |
| **30-Locale i18n & Webinar Pack** | Only `zh-TW`/`en` | 26 LTR + 4 RTL locales (`ar`, `fa`, `he`, `ur`), native-autonym switcher, `Show original / Show translation` pill, Hélène's 14-seed `seed-pack.json` v3.0.0 + `launch-webinar.mjs`, 4-tier translation (`meta/muse-ember-1.1` Max → `google/gemini-4-hydrogen` → `@cf/thinkingmachines/inkling-2-small` → `@cf/google/gemma-4-26b-a4b-it`) + System One moderation failover (`google/gemini-decision-1` → `@cf/cloudflare/clef` → `openai/decisions` → `@cf/cloudflare/clef-flash` paired with `@cf/cloudflare/clairic` → `@cf/cloudflare/clairic-flash`) | `validate-i18n.mjs`, Grok-4.7 **30/30 PASS** (min `9.0`, avg `9.58`), live staging & prod smoke verified |

---

## 3. Observed Benchmark Tables

### 3.1 Static, Unit & Math Microbenchmarks (`harden/10k-scale-i18n`)

| Check / Benchmark | Scope | Result |
|---|---|---|
| `npm run check` (`typecheck` + `vitest run` + `deploy:dry`) | 14 test files, 194 tests, 50 public assets | **PASS** (14/14 files, 194/194 tests) |
| `node scripts/validate-i18n.mjs` | 30 canonical locales × 187 keys | **PASS** (0 errors) |
| `node data/webinar-humanity-pace/launch-webinar.mjs` | Dry-run validation of 14-seed 30-locale `seed-pack.json` v3.0.0 (`aiModeration: "auto"`) | **PASS** (14/14 seeds, 30/30 locales) |
| `npm run demo:verify:live` | Existing `polis.tw` demos (`o56v53wbwv`, `hc4jr84mya`) | **PASS** (both 200 OK on `https://polis.tw`) |
| `test/math-scale-10k.test.ts` (10k × 30 = 300k votes) | CSR PCA + spatial-binned k-means + hull downsample | **42.8 ms**, JSON **64.82 KB** (`66,379 B`), `k=3`, `1500/10000` pts |
| `test/math-scale-10k.test.ts` (50k × 20 = 1M votes) | CSR PCA + spatial-binned k-means + hull downsample | **152.7 ms**, JSON **61.09 KB**, `k=3` |

### 3.2 End-to-End Load Tests (`scripts/stress-test-10k.mjs`)

| Metric | Local 500 (`wrangler dev`) | Local 2,000 (`wrangler dev`) | Staging 5,000 (`workers.dev`) | Staging 10,000 (`workers.dev`) |
|---|---:|---:|---:|---:|
| **Virtual Users × Votes** | 500 × 18 (9,000) | 2,000 × 18 (36,000) | 5,000 × 18 (90,000) | 10,000 × 15 (150,000) |
| **Concurrency (Herd / Storm)** | 100 / 100 | 120 / 200 | 500 / 300 | 600 / 400 |
| **Total Requests / Wall Time** | 11,152 / 13.5 s | 43,163 / 41.8 s | 109,212 / 47.9 s | 184,606 / 51.2 s |
| **HTTP 5xx / `SQLITE_TOOBIG`** | **0 / 0** | **0 / 0** | **0 / 0** | **0 / 0** |
| **P1 Herd Throughput** | 1,456 RPS (1.0 s) | 1,489 RPS (4.0 s) | 5,137 RPS (2.9 s) | **8,181 RPS** (3.7 s) |
| **P1 Latency p50 (`/c`, `info`, `pub`)** | 68 / 62 / 61 ms | 81 / 78 / 77 ms | 49 / 45 / 46 ms | **59 / 58 / 59 ms** |
| **P2 Vote Success Rate** | 100.00% (9,000) | 100.00% (36,000) | 99.83% (89,851) | **99.83%** (149,738) |
| **P2 Vote Throughput** | 1,076 votes/s | 1,085 votes/s | 2,945 votes/s | **4,439 votes/s** |
| **P2 Vote Latency (p50 / p95 / p99)** | 91 / 112 / 126 ms | 178 / 223 / 300 ms | 106 / 131 / 255 ms | **78 / 126 / 172 ms** |
| **P2 Abuse Probes (`dup` / `flood` / `canary`)** | 409 / 429×8 / 200 | 409 / 429×8 / 200 | 409 / 429×8 / 200 | 409 / 429×8 / 200 |
| **P3 `/results`+`/synthesis` RPS** | 1,351 RPS (500 reqs) | 1,258 RPS (1,000 reqs) | 954 RPS (1,000 reqs) | **1,563 RPS** (1,000 reqs) |
| **P3 `/results` Size / `k` / Sample** | 11,781 B / `k=3` / 43 | 41,961 B / `k=3` / 925 | 58,527 B / `k=3` / 1,500 | **61,116 B** / `k=3` / 1,500 |
| **Post-Storm Convergence (`pointsTotal`)** | — | — | 4,998 (60,783 B) | **9,978** (61,138 B) |
| **P4 Streaming `votes.csv` Size & Rows** | 314 KB / 9,001 rows | 1.28 MB / 36,001 rows | 3.23 MB / 89,852 rows | **5.39 MB** / 149,743 rows |

*Operational notes:*
1. On macOS local `wrangler dev`, `kern.ipc.somaxconn` is `128`; cold loopback herd bursts above 128 simultaneous TCP SYNs drop connections at the kernel socket layer, so `scripts/stress-test-10k.mjs` caps default loopback `herdConcurrency` at `min(C, 120)` while using `300–1000` for remote edge deployments.
2. On 5k/10k remote runs, `0.15%–0.17%` of `POST /votes` requests hit Node `undici` HTTP/1.1 keep-alive connection-recycle `UND_ERR_INFO` errors (0 server 5xx). Real browsers handle transient socket resets automatically via `api()` jittered retry and `participate.js`'s persistent `localStorage` vote queue.
3. When reusing an existing conversation with `--cid`, `scripts/stress-test-10k.mjs` reads the admin token from the `POLIS_ADMIN_TOKEN` environment variable (or `--token-stdin`); prefer that over a `--token` command-line argument, which exposes the token in the process list.

---

## 4. Grok-4.7 Linguistic & Deliberation Audit Scorecard (30/30 PASS)

Independent `xai/grok-4.7` audit across all 30 canonical locales (`0` critical/major issues):
- **UI Pack (`public/locales/*.json` + `i18n.js`):** **30/30 PASS** — min `9.0`, max `9.8`, avg `9.48` (archived baseline audit across 178 core keys before v3.0.0 moderation UI additions verified by `validate-i18n.mjs` across 187 keys).
- **Primary Webinar Seed Pack (`data/webinar-humanity-pace/seed-pack.json` v3.0.0, Hélène Landemore's 14 canonical statements × 30 locales):** **30/30 PASS** — **min `9.0` (`uk`), median `9.6`, avg `9.58`, max `10.0` (`en`, `fr`, `pt-BR`)**, with **0 critical defects and 0 major defects**. (Archived 10-seed Audrey pack `seed-pack-audrey-10.json` also passed at avg `9.53`; 18-statement balanced backup `seed-pack-18-balanced.json` also passed at `9.4`.)

| Locale | UI (178 baseline) | Primary 14-Seed v3.0.0 | Locale | UI (178 baseline) | Primary 14-Seed v3.0.0 | Locale | UI (178 baseline) | Primary 14-Seed v3.0.0 |
|---|---:|---:|---|---:|---:|---|---:|---:|
| `en` | 9.8 | 10.0 | `hi` | 9.4 | 9.6 | `de` | 9.3 | 9.4 |
| `zh-TW` | 9.2 | 9.8 | `bn` | 9.0 | 9.3 | `it` | 9.5 | 9.8 |
| `zh-CN` | 9.7 | 9.8 | `ta` | 9.7 | 9.7 | `nl` | 9.1 | 9.7 |
| `ja` | 9.6 | 9.3 | `ur` | 9.4 | 9.4 | `pl` | 9.8 | 9.1 |
| `ko` | 9.2 | 9.5 | `ar` | 9.7 | 9.5 | `uk` | 9.8 | 9.0 |
| `vi` | 9.3 | 9.8 | `fa` | 9.7 | 9.4 | `ru` | 9.4 | 9.7 |
| `th` | 9.6 | 9.5 | `he` | 9.5 | 9.8 | `tr` | 9.4 | 9.6 |
| `id` | 9.6 | 9.8 | `es` | 9.7 | 9.6 | `sv` | 9.4 | 9.7 |
| `ms` | 9.3 | 9.3 | `pt-BR` | 9.4 | 10.0 | `sw` | 9.7 | 9.6 |
| `tl` | 9.3 | 9.5 | `fr` | 9.5 | 10.0 | `am` | 9.5 | 9.7 |

---

## 5. Browser QA Summary (Headless Chromium)

Verified on local `wrangler dev` seeded via `launch-webinar.mjs` + **450 simulated voters** (`k=3`, `150/150/150`) + **2 pending statements**:
- **Locales & Viewports:** `en`, `zh-TW`, `ja`, `hi`, `es` (LTR) and `ar`, `he`, `ur` (RTL) across `light` & `dark` color schemes, Desktop (`1280×800`) and Mobile (`390×844`).
- **Checks Passed (0 errors):**
  - `0` unexpected console errors, `0` uncaught `pageerror` exceptions, `0` HTTP `5xx`, `0` CSP (`securitypolicyviolation`) events, `0` horizontal overflows (`scrollWidth <= innerWidth + 2`).
  - `dir="rtl"` / `dir="ltr"` and canonical `lang` set correctly; 30-language native-autonym `<select>` mounted cleanly.
  - Participate page: `Show original / Show translation` toggle verified; instant optimistic card advance + sync indicator; duplicate statement submission returned localized `409` feedback.
  - Report page: `>400` participant `<canvas>` + SVG hull/label overlay rendered cleanly; `?present=1` and Present mode toggle (`body.present-mode`) verified.
  - Admin & Live Vote-Only flow: SVG QR code rendered (`>50px`), 7 live stat cards populated (`16` shards), bulk moderation approved/rejected pending queue, and **1-click Live Vote-Only Mode** switched `/c/:id` cleanly to `p.submissionsPaused` while keeping voting active.
- **Staging 30-locale smoke verification:** `launch-webinar.mjs --execute --base https://polis-serverless.audreyt.workers.dev` verified `200 OK` and 10 localized statements across `ar`, `zh-TW`, `ja`, `hi`, `am`, `en` (`availableLanguages.length === 30`), then closed cleanly.

---

## 6. Cloudflare Workers Paid Plan Cost Estimate (10k Concurrent Webinar)

Under the **Workers Paid Plan ($5/month base)**, monthly included allowances cover **1M Durable Object requests**, **25B DO SQLite rows read**, **50M DO SQLite rows written**, and **5 GB SQLite storage** (overages: `$0.15/M` DO requests, `$0.001/M` rows read, `$1.00/M` rows written, `$0.20/GB-month` storage).

For a single **10,000-participant × 20-vote** webinar (`200,000` votes):
- **Edge-cached reads (`/c/:id`, `/api/conversations/:id?lang=`, `/statements-public?lang=`, `/results`, `/synthesis`):** ~`60,000+` client requests absorb `>95%` at the Cloudflare Workers Cache API (`0` DO invocations on cache HITs).
- **Vote writes (`POST /votes` with `skipNext: true`):** `200,000` requests hit **1 `VoteShard` RPC each** (`200k` DO requests, ~`400k–600k` SQLite rows written including index + `participants` upsert, `0` coordinator DO RPCs on hot path).
- **Shard sync & math recompute:** `16` shards × ~`10` 3s alarm flushes (`~160` DO RPCs) + ~`10` coordinator math recomputes (`~2M` SQLite rows read total).
- **AI Synthesis & Translation:** Top-level Free-tier defaults keep `9,000` neurons/day and `24h` cooldown via `NeuronCoordinator` (`10,000` free neurons/day included on Workers AI), while `env.production.vars` (`polis.tw`) raises headroom for live events (`DAILY_NEURON_CEILING=250000`, `SYNTHESIS_COOLDOWN_MS=1800000` = 30 min), plus edge-cached (`s-maxage=86400`) on-demand `/translate`.

**Estimated incremental overage cost for the entire 10k event:** **`$0.00`** in Durable Object / SQLite overages (well within the **$5/month Paid Plan** included allowances, plus `< $1` marginal Workers AI cost if multiple live synthesis refreshes or on-demand translations exceed the 10k free daily neurons; even 10× DO volume at 100k participants would cost `< $3`).

---

## 7. Thursday December 10 Live Webinar Runbook (15:00–16:00 UTC)

### 7.1 Pre-Flight Checklist (T−24h to T−2h)

1. **Confirm production deployment, types & quotas:**
   ```bash
   npm run check && node scripts/validate-i18n.mjs && npx wrangler types --check
   npm run deploy:production
   npm run demo:verify:live
   ```
   Also complete the Cloudflare Dashboard controls (Turnstile keys, WAF rate limits, AI Gateway spending cap & ZDR, Audit Log alerts, and dual-slot `MCP_ADMIN_TOKEN` rotation) documented in [docs/security-ops.md](security-ops.md).
2. **Dry-run and launch the official 30-locale webinar conversation:**
   ```bash
   node data/webinar-humanity-pace/launch-webinar.mjs
   node data/webinar-humanity-pace/launch-webinar.mjs --execute --base https://polis.tw --allow-prod
   ```
   - Save the one-time `/a/<cid>#token=<adminToken>` printed **only to `stderr`** into your password manager / host clipboard. **Never commit or paste the admin token into shared chat/logs.**
   - Record the public URLs: `https://polis.tw/c/<cid>` (participate) and `https://polis.tw/r/<cid>` (report).
3. **Prepare slide QR code & verify translations:**
   - Open `/a/<cid>#token=<adminToken>` in Chrome/Safari and click **Download QR (SVG)** to embed crisp vector QR codes on opening/closing slides.
   - Smoke-check `https://polis.tw/c/<cid>?lang=en`, `?lang=zh-TW`, `?lang=ar`, `?lang=es`, `?lang=ja` on mobile.
4. **Early submissions & pre-moderation (optional pre-event window):**
   - Because `autoApprove` is `false`, early registrants can submit ideas ahead of time without appearing unmoderated.
   - Review pending queue at T−15m using `j` / `k` (navigate), `a` (approve), `r` (reject), or checkboxes + **Approve selected** / **Reject selected**.

### 7.2 Live Session Playbook (15:00–16:00 UTC)

1. **T=0 (15:00 UTC) — Flip Live Vote-Only Mode:**
   - In `/a/<cid>`, click **"Switch to Live Vote-Only Mode"** (sets `allowSubmissions: false`, `autoApprove: false`, invalidates public caches across all 30 locales).
   - Effect: `/c/<cid>` hides the new-statement box and displays the localized *"New statement submissions are paused during the live session"* notice while all 10k attendees keep voting smoothly.
2. **Stage Projection (Breakout / Q&A):**
   - Open **`https://polis.tw/r/<cid>?present=1`** on the presentation screen (enables large-type Present mode, hides clutter, auto-refreshes cached `/results` every 30s).
   - If new synthesis is needed after major vote waves, click **Regenerate AI Synthesis** in `/a/<cid>` (or keep deterministic statistical fallback if AI quota is busy).
3. **Live Moderation (if submissions are temporarily reopened):**
   - Enable **Auto-refresh (10s)** in `/a/<cid>` (automatically pauses while you type in search or check boxes).
   - Watch for the **"Possible duplicate"** badge on pending statements and reject duplicates or off-topic submissions via bulk select.

### 7.3 Panic Toggles & Incident Mitigation

| Symptom | Action in `/a/<cid>` | Effect |
|---|---|---|
| Submission spam / off-topic flood | Click **Switch to Live Vote-Only Mode** (or uncheck `Participants can add statements`) | Immediately pauses new submissions (`p.submissionsPaused`) without interrupting voting; rate-limiter (`3/5m` per pid, `5/5m` per IP) already blocks floods (`429`) |
| Bad statement accidentally approved | Find statement in **All statements** (use search filter) and click **Unpublish** | Immediately removes it from `/statements-public` and invalidates stale synthesis/public caches |
| AI Synthesis delayed or rate-limited | No action needed (or wait 30s) | `/results` remains 100% available (`k`-means + consensus + tensions), and `/synthesis` falls back safely to deterministic statistical summary |
| End of session / freeze voting | Uncheck **Voting open** (`status: "closed"`) — *Note: keep **open** post-webinar if async follow-up voting is desired!* | Freezes votes while keeping `/r/<cid>` opinion map and open-data CSV downloads live |

### 7.4 Post-Webinar Export Commands

Because `openData: true` is enabled by default for the webinar, anyone can download anonymized exports (or hosts can authenticate with `Bearer <adminToken>`):

```bash
CID="<conversation-id>"
curl -fL "https://polis.tw/api/conversations/${CID}/export/comments.csv" -o "polis-${CID}-comments.csv"
curl -fL "https://polis.tw/api/conversations/${CID}/export/statements.csv" -o "polis-${CID}-statements.csv"
curl -fL "https://polis.tw/api/conversations/${CID}/export/votes.csv" -o "polis-${CID}-votes.csv"
curl -fL "https://polis.tw/api/conversations/${CID}/results" -o "polis-${CID}-results.json"
```

Verify exported CSV integrity locally before archiving:
```bash
head -n 5 "polis-${CID}-comments.csv" "polis-${CID}-votes.csv"
wc -l "polis-${CID}-comments.csv" "polis-${CID}-votes.csv"
```
