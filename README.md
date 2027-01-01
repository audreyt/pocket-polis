# Pocket Polis

**A pocket tool for public deliberation. People vote on each other's statements, and a live report shows where they agree and where they differ. Its decisions are proved, for every input.**

Pocket Polis is a lightweight [Polis](https://compdemocracy.org/polis/), designed and built by AI agents. One Cloudflare Worker runs the whole round, and there is no server to maintain.

[![CI](https://github.com/audreyt/pocket-polis/actions/workflows/ci.yml/badge.svg)](https://github.com/audreyt/pocket-polis/actions/workflows/ci.yml)
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/audreyt/pocket-polis)

Live site: **<https://polis.tw/en>** · Demo: [a simulated defense-budget referendum](https://polis.tw/r/hc4jr84mya?lang=en) with 113 fictional legislators ([how it was made](docs/demo-legislature-sim.md))

正體中文說明：[README.zh-TW.md](README.zh-TW.md) ·（Pocket Polis 的中文名稱是「口袋審議」——讓你可以隨時發起審議的口袋工具）

## Rules that anyone can read

People who take part should be able to check how their votes count. Pocket Polis has 15 small decision programs with 585 rules proved in Bend. For example:

| Rule | About |
|---|---|
| [Nobody gains weight by voting early or late.](core/ballot/LAWS.bend) | counting |
| [After voting stops and every shard delivers its latest summary, draining older messages cannot change the recount.](core/recount/LAWS.bend) | retries |
| [Knowing somebody else's participant identifier grants no vote.](core/door/LAWS.bend) | who may vote |
| [No finite vote count removes the last chance to be heard.](core/door/LAWS.bend) | which statement comes next |
| [A group smaller than k publishes no counts at all, for any statement.](core/privacy/LAWS.bend) (k is 3) | privacy |
| [If luck does as well as the real votes even once, no groups appear.](core/chance/LAWS.bend) (99 random deals of the same votes) | when to show groups |
| [Even a perfect screen gives an assistant no authority to publish.](core/screen/LAWS.bend) | what the AI may decide |
| [The fallback cannot add a statement outside the conversation.](core/evidence/LAWS.bend) | what the report may cite |

The Worker runs JavaScript generated from [Bend](https://github.com/bendlang/bend). CI checks that [b2r](https://github.com/audreyt/bend2rattle) translates the rules faithfully. See [the verification record](core/README.md) for independent Rattle checks and the [upgrade guide](docs/recount-release.md) for the storage and delivery assumptions behind the recount.

**Check it yourself:**

```bash
npm ci
npm run core:check          # prove all 585 rules again with Bend 2.0.41
npm run core:faults         # break the programs in 31 ways: a named rule catches each
npm run validate:opendata   # compare four public Polis conversations with the official groups
```

CI runs all three on every push.

**What is not proved yet:** storage, networking, cryptography, the accuracy of floating point, the AI model itself and the page in the browser. The proved parts also take two to three times as long as the same work in plain TypeScript. [Proving the whole service](docs/whole-service.md) sets out the rest of the way and how to tell when it is done. [core/README.md](core/README.md) lists the programs and what their rules leave out.

## What it does

- **Start a conversation**: set a topic and seed statements, get three links (participate / live report / host controls)
- **Participate**: anonymous voting (agree / disagree / pass), submit new statements, low-vote statements get shown first
- **Moderate**: approve or reject statements, open/close the conversation
- **Math, live**: mean imputation → PCA (power iteration, sparsity-aware projection) → k-means (silhouette picks 2–5 groups, with k-smoothing so groups stay stable between refreshes; none appear if luck could explain them) → representative statements per group (repness + proportion tests) → group-aware consensus — computed inside the Worker
- **Report & AI Sensemaking**: live opinion map with group outlines, "you are here", thematic issue directory, cross-group common ground & deliberation tension insights with citations, a Community Notes-style bridging rank (statements still agreed with after the opinion axis is factored out) (via native Workers AI `@cf/google/gemma-4-26b-a4b-it`), per-group representative statements, consensus list, anonymized CSV export (including a pol.is-compatible `comments.csv` that drops straight into [Sensemaker](https://make.vtaiwan.tw/))
- **Multilingual**: full UI in 31 languages, including Serbian (`?lang=`, auto-detected)

## Architecture

```text
Browser (vanilla ES modules — no framework, no build step)
   │
Cloudflare Worker (routing, validation, security headers, Workers Cache, static assets)
   │
Durable Object "Conversation" (one per conversation)
   ├─ built-in SQLite: statements / votes / participants / synthesis cache
   ├─ math pipeline (src/math/*): recomputed on change, cached
   ├─ proved decisions (core/*): written in Bend, emitted as JavaScript
   └─ AI queue consumer: Workers AI (@cf/google/gemma-4-26b-a4b-it) via Cloudflare Queues
```

Self-hosted single-conversation deployments run entirely within Cloudflare Workers Free allocations: 100k requests/day, 10k Workers AI neurons/day, 10k Queues operations/day, and 5 GB storage. Zero runtime dependencies and no paid services required. Deliberation synthesis is budgeted for 1 complete AI generation per active conversation per rolling 24h window (with unchanged data cached indefinitely; non-retryable model/quota failures persist a deterministic fallback report for the current revision and allow a new AI attempt once data changes after the rolling 24h attempt window). Public responses are cached at the edge via an explicit Workers Cache API allowlist.

What "serverless" means here, and the alternatives considered: [docs/is-this-serverless.md](docs/is-this-serverless.md) (zh).

**Free-tier neuron contract (hard ceiling):** In the default self-hosted environment, `@cf/google/gemma-4-26b-a4b-it` is billed `neurons = input_tokens × 9091 / 1e6 + output_tokens × 27273 / 1e6` ([Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)). Input tokens are a conservative **upper bound** `utf8_bytes(system)+utf8_bytes(user)+256` chat-template overhead — not JS `string.length`, and not an exact tokenizer count. Output uses each call's enforced `max_tokens` (discovery 2048, categorize batch 1536, synthesis 4096). Before every `ai.run` the worker obtains **both** a local per-generation ledger reservation **and** an atomic reservation on a deployment-wide UTC-day coordinator Durable Object, capped at **9,000** neurons for this Pocket Polis app (1,000 headroom below the 10,000 free neurons/day). Other Workers in the same Cloudflare account are outside this coordinator. A persisted per-conversation rolling-24h claim is written in the conversation Durable Object before the first model call, so Queue retries and settings edits cannot double-spend. Single-conversation self-hosted deployments stay within one conversation's 9,000/24h plus the app-wide UTC-day cap. A synthesis-phase hold is taken first so optional categorize retries cannot starve the final phase. Prompts are UTF-8 byte-capped (discovery 240,000, categorize batch 32,000, synthesis 48,000); every statement ID is kept. Consensus and tension evidence are ranked then capped at 24 each. If a generation cannot enter or complete inside the ledger, the worker returns a cacheable deterministic statistical summary (`generationMode: "deterministic"`, `model: "deterministic"`) and never labels it Gemma. **Queues are durability and latency isolation, not neuron savings.** One `<64KB` message with `max_retries: 1` is at most **4 Queue operations** (1 write + 2 reads + 1 delete; success path 3), metered separately from neurons.

**Production (`env.production` / `polis.tw`) vs default environment:** The `env.production` block in `wrangler.jsonc` is configured for the paid live site (`polis.tw`): it disables `workers_dev` and `preview_urls`, sets `CANONICAL_HOST=polis.tw`, raises `DAILY_NEURON_CEILING` to `50000000` (with `PER_POLL_DAILY_NEURON_CEILING=40000000`), sets `SYNTHESIS_COOLDOWN_MS` to `1800000` (30 min), and routes translation and sensemaking through Cloudflare AI Gateway (`AI_GATEWAY_ID="default"`) using `meta/muse-ember-1.1` (reasoning effort `"low"` for translation, `"max"` for sensemaking) with native Workers AI open-weight fallbacks `@cf/thinkingmachines/inkling-2-small` and `@cf/google/gemma-4-26b-a4b-it`. Self-hosted free-tier operators should stay on the default environment (`9,000` neurons/day, rolling 24h cooldown) or adjust `env.production.vars` before running `npm run deploy:production`.

**External AI moderation disclosure:** AI moderation (`aiModeration: "assist"` or `"auto"`) is **off by default**. When a conversation host enables AI moderation, unpublished candidate statement text — together with the conversation title, description, and up to 60 approved context statements, and with **no** participant IDs, IP addresses, or HTTP headers — is sent to external AI providers (e.g. `google/gemini-decision-1`, `@cf/cloudflare/clef`, `openai/decisions`, `@cf/cloudflare/clairic`) before approval. Production operators should configure AI Gateway Zero Data Retention (ZDR) and disable prompt-response payload logging (see [docs/security-ops.md](docs/security-ops.md)).
## Quick start

```bash
npm ci
npm run dev        # local dev (wrangler dev)
npm run check      # tsc + vitest + wrangler deploy --dry-run
npm run deploy     # deploy to your Cloudflare account
```

Or click **Deploy to Cloudflare** above. For a custom domain, update `env.production.routes` and `env.production.vars.CANONICAL_HOST` in `wrangler.jsonc` (keeping `workers_dev: false` and `preview_urls: false`, and reviewing `env.production.vars` AI budget/model settings), then run `npm run deploy:production`. Production Cloudflare IAM, Turnstile, WAF, AI Gateway spend caps, and secret-rotation steps are documented in [docs/security-ops.md](docs/security-ops.md).

### Let an AI agent deploy it for you

Paste this to Claude Code / Cursor / any coding agent (you only complete the `wrangler login` browser step yourself):

> Follow https://github.com/audreyt/pocket-polis/blob/main/AGENT.md to deploy Pocket Polis to my Cloudflare account (I will complete the wrangler login step myself), then create my first conversation via the API.

The full agent manual is [AGENT.md](AGENT.md). Claude Code users can install the skill:

```bash
npx --yes github:audreyt/pocket-polis install-skill
```

### Print a report

On a conversation report, choose **Print mode**, select whether the QR code
opens the voting page or the report, then choose **Print or save as PDF**.
Statement numbers match the references in the report.

QR codes default to `https://polis.tw/`, even in local preview. For a
self-hosted deployment, set `REPORT_QR_URL_PREFIX` in the target environment's
`vars` in `wrangler.jsonc`, or set the same binding with
`npx wrangler secret put REPORT_QR_URL_PREFIX` (add `--env production` for
production). Use one method per environment. The URL is printed publicly:
use an absolute, remotely reachable HTTP(S) base URL with no credentials,
query or fragment. A path prefix is supported, e.g.
`https://polis.example.org/survey/` yields
`https://polis.example.org/survey/c/<id>` for voting.

## Algorithm fidelity

The mathematical Polis pipeline (PCA, k-means clustering, consensus detection, and representativeness) is a clean-room reimplementation from the published Polis literature ([compdemocracy.org/algorithms](https://compdemocracy.org/algorithms/), Small et al. 2021); no code from the AGPL upstream is used. The native sensemaking pipeline draws design concepts from [g0v/sensemaker-frontend](https://github.com/g0v/sensemaker-frontend/tree/6303d8), [bestian/sensemaker-backend](https://github.com/bestian/sensemaker-backend/tree/164a71), and [bestian/sensemaking-tools](https://github.com/bestian/sensemaking-tools/tree/b5fb897b13c3f25aaffb8fb0d453b4defde1962a), re-architected for serverless execution. Validated against the official Polis open datasets (CC BY 4.0): on vTaiwan UberX, Brexit and Bowling Green the number of groups is the official one, with an adjusted Rand index of 0.75 to 0.88 and a purity of 0.94 to 0.97. The sparse fourth dataset splits further. [docs/validation-opendata.md](docs/validation-opendata.md) has the figures and the command that reproduces them. Known deviations: [docs/algorithm.md](docs/algorithm.md).

## License and naming

- **Code: MIT** ([LICENSE](LICENSE)). The official polis codebase is AGPL-3.0; this project uses none of it — the algorithms were reimplemented from published papers and documentation, which copyright does not restrict. AGPL obligations attach to code, not to ideas, so MIT here is compatible with the upstream's rules.
- **"Polis"** in the name describes the methodology (as in polislite, LitePolis, PolisOrbis, Polis Japan). Pocket Polis is **not affiliated** with The Computational Democracy Project or pol.is.

## Community

- [Code of Conduct](CODE_OF_CONDUCT.md) — including the demo site's takedown rules
- Issues and PRs welcome: <https://github.com/audreyt/pocket-polis/issues>

## Honest limitations

- **Sybil resistance**: participant identity is a random UUID in browser `localStorage` paired with conversation-scoped admission tokens required for both voting and submitting statements (and optional Cloudflare Turnstile when configured — see [docs/security-ops.md](docs/security-ops.md)). Turnstile raises automated abuse cost, but for high-stakes one-person-one-vote consultations, use authenticated invitations or official pol.is.
- **Scale**: vote writes scale across 16 sharded `VoteShard` Durable Objects while math recomputes in the coordinator Durable Object (verified up to 10k concurrent participants / 150k votes; see [docs/hardening-report.md](docs/hardening-report.md)).

Maintained at [audreyt/pocket-polis](https://github.com/audreyt/pocket-polis); originally created by [mashbean](https://github.com/mashbean/pocket-polis).
