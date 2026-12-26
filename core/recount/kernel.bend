import Base

# One answer to one statement. The tables store it as 1, -1 or 0.
type Ballot is Data:
  Agree{}
  Disagree{}
  Pass{}

type Tally is Data:
  Count{agrees: Nat, disagrees: Nat, passes: Nat}

# Coordinator decision when a shard summary arrives with version `incoming`.
type SummaryDecision is Data:
  Apply{}
  Duplicate{}
  Stale{}

# Whether a shard may clear its durable dirty flag after a flush of `acked` commits.
type FlushEffect is Data:
  ClearDirty{}
  KeepDirty{}

# Coordinator's durable per-shard summary slot: accepted version + per-statement tally.
type Slot is Data:
  SlotState{ver: Nat, tally: Tally}

def one(b: Ballot) -> Tally:
  match b:
    case Agree{}:
      Count{1n, 0n, 0n}
    case Disagree{}:
      Count{0n, 1n, 0n}
    case Pass{}:
      Count{0n, 0n, 1n}

def zero() -> Tally:
  Count{0n, 0n, 0n}

def same(x: Ballot, y: Ballot) -> Bool:
  match x y:
    case Agree{} Agree{}:
      True{}
    case Disagree{} Disagree{}:
      True{}
    case Pass{} Pass{}:
      True{}
    case _ _:
      False{}

def changes(before: Maybe<Ballot>, now: Ballot) -> Bool:
  match before:
    case None{}:
      True{}
    case Some{b}:
      Bool.not(same(b, now))

def plus(x: Tally, y: Tally) -> Tally:
  match x y:
    case Count{a, b, c} Count{d, e, f}:
      Count{Nat.add(a, d), Nat.add(b, e), Nat.add(c, f)}

def minus(x: Tally, y: Tally) -> Tally:
  match x y:
    case Count{a, b, c} Count{d, e, f}:
      Count{Nat.sub(a, d), Nat.sub(b, e), Nat.sub(c, f)}

def gain(now: Ballot) -> Tally:
  one(now)

def loss(before: Maybe<Ballot>) -> Tally:
  match before:
    case None{}:
      Count{0n, 0n, 0n}
    case Some{b}:
      one(b)

# Durable monotonic shard write version: advances by 1 iff the ballot changed.
def next_version(+stored: Nat, changed: Bool) -> Nat:
  Bool.pick(Nat, changed, 1n+stored, stored)

# Clear durable dirty flag only if no newer write landed while the flush was in flight.
def after_flush(current: Nat, acked: Nat) -> FlushEffect:
  Bool.pick(FlushEffect, Nat.is_eq(current, acked), ClearDirty{}, KeepDirty{})

# Strictly newer version replaces the slot; equal version is an idempotent duplicate;
# strictly older version is stale and rejected.
def accept_summary(+accepted: Nat, +incoming: Nat) -> SummaryDecision:
  Bool.pick(SummaryDecision, Nat.is_gt(incoming, accepted), Apply{},
    Bool.pick(SummaryDecision, Nat.is_eq(incoming, accepted), Duplicate{}, Stale{}))

def apply_decision(dec: SummaryDecision, slot: Slot, incoming_ver: Nat, incoming_tally: Tally) -> Slot:
  match dec:
    case Apply{}:
      SlotState{incoming_ver, incoming_tally}
    case Duplicate{}:
      slot
    case Stale{}:
      slot

def apply_summary(slot: Slot, +incoming_ver: Nat, incoming_tally: Tally) -> Slot:
  match slot:
    case SlotState{+ver, tally}:
      apply_decision(accept_summary(ver, incoming_ver), SlotState{ver, tally}, incoming_ver, incoming_tally)

def sum_tallies(ts: List<Tally>) -> Tally:
  match ts:
    case Nil{}:
      Count{0n, 0n, 0n}
    case Con{t, rest}:
      plus(t, sum_tallies(rest))
