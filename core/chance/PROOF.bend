import Base
import ./LAWS.bend as L
import ./kernel.bend as K

# CONTRADICTION

def Off(b: Bool) -> Type:
  match b:
    case True{}:
      Empty
    case False{}:
      Unit

def clash(e: {False{} == True{} : Bool}) -> Empty:
  %e : Off(_)
  Unit{}

def Zero(n: Nat) -> Type:
  match n:
    case 0n:
      Unit
    case 1n+p:
      Empty

def not_zero(-n: Nat, e: {0n == 1n+n : Nat}) -> Empty:
  %e : Zero(_)
  Unit{}

def not_both(-b: Bool, yes: {b == True{} : Bool}, no: {b == False{} : Bool}) -> Empty:
  clash(Equal.trans(Bool, False{}, b, True{}, Equal.sym(Bool, b, False{}, no), yes))

# SUMS

law add_zero:
  for +a: Nat
  {Nat.add(a, 0n) == a : Nat}
def add_zero(a):
  match a:
    case 0n:
      {==}
    case 1n+p:
      %add_zero(p) : {1n+Nat.add(p, 0n) == 1n+_ : Nat}
      {==}

law add_succ:
  for +a: Nat
  for +b: Nat
  {Nat.add(a, 1n+b) == 1n+Nat.add(a, b) : Nat}
def add_succ(a, b):
  match a:
    case 0n:
      {==}
    case 1n+p:
      %add_succ(p, b) : {1n+Nat.add(p, 1n+b) == 1n+_ : Nat}
      {==}

law add_assoc:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  {Nat.add(Nat.add(a, b), c) == Nat.add(a, Nat.add(b, c)) : Nat}
def add_assoc(a, b, c):
  match a:
    case 0n:
      {==}
    case 1n+p:
      %add_assoc(p, b, c) : {1n+Nat.add(Nat.add(p, b), c) == 1n+_ : Nat}
      {==}

# ORDER

law below_sum:
  for +m: Nat
  for +r: Nat
  {Nat.is_lt(r, 1n+Nat.add(m, r)) == True{} : Bool}
def below_sum(m, r):
  match r:
    case 0n:
      {==}
    case 1n+q:
      %Equal.sym(Nat, Nat.add(m, 1n+q), 1n+Nat.add(m, q), add_succ(m, q)) : {Nat.is_lt(q, _) == True{} : Bool}
      below_sum(m, q)

law sum_not_below:
  for +m: Nat
  for +a: Nat
  {Nat.is_lt(Nat.add(m, a), a) == False{} : Bool}
def sum_not_below(m, a):
  match m a:
    case 0n 0n:
      {==}
    case 1n+q 0n:
      {==}
    case m 1n+b:
      %Equal.sym(Nat, Nat.add(m, 1n+b), 1n+Nat.add(m, b), add_succ(m, b)) : {Nat.is_lt(_, 1n+b) == False{} : Bool}
      sum_not_below(m, b)

# The remainder that long division carries never passes what is left to count.
law remainder_is_small:
  for +n: Nat
  for +m: Nat
  for +d: Nat
  for +r: Nat
  {Nat.is_lt(Nat.mod.go(Nat.divmod.go(n, m, d, r)), 1n+Nat.add(m, r)) == True{} : Bool}
def remainder_is_small(n, m, d, r):
  match n:
    case 0n:
      below_sum(m, r)
    case 1n+np:
      match m:
        case 0n:
          %add_zero(r) : {Nat.is_lt(Nat.mod.go(Nat.divmod.go(np, r, 1n+d, 0n)), 1n+_) == True{} : Bool}
          remainder_is_small(np, r, 1n+d, 0n)
        case 1n+mp:
          %add_succ(mp, r) : {Nat.is_lt(Nat.mod.go(Nat.divmod.go(np, mp, d, 1n+r)), 1n+_) == True{} : Bool}
          remainder_is_small(np, mp, d, 1n+r)

law a_number_is_inside:
  for +n: Nat
  for +size: Nat
  for some: {Nat.is_lt(0n, size) == True{} : Bool}
  {Nat.is_lt(Nat.mod(n, size), size) == True{} : Bool}
