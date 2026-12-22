import Base

# The caller supplies the stored generation for an unversioned ballot.
# A newer open snapshot repairs the shard before the ballot can count.
type VoteGate is Data:
  Accept{}
  Reopen{}
  Closed{}
  Stale{}

def vote(closed: Bool, +stored: Nat, +sent: Nat) -> VoteGate:
  Bool.pick(VoteGate, Nat.is_gt(sent, stored), Reopen{},
    Bool.pick(VoteGate, closed, Closed{},
      Bool.pick(VoteGate, Nat.is_lt(sent, stored), Stale{}, Accept{})))

# Both close and export notifications may repeat the current generation.
def install(stored: Nat, incoming: Nat) -> Bool:
  Nat.is_ge(incoming, stored)

# Only a shard may lag behind the public export's snapshot.
def revoked(open: Bool, shard: Bool, +stored: Nat, +expected: Nat) -> Bool:
  Bool.or(Bool.not(open), Bool.pick(Bool, shard,
    Nat.is_lt(expected, stored), Bool.not(Nat.is_eq(expected, stored))))

# Only inserting a row consumes capacity. Replacing a ballot is not an insert.
def full(existing: Bool, count: Nat, cap: Nat) -> Bool:
  Bool.and(Bool.not(existing), Nat.is_ge(count, cap))

# Retention and bulk payloads, unlike new inserts, may equal the cap.
def overflow(count: Nat, cap: Nat) -> Bool:
  Nat.is_gt(count, cap)

# Trusted creations, renewed admissions and prepaid submissions bypass
# charging. Without an IP only the operation's own limits apply.
type Scope is Data:
  Exempt{}
  Local{}
  WithNetwork{}

def scope(exempt: Bool, identified: Bool) -> Scope:
  Bool.pick(Scope, exempt, Exempt{}, Bool.pick(Scope, identified, WithNetwork{}, Local{}))

def creation_full(hour: Nat, day: Nat) -> Bool:
  Bool.or(full(False{}, hour, 10n), full(False{}, day, 50n))

def admission_cap(override: Nat, verified: Bool) -> Nat:
  match override:
    case 0n:
      Bool.pick(Nat, verified, 120n, 12n)
    case 1n+n:
      1n+n

type Quota is Data:
  Burst{width: Nat, limit: Nat}
  Admission{limit: Nat}
  Author{}
  Network{}
  Hour{}
  Day{}

type Slot is Data:
  Blocked{}
  Charge{reset: Bool, count: Nat}

def charge(reset: Bool, +used: Nat, cap: Nat) -> Slot:
  Bool.pick(Slot, full(False{}, used, cap), Blocked{}, Charge{reset, 1n+used})

def window(age: Nat, width: Nat, used: Nat, +cap: Nat) -> Slot:
  Bool.pick(Slot, Nat.is_lt(age, width), charge(False{}, used, cap), charge(True{}, 0n, cap))

def reserve(q: Quota, age: Nat, used: Nat) -> Slot:
  match q:
    case Burst{width, limit}:
      window(age, width, used, limit)
    case Admission{limit}:
      window(age, 600000n, used, limit)
    case Author{}:
      window(age, 300000n, used, 3n)
    case Network{}:
      window(age, 300000n, used, 5n)
    case Hour{}:
      window(age, 3600000n, used, 3n)
    case Day{}:
      window(age, 86400000n, used, 8n)

def author_full(total: Nat) -> Bool:
  full(False{}, total, 10n)

# Age since the start of the current bucket; a second crossing forgets both.
type Rotation is Data:
  Keep{}
  Slide{}
  Restart{}

def rotate(+age: Nat, +width: Nat) -> Rotation:
  Bool.pick(Rotation, Nat.is_lt(age, width), Keep{},
    Bool.pick(Rotation, Nat.is_lt(Nat.sub(age, width), width), Slide{}, Restart{}))

type Traffic is Data:
  Load{current: Nat, previous: Nat, limit: Nat}

type Rate is Data:
  RateResult{allowed: Bool, count: Nat, retry: Nat}

def round_up(parts: Nat & Nat) -> Nat:
  (q, r) = parts
  Nat.add(q, Bool.pick(Nat, Nat.is_gt(r, 0n), 1n, 0n))

def ceiling(n: Nat, d: Nat) -> Nat:
  round_up(Nat.divmod(n, d))

def rate(allowed: Bool, count: Nat, left: Nat) -> Rate:
  match allowed:
    case True{}:
      RateResult{True{}, 1n+count, 0n}
    case False{}:
      RateResult{False{}, count, Nat.max(1n, ceiling(left, 1000n))}

