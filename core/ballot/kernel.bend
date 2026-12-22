import Base

# One answer to one statement. The tables store it as 1, -1 or 0.
type Ballot is Data:
  Agree{}
  Disagree{}
  Pass{}

type Tally is Data:
  Count{agrees: Nat, disagrees: Nat, passes: Nat}

def one(b: Ballot) -> Tally:
  match b:
    case Agree{}:
      Count{1n, 0n, 0n}
    case Disagree{}:
      Count{0n, 1n, 0n}
    case Pass{}:
      Count{0n, 0n, 1n}

def plus(x: Tally, y: Tally) -> Tally:
  match x y:
    case Count{a, b, c} Count{d, e, f}:
      Count{Nat.add(a, d), Nat.add(b, e), Nat.add(c, f)}

def seen(t: Tally) -> Nat:
  match t:
    case Count{a, d, p}:
      Nat.add(a, Nat.add(d, p))

# What the counters would say after reading every stored ballot again.
def recount(bs: List<Ballot>) -> Tally:
  match bs:
    case Nil{}:
      Count{0n, 0n, 0n}
    case Con{b, rest}:
      plus(one(b), recount(rest))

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

# Whether this answer has to be written at all.
def changes(before: Maybe<Ballot>, now: Ballot) -> Bool:
  match before:
    case None{}:
      True{}
    case Some{b}:
      Bool.not(same(b, now))

# What the counters gain from the new answer, and lose from the one it replaces.
def gain(now: Ballot) -> Tally:
  one(now)

def loss(before: Maybe<Ballot>) -> Tally:
  match before:
    case None{}:
      Count{0n, 0n, 0n}
    case Some{b}:
      one(b)