def a_number_is_inside(n, size, some):
  match size:
    case 0n:
      Empty.absurd({Nat.is_lt(Nat.mod(n, 0n), 0n) == True{} : Bool}, clash(some))
    case 1n+m:
      %add_zero(m) : {Nat.is_lt(Nat.mod.go(Nat.divmod.go(n, m, 0n, 0n)), 1n+_) == True{} : Bool}
      remainder_is_small(n, m, 0n, 0n)

# DEALING

def L.a_number_names_a_vote(b, number, some):
  a_number_is_inside(number, K.left(b), some)

law below_with_the_same_added:
  for +m: Nat
  for +d: Nat
  for +a: Nat
  for below: {Nat.is_lt(m, d) == True{} : Bool}
  {Nat.is_lt(Nat.add(m, a), Nat.add(d, a)) == True{} : Bool}
def below_with_the_same_added(m, d, a, below):
  match m d:
    case 0n 0n:
      Empty.absurd({Nat.is_lt(a, a) == True{} : Bool}, clash(below))
    case 0n 1n+q:
      below_sum(q, a)
    case 1n+p 0n:
      Empty.absurd({Nat.is_lt(1n+Nat.add(p, a), a) == True{} : Bool}, clash(below))
    case 1n+p 1n+q:
      below_with_the_same_added(p, q, a, below)

law past_agree:
  for +m: Nat
  for +d: Nat
  for +a: Nat
  {Nat.is_lt(Nat.add(m, Nat.add(d, a)), a) == False{} : Bool}
def past_agree(m, d, a):
  %add_assoc(m, d, a) : {Nat.is_lt(_, a) == False{} : Bool}
  sum_not_below(Nat.add(m, d), a)

def L.the_first_numbers_agree(i, a, d, p, inside):
  %Equal.sym(Bool, Nat.is_lt(i, a), True{}, inside) : {K.kind(_, Nat.is_lt(i, Nat.add(d, a))) == K.Agree{} : K.Ballot}
  {==}

def L.the_next_numbers_disagree(i, a, d, p, inside):
  +n = Nat.add(i, a)
  %Equal.sym(Bool, Nat.is_lt(n, a), False{}, sum_not_below(i, a)) : {K.kind(_, Nat.is_lt(n, Nat.add(d, a))) == K.Disagree{} : K.Ballot}
  %Equal.sym(Bool, Nat.is_lt(n, Nat.add(d, a)), True{}, below_with_the_same_added(i, d, a, inside)) : {K.kind(False{}, _) == K.Disagree{} : K.Ballot}
  {==}

def L.the_last_numbers_pass(i, a, d, p):
  +n = Nat.add(i, Nat.add(d, a))
  %Equal.sym(Bool, Nat.is_lt(n, a), False{}, past_agree(i, d, a)) : {K.kind(_, Nat.is_lt(n, Nat.add(d, a))) == K.Pass{} : K.Ballot}
  %Equal.sym(Bool, Nat.is_lt(n, Nat.add(d, a)), False{}, sum_not_below(i, Nat.add(d, a))) : {K.kind(False{}, _) == K.Pass{} : K.Ballot}
  {==}

law nothing_is_below_zero:
  for +i: Nat
  {Nat.is_lt(i, 0n) == False{} : Bool}
def nothing_is_below_zero(i):
  match i:
    case 0n:
      {==}
    case 1n+p:
      {==}

# With the vote's kind known, the box had one of that kind to give.
law the_box_had_it:
  for +x: Bool
  for +y: Bool
  for +a: Nat
  for +d: Nat
  for +p: Nat
  for +i: Nat
  for ex: {Nat.is_lt(i, a) == x : Bool}
  for ey: {Nat.is_lt(i, Nat.add(d, a)) == y : Bool}
  for inside: {Nat.is_lt(i, Nat.add(p, Nat.add(d, a))) == True{} : Bool}
  {L.plus(L.one(K.kind(x, y)), K.take(K.kind(x, y), K.Box{a, d, p})) == K.Box{a, d, p} : K.Box}
