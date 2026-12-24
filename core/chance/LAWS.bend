import Base
import ./kernel.bend as K

# These laws concern how votes are dealt and what luck may decide. How strongly
# people differ in a direction is measured in TypeScript.

# Words the laws use. The Worker never calls these.

def one(v: K.Ballot) -> K.Box:
  match v:
    case K.Agree{}:
      K.Box{1n, 0n, 0n}
    case K.Disagree{}:
      K.Box{0n, 1n, 0n}
    case K.Pass{}:
      K.Box{0n, 0n, 1n}

def plus(x: K.Box, y: K.Box) -> K.Box:
  match x y:
    case K.Box{a, d, p} K.Box{e, f, g}:
      K.Box{Nat.add(a, e), Nat.add(d, f), Nat.add(p, g)}

def recount(vs: List<&2, K.Ballot>) -> K.Box:
  match vs:
    case Nil{}:
      K.Box{0n, 0n, 0n}
    case Con{v, rest}:
      plus(one(v), recount(rest))

def put_back(d: K.Dealt) -> K.Box:
  match d:
    case K.Dealt{v, rest}:
      plus(one(v), rest)

def given(d: K.Dealt) -> K.Ballot:
  match d:
    case K.Dealt{v, rest}:
      v

def kept(d: K.Dealt) -> K.Box:
  match d:
    case K.Dealt{v, rest}:
      rest

# The votes that these numbers deal, one after the other.
def hand_out(numbers: List<&2, Nat>, +b: K.Box) -> List<&2, K.Ballot>:
  match numbers:
    case Nil{}:
      []
    case Con{n, rest}:
      +d = K.deal(b, n)
      given(d) <> hand_out(rest, kept(d))

# DEALING

# Any number names a vote that is still in the box.
law a_number_names_a_vote:
  for +b: K.Box
  for +number: Nat
  for some: {Nat.is_lt(0n, K.left(b)) == True{} : Bool}
  {Nat.is_lt(Nat.mod(number, K.left(b)), K.left(b)) == True{} : Bool}

# Every vote has one number of its own, so each is as likely to come as any other.
law the_first_numbers_agree:
  for +i: Nat
  for +a: Nat
  for +d: Nat
  for +p: Nat
  for inside: {Nat.is_lt(i, a) == True{} : Bool}
  {K.vote(K.Box{a, d, p}, i) == K.Agree{} : K.Ballot}

law the_next_numbers_disagree:
  for +i: Nat
  for +a: Nat
  for +d: Nat
  for +p: Nat
  for inside: {Nat.is_lt(i, d) == True{} : Bool}
  {K.vote(K.Box{a, d, p}, Nat.add(i, a)) == K.Disagree{} : K.Ballot}

law the_last_numbers_pass:
  for +i: Nat
  for +a: Nat
  for +d: Nat
  for +p: Nat
  {K.vote(K.Box{a, d, p}, Nat.add(i, Nat.add(d, a))) == K.Pass{} : K.Ballot}

# A deal takes one vote out of the box, and changes no other.
law a_deal_moves_one_vote:
  for +b: K.Box
  for +number: Nat
  for some: {Nat.is_lt(0n, K.left(b)) == True{} : Bool}
  {put_back(K.deal(b, number)) == b : K.Box}

# Whatever the numbers, a statement ends with as many votes of each kind as before.
law every_statement_keeps_its_counts:
  for +numbers: List<&2, Nat>
  for +b: K.Box
  for +everybody: {List.length(&2, Nat, numbers) == K.left(b) : Nat}
  {recount(hand_out(numbers, b)) == b : K.Box}

# Whoever answered a statement gets one vote on it, and nobody else does.
law everybody_who_answered_gets_one_vote:
  for +numbers: List<&2, Nat>
  for +b: K.Box
  {List.length(&2, K.Ballot, hand_out(numbers, b)) == List.length(&2, Nat, numbers) : Nat}

# COUNTING

law a_tie_counts_for_luck:
  for +dealt: F32
  for +real: F32
  {K.matches(dealt, real) == Bool.not(F32.is_lt(dealt, real)) : Bool}

