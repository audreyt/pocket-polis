import Base
import ./LAWS.bend as L
import ./kernel.bend as K

def L.foreign_refused(site, embed):
  {==}

def L.outside_refused(embed):
  {==}

def L.cli_allowed(embed):
  {==}

def L.local_allowed(site, embed):
  {==}

def L.embed_scoped(site, allowed):
  {==}

def L.expired(end, late):
  match end:
    case 0n:
      match late:
        case 0n: {==}
        case 1n+p: {==}
    case 1n+p: L.expired(p, late)

def L.wrong_poll(end, now):
  {==}

def L.wrong_person(end, now):
  {==}

def L.unsigned(valid):
  match valid:
    case False{}: {==}
    case True{}: {==}

def L.last_second(now):
  match now:
    case 0n: {==}
    case 1n+p: L.last_second(p)

def L.anonymous(configured, a, b):
  match configured:
    case True{}: {==}
    case False{}: {==}

def L.disabled(supplied, a, b):
  {==}

def L.unmatched():
  {==}

def L.rotation():
  {==}

def L.public_only():
  {==}

def L.no_escalation():
  {==}

def L.hidden_fields():
  {==}

def L.no_point(supplied):
  {==}

def L.challenge_required():
  {==}

def L.no_remint(challenge):
  {==}

def L.answered_excluded(before, after):
  match before:
    case Nil{}: {==}
    case Con{K.Answered{}, rest}: L.answered_excluded(rest, after)
    case Con{K.Left{i, v}, rest}:
      %L.answered_excluded(rest, after) : {K.remaining(List.append(&2, K.Row, K.Left{i, v} <> rest, K.Answered{} <> after)) == K.Ticket{i, K.weight(v)} <> _ : +List<K.Ticket>}
      {==}

law add_succ:
  for a: Nat
  for b: Nat
  {Nat.add(a, 1n+b) == 1n+Nat.add(a, b) : Nat}
def add_succ(a, b):
  match a:
    case 0n: {==}
    case 1n+p:
      %add_succ(p, b) : {1n+Nat.add(p, 1n+b) == 1n+_ : Nat}
      {==}

def L.progress(xs):
  match xs:
    case Nil{}: {==}
    case Con{K.Answered{}, rest}:
      %L.progress(rest) : {1n+Nat.add(K.answered(rest), List.length(&2, K.Ticket, K.remaining(rest))) == 1n+_ : Nat}
      {==}
    case Con{K.Left{i, v}, rest}:
      %L.progress(rest) : {Nat.add(K.answered(rest), 1n+List.length(&2, K.Ticket, K.remaining(rest))) == 1n+_ : Nat}
      add_succ(K.answered(rest), List.length(&2, K.Ticket, K.remaining(rest)))

def L.always_draw(head, rest, n):
  {==}

def L.finished(n):
  {==}

law same:
  for i: Nat
  {Nat.is_eq(i, i) == True{} : Bool}
def same(i):
  match i:
    case 0n: {==}
    case 1n+p: same(p)

law or_true:
  for b: Bool
  {Bool.or(b, True{}) == True{} : Bool}
def or_true(b):
  match b:
    case True{}: {==}
    case False{}: {==}

law either:
  for b: Bool
  for +i: Nat
  for w: Nat
  for +xs: +List<K.Ticket>
  for +j: Nat
  for e: {L.contains(xs, j) == True{} : Bool}
  {L.contains(K.Ticket{i, w} <> xs, Bool.pick(Nat, b, i, j)) == True{} : Bool}
def either(b, i, w, xs, j, e):
  match b:
    case True{}:
      %Equal.sym(Bool, Nat.is_eq(i, i), True{}, same(i)) : {Bool.or(_, L.contains(xs, i)) == True{} : Bool}
      {==}
    case False{}:
      %Equal.sym(Bool, L.contains(xs, j), True{}, e) : {Bool.or(Nat.is_eq(j, i), _) == True{} : Bool}
      or_true(Nat.is_eq(j, i))