def the_box_had_it(x, y, a, d, p, i, ex, ey, inside):
  match x:
    case True{}:
      match a:
        case 0n:
          Empty.absurd({K.Box{1n, d, p} == K.Box{0n, d, p} : K.Box}, not_both(Nat.is_lt(i, 0n), ex, nothing_is_below_zero(i)))
        case 1n+q:
          {==}
    case False{}:
      match y:
        case True{}:
          match d:
            case 0n:
              Empty.absurd({K.Box{a, 1n, p} == K.Box{a, 0n, p} : K.Box}, not_both(Nat.is_lt(i, a), ey, ex))
            case 1n+q:
              {==}
        case False{}:
          match p:
            case 0n:
              Empty.absurd({K.Box{a, d, 1n} == K.Box{a, d, 0n} : K.Box}, not_both(Nat.is_lt(i, Nat.add(d, a)), inside, ey))
            case 1n+q:
              {==}

law taking_and_putting_back:
  for +b: K.Box
  for +i: Nat
  for inside: {Nat.is_lt(i, K.left(b)) == True{} : Bool}
  {L.plus(L.one(K.vote(b, i)), K.take(K.vote(b, i), b)) == b : K.Box}
def taking_and_putting_back(b, i, inside):
  match b:
    case K.Box{+a, +d, +p}:
      the_box_had_it(Nat.is_lt(i, a), Nat.is_lt(i, Nat.add(d, a)), a, d, p, i, {==}, {==}, inside)

def L.a_deal_moves_one_vote(b, number, some):
  taking_and_putting_back(b, Nat.mod(number, K.left(b)), a_number_is_inside(number, K.left(b), some))

law one_more_is_left:
  for +v: K.Ballot
  for +b: K.Box
  {K.left(L.plus(L.one(v), b)) == 1n+K.left(b) : Nat}
def one_more_is_left(v, b):
  match v b:
    case K.Agree{} K.Box{+a, +d, +p}:
      %Equal.sym(Nat, Nat.add(d, 1n+a), 1n+Nat.add(d, a), add_succ(d, a)) : {Nat.add(p, _) == 1n+Nat.add(p, Nat.add(d, a)) : Nat}
      add_succ(p, Nat.add(d, a))
    case K.Disagree{} K.Box{+a, +d, +p}:
      add_succ(p, Nat.add(d, a))
    case K.Pass{} K.Box{+a, +d, +p}:
      {==}

law an_empty_box:
  for +b: K.Box
  for none: {0n == K.left(b) : Nat}
  {K.Box{0n, 0n, 0n} == b : K.Box}
def an_empty_box(b, none):
  match b:
    case K.Box{+a, +d, 1n+p}:
      Empty.absurd({K.Box{0n, 0n, 0n} == K.Box{a, d, 1n+p} : K.Box}, not_zero(Nat.add(p, Nat.add(d, a)), none))
    case K.Box{+a, 1n+d, 0n}:
      Empty.absurd({K.Box{0n, 0n, 0n} == K.Box{a, 1n+d, 0n} : K.Box}, not_zero(Nat.add(d, a), none))
    case K.Box{1n+a, 0n, 0n}:
      Empty.absurd({K.Box{0n, 0n, 0n} == K.Box{1n+a, 0n, 0n} : K.Box}, not_zero(a, none))
    case K.Box{0n, 0n, 0n}:
      {==}

law someone_waits:
  for +n: Nat
  for +size: Nat
  for all: {1n+n == size : Nat}
  {Nat.is_lt(0n, size) == True{} : Bool}
def someone_waits(n, size, all):
  %all : {Nat.is_lt(0n, _) == True{} : Bool}
  {==}

law one_fewer_waits:
  for +n: Nat
  for +v: K.Ballot
  for +rest: K.Box
  for +b: K.Box
  for moved: {L.plus(L.one(v), rest) == b : K.Box}
  for all: {1n+n == K.left(b) : Nat}
  {n == K.left(rest) : Nat}
def one_fewer_waits(n, v, rest, b, moved, all):
  %one_more_is_left(v, rest) : {n == K.less(_) : Nat}
  %Equal.sym(K.Box, L.plus(L.one(v), rest), b, moved) : {n == K.less(K.left(_)) : Nat}
  %all : {n == K.less(_) : Nat}
  {==}

def L.every_statement_keeps_its_counts(numbers, b, everybody):
  match numbers:
    case Nil{}:
      an_empty_box(b, everybody)
    case Con{+n, +rest}:
      +size = List.length(&2, Nat, rest)
      +i = Nat.mod(n, K.left(b))
      +v = K.vote(b, i)
      +t = K.take(v, b)
      +moved = L.a_deal_moves_one_vote(b, n, someone_waits(size, K.left(b), everybody))
      %Equal.sym(K.Box, L.recount(L.hand_out(rest, t)), t, L.every_statement_keeps_its_counts(rest, t, one_fewer_waits(size, v, t, b, moved, everybody))) : {L.plus(L.one(v), _) == b : K.Box}
      moved

