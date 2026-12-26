# Releasing versioned vote summaries

The shard holds the ballots. A summary replaces the whole previous tally
for that shard. Every committed change to that tally advances a durable
version. The coordinator persists the accepted version and the replacement
in one transaction. An identical retry can repair a missed math alarm.
A late delivery cannot replace a newer tally.

## Before routing traffic

1. Keep the Worker name, SQLite namespaces, `voteShardName` routing, existing
   per-conversation shard counts and Queue bindings unchanged. This release
   adds `writeVersion` and `shardSummaryVersions` entries to existing `meta`
   tables. No DDL, namespace replacement, registry backfill or vote migration.
2. Run the release gates below on the exact candidate. Record the active
   Worker version and have a **protocol-compatible** recovery build ready.
   Keep a private, authorized baseline of per-statement totals for a quiet
   poll. Do not put admin tokens, participant IDs or vote exports in logs.
3. Drain writers, alarms and in-flight summaries before the first cutover.
   Avoid old/new traffic splitting across this protocol change. An old
   coordinator cannot reject stale writes. An old shard considers *any*
   fulfilled RPC a receipt, so a versioned coordinator rejects an unversioned
   write after accepting its first positive version for that shard.
4. This is not a transition from local ballots to sharding. Do not change
   ownership of a `(participant, statement)` pair. If a poll already has
   overlapping local and shard ballots, stop and reconcile them separately:
   adding both tallies can double-count even when the math input deduplicates.

## Local gates

```sh
npm ci
npm run check
node scripts/validate-i18n.mjs
./node_modules/.bin/wrangler types --check
./node_modules/.bin/wrangler deploy --dry-run --env production
npm run core:check
npm run core:faults
npm run validate:opendata
bun scripts/verify-recount-convergence.ts
# BEND2RATTLE_ROOT must point to the initialized checkout pinned in CI.
node scripts/core.mjs roundtrip "$(mktemp -d)/crates"
```

`npm run check` bundles the default environment. The second dry-run checks
the intended bindings: `polis-serverless-production`, `polis.tw/*`, 16
shards for new conversations, and `pocket-polis-sensemaking-production`.
Never append `--dry-run` to the live npm deployment script: its queue
preparation step can change the remote account before Wrangler runs.

On loopback, use one fresh `--persist-to` directory across successive
`wrangler dev --local --ip 127.0.0.1 --var VOTE_SHARD_COUNT:16` processes.
Create a private synthetic poll on the old build and cast an agree ballot.
After synchronization, restart with the candidate, change it to disagree,
then test a drained rollback (pass) and re-upgrade (agree). Use the same
participant. Submit each value twice; after every step the admin tally
must show one ballot, not two, and the public result must show one vote.
Check the uncredentialed vote is rejected. This sequential rehearsal does
not test overlapping live versions.

## After an authorized release

Check health, Queue consumption, existing poll reads and an authorized test
poll. Allow the shard flush and the public math cache to settle. Compare
agree, disagree and pass counts **per statement**, not only the total.
Watch `vote_shard.flush_alarm_error` and `conversation.math_alarm_error`.
If counts diverge, stop writes and drain deliveries. Prefer a forward fix;
see [incident response](security-ops.md#33-emergency-rollback--takedown-playbook).

Rolling the Worker back does not roll SQLite back. A clean shard does not
automatically republish after an independent coordinator restore. A shard
with a stale version or a conflicting same-version summary stays pending.
Never zero the fence or guess a higher version. Restore compatible state
or perform an operator-led reconciliation from authoritative ballots while
quiescent. A failed initial alarm write or exhausted platform retries can
require another request or explicit resynchronization. The theorem is about
the state **after** successful synchronization, not eventual delivery.