def L.real_candidate(rest, head, n):
  match rest head:
    case Nil{} K.Ticket{i, w}:
      %Equal.sym(Bool, Nat.is_eq(i, i), True{}, same(i)) : {Bool.or(_, False{}) == True{} : Bool}
      {==}
    case Con{next, tail} K.Ticket{i, w}:
      either(Nat.is_lt(n, w), i, w, next <> tail, K.choose(tail, next, Nat.sub(n, w)), L.real_candidate(tail, next, Nat.sub(n, w)))

law first:
  for i: Nat
  for v: Nat
  for xs: +List<K.Ticket>
  {K.choose(xs, K.Ticket{i, K.weight(v)}, 0n) == i : Nat}
def first(i, v, xs):
  match xs:
    case Nil{}: {==}
    case Con{head, rest}: {==}

def L.first_ticket(i, votes, rest):
  %first(i, votes, K.remaining(rest)) : {Some{K.choose(K.remaining(rest), K.Ticket{i, K.weight(votes)}, 0n)} == Some{_} : Maybe<Nat>}
  {==}

law reflexive:
  for a: Nat
  {Nat.is_le(a, a) == True{} : Bool}
def reflexive(a):
  match a:
    case 0n: {==}
    case 1n+p: reflexive(p)

law below_next:
  for a: Nat
  {Nat.is_le(a, 1n+a) == True{} : Bool}
def below_next(a):
  match a:
    case 0n: {==}
    case 1n+p: below_next(p)

def contradiction(b: Bool) -> Type:
  match b:
    case False{}: Unit
    case True{}: Empty

def impossible(e: {False{} == True{} : Bool}, b: Bool) -> {b == True{} : Bool}:
  Empty.absurd({b == True{} : Bool}, (%e : contradiction(_); Unit{}))

law trans:
  for a: Nat
  for b: Nat
  for c: Nat
  for ab: {Nat.is_le(a, b) == True{} : Bool}
  for bc: {Nat.is_le(b, c) == True{} : Bool}
  {Nat.is_le(a, c) == True{} : Bool}
def trans(a, b, c, ab, bc):
  match a b c:
    case 0n _ 0n: {==}
    case 0n _ 1n+z: {==}
    case 1n+x 0n _: impossible(ab, Nat.is_le(1n+x, c))
    case 1n+x 1n+y 0n: bc
    case 1n+x 1n+y 1n+z: trans(x, y, z, ab, bc)

# In Base's long division n ticks remain; m ticks precede the next
# increment of quotient d. The next cycle has length m+r+1.
def q(n: Nat, m: Nat, d: Nat, r: Nat) -> Nat:
  Nat.div.go(Nat.divmod.go(n, m, d, r))

law one_more:
  for +n: Nat
  for +m: Nat
  for +d: Nat
  for +r: Nat
  {Nat.is_le(q(n, m, d, r), q(1n+n, m, d, r)) == True{} : Bool}
def one_more(n, m, d, r):
  match n m:
    case 0n 0n: below_next(d)
    case 0n 1n+p: reflexive(d)
    case 1n+k 0n: one_more(k, r, 1n+d, 0n)
    case 1n+k 1n+p: one_more(k, p, d, 1n+r)

# Crediting the next increment immediately and restarting a whole cycle
# cannot leave the counter behind its old schedule.
law early:
  for +n: Nat
  for +m: Nat
  for +d: Nat
  for +r: Nat
  {Nat.is_le(q(n, m, d, r), q(n, Nat.add(m, r), 1n+d, 0n)) == True{} : Bool}
def early(n, m, d, r):
  match n m:
    case 0n _: below_next(d)
    case 1n+k 0n: one_more(k, r, 1n+d, 0n)
    case 1n+k 1n+p:
      %add_succ(p, r) : {Nat.is_le(q(k, p, d, 1n+r), q(1n+k, _, 1n+d, 0n)) == True{} : Bool}
      trans(q(k, p, d, 1n+r), q(k, Nat.add(p, 1n+r), 1n+d, 0n), q(1n+k, Nat.add(p, 1n+r), 1n+d, 0n),
        early(k, p, d, 1n+r), one_more(k, Nat.add(p, 1n+r), 1n+d, 0n))

law add_zero:
  for a: Nat
  {Nat.add(a, 0n) == a : Nat}