def L.everybody_who_answered_gets_one_vote(numbers, b):
  match numbers:
    case Nil{}:
      {==}
    case Con{+n, +rest}:
      +t = K.take(K.vote(b, Nat.mod(n, K.left(b))), b)
      %L.everybody_who_answered_gets_one_vote(rest, t) : {1n+List.length(&2, K.Ballot, L.hand_out(rest, t)) == 1n+_ : Nat}
      {==}

# COUNTING

def L.a_tie_counts_for_luck(dealt, real):
  {==}

def L.a_match_is_counted(n, f, s):
  {==}

def L.a_deal_without_a_match_is_counted_too(n, f, s):
  {==}

# DECIDING

law and_false:
  for +x: Bool
  {Bool.and(x, False{}) == False{} : Bool}
def and_false(x):
  match x:
    case True{}:
      {==}
    case False{}:
      {==}

law below_is_not_enough:
  for +a: Nat
  for +b: Nat
  for below: {Nat.is_lt(a, b) == True{} : Bool}
  {Nat.is_ge(a, b) == False{} : Bool}
def below_is_not_enough(a, b, below):
  match a b:
    case 0n 0n:
      Empty.absurd({True{} == False{} : Bool}, clash(below))
    case 0n 1n+q:
      {==}
    case 1n+p 0n:
      Empty.absurd({True{} == False{} : Bool}, clash(below))
    case 1n+p 1n+q:
      below_is_not_enough(p, q, below)

def L.no_groups_before_the_last_deal(n, f, s, groups, early):
  %Equal.sym(Bool, Nat.is_ge(n, 99n), False{}, below_is_not_enough(n, 99n, early)) : {K.supported(Bool.and(_, K.beaten(f, Nat.is_ge(groups, 2n))), K.beaten(s, Nat.is_ge(groups, 3n))) == 1n : Nat}
  {==}

# Without the first direction there is one group, whatever the second says.
law a_lost_first_direction:
  for +done: Bool
  for +first: Bool
  for +second: Bool
  for lost: {first == False{} : Bool}
  {K.supported(Bool.and(done, first), second) == 1n : Nat}
def a_lost_first_direction(done, first, second, lost):
  %Equal.sym(Bool, first, False{}, lost) : {K.supported(Bool.and(done, _), second) == 1n : Nat}
  %Equal.sym(Bool, Bool.and(done, False{}), False{}, and_false(done)) : {K.supported(_, second) == 1n : Nat}
  {==}

law a_lost_second_direction:
  for +first: Bool
  for +second: Bool
  for lost: {second == False{} : Bool}
  {Nat.is_le(K.supported(first, second), 2n) == True{} : Bool}
def a_lost_second_direction(first, second, lost):
  match first second:
    case True{} True{}:
      Empty.absurd({False{} == True{} : Bool}, clash(Equal.sym(Bool, True{}, False{}, lost)))
    case True{} False{}:
      {==}
    case False{} True{}:
      {==}
    case False{} False{}:
      {==}

law one_is_too_many:
  for +m: Nat
  for +shown: Bool
  for new: {shown == False{} : Bool}
  {K.beaten(1n+m, shown) == False{} : Bool}
def one_is_too_many(m, shown, new):
  %Equal.sym(Bool, shown, False{}, new) : {K.beaten(1n+m, _) == False{} : Bool}
  {==}

law ten_are_too_many:
  for +m: Nat
  for +shown: Bool
  {K.beaten(Nat.add(10n, m), shown) == False{} : Bool}
def ten_are_too_many(m, shown):
  match shown:
    case True{}:
      {==}
    case False{}:
      {==}

def L.one_match_keeps_everybody_together(n, f, s, groups, new):
  a_lost_first_direction(Nat.is_ge(n, 99n), K.beaten(1n+f, Nat.is_ge(groups, 2n)), K.beaten(s, Nat.is_ge(groups, 3n)), one_is_too_many(f, Nat.is_ge(groups, 2n), new))

