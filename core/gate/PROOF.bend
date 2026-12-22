import Base
import ./kernel.bend as K
import ./LAWS.bend as L

def L.stale_ballots_do_not_count(sent, gap):
  match sent:
    case 0n:
      {==}
    case 1n+p:
      L.stale_ballots_do_not_count(p, gap)

def L.closed_means_closed(sent, gap):
  match sent:
    case 0n:
      match gap:
        case 0n:
          {==}
        case 1n+p:
          {==}
    case 1n+p:
      L.closed_means_closed(p, gap)

def L.newer_reopens(closed, stored, gap):
  match stored:
    case 0n:
      {==}
    case 1n+p:
      L.newer_reopens(closed, p, gap)

def L.current_counts(g):
  match g:
    case 0n:
      {==}
    case 1n+p:
      L.current_counts(p)

def L.generations_never_regress(old, gap):
  match old:
    case 0n:
      {==}
    case 1n+p:
      L.generations_never_regress(p, gap)

def L.current_or_newer_installs(g, gap):
  match g:
    case 0n:
      match gap:
        case 0n:
          {==}
        case 1n+p:
          {==}
    case 1n+p:
      L.current_or_newer_installs(p, gap)

def L.private_stops_export(shard, stored, expected):
  {==}

def L.stale_export_stays_revoked(g, shard, gap):
  match g:
    case 0n:
      match shard:
        case False{}:
          {==}
        case True{}:
          {==}
    case 1n+p:
      L.stale_export_stays_revoked(p, shard, gap)

def L.lagging_shard_can_export(g, gap):
  match g:
    case 0n:
      match gap:
        case 0n:
          {==}
        case 1n+p:
          {==}
    case 1n+p:
      L.lagging_shard_can_export(p, gap)

def L.coordinator_needs_current_policy(g, gap):
  match g:
    case 0n:
      {==}
    case 1n+p:
      L.coordinator_needs_current_policy(p, gap)

def L.replacements_fit(count, cap):
  {==}

def L.no_double_charge(network):
  {==}

def L.network_is_not_optional():
  {==}

def L.retention_is_inclusive(n):
  match n:
    case 0n:
      {==}
    case 1n+p:
      L.retention_is_inclusive(p)

def L.no_overdraft(age, remaining, cap, excess):
  match age:
    case 0n:
      %Equal.sym(Bool, Nat.is_ge(Nat.add(cap, excess), cap), True{}, L.current_or_newer_installs(cap, excess)) : {Bool.pick(K.Slot, _, K.Blocked{}, K.Charge{False{}, 1n+Nat.add(cap, excess)}) == K.Blocked{} : K.Slot}
      {==}
    case 1n+p:
      L.no_overdraft(p, remaining, cap, excess)

law space:
  for +used: Nat
  for spare: Nat
  {Nat.is_ge(used, Nat.add(used, 1n+spare)) == False{} : Bool}
def space(used, spare):
  match used:
    case 0n:
      {==}
    case 1n+p:
      space(p, spare)

def L.one_charge(age, remaining, used, spare):
  match age:
    case 0n:
      %Equal.sym(Bool, Nat.is_ge(used, Nat.add(used, 1n+spare)), False{}, space(used, spare)) : {Bool.pick(K.Slot, _, K.Blocked{}, K.Charge{False{}, 1n+used}) == K.Charge{False{}, 1n+used} : K.Slot}
      {==}
    case 1n+p:
      L.one_charge(p, remaining, used, spare)

def L.fresh_starts_at_one(width, late, used, extra):
  match width:
    case 0n:
      match late:
        case 0n:
          {==}
        case 1n+p:
          {==}
    case 1n+p:
      L.fresh_starts_at_one(p, late, used, extra)

law either:
  for b: Bool
  {Bool.or(b, True{}) == True{} : Bool}
def either(b):
  match b:
    case True{}:
      {==}
    case False{}:
      {==}

def L.daily_limit_holds(hour):
  either(K.full(False{}, hour, 10n))

def L.explicit_limit_wins(n, verified):
  {==}

def L.weighted_tie_blocks():
  {==}

def L.fractional_room_counts():
  {==}

def L.first_crossing_keeps_history():
  {==}

def L.second_crossing_forgets():
  {==}

def L.drift_requires_review(d, m):
  {==}

def L.assist_never_publishes(changed, d):
  match changed:
    case True{}:
      {==}
    case False{}:
      match d:
        case K.Missing{}:
          {==}
        case K.Approve{}:
          {==}
        case K.Refer{}:
          {==}
        case K.Reject{}:
          {==}

def L.missing_auto_waits():
  {==}

def L.auto_approval_counts():
  {==}

def L.off_matches_preflight(automatic):
  {==}

def L.rejected_does_not_fill(count):
  {==}

def L.assist_reserves_pending():
  {==}

def L.auto_reserves_approved():
  {==}

def L.pending_stops_at_capacity():
  {==}

def L.last_approval_fits():
  {==}

def L.retry_never_shrinks(n):
  match n:
    case 0n:
      {==}
    case 1n:
      {==}
    case 2n:
      {==}
    case 3n:
      {==}
    case 4n:
      {==}
    case 5n+p:
      {==}

def L.retry_is_bounded(n):
  match n:
    case 0n:
      {==}
    case 1n:
      {==}
    case 2n:
      {==}
    case 3n:
      {==}
    case 4n:
      {==}
    case 5n+p:
      {==}

def L.persistent_failure_trips(n):
  match n:
    case 0n:
      {==}
    case 1n+p:
      {==}

def L.circuit_expires(now):
  match now:
    case 0n:
      {==}
    case 1n+p:
      L.circuit_expires(p)

def L.pinned_attempt_is_single():
  {==}

def L.one_group_is_insufficient(statements):
  {==}

def L.minimum_panel_qualifies():
  {==}

def L.malformed_blocks(cooldown):
  {==}

def L.absent_is_free(cooldown):
  {==}

def L.future_blocks(cooldown):
  {==}

def L.cooldown_expires(age):
  L.circuit_expires(age)

def L.growth_protects_a_vote():
  {==}

def L.small_poll_is_prompt():
  {==}