def add_zero(a):
  match a:
    case 0n: {==}
    case 1n+p:
      %add_zero(p) : {1n+Nat.add(p, 0n) == 1n+_ : Nat}
      {==}

# Compare two schedules. While both count down the gap is unchanged.
# At the faster reset, even crediting the slower one early cannot beat it.
law reset_slower:
  for +k: Nat
  for +g: Nat
  for +d: Nat
  for +r: Nat
  for step: {Nat.is_le(q(k, 1n+Nat.add(g, r), 1n+d, 0n), q(k, r, 1n+d, 0n)) == True{} : Bool}
  {Nat.is_le(q(k, Nat.add(g, 1n+r), 1n+d, 0n), q(k, r, 1n+d, 0n)) == True{} : Bool}
def reset_slower(k, g, d, r, step):
  %Equal.sym(Nat, Nat.add(g, 1n+r), 1n+Nat.add(g, r), add_succ(g, r)) : {Nat.is_le(q(k, _, 1n+d, 0n), q(k, r, 1n+d, 0n)) == True{} : Bool}
  step

law slower:
  for +n: Nat
  for +m: Nat
  for +d: Nat
  for +r: Nat
  for +gap: Nat
  {Nat.is_le(q(n, Nat.add(gap, m), d, r), q(n, m, d, r)) == True{} : Bool}
def slower(n, m, d, r, gap):
  match n m:
    case 0n _: reflexive(d)
    case 1n+k 1n+p:
      %Equal.sym(Nat, Nat.add(gap, 1n+p), 1n+Nat.add(gap, p), add_succ(gap, p)) : {Nat.is_le(q(1n+k, _, d, r), q(k, p, d, 1n+r)) == True{} : Bool}
      slower(k, p, d, 1n+r, gap)
    case 1n+k 0n:
      match gap:
        case 0n: reflexive(q(k, r, 1n+d, 0n))
        case 1n+g:
          %Equal.sym(Nat, Nat.add(g, 0n), g, add_zero(g)) : {Nat.is_le(q(k, _, d, 1n+r), q(k, r, 1n+d, 0n)) == True{} : Bool}
          trans(q(k, g, d, 1n+r), q(k, Nat.add(g, 1n+r), 1n+d, 0n), q(k, r, 1n+d, 0n),
            early(k, g, d, 1n+r), reset_slower(k, g, d, r, slower(k, r, 1n+d, 0n, 1n+g)))

def L.fewer_votes_favoured(votes, gap):
  slower(4294967295n, votes, 0n, 0n, gap)

def L.positive_weight(votes):
  {==}

def L.bypass(get, auth):
  {==}

def L.personal_private():
  {==}

def L.restricted(cookie, vary):
  {==}

def L.bad_pin(current, fallback):
  {==}

def L.refreshing():
  {==}

def L.no_alias(tail):
  {==}

def L.missing_override(fallback):
  {==}

def L.zero_cursor():
  {==}

def L.directory_default():
  {==}

def L.bounded_page(n):
  {==}

def L.new_poll():
  {==}

def L.locale_limit(extra):
  {==}

def L.clear_description():
  {==}

law at_limit:
  for n: Nat
  {Nat.is_ge(n, n) == True{} : Bool}
def at_limit(n):
  match n:
    case 0n: {==}
    case 1n+p: at_limit(p)

def L.node_budget(count):
  %Equal.sym(Bool, Nat.is_ge(count, count), True{}, at_limit(count)) : {Bool.pick(K.Check, _, K.TooMany{}, K.Proceed{}) == K.TooMany{} : K.Check}
  {==}

def L.depth_budget(n):
  match n:
    case 0n: {==}
    case 1n+p: {==}

def L.row_limit(total):
  {==}

def L.returning_voter():
  {==}

def L.pid_limit():
  {==}

def L.vote_limit():
  {==}

def L.inside_interval(n, extra, i, j, w):
  match n:
    case 0n: {==}
    case 1n+p: L.inside_interval(p, extra, i, j, w)

def L.next_interval(n, i, j, w):
  match n:
    case 0n: {==}
    case 1n+p: L.next_interval(p, i, j, w)
