import Base
import ./kernel.bend as K

# A word the laws use. The Worker never calls it.

def published(s: K.Status) -> Bool:
  match s:
    case K.Approved{}:
      True{}
    case _:
      False{}

# Late ballots require a refresh, even if the poll is open again.
law stale_ballots_do_not_count:
  for +sent: Nat
  for gap: Nat
  {K.vote(False{}, Nat.add(sent, 1n+gap), sent) == K.Stale{} : K.VoteGate}

# A closed poll refuses every snapshot up to and including its own.
law closed_means_closed:
  for +sent: Nat
  for gap: Nat
  {K.vote(True{}, Nat.add(sent, gap), sent) == K.Closed{} : K.VoteGate}

# Only after reconciling a newer open snapshot can the ballot proceed.
law newer_reopens:
  for closed: Bool
  for +stored: Nat
  for gap: Nat
  {K.vote(closed, stored, Nat.add(stored, 1n+gap)) == K.Reopen{} : K.VoteGate}

# A current ballot in an open poll needs no repair.
law current_counts:
  for +g: Nat
  {K.vote(False{}, g, g) == K.Accept{} : K.VoteGate}

# A delayed close or export notification cannot roll back a newer policy.
law generations_never_regress:
  for +old: Nat
  for gap: Nat
  {K.install(Nat.add(old, 1n+gap), old) == False{} : Bool}

# Redelivery and forward progress are both legitimate.
law current_or_newer_installs:
  for +g: Nat
  for gap: Nat
  {K.install(g, Nat.add(g, gap)) == True{} : Bool}

# Turning off open data cuts off every public page, even without a version change.
law private_stops_export:
  for shard: Bool
  for stored: Nat
  for expected: Nat
  {K.revoked(False{}, shard, stored, expected) == True{} : Bool}

# Re-enabling cannot revive an obsolete public stream.
law stale_export_stays_revoked:
  for +g: Nat
  for shard: Bool
  for gap: Nat
  {K.revoked(True{}, shard, Nat.add(g, 1n+gap), g) == True{} : Bool}

# A shard may still be catching up with the coordinator.
law lagging_shard_can_export:
  for +g: Nat
  for gap: Nat
  {K.revoked(True{}, True{}, g, Nat.add(g, gap)) == False{} : Bool}

# The coordinator itself must not accept a future policy.
law coordinator_needs_current_policy:
  for +g: Nat
  for gap: Nat
  {K.revoked(True{}, False{}, g, Nat.add(g, 1n+gap)) == True{} : Bool}

# Replacing an existing row never needs spare capacity.
law replacements_fit:
  for count: Nat
  for cap: Nat
  {K.full(True{}, count, cap) == False{} : Bool}

# A charged submission or a renewed admission cannot spend a second slot.
law no_double_charge:
  for network: Bool
  {K.scope(True{}, network) == K.Exempt{} : K.Scope}

# A first request with a known IP must face both limits.
law network_is_not_optional:
  {K.scope(False{}, True{}) == K.WithNetwork{} : K.Scope}

# Keeping exactly the maximum is not an overflow.
law retention_is_inclusive:
  for +n: Nat
  {K.overflow(n, n) == False{} : Bool}

# No charge is possible at or above the cap before expiry.
law no_overdraft:
  for +age: Nat
  for remaining: Nat
  for +cap: Nat
  for excess: Nat
  {K.window(age, Nat.add(age, 1n+remaining), Nat.add(cap, excess), cap) == K.Blocked{} : K.Slot}

# Spare capacity buys exactly one charge, not a reset.
law one_charge:
  for +age: Nat
  for remaining: Nat
  for +used: Nat
  for spare: Nat
  {K.window(age, Nat.add(age, 1n+remaining), used, Nat.add(used, 1n+spare)) == K.Charge{False{}, 1n+used} : K.Slot}

# Even a full old window starts over at one at the exact boundary or later.
law fresh_starts_at_one:
  for +width: Nat
  for late: Nat
  for used: Nat
  for extra: Nat
  {K.window(Nat.add(width, late), width, used, 1n+extra) == K.Charge{True{}, 1n} : K.Slot}

# A day at capacity cannot be rescued by an empty hour.
law daily_limit_holds:
  for hour: Nat
  {K.creation_full(hour, 50n) == True{} : Bool}

# Turnstile changes the default but not an operator's explicit limit.
law explicit_limit_wins:
  for n: Nat
  for verified: Bool
  {K.admission_cap(1n+n, verified) == 1n+n : Nat}

# Half of six previous requests fills a three-request allowance exactly.
law weighted_tie_blocks:
  {K.weighted(K.Load{0n, 6n, 3n}, 5n, 10n) == K.RateResult{False{}, 3n, 1n} : K.Rate}

