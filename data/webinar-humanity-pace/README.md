# "Let Humanity Set the Pace of AI" Webinar Deliberation (`polis.tw`)

Multilingual Pocket Polis seed pack and launch script for the **"Let Humanity Set the Pace of AI"** webinar on **December 10, 2026 (15:00–16:00 UTC / 23:00–00:00 Taipei time)**.

## Deliberation design & seed pack

- **Primary pack (`seed-pack.json`)**: Uses the **14 canonical webinar statements** (Audrey's draft after Hélène Landemore's edits, removals, and addenda), covering red lines vs. positive vision (`s01`), pacing/slowdown (`s02`), company public commitments vs. treaties (`s03`), government/international-institution addressees (`s04`), public deadline to explain (`s05`), independent pre-release inspection by Assembly-trusted evaluators (`s06`), pilot vs. 1,000-person scale (`s07`), local-to-global agenda feeding (`s08`), universal core values vs. society adaptation (`s09`), equal participation vs. speed/cost (`s10`), lottery/sortition selection (`s11`), global equal chance vs. guaranteed national seats (`s12`–`s13`), and participant self-governance vs. experts/NGOs (`s14`). (`s07` can be unpublished in 1 click from `/a/:id` if organizers defer pilot sizing to funding.)
- **30 canonical locales**: Pre-translated across all **30 Pocket Polis locales** (26 LTR + 4 RTL: `ar`, `fa`, `he`, `ur`) with strict propositional equivalence so multilingual votes map onto the same underlying claim.
- **Suggested additions & backup pack**: `seed-pack.json` includes `suggestedAdditions` (6 contrast/bridge items) and `seed-pack-18-balanced.json` preserves the 18-statement balanced pack (with a 12-statement `lightning` subset) if organizers request extra contrast statements before go-live.
- **Settings**: `autoApprove: false`, `allowSubmissions: true` (switched to `allowSubmissions: false` for Live Vote-Only Mode during the webinar), `openData: true` (anonymized CSV exports and opinion map JSON are public).
- **Privacy**: Participation is anonymous (`pid` is a browser-generated random UUID stored locally; public exports anonymize participants sequentially).

## Attribution & guardrails

- **Event framing**: Prepared for the *"Let Humanity Set the Pace of AI"* webinar deliberation; no organization or AI lab is represented as having already committed to a pause, endorsement, or binding assembly mandate, and no Taiwan government official endorsement or campaigning is implied.
- **Assembly design framing**: Pilot sizes (`100 to 300` vs. `1,000`), evaluator access, and funding rules are framed as votable propositions rather than settled mandates. Ahead of the June 21–22, 2027 Geneva AI Summit (`genevaaisummit.swiss`), local community dialogues and the global assembly proposal are presented as options for participants to weigh.

## Webinar operational workflow (Preflight -> Pre-Moderate -> Live Vote-Only)

1. **Preflight (before the webinar)**:
   - Run `node data/webinar-humanity-pace/launch-webinar.mjs` (dry-run validation).
   - Launch the conversation with `--execute --base <url>` (`--allow-prod` required for `https://polis.tw`), capture the one-time admin URL from `stderr`, and download the scannable QR code (`Download QR (SVG)`) from `/a/:id` for slides.
   - Share `/c/:id` with organizers/early registrants while `allowSubmissions: true` and `autoApprove: false`.
2. **Pre-moderate (before live breakout/Q&A)**:
   - Open `/a/:id#token=<adminToken>` and review any pre-submitted statements in the moderation queue (`j`/`k` navigate, `a` approve, `r` reject, or bulk approve/reject).
3. **Live Vote-Only Mode (during the webinar)**:
   - Click **"Switch to Live Vote-Only Mode"** on `/a/:id` (sets `allowSubmissions: false`, `autoApprove: false`, and invalidates cached endpoints across all 30 locales immediately).
   - Live `/c/:id` attendees seamlessly stop seeing the submission box and continue voting across all approved statements; moderators can project `/r/:id?present=1` (Present mode) during Q&A.
4. **Post-webinar export**:
   - Export anonymized `comments.csv`, `votes.csv`, and `statements.csv` from `/r/:id` or `/api/conversations/:id/export/*.csv`, and run **Regenerate AI Synthesis** from `/a/:id` if needed after final votes settle.

## Files

| File | Purpose |
|---|---|
| `seed-pack.json` | Primary launch pack: 14 canonical webinar statements (Audrey draft + Hélène Landemore edits) + 30-locale translations + `suggestedAdditions` |
| `seed-pack-audrey-10.json` | Archived prior 10-statement pack with 30-locale translations |
| `seed-pack-18-balanced.json` | Backup 18-statement balanced pack (with 12-statement `lightning` subset) |
| `launch-webinar.mjs` | Dry-run validator (default) and `--execute --base <url>` launcher |
| `README.md` | Deliberation structure, guardrails, and preflight -> pre-moderate -> Live Vote-Only runbook |

## Usage

### 1. Dry-run validation (default, safe)

```bash
node data/webinar-humanity-pace/launch-webinar.mjs
```

### 2. Launch on staging or production

```bash
node data/webinar-humanity-pace/launch-webinar.mjs --execute --base http://127.0.0.1:8787
```

- Pass `--pack balanced18` (and optionally `--lightning`) to launch the 18-statement or 12-statement balanced backup pack instead.
- Targeting `polis.tw` is blocked unless `--allow-prod` is also passed explicitly.
- The one-time admin URL (`/a/:id#token=...`) is written **only to `stderr`** so it is never captured in stdout logs or committed to `docs/`.