def L.ten_matches_bring_everybody_together(n, f, s, groups):
  a_lost_first_direction(Nat.is_ge(n, 99n), K.beaten(Nat.add(10n, f), Nat.is_ge(groups, 2n)), K.beaten(s, Nat.is_ge(groups, 3n)), ten_are_too_many(f, Nat.is_ge(groups, 2n)))

def L.one_match_keeps_a_third_group_away(n, f, s, groups, new):
  a_lost_second_direction(Bool.and(Nat.is_ge(n, 99n), K.beaten(f, Nat.is_ge(groups, 2n))), K.beaten(1n+s, Nat.is_ge(groups, 3n)), one_is_too_many(s, Nat.is_ge(groups, 3n), new))

def L.ten_matches_end_a_third_group(n, f, s, groups):
  a_lost_second_direction(Bool.and(Nat.is_ge(n, 99n), K.beaten(f, Nat.is_ge(groups, 2n))), K.beaten(Nat.add(10n, s), Nat.is_ge(groups, 3n)), ten_are_too_many(s, Nat.is_ge(groups, 3n)))

law no_match_is_fine:
  for +shown: Bool
  {K.beaten(0n, shown) == True{} : Bool}
def no_match_is_fine(shown):
  match shown:
    case True{}:
      {==}
    case False{}:
      {==}

def L.without_a_match_groups_may_appear(groups):
  %Equal.sym(Bool, K.beaten(0n, Nat.is_ge(groups, 2n)), True{}, no_match_is_fine(Nat.is_ge(groups, 2n))) : {K.supported(_, K.beaten(0n, Nat.is_ge(groups, 3n))) == 5n : Nat}
  %Equal.sym(Bool, K.beaten(0n, Nat.is_ge(groups, 3n)), True{}, no_match_is_fine(Nat.is_ge(groups, 3n))) : {K.supported(True{}, _) == 5n : Nat}
  {==}

# x implies y
def implies(x: Bool, y: Bool) -> Bool:
  match x:
    case True{}:
      y
    case False{}:
      True{}

law itself:
  for +x: Bool
  {implies(x, x) == True{} : Bool}
def itself(x):
  match x:
    case True{}:
      {==}
    case False{}:
      {==}

law under_and:
  for +done: Bool
  for +x: Bool
  for +y: Bool
  for h: {implies(x, y) == True{} : Bool}
  {implies(Bool.and(done, x), Bool.and(done, y)) == True{} : Bool}
def under_and(done, x, y, h):
  match done:
    case True{}:
      h
    case False{}:
      {==}

law more_support_more_groups:
  for +a: Bool
  for +b: Bool
  for +x: Bool
  for +y: Bool
  for first: {implies(a, x) == True{} : Bool}
  for second: {implies(b, y) == True{} : Bool}
  {Nat.is_le(K.supported(a, b), K.supported(x, y)) == True{} : Bool}
def more_support_more_groups(a, b, x, y, first, second):
  match a b x y:
    case True{} True{} True{} True{}:
      {==}
    case True{} True{} True{} False{}:
      Empty.absurd({False{} == True{} : Bool}, clash(second))
    case True{} True{} False{} True{}:
      Empty.absurd({False{} == True{} : Bool}, clash(first))
    case True{} True{} False{} False{}:
      Empty.absurd({False{} == True{} : Bool}, clash(first))
    case True{} False{} True{} True{}:
      {==}
    case True{} False{} True{} False{}:
      {==}
    case True{} False{} False{} True{}:
      Empty.absurd({False{} == True{} : Bool}, clash(first))
    case True{} False{} False{} False{}:
      Empty.absurd({False{} == True{} : Bool}, clash(first))
    case False{} True{} True{} True{}:
      {==}
    case False{} True{} True{} False{}:
      {==}
    case False{} True{} False{} True{}:
      {==}
    case False{} True{} False{} False{}:
      {==}
    case False{} False{} True{} True{}:
      {==}
    case False{} False{} True{} False{}:
      {==}
    case False{} False{} False{} True{}:
      {==}
    case False{} False{} False{} False{}:
      {==}

law one_less_still_fits:
  for +m: Nat
  for +limit: Nat
  {implies(Nat.is_le(1n+m, limit), Nat.is_le(m, limit)) == True{} : Bool}