# A fraction below the cap may enter; rounding is only for display.
law fractional_room_counts:
  {K.weighted(K.Load{0n, 5n, 3n}, 5n, 10n) == K.RateResult{True{}, 4n, 0n} : K.Rate}

# The old bucket still matters at the first crossing.
law first_crossing_keeps_history:
  {K.rotate(10n, 10n) == K.Slide{} : K.Rotation}

# No old traffic survives two widths.
law second_crossing_forgets:
  {K.rotate(20n, 10n) == K.Restart{} : K.Rotation}

# A settings change invalidates even an AI rejection, not just an approval.
law drift_requires_review:
  for d: K.Decision
  for m: K.Mode
  {K.target(True{}, d, m) == K.Pending{} : K.Status}

# Assist can reject but can never publish.
law assist_never_publishes:
  for changed: Bool
  for d: K.Decision
  {published(K.target(changed, d, K.Assist{})) == False{} : Bool}

# Automatic moderation without a verdict must wait for a person.
law missing_auto_waits:
  {K.target(False{}, K.Missing{}, K.Auto{}) == K.Pending{} : K.Status}

# An unchanged automatic approval really does publish.
law auto_approval_counts:
  {K.target(False{}, K.Approve{}, K.Auto{}) == K.Approved{} : K.Status}

# Without AI, preflight and the actual default must agree.
law off_matches_preflight:
  for automatic: Bool
  {K.target(False{}, K.Missing{}, K.Off{automatic}) == K.expected(K.Off{automatic}) : K.Status}

# Rejections do not compete with submissions for capacity.
law rejected_does_not_fill:
  for count: Nat
  {K.status_full(K.Rejected{}, count) == False{} : Bool}

# Preflight must not require an approved slot in assist mode.
law assist_reserves_pending:
  {K.expected(K.Assist{}) == K.Pending{} : K.Status}

# Automatic publication has to budget for an approval before judging.
law auto_reserves_approved:
  {K.expected(K.Auto{}) == K.Approved{} : K.Status}

# A full pending queue admits no further pending statements.
law pending_stops_at_capacity:
  {K.status_full(K.Pending{}, 500n) == True{} : Bool}

# The last approved slot is usable.
law last_approval_fits:
  {K.status_full(K.Approved{}, 499n) == False{} : Bool}

# An extra failure never shortens the wait.
law retry_never_shrinks:
  for +n: Nat
  {Nat.is_ge(K.delay(1n+n), K.delay(n)) == True{} : Bool}

# Even a long outage cannot schedule a wait longer than ten minutes.
law retry_is_bounded:
  for n: Nat
  {Nat.is_le(K.delay(n), 600n) == True{} : Bool}

# The fifth and every later failure must open the breaker.
law persistent_failure_trips:
  for n: Nat
  {K.trip(5n+n) == True{} : Bool}

# The exact deadline permits a probe.
law circuit_expires:
  for +now: Nat
  {K.circuit_open(now, now) == False{} : Bool}

# No prewarm may follow a change to a different synthesis.
law pinned_attempt_is_single:
  {K.translation_attempts(True{}) == 1n : Nat}

# One group is never a multi-perspective synthesis.
law one_group_is_insufficient:
  for statements: Nat
  {K.can_synthesize(4n, 1n, statements) == False{} : Bool}

# At the three minimum counts a synthesis may begin.
law minimum_panel_qualifies:
  {K.can_synthesize(4n, 2n, 3n) == True{} : Bool}

# Unreadable evidence of a paid attempt is not permission to try again.
law malformed_blocks:
  for cooldown: Nat
  {K.blocks(K.Malformed{}, cooldown) == True{} : Bool}

# A missing claim does not exhaust any budget.
law absent_is_free:
  for cooldown: Nat
  {K.blocks(K.Absent{}, cooldown) == False{} : Bool}

# A clock rollback cannot release an attempt prematurely.
law future_blocks:
  for cooldown: Nat
  {K.blocks(K.Claimed{0n, True{}}, cooldown) == True{} : Bool}

# A valid attempt stops blocking at the boundary.
law cooldown_expires:
  for +age: Nat
  {K.blocks(K.Claimed{age, False{}}, age) == False{} : Bool}

# An extra statement must not expose a lone vote before the deadline.
law growth_protects_a_vote:
  {K.refresh(K.Stats{4n, 3n, 1n}, K.Stats{5n, 3n, 2n}, 0n) == False{} : Bool}

# Small polls receive prompt recomputations.
law small_poll_is_prompt:
  {K.adaptive_delay(0n) == K.math_interval(0n) : Nat}