# Compare previous * remaining against available slots * width. A gap
# larger than the previous bucket cannot be filled, even at full weight.
def weighted(load: Traffic, +left: Nat, +width: Nat) -> Rate:
  match load:
    case Load{+current, +previous, limit}:
      +gap = Nat.sub(limit, current)
      +numerator = Nat.mul(previous, left)
      fits = Bool.or(Nat.is_gt(gap, previous), Nat.is_lt(numerator, Nat.mul(Nat.min(gap, previous), width)))
      rate(fits, Nat.add(current, ceiling(numerator, width)), left)

type Mode is Data:
  Off{automatic: Bool}
  Assist{}
  Auto{}

type Decision is Data:
  Missing{}
  Approve{}
  Refer{}
  Reject{}

type Status is Data:
  Approved{}
  Pending{}
  Rejected{}

# Preflight reserves capacity, not permission to publish.
def expected(mode: Mode) -> Status:
  match mode:
    case Off{automatic}:
      Bool.pick(Status, automatic, Approved{}, Pending{})
    case Assist{}:
      Pending{}
    case Auto{}:
      Approved{}

def target(changed: Bool, decision: Decision, mode: Mode) -> Status:
  match changed:
    case True{}:
      Pending{}
    case False{}:
      match decision:
        case Reject{}:
          Rejected{}
        case Refer{}:
          Pending{}
        case Approve{}:
          match mode:
            case Assist{}:
              Pending{}
            case _:
              Approved{}
        case Missing{}:
          match mode:
            case Off{automatic}:
              expected(Off{automatic})
            case _:
              Pending{}

def status_cap(s: Status) -> Nat:
  match s:
    case Rejected{}:
      200n
    case _:
      500n

# Rejections consume rate quota but only have a retention cap after insertion.
def status_full(s: Status, count: Nat) -> Bool:
  match s:
    case Rejected{}:
      False{}
    case Approved{}:
      full(False{}, count, status_cap(Approved{}))
    case Pending{}:
      full(False{}, count, status_cap(Pending{}))

def prune_rejected(count: Nat) -> Bool:
  overflow(count, status_cap(Rejected{}))

def human(approve: Bool) -> Status:
  Bool.pick(Status, approve, Approved{}, Rejected{})

# Both alarms share a schedule in seconds. The fifth failure opens the circuit.
def delay(failures: Nat) -> Nat:
  match failures:
    case 0n:
      0n
    case 1n:
      5n
    case 2n:
      10n
    case 3n:
      20n
    case 4n:
      40n
    case 5n+rest:
      600n

def trip(failures: Nat) -> Bool:
  Nat.is_ge(failures, 5n)

def circuit_open(now: Nat, until: Nat) -> Bool:
  Nat.is_lt(now, until)

# Pinned prewarms cannot silently retry a different revision.
def translation_attempts(pinned: Bool) -> Nat:
  Bool.pick(Nat, pinned, 1n, 2n)

def enough_groups(clustered: Nat, groups: Nat) -> Bool:
  Bool.and(Nat.is_ge(clustered, 4n), Nat.is_ge(groups, 2n))

def can_synthesize(clustered: Nat, groups: Nat, statements: Nat) -> Bool:
  Bool.and(enough_groups(clustered, groups), Nat.is_ge(statements, 3n))

type Claim is Data:
  Absent{}
  Malformed{}
  Claimed{age: Nat, future: Bool}

def blocks(claim: Claim, cooldown: Nat) -> Bool:
  match claim:
    case Absent{}:
      False{}
    case Malformed{}:
      True{}
    case Claimed{age, future}:
      Bool.or(future, Nat.is_lt(age, cooldown))

def math_interval(votes: Nat) -> Nat:
  Nat.add(2000n, Nat.min(votes, 13000n))

def adaptive_delay(+votes: Nat) -> Nat:
  steps = Nat.div(Nat.min(votes, 10000n), 500n)
  Bool.pick(Nat, Nat.is_lt(votes, 200n), 2000n, Nat.add(10000n, Nat.mul(steps, 1000n)))

type Snapshot is Data:
  Stats{votes: Nat, participants: Nat, statements: Nat}

def moved(+a: Nat, +b: Nat) -> Bool:
  Bool.or(Nat.is_ge(Nat.sub(a, b), 3n), Nat.is_ge(Nat.sub(b, a), 3n))

def max_defer() -> Nat:
  60000n

# Growth in statements alone must not expose a single vote.
def refresh(before: Snapshot, after: Snapshot, age: Nat) -> Bool:
  match before after:
    case Stats{v, +p, s} Stats{w, +q, t}:
      threshold = Bool.and(Nat.is_lt(p, 3n), Nat.is_ge(q, 3n))
      changed = Bool.or(moved(v, w), moved(p, q))
      Bool.or(Nat.is_lt(t, s), Bool.or(threshold, Bool.or(changed, Nat.is_ge(age, max_defer()))))
