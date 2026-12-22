import Base
import ./kernel.bend as K

# These laws concern the products, where every vote is added up in whole
# numbers and nothing is rounded. The floats after that, and how close an axis
# comes to the exact one, are measured and not covered here.

# Only the difference between up and down counts. Whatever a direction was
# raised by, to keep it from going below zero, drops out again.
law raising_a_direction_changes_nothing:
  for +code: Nat
  for +raise: Nat
  for +v: Nat
  for +m: Nat
  for +a: Nat
  for +b: Nat
  {K.cancel(K.lean(code, K.Level{Nat.add(raise, v), Nat.add(raise, m)}, K.Pull{a, b}, raise)) == K.cancel(K.lean(code, K.Level{v, m}, K.Pull{a, b}, 0n)) : K.Pull}

def up(p: K.Pull) -> Nat:
  match p:
    case K.Pull{a, b}:
      a

def down(p: K.Pull) -> Nat:
  match p:
    case K.Pull{a, b}:
      b

# Cancelling keeps the difference, on its own side, and leaves the other empty.
law cancelling_keeps_the_difference:
  for +a: Nat
  for +b: Nat
  {Nat.add(b, up(K.cancel(K.Pull{a, b}))) == Nat.add(a, down(K.cancel(K.Pull{a, b}))) : Nat}

law cancelling_leaves_one_side_empty:
  for +p: K.Pull
  {Nat.min(up(K.cancel(p)), down(K.cancel(p))) == 0n : Nat}

# Where a person stands does not depend on the order of their answers.
law the_order_of_answers_does_not_matter:
  for +c: Nat
  for +d: Nat
  for +l: K.Level
  for +n: K.Level
  for +p: K.Pull
  for +raise: Nat
  {K.lean(c, l, K.lean(d, n, p, raise), raise) == K.lean(d, n, K.lean(c, l, p, raise), raise) : K.Pull}

# What a statement gathers does not depend on who voted first.
law the_order_of_people_does_not_matter:
  for +c: Nat
  for +d: Nat
  for +s: K.Sums
  for +p: K.Pull
  for +q: K.Pull
  {K.add(c, K.add(d, s, q), p) == K.add(d, K.add(c, s, p), q) : K.Sums}

# Someone who passes moves a statement's average and nothing else.
def answers(s: K.Sums) -> Nat & Nat:
  match s:
    case K.Sums{a, b, c, d}:
      (a, b)

def averages(s: K.Sums) -> Nat & Nat:
  match s:
    case K.Sums{a, b, c, d}:
      (c, d)

law a_pass_adds_no_answer:
  for +s: K.Sums
  for +p: K.Pull
  {answers(K.add(1n, s, p)) == answers(s) : Nat & Nat}

# Whatever people answer, they count for the average alike.
law every_answer_counts_for_the_average:
  for +c: Nat
  for +s: K.Sums
  for +p: K.Pull
  {averages(K.add(c, s, p)) == averages(K.add(1n, s, p)) : Nat & Nat}

# To disagree is to agree with the opposite statement.
def opposite(s: K.Sums) -> K.Sums:
  match s:
    case K.Sums{a, b, c, d}:
      K.Sums{b, a, c, d}

law disagreeing_is_agreeing_with_the_opposite:
  for +s: K.Sums
  for +p: K.Pull
  {K.add(0n, opposite(s), p) == opposite(K.add(2n, s, p)) : K.Sums}

# Votes and people can be read in parts. Nobody is left out at a seam and
# nobody is counted twice.
law votes_can_be_read_in_parts:
  for +xs: List<&2, K.Vote>
  for +ys: List<&2, K.Vote>
  for +raise: Nat
  for s: K.Reading
  {K.read(List.append(&2, K.Vote, xs, ys), raise, s) == K.read(ys, raise, K.read(xs, raise, s)) : K.Reading}

law votes_can_be_credited_in_parts:
  for +xs: List<&2, K.Vote>
  for +ys: List<&2, K.Vote>
  for +p: K.Pull
  for t: Array<K.Sums>
  {K.write(List.append(&2, K.Vote, xs, ys), p, t) == K.write(ys, p, K.write(xs, p, t)) : Array<K.Sums>}

law people_can_be_read_in_parts:
  for +xs: List<&2, List<&2, K.Vote>>
  for +ys: List<&2, List<&2, K.Vote>>
  for +raise: Nat
  for s: K.Pass
  {K.everybody(List.append(&2, List<&2, K.Vote>, xs, ys), raise, s) == K.everybody(ys, raise, K.everybody(xs, raise, s)) : K.Pass}

# The search for an axis ends. It never takes more products than it is allowed.
def products(s: K.Space) -> Nat:
  match s:
    case K.Space{basis, own, links, y}:
      List.length(&2, K.Term, own)

law never_more_products_than_allowed:
  for +allowed: Nat
  for +done: Bool
  for +votes: K.Votes
  for +other: List<&2, K.Term>
  for +s: K.Space
  {Nat.is_le(products(K.grow(allowed, done, votes, other, s)), Nat.add(allowed, products(s))) == True{} : Bool}