law a_match_is_counted:
  for n: Nat
  for f: Nat
  for s: Nat
  {K.count(K.Luck{n, f, s}, True{}, True{}) == K.Luck{1n+n, 1n+f, 1n+s} : K.Luck}

law a_deal_without_a_match_is_counted_too:
  for n: Nat
  for f: Nat
  for s: Nat
  {K.count(K.Luck{n, f, s}, False{}, False{}) == K.Luck{1n+n, f, s} : K.Luck}

# DECIDING

# Groups are never shown before all 99 deals were seen.
law no_groups_before_the_last_deal:
  for +n: Nat
  for +f: Nat
  for +s: Nat
  for +groups: Nat
  for early: {Nat.is_lt(n, 99n) == True{} : Bool}
  {K.most(K.Luck{n, f, s}, groups) == 1n : Nat}

# If luck does as well as the real votes even once, no groups appear.
law one_match_keeps_everybody_together:
  for +n: Nat
  for +f: Nat
  for +s: Nat
  for +groups: Nat
  for new: {Nat.is_ge(groups, 2n) == False{} : Bool}
  {K.most(K.Luck{n, 1n+f, s}, groups) == 1n : Nat}

# Groups that are already on the map go when luck does as well ten times.
law ten_matches_bring_everybody_together:
  for +n: Nat
  for +f: Nat
  for +s: Nat
  for +groups: Nat
  {K.most(K.Luck{n, Nat.add(10n, f), s}, groups) == 1n : Nat}

# Two directions are needed to tell three groups apart. Luck decides about the
# second one in the same way.
law one_match_keeps_a_third_group_away:
  for +n: Nat
  for +f: Nat
  for +s: Nat
  for +groups: Nat
  for new: {Nat.is_ge(groups, 3n) == False{} : Bool}
  {Nat.is_le(K.most(K.Luck{n, f, 1n+s}, groups), 2n) == True{} : Bool}

law ten_matches_end_a_third_group:
  for +n: Nat
  for +f: Nat
  for +s: Nat
  for +groups: Nat
  {Nat.is_le(K.most(K.Luck{n, f, Nat.add(10n, s)}, groups), 2n) == True{} : Bool}

# The rules are not empty: luck that never matches leaves every number open.
law without_a_match_groups_may_appear:
  for +groups: Nat
  {K.most(K.Luck{99n, 0n, 0n}, groups) == 5n : Nat}

# Another match never allows more groups.
law luck_never_adds_groups:
  for +n: Nat
  for +f: Nat
  for +s: Nat
  for +groups: Nat
  {Nat.is_le(K.most(K.Luck{n, 1n+f, s}, groups), K.most(K.Luck{n, f, s}, groups)) == True{} : Bool}

law luck_never_adds_a_third_group:
  for +n: Nat
  for +f: Nat
  for +s: Nat
  for +groups: Nat
  {Nat.is_le(K.most(K.Luck{n, f, 1n+s}, groups), K.most(K.Luck{n, f, s}, groups)) == True{} : Bool}

# Groups that would appear on a new map are never taken from an old one.
law what_may_appear_may_stay:
  for +n: Nat
  for +f: Nat
  for +s: Nat
  for +groups: Nat
  {Nat.is_le(K.most(K.Luck{n, f, s}, 0n), K.most(K.Luck{n, f, s}, groups)) == True{} : Bool}

# Dealing may stop before the end only when no later deal could change the answer.
law dealing_stops_when_the_answer_is_settled:
  for +n: Nat
  for +f: Nat
  for +s: Nat
  for +groups: Nat
  for +later: Nat
  for +matched: Nat
  for +second: Nat
  for early: {Nat.is_lt(n, 99n) == True{} : Bool}
  for stopped: {K.undecided(K.Luck{n, f, s}, groups) == False{} : Bool}
  {K.most(K.Luck{Nat.add(later, n), Nat.add(matched, f), second}, groups) == 1n : Nat}
