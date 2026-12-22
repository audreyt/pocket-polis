import Base
import ./kernel.bend as K

# A first answer is counted once, whichever way it points.
law a_first_answer_counts_once:
  for now: K.Ballot
  for t: K.Tally
  {K.seen(K.plus(K.gain(now), t)) == 1n+K.seen(t) : Nat}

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
  {K.plus(K.gain(now), K.recount(before <> rest)) == K.plus(K.loss(Some{before}), K.recount(now <> rest)) : K.Tally}

# Nobody gains weight by voting early or late.
law order_does_not_matter:
  for x: K.Ballot
  for y: K.Ballot
  for rest: List<K.Ballot>
  {K.recount(x <> y <> rest) == K.recount(y <> x <> rest) : K.Tally}
