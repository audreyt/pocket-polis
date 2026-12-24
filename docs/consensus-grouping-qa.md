# Consensus grouping verification

> A record of the change of November 30, 2026. The thresholds below have changed since. The current ones are in [algorithm.md](algorithm.md), section 3.

This branch starts at audreyt/pocket-polis main
`f4d56c5783a2d0cefe8aed517a462860b9431c31`.

The policy follows civic-talk-hono's principle of rejecting weak factions.
Pocket Polis retains its PCA and multi-group selection. Multi-group
candidates need a population-weighted silhouette of at least 0.5 and at
least two participants per group; only those candidates participate in
k-smoothing. The final partition must explain at least two thirds of the
variance in the original centered vote matrix.

Otherwise all eligible participants remain in group A. The existing map
cloud, letter label and population legend show that group. The explanation
clarifies that a single group does not imply unanimous agreement.
Math cache schema 3 also forces pre-upgrade results to recompute without
requiring a new vote.

## Automated checks

`npm run check` passed: TypeScript, 155 tests in 10 files, and the Worker
bundle check. No deployment is needed.

`test/consensus-grouping.test.ts` adds nine scenarios for continuous clouds
at 24/120 participants, scattered passes among agreeing voters at 12/120
participants, identical agree/pass/disagree ballots, a lone outlier and
three genuine groups. Before the fix, five of these failed.
The existing math tests retain the polarized-ballot and consensus contract.

The existing legacy-cache regression also covers a structurally valid
schema-2 cache. Reverting the production cache version to 2 makes that
scenario fail because old statistics are returned instead of recomputing;
restoring version 3 passes.

## Real Worker and browser

Run `npm run dev -- --local --port 8787 --persist-to <temporary-directory>`.
POST a title and ten `seedStatements` to `/api/conversations`, then submit
ten votes for each of twelve distinct UUID participants through
`/api/conversations/:id/votes`.

- Each participant `i` passes statement `i % 10 + 1` and agrees on the
  other nine: HTTP 200, `k=1`, size `[12]`, twelve group-0 points.
- Six agree on statements 1-5 and disagree on 6-10; six vote oppositely:
  HTTP 200, `k=2`, sizes `[6,6]`.
- The same discussion created before the code update returned
  `k=3`, sizes `[8,2,2]` before the update. With no new votes, a subsequent
  `GET /results` with `Cache-Control: no-cache` returned `k=1`, size `[12]`
  after the schema update. `/synthesis` correctly returned `insufficient`
  for cross-group generation. Existing HTTP caches retain their normal TTL.

Chrome opened the actual upgraded report at 1440px and 390px, in light and
dark mode. All four captures show A, twelve dots and the 12-person legend
without horizontal overflow. The polarized report retains A/B.
Local AI cannot run remotely; no generated text is required by these checks.

Captured logs, HTTP responses and browser evidence are retained locally in
`~/.omo/evidence/pocket-polis-consensus-20261129/second-*` and
`cache-mutation-red.log`. They are not application runtime files.