def one_less_still_fits(m, limit):
  match m limit:
    case 0n 0n:
      {==}
    case 0n 1n+0n:
      {==}
    case 0n 1n+1n+q:
      {==}
    case 1n+p 0n:
      {==}
    case 1n+p 1n+q:
      one_less_still_fits(p, q)

def L.luck_never_adds_groups(n, f, s, groups):
  +done = Nat.is_ge(n, 99n)
  +old = Nat.is_ge(groups, 2n)
  +second = K.beaten(s, Nat.is_ge(groups, 3n))
  more_support_more_groups(Bool.and(done, K.beaten(1n+f, old)), second, Bool.and(done, K.beaten(f, old)), second, under_and(done, K.beaten(1n+f, old), K.beaten(f, old), one_less_still_fits(f, K.allowance(old))), itself(second))

def L.luck_never_adds_a_third_group(n, f, s, groups):
  +first = Bool.and(Nat.is_ge(n, 99n), K.beaten(f, Nat.is_ge(groups, 2n)))
  +old = Nat.is_ge(groups, 3n)
  more_support_more_groups(first, K.beaten(1n+s, old), first, K.beaten(s, old), itself(first), one_less_still_fits(s, K.allowance(old)))

law an_old_map_is_not_judged_harder:
  for +m: Nat
  for +shown: Bool
  {implies(K.beaten(m, False{}), K.beaten(m, shown)) == True{} : Bool}
def an_old_map_is_not_judged_harder(m, shown):
  match m shown:
    case 0n True{}:
      {==}
    case 0n False{}:
      {==}
    case 1n+p True{}:
      {==}
    case 1n+p False{}:
      {==}

def L.what_may_appear_may_stay(n, f, s, groups):
  +done = Nat.is_ge(n, 99n)
  +two = Nat.is_ge(groups, 2n)
  +three = Nat.is_ge(groups, 3n)
  more_support_more_groups(Bool.and(done, K.beaten(f, False{})), K.beaten(s, False{}), Bool.and(done, K.beaten(f, two)), K.beaten(s, three), under_and(done, K.beaten(f, False{}), K.beaten(f, two), an_old_map_is_not_judged_harder(f, two)), an_old_map_is_not_judged_harder(s, three))

law one_more_is_no_better:
  for +m: Nat
  for +limit: Nat
  for lost: {Nat.is_le(m, limit) == False{} : Bool}
  {Nat.is_le(1n+m, limit) == False{} : Bool}
def one_more_is_no_better(m, limit, lost):
  match m limit:
    case 0n 0n:
      {==}
    case 0n 1n+q:
      Empty.absurd({Nat.is_le(1n, 1n+q) == False{} : Bool}, clash(Equal.sym(Bool, True{}, False{}, lost)))
    case 1n+p 0n:
      {==}
    case 1n+p 1n+q:
      one_more_is_no_better(p, q, lost)

law too_many_stay_too_many:
  for +more: Nat
  for +m: Nat
  for +limit: Nat
  for lost: {Nat.is_le(m, limit) == False{} : Bool}
  {Nat.is_le(Nat.add(more, m), limit) == False{} : Bool}
def too_many_stay_too_many(more, m, limit, lost):
  match more:
    case 0n:
      lost
    case 1n+p:
      one_more_is_no_better(Nat.add(p, m), limit, too_many_stay_too_many(p, m, limit, lost))

law stopped_because_of_luck:
  for +going: Bool
  for +first: Bool
  for early: {going == True{} : Bool}
  for stopped: {Bool.and(going, first) == False{} : Bool}
  {first == False{} : Bool}
def stopped_because_of_luck(going, first, early, stopped):
  match going:
    case True{}:
      stopped
    case False{}:
      Empty.absurd({first == False{} : Bool}, clash(early))

def L.dealing_stops_when_the_answer_is_settled(n, f, s, groups, later, matched, second, early, stopped):
  +old = Nat.is_ge(groups, 2n)
  a_lost_first_direction(Nat.is_ge(Nat.add(later, n), 99n), K.beaten(Nat.add(matched, f), old), K.beaten(second, Nat.is_ge(groups, 3n)), too_many_stay_too_many(matched, f, K.allowance(old), stopped_because_of_luck(Nat.is_lt(n, 99n), K.beaten(f, old), early, stopped)))
