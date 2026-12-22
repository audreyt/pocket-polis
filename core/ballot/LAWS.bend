import Base
import ./kernel.bend as K

# Words the laws use. The Worker never calls these.

def plus(x: K.Tally, y: K.Tally) -> K.Tally:
  match x y:
    case K.Count{a, b, c} K.Count{d, e, f}:
      K.Count{Nat.add(a, d), Nat.add(b, e), Nat.add(c, f)}

def seen(t: K.Tally) -> Nat:
  match t:
    case K.Count{a, d, p}:
      Nat.add(a, Nat.add(d, p))

# What the counters would say after reading every stored ballot again.
def recount(bs: List<K.Ballot>) -> K.Tally:
  match bs:
    case Nil{}:
      K.Count{0n, 0n, 0n}
    case Con{b, rest}:
      plus(K.one(b), recount(rest))

# A first answer is counted once, whichever way it points.
law a_first_answer_counts_once:
  for now: K.Ballot
  for t: K.Tally
  {seen(plus(K.gain(now), t)) == 1n+seen(t) : Nat}

# A first answer is always written.
law a_first_answer_is_written:
  for now: K.Ballot
  {K.changes(None{}, now) == True{} : Bool}

# Sending the same answer again writes nothing.
law the_same_answer_changes_nothing:
  for b: K.Ballot
  {K.changes(Some{b}, b) == False{} : Bool}

# A changed answer takes back exactly what the old one gave. The counters then
# say what a recount of the stored ballots would say.
law counters_match_a_recount:
  for before: K.Ballot
  for now: K.Ballot
  for rest: List<K.Ballot>
  {plus(K.gain(now), recount(before <> rest)) == plus(K.loss(Some{before}), recount(now <> rest)) : K.Tally}

# Nobody gains weight by voting early or late.
law order_does_not_matter:
  for x: K.Ballot
  for y: K.Ballot
  for rest: List<K.Ballot>
  {recount(x <> y <> rest) == recount(y <> x <> rest) : K.Tally}
