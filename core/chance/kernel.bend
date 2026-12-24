import Base

# In a small poll, luck alone makes some people look alike. So the votes on every
# statement go back into a box and are dealt again, at random, to the people who
# answered it. Groups are shown only if the real votes differ more than such deals.

type Ballot is Data:
  Agree{}
  Disagree{}
  Pass{}

# The votes on one statement that have not been dealt yet.
type Box is Data:
  Box{agrees: Nat, disagrees: Nat, passes: Nat}

def left(b: Box) -> Nat:
  match b:
    case Box{a, d, p}:
      Nat.add(p, Nat.add(d, a))

# The votes in the box are numbered from 0: agree, then disagree, then pass.
def after_agree(disagree: Bool) -> Ballot:
  match disagree:
    case True{}:
      Disagree{}
    case False{}:
      Pass{}

def kind(agree: Bool, disagree: Bool) -> Ballot:
  match agree:
    case True{}:
      Agree{}
    case False{}:
      after_agree(disagree)

def vote(b: Box, +i: Nat) -> Ballot:
  match b:
    case Box{+a, d, p}:
      kind(Nat.is_lt(i, a), Nat.is_lt(i, Nat.add(d, a)))

def less(n: Nat) -> Nat:
  match n:
    case 0n:
      0n
    case 1n+p:
      p

def take(v: Ballot, b: Box) -> Box:
  match v b:
    case Agree{} Box{a, d, p}:
      Box{less(a), d, p}
    case Disagree{} Box{a, d, p}:
      Box{a, less(d), p}
    case Pass{} Box{a, d, p}:
      Box{a, d, less(p)}

type Dealt is Data:
  Dealt{vote: Ballot, rest: Box}

def hand(+v: Ballot, b: Box) -> Dealt:
  Dealt{v, take(v, b)}

# Any number names one of the votes that are left.
def deal(+b: Box, number: Nat) -> Dealt:
  hand(vote(b, Nat.mod(number, left(b))), b)

# How often luck did as well as the real votes, in the strongest direction in which
# people differ and in the second strongest.
type Luck is Data:
  Luck{deals: Nat, first: Nat, second: Nat}

def none() -> Luck:
  Luck{0n, 0n, 0n}

# A tie counts for luck, and so does a number that cannot be compared.
def matches(dealt: F32, real: F32) -> Bool:
  Bool.not(F32.is_lt(dealt, real))

def more(n: Nat, one: Bool) -> Nat:
  match one:
    case True{}:
      1n+n
    case False{}:
      n

def count(l: Luck, first: Bool, second: Bool) -> Luck:
  match l:
    case Luck{n, f, s}:
      Luck{1n+n, more(f, first), more(s, second)}

def enough() -> Nat:
  99n

# Luck may not match the real votes even once before groups appear. After that it
# may do so nine times, or the map would change back and forth with every few votes.
def allowance(shown: Bool) -> Nat:
  match shown:
    case True{}:
      9n
    case False{}:
      0n

def beaten(matched: Nat, shown: Bool) -> Bool:
  Nat.is_le(matched, allowance(shown))

# Whether another deal could still change the answer.
def undecided(l: Luck, groups: Nat) -> Bool:
  match l:
    case Luck{n, f, s}:
      Nat.is_lt(n, enough()) && beaten(f, Nat.is_ge(groups, 2n))

def supported(first: Bool, second: Bool) -> Nat:
  match first second:
    case True{} True{}:
      5n
    case True{} False{}:
      2n
    case False{} _:
      1n

# The most groups that the votes support, given how many the map shows now. One
# direction can tell two groups apart. For three it takes a second one.
def most(l: Luck, +groups: Nat) -> Nat:
  match l:
    case Luck{n, f, s}:
      supported(
        Nat.is_ge(n, enough()) && beaten(f, Nat.is_ge(groups, 2n)),
        beaten(s, Nat.is_ge(groups, 3n)))
