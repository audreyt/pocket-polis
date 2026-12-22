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

# BOOLEANS

law or_true:
  for +x: Bool
  {Bool.or(x, True{}) == True{} : Bool}
def or_true(x):
  match x:
    case True{}:
      {==}
    case False{}:
      {==}

law and_false:
  for +x: Bool
  {Bool.and(x, False{}) == False{} : Bool}
def and_false(x):
  match x:
    case True{}:
      {==}
    case False{}:
      {==}

law and_and_false:
  for +x: Bool
  for +y: Bool
  {Bool.and(x, Bool.and(y, False{})) == False{} : Bool}
def and_and_false(x, y):
  match x y:
    case False{} y:
      {==}
    case True{} False{}:
      {==}
    case True{} True{}:
      {==}

# SUMS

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

law add_swap:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  {Nat.add(a, Nat.add(b, c)) == Nat.add(b, Nat.add(a, c)) : Nat}
def add_swap(a, b, c):
  match a:
    case 0n:
      {==}
    case 1n+p:
      %Equal.sym(Nat, Nat.add(b, 1n+Nat.add(p, c)), 1n+Nat.add(b, Nat.add(p, c)), add_succ(b, Nat.add(p, c))) : {1n+Nat.add(p, Nat.add(b, c)) == _ : Nat}
      %add_swap(p, b, c) : {1n+Nat.add(p, Nat.add(b, c)) == 1n+_ : Nat}
      {==}

law mul_add:
  for +a: Nat
  for +d: Nat
  for +i: Nat
  {Nat.mul(Nat.add(a, d), i) == Nat.add(Nat.mul(a, i), Nat.mul(d, i)) : Nat}
def mul_add(a, d, i):
  match a:
    case 0n:
      {==}
    case 1n+p:
      %Equal.sym(Nat, Nat.add(Nat.add(i, Nat.mul(p, i)), Nat.mul(d, i)), Nat.add(i, Nat.add(Nat.mul(p, i), Nat.mul(d, i))), add_assoc(i, Nat.mul(p, i), Nat.mul(d, i))) : {Nat.add(i, Nat.mul(Nat.add(p, d), i)) == _ : Nat}
      %mul_add(p, d, i) : {Nat.add(i, Nat.mul(Nat.add(p, d), i)) == Nat.add(i, _) : Nat}
      {==}

# ORDER

law le_refl:
  for +a: Nat
  {Nat.is_le(a, a) == True{} : Bool}
def le_refl(a):
  match a:
    case 0n:
      {==}
    case 1n+p:
      le_refl(p)

law zero_le:
  for +a: Nat
  {Nat.is_le(0n, a) == True{} : Bool}
def zero_le(a):
  match a:
    case 0n:
      {==}
    case 1n+p:
      {==}

law le_add:
  for +a: Nat
  for +b: Nat
  {Nat.is_le(a, Nat.add(a, b)) == True{} : Bool}
def le_add(a, b):
  match a:
    case 0n:
      zero_le(b)
    case 1n+p:
      le_add(p, b)

law le_succ:
  for +a: Nat
  for +b: Nat
  for e: {Nat.is_le(a, b) == True{} : Bool}
  {Nat.is_le(a, 1n+b) == True{} : Bool}
def le_succ(a, b, e):
  match a b:
    case 0n b:
      {==}
    case 1n+ap 0n:
      Empty.absurd({Nat.is_le(1n+ap, 1n) == True{} : Bool}, clash(e))
    case 1n+ap 1n+bp:
      le_succ(ap, bp, e)

law le_add_r:
  for +d: Nat
  for +a: Nat
  {Nat.is_le(a, Nat.add(d, a)) == True{} : Bool}
def le_add_r(d, a):
  match d:
    case 0n:
      le_refl(a)
    case 1n+p:
      le_succ(a, Nat.add(p, a), le_add_r(p, a))

law le_trans:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  for e1: {Nat.is_le(a, b) == True{} : Bool}
  for e2: {Nat.is_le(b, c) == True{} : Bool}
  {Nat.is_le(a, c) == True{} : Bool}
def le_trans(a, b, c, e1, e2):
  match a b c:
    case 0n b 0n:
      {==}
    case 0n b 1n+cp:
      {==}
    case 1n+ap 0n c:
      Empty.absurd({Nat.is_le(1n+ap, c) == True{} : Bool}, clash(e1))
    case 1n+ap 1n+bp 0n:
      Empty.absurd({Nat.is_le(1n+ap, 0n) == True{} : Bool}, clash(e2))
    case 1n+ap 1n+bp 1n+cp:
      le_trans(ap, bp, cp, e1, e2)

law le_add_left:
  for +k: Nat
  for +x: Nat
  for +y: Nat
  for e: {Nat.is_le(x, y) == True{} : Bool}
  {Nat.is_le(Nat.add(k, x), Nat.add(k, y)) == True{} : Bool}
def le_add_left(k, x, y, e):
  match k:
    case 0n:
      e
    case 1n+p:
      le_add_left(p, x, y, e)

law le_mid:
  for +m: Nat
  for +d: Nat
  for +o: Nat
  {Nat.is_le(Nat.add(m, o), Nat.add(Nat.add(m, d), o)) == True{} : Bool}
def le_mid(m, d, o):
  match m:
    case 0n:
      le_add_r(d, o)
    case 1n+p:
      le_mid(p, d, o)

law succ_not_le:
  for +a: Nat
  {Nat.is_le(1n+a, a) == False{} : Bool}
def succ_not_le(a):
  match a:
    case 0n:
      {==}
    case 1n+p:
      succ_not_le(p)

law gt_add:
  for +c: Nat
  for +over: Nat
  {Nat.is_le(1n+Nat.add(c, over), c) == False{} : Bool}
def gt_add(c, over):
  match c:
    case 0n:
      {==}
    case 1n+p:
      gt_add(p, over)

law gt_add_r:
  for +m: Nat
  for +a: Nat
  {Nat.is_le(1n+Nat.add(a, m), m) == False{} : Bool}
def gt_add_r(m, a):
  match m:
    case 0n:
      {==}
    case 1n+p:
      %Equal.sym(Nat, Nat.add(a, 1n+p), 1n+Nat.add(a, p), add_succ(a, p)) : {Nat.is_le(_, p) == False{} : Bool}
      gt_add_r(p, a)

law le_weaken:
  for +a: Nat
  for +m: Nat
  for +d: Nat
  {Bool.or(Bool.not(Nat.is_le(Nat.add(a, d), m)), Nat.is_le(a, m)) == True{} : Bool}
def le_weaken(a, m, d):
  match a m:
    case 0n 0n:
      or_true(Bool.not(Nat.is_le(d, 0n)))
    case 0n 1n+mp:
      or_true(Bool.not(Nat.is_le(d, 1n+mp)))
    case 1n+ap 0n:
      {==}
    case 1n+ap 1n+mp:
      le_weaken(ap, mp, d)

law min_le_l:
  for +a: Nat
  for +b: Nat
  {Nat.is_le(Nat.min(a, b), a) == True{} : Bool}
def min_le_l(a, b):
  match a b:
    case 0n b:
      {==}
    case 1n+ap 0n:
      {==}
    case 1n+ap 1n+bp:
      min_le_l(ap, bp)

law min_le_r:
  for +a: Nat
  for +b: Nat
  {Nat.is_le(Nat.min(a, b), b) == True{} : Bool}
def min_le_r(a, b):
  match a b:
    case 0n 0n:
      {==}
    case 0n 1n+bp:
      {==}
    case 1n+ap 0n:
      {==}
    case 1n+ap 1n+bp:
      min_le_r(ap, bp)

# DIFFERENCES

law sub_add:
  for +a: Nat
  for +b: Nat
  {Nat.sub(Nat.add(a, b), a) == b : Nat}
def sub_add(a, b):
  match a b:
    case 0n 0n:
      {==}
    case 0n 1n+bp:
      {==}
    case 1n+ap b:
      sub_add(ap, b)

law sub_le:
  for +n: Nat
  for +s: Nat
  for e: {Nat.is_le(n, s) == True{} : Bool}
  {Nat.sub(n, s) == 0n : Nat}
def sub_le(n, s, e):
  match n s:
    case 0n s:
      {==}
    case 1n+np 0n:
      Empty.absurd({1n+np == 0n : Nat}, clash(e))
    case 1n+np 1n+sp:
      sub_le(np, sp, e)

# DAYS

law eq_refl:
  for +d: Nat
  {Nat.is_eq(d, d) == True{} : Bool}
def eq_refl(d):
  match d:
    case 0n:
      {==}
    case 1n+p:
      eq_refl(p)

law eq_later:
  for +d: Nat
  for +n: Nat
  {Nat.is_eq(d, 1n+Nat.add(d, n)) == False{} : Bool}
def eq_later(d, n):
  match d:
    case 0n:
      {==}
    case 1n+p:
      eq_later(p, n)

law eq_ahead:
  for +t: Nat
  for +n: Nat
  {Nat.is_eq(1n+Nat.add(t, n), t) == False{} : Bool}
def eq_ahead(t, n):
  match t:
    case 0n:
      {==}
    case 1n+p:
      eq_ahead(p, n)

# THE CEILING

law grant_from_zero:
  for +a: Nat
  for +c: Nat
  for +b: Bool
  for e: {Nat.is_le(a, c) == b : Bool}
  {L.within(K.grant(b, 0n, a), c) == True{} : Bool}
def grant_from_zero(a, c, b, e):
  match b:
    case True{}:
      e
    case False{}:
      {==}

law grant_step:
  for +b: Bool
  for +h: Nat
  for +a: Nat
  for +c: Nat
  {L.within(K.grant(b, h, a), c) == L.within(K.grant(b, 1n+h, a), 1n+c) : Bool}
def grant_step(b, h, a, c):
  match b:
    case True{}:
      {==}
    case False{}:
      {==}

def L.a_grant_never_passes_the_ceiling(held, ceiling, ask):
  match held ceiling:
    case 0n 0n:
      grant_from_zero(ask, 0n, Nat.is_le(ask, 0n), {==})
    case 0n 1n+c:
      grant_from_zero(ask, 1n+c, Nat.is_le(ask, 1n+c), {==})
    case 1n+h 0n:
      {==}
    case 1n+h 1n+c:
      %grant_step(K.fits(h, c, ask), h, ask, c) : {_ == True{} : Bool}
      L.a_grant_never_passes_the_ceiling(h, c, ask)

law open_within:
  for +ceiling: Nat
  for +held: Nat
  for +ask: Nat
  {L.within(K.open(ceiling, held, ask), ceiling) == True{} : Bool}
def open_within(ceiling, held, ask):
  match ceiling:
    case 0n:
      {==}
    case 1n+c:
      L.a_grant_never_passes_the_ceiling(held, 1n+c, ask)

def L.a_day_never_passes_the_ceiling(row, today, ceiling, ask):
  match row:
    case K.Absent{}:
      open_within(ceiling, 0n, ask)
    case K.Broken{}:
      {==}
    case K.Held{day, reserved}:
      open_within(ceiling, K.carried(Nat.is_eq(day, today), reserved), ask)

law whole_side:
  for +g1: K.Grant
  for +g2: K.Grant
  for +c: Nat
  for e: {L.within(g1, c) == True{} : Bool}
  {L.within(L.whole_of(K.together(g1, g2)), c) == True{} : Bool}
def whole_side(g1, g2, c, e):
  match g1 g2:
    case K.Refused{} K.Refused{}:
      {==}
    case K.Refused{} K.Granted{b}:
      {==}
    case K.Granted{a} K.Refused{}:
      {==}
    case K.Granted{a} K.Granted{b}:
      e

law scope_side:
  for +g1: K.Grant
  for +g2: K.Grant
  for +c: Nat
  for e: {L.within(g2, c) == True{} : Bool}
  {L.within(L.scope_of(K.together(g1, g2)), c) == True{} : Bool}
def scope_side(g1, g2, c, e):
  match g1 g2:
    case K.Refused{} K.Refused{}:
      {==}
    case K.Refused{} K.Granted{b}:
      {==}
    case K.Granted{a} K.Refused{}:
      {==}
    case K.Granted{a} K.Granted{b}:
      e

law widen:
  for +g: K.Grant
  for +m: Nat
  for +n: Nat
  for e1: {L.within(g, m) == True{} : Bool}
  for e2: {Nat.is_le(m, n) == True{} : Bool}
  {L.within(g, n) == True{} : Bool}
def widen(g, m, n, e1, e2):
  match g:
    case K.Refused{}:
      {==}
    case K.Granted{r}:
      le_trans(r, m, n, e1, e2)

law narrow_le_scope:
  for +b: Bool
  for +s: Nat
  for +w: Nat
  {Nat.is_le(K.narrow(b, s, w), s) == True{} : Bool}
def narrow_le_scope(b, s, w):
  match b:
    case True{}:
      min_le_l(s, w)
    case False{}:
      zero_le(s)

law narrow_le_whole:
  for +b: Bool
  for +s: Nat
  for +w: Nat
  {Nat.is_le(K.narrow(b, s, w), w) == True{} : Bool}
def narrow_le_whole(b, s, w):
  match b:
    case True{}:
      min_le_r(s, w)
    case False{}:
      zero_le(w)

def L.the_deployment_never_passes_its_ceiling(whole, scope, today, w, s, l, ask):
  whole_side(K.reserve(whole, today, w, ask), K.reserve(scope, today, K.narrowed(s, w, l), ask), w, L.a_day_never_passes_the_ceiling(whole, today, w, ask))

def L.a_scope_never_passes_its_ceiling(whole, scope, today, w, s, l, ask):
  scope_side(K.reserve(whole, today, w, ask), K.reserve(scope, today, K.narrowed(s, w, l), ask), s, widen(K.reserve(scope, today, K.narrowed(s, w, l), ask), K.narrowed(s, w, l), s, L.a_day_never_passes_the_ceiling(scope, today, K.narrowed(s, w, l), ask), narrow_le_scope(Nat.is_le(s, l), s, w)))

def L.a_scope_never_passes_the_deployment_ceiling(whole, scope, today, w, s, l, ask):
  scope_side(K.reserve(whole, today, w, ask), K.reserve(scope, today, K.narrowed(s, w, l), ask), w, widen(K.reserve(scope, today, K.narrowed(s, w, l), ask), K.narrowed(s, w, l), w, L.a_day_never_passes_the_ceiling(scope, today, K.narrowed(s, w, l), ask), narrow_le_whole(Nat.is_le(s, l), s, w)))

def L.the_last_millionth_is_granted(held, room):
  %Equal.sym(Nat, Nat.sub(Nat.add(held, room), held), room, sub_add(held, room)) : {K.grant(Bool.and(Nat.is_le(held, Nat.add(held, room)), Nat.is_le(room, _)), held, room) == K.Granted{Nat.add(held, room)} : K.Grant}
  %Equal.sym(Bool, Nat.is_le(room, room), True{}, le_refl(room)) : {K.grant(Bool.and(Nat.is_le(held, Nat.add(held, room)), _), held, room) == K.Granted{Nat.add(held, room)} : K.Grant}
  %Equal.sym(Bool, Nat.is_le(held, Nat.add(held, room)), True{}, le_add(held, room)) : {K.grant(Bool.and(_, True{}), held, room) == K.Granted{Nat.add(held, room)} : K.Grant}
  {==}

def L.one_millionth_more_is_refused(held, room):
  %Equal.sym(Nat, Nat.sub(Nat.add(held, room), held), room, sub_add(held, room)) : {K.grant(Bool.and(Nat.is_le(held, Nat.add(held, room)), Nat.is_le(1n+room, _)), held, 1n+room) == K.Refused{} : K.Grant}
  %Equal.sym(Bool, Nat.is_le(1n+room, room), False{}, succ_not_le(room)) : {K.grant(Bool.and(Nat.is_le(held, Nat.add(held, room)), _), held, 1n+room) == K.Refused{} : K.Grant}
  %Equal.sym(Bool, Bool.and(Nat.is_le(held, Nat.add(held, room)), False{}), False{}, and_false(Nat.is_le(held, Nat.add(held, room)))) : {K.grant(_, held, 1n+room) == K.Refused{} : K.Grant}
  {==}

def L.what_is_left_is_the_room(held, room):
  sub_add(held, room)

def L.a_ledger_past_its_ceiling_grants_nothing(ceiling, over, ask):
  %Equal.sym(Bool, Nat.is_le(1n+Nat.add(ceiling, over), ceiling), False{}, gt_add(ceiling, over)) : {K.grant(Bool.and(_, Nat.is_le(ask, Nat.sub(ceiling, 1n+Nat.add(ceiling, over)))), 1n+Nat.add(ceiling, over), ask) == K.Refused{} : K.Grant}
  {==}

def L.a_zero_ceiling_grants_nothing(row, today, ask):
  match row:
    case K.Absent{}:
      {==}
    case K.Broken{}:
      {==}
    case K.Held{day, reserved}:
      {==}

# TOGETHER OR NOT AT ALL

def L.a_refused_deployment_leaves_the_scope_alone(scope):
  match scope:
    case K.Refused{}:
      {==}
    case K.Granted{s}:
      {==}

def L.a_refused_scope_leaves_the_deployment_alone(whole):
  match whole:
    case K.Refused{}:
      {==}
    case K.Granted{w}:
      {==}

law full_refuses:
  for +n: Nat
  for +s: Nat
  for +a: Nat
  for e: {Nat.is_le(n, s) == True{} : Bool}
  {K.open(n, s, 1n+a) == K.Refused{} : K.Grant}
def full_refuses(n, s, a, e):
  match n:
    case 0n:
      {==}
    case 1n+p:
      %Equal.sym(Nat, Nat.sub(1n+p, s), 0n, sub_le(1n+p, s, e)) : {K.grant(Bool.and(Nat.is_le(s, 1n+p), Nat.is_le(1n+a, _)), s, 1n+a) == K.Refused{} : K.Grant}
      %Equal.sym(Bool, Bool.and(Nat.is_le(s, 1n+p), False{}), False{}, and_false(Nat.is_le(s, 1n+p))) : {K.grant(_, s, 1n+a) == K.Refused{} : K.Grant}
      {==}

def L.a_full_scope_refuses_for_both(today, w, s, l, ask):
  %Equal.sym(Bool, Nat.is_eq(today, today), True{}, eq_refl(today)) : {K.together(K.open(w, 0n, 1n+ask), K.open(K.narrowed(s, w, l), K.carried(_, s), 1n+ask)) == K.Neither{} : K.Joint}
  %Equal.sym(K.Grant, K.open(K.narrowed(s, w, l), s, 1n+ask), K.Refused{}, full_refuses(K.narrowed(s, w, l), s, ask, narrow_le_scope(Nat.is_le(s, l), s, w))) : {K.together(K.open(w, 0n, 1n+ask), _) == K.Neither{} : K.Joint}
  L.a_refused_scope_leaves_the_deployment_alone(K.open(w, 0n, 1n+ask))

def L.a_full_deployment_refuses_for_both(today, w, s, l, ask):
  %Equal.sym(Bool, Nat.is_eq(today, today), True{}, eq_refl(today)) : {K.together(K.open(w, K.carried(_, w), 1n+ask), K.open(K.narrowed(s, w, l), 0n, 1n+ask)) == K.Neither{} : K.Joint}
  %Equal.sym(K.Grant, K.open(w, w, 1n+ask), K.Refused{}, full_refuses(w, w, ask, le_refl(w))) : {K.together(_, K.open(K.narrowed(s, w, l), 0n, 1n+ask)) == K.Neither{} : K.Joint}
  L.a_refused_deployment_leaves_the_scope_alone(K.open(K.narrowed(s, w, l), 0n, 1n+ask))

# THE STORED ROW

def L.an_unreadable_row_grants_nothing(today, ceiling, ask):
  {==}

def L.an_unreadable_scope_refuses_for_both(whole, today, caps, ask):
  match caps:
    case K.Caps{w, s, l}:
      L.a_refused_scope_leaves_the_deployment_alone(K.reserve(whole, today, w, ask))

def L.an_unreadable_deployment_refuses_for_both(scope, today, caps, ask):
  match caps:
    case K.Caps{+w, s, l}:
      L.a_refused_deployment_leaves_the_scope_alone(K.reserve(scope, today, K.narrowed(s, w, l), ask))

def L.a_new_day_starts_from_zero(day, later, reserved, ceiling, ask):
  %Equal.sym(Bool, Nat.is_eq(day, 1n+Nat.add(day, later)), False{}, eq_later(day, later)) : {K.open(ceiling, K.carried(_, reserved), ask) == K.open(ceiling, 0n, ask) : K.Grant}
  {==}

def L.a_row_dated_ahead_counts_for_nothing(today, ahead, reserved, ceiling, ask):
  %Equal.sym(Bool, Nat.is_eq(1n+Nat.add(today, ahead), today), False{}, eq_ahead(today, ahead)) : {K.open(ceiling, K.carried(_, reserved), ask) == K.open(ceiling, 0n, ask) : K.Grant}
  {==}

def L.the_same_day_counts_what_is_stored(day, reserved, ceiling, ask):
  %Equal.sym(Bool, Nat.is_eq(day, day), True{}, eq_refl(day)) : {K.open(1n+ceiling, K.carried(_, reserved), ask) == K.spend(reserved, 1n+ceiling, ask) : K.Grant}
  {==}

law grant_keeps:
  for +b: Bool
  for +h: Nat
  for +a: Nat
  {L.keeps(K.grant(b, h, a), h) == True{} : Bool}
def grant_keeps(b, h, a):
  match b:
    case True{}:
      le_add(h, a)
    case False{}:
      {==}

law open_keeps:
  for +ceiling: Nat
  for +h: Nat
  for +a: Nat
  {L.keeps(K.open(ceiling, h, a), h) == True{} : Bool}
def open_keeps(ceiling, h, a):
  match ceiling:
    case 0n:
      {==}
    case 1n+c:
      grant_keeps(K.fits(h, 1n+c, a), h, a)

def L.within_a_day_the_reserved_amount_never_goes_down(day, reserved, ceiling, ask):
  %Equal.sym(Bool, Nat.is_eq(day, day), True{}, eq_refl(day)) : {L.keeps(K.open(ceiling, K.carried(_, reserved), ask), reserved) == True{} : Bool}
  open_keeps(ceiling, reserved, ask)

def L.the_same_day_is_not_over(day, reserved):
  %Equal.sym(Bool, Nat.is_eq(day, day), True{}, eq_refl(day)) : {Bool.not(_) == False{} : Bool}
  {==}

def L.a_later_day_ends_the_stored_one(day, later, reserved):
  %Equal.sym(Bool, Nat.is_eq(day, 1n+Nat.add(day, later)), False{}, eq_later(day, later)) : {Bool.not(_) == True{} : Bool}
  {==}

def L.nothing_stored_ends_nothing(today):
  {==}

# THE CEILINGS

def L.a_poll_ceiling_never_passes_the_deployment(asked, whole, fallback, limit):
  min_le_r(K.bounded(asked, fallback, limit), K.bounded(whole, limit, limit))

def L.a_scope_above_the_limit_gets_nothing(whole, scope, today, w, l, over, ask):
  %Equal.sym(Bool, Nat.is_le(1n+Nat.add(l, over), l), False{}, gt_add(l, over)) : {K.together(K.reserve(whole, today, w, ask), K.reserve(scope, today, K.narrow(_, 1n+Nat.add(l, over), w), ask)) == K.Neither{} : K.Joint}
  %Equal.sym(K.Grant, K.reserve(scope, today, 0n, ask), K.Refused{}, L.a_zero_ceiling_grants_nothing(scope, today, ask)) : {K.together(K.reserve(whole, today, w, ask), _) == K.Neither{} : K.Joint}
  L.a_refused_scope_leaves_the_deployment_alone(K.reserve(whole, today, w, ask))

def L.a_setting_up_to_the_limit_is_kept(n, room, fallback):
  %Equal.sym(Bool, Nat.is_le(n, Nat.add(n, room)), True{}, le_add(n, room)) : {K.pick(_, 1n+n, fallback) == 1n+n : Nat}
  {==}

def L.zero_is_not_a_setting(fallback, limit):
  {==}

def L.a_missing_setting_takes_the_fallback(fallback, limit):
  {==}

def L.a_setting_above_the_limit_takes_the_fallback(limit, over, fallback):
  %Equal.sym(Bool, Nat.is_le(1n+Nat.add(limit, over), limit), False{}, gt_add(limit, over)) : {K.pick(_, 1n+Nat.add(limit, over), fallback) == fallback : Nat}
  {==}

law kept:
  for +n: Nat
  for +l: Nat
  for +f: Nat
  for +b: Bool
  for e: {Nat.is_le(1n+n, l) == b : Bool}
  for ef: {Nat.is_le(f, l) == True{} : Bool}
  {Nat.is_le(K.pick(b, 1n+n, f), l) == True{} : Bool}
def kept(n, l, f, b, e, ef):
  match b:
    case True{}:
      e
    case False{}:
      ef

law setting_within:
  for +n: Nat
  for +fallback: Nat
  for +limit: Nat
  {Nat.is_le(K.pick(K.usable(n, limit), n, Nat.min(fallback, limit)), limit) == True{} : Bool}
def setting_within(n, fallback, limit):
  match n:
    case 0n:
      min_le_r(fallback, limit)
    case 1n+p:
      kept(p, limit, Nat.min(fallback, limit), Nat.is_le(1n+p, limit), {==}, min_le_r(fallback, limit))

def L.no_setting_passes_the_limit(asked, fallback, limit):
  match asked:
    case None{}:
      min_le_r(fallback, limit)
    case Some{n}:
      setting_within(n, fallback, limit)

# THE PRICE

law imp_in:
  for +p: Bool
  for +c: Bool
  for +x: Bool
  for +y: Bool
  for e: {Bool.or(Bool.not(y), x) == True{} : Bool}
  {Bool.or(Bool.not(Bool.and(p, Bool.and(c, y))), Bool.and(p, Bool.and(c, x))) == True{} : Bool}
def imp_in(p, c, x, y, e):
  match p c:
    case False{} c:
      {==}
    case True{} False{}:
      {==}
    case True{} True{}:
      e

law imp_out:
  for +p: Bool
  for +c: Bool
  for +x: Bool
  for +y: Bool
  for e: {Bool.or(Bool.not(y), x) == True{} : Bool}
  {Bool.or(Bool.not(Bool.and(p, Bool.and(y, c))), Bool.and(p, Bool.and(x, c))) == True{} : Bool}
def imp_out(p, c, x, y, e):
  match p c x y:
    case False{} c x y:
      {==}
    case True{} False{} False{} False{}:
      {==}
    case True{} False{} False{} True{}:
      {==}
    case True{} False{} True{} False{}:
      {==}
    case True{} False{} True{} True{}:
      {==}
    case True{} True{} False{} False{}:
      {==}
    case True{} True{} False{} True{}:
      e
    case True{} True{} True{} False{}:
      {==}
    case True{} True{} True{} True{}:
      {==}

law dearer:
  for +g1: Bool
  for +g2: Bool
  for +rate: K.Rate
  for +u1: Nat
  for +o1: Nat
  for +u2: Nat
  for +o2: Nat
  for e: {Bool.or(Bool.not(g2), g1) == True{} : Bool}
  for h: {Nat.is_le(K.sum(rate, u1, o1), K.sum(rate, u2, o2)) == True{} : Bool}
  {L.no_cheaper(K.priced(g1, rate, u1, o1), K.priced(g2, rate, u2, o2)) == True{} : Bool}
def dearer(g1, g2, rate, u1, o1, u2, o2, e, h):
  match g1 g2:
    case True{} True{}:
      h
    case True{} False{}:
      {==}
    case False{} True{}:
      e
    case False{} False{}:
      {==}

law sum_grows_in:
  for +i: Nat
  for +o: Nat
  for +f: Nat
  for +input: Nat
  for +more: Nat
  for +output: Nat
  {Nat.is_le(K.sum(K.Tier{i, o, f}, input, output), K.sum(K.Tier{i, o, f}, Nat.add(input, more), output)) == True{} : Bool}
def sum_grows_in(i, o, f, input, more, output):
  %Equal.sym(Nat, Nat.mul(Nat.add(input, more), i), Nat.add(Nat.mul(input, i), Nat.mul(more, i)), mul_add(input, more, i)) : {Nat.is_le(Nat.add(Nat.mul(f, 1000000n), Nat.add(Nat.mul(input, i), Nat.mul(output, o))), Nat.add(Nat.mul(f, 1000000n), Nat.add(_, Nat.mul(output, o)))) == True{} : Bool}
  le_add_left(Nat.mul(f, 1000000n), Nat.add(Nat.mul(input, i), Nat.mul(output, o)), Nat.add(Nat.add(Nat.mul(input, i), Nat.mul(more, i)), Nat.mul(output, o)), le_mid(Nat.mul(input, i), Nat.mul(more, i), Nat.mul(output, o)))

law sum_grows_out:
  for +i: Nat
  for +o: Nat
  for +f: Nat
  for +input: Nat
  for +output: Nat
  for +more: Nat
  {Nat.is_le(K.sum(K.Tier{i, o, f}, input, output), K.sum(K.Tier{i, o, f}, input, Nat.add(output, more))) == True{} : Bool}
def sum_grows_out(i, o, f, input, output, more):
  %Equal.sym(Nat, Nat.mul(Nat.add(output, more), o), Nat.add(Nat.mul(output, o), Nat.mul(more, o)), mul_add(output, more, o)) : {Nat.is_le(Nat.add(Nat.mul(f, 1000000n), Nat.add(Nat.mul(input, i), Nat.mul(output, o))), Nat.add(Nat.mul(f, 1000000n), Nat.add(Nat.mul(input, i), _))) == True{} : Bool}
  le_add_left(Nat.mul(f, 1000000n), Nat.add(Nat.mul(input, i), Nat.mul(output, o)), Nat.add(Nat.mul(input, i), Nat.add(Nat.mul(output, o), Nat.mul(more, o))), le_add_left(Nat.mul(input, i), Nat.mul(output, o), Nat.add(Nat.mul(output, o), Nat.mul(more, o)), le_add(Nat.mul(output, o), Nat.mul(more, o))))

def L.a_bigger_prompt_never_costs_less(rate, input, more, output):
  match rate:
    case K.Tier{+i, +o, +f}:
      dearer(Bool.and(K.payable(K.Tier{i, o, f}), Bool.and(K.countable(output), K.countable(input))), Bool.and(K.payable(K.Tier{i, o, f}), Bool.and(K.countable(output), K.countable(Nat.add(input, more)))), K.Tier{i, o, f}, input, output, Nat.add(input, more), output, imp_in(K.payable(K.Tier{i, o, f}), K.countable(output), K.countable(input), K.countable(Nat.add(input, more)), le_weaken(input, 100000000n, more)), sum_grows_in(i, o, f, input, more, output))

def L.a_longer_answer_never_costs_less(rate, input, output, more):
  match rate:
    case K.Tier{+i, +o, +f}:
      dearer(Bool.and(K.payable(K.Tier{i, o, f}), Bool.and(K.countable(output), K.countable(input))), Bool.and(K.payable(K.Tier{i, o, f}), Bool.and(K.countable(Nat.add(output, more)), K.countable(input))), K.Tier{i, o, f}, input, output, input, Nat.add(output, more), imp_out(K.payable(K.Tier{i, o, f}), K.countable(input), K.countable(output), K.countable(Nat.add(output, more)), le_weaken(output, 100000000n, more)), sum_grows_out(i, o, f, input, output, more))

def L.a_prompt_token_costs_the_input_rate(i, o, f, input, output):
  %Equal.sym(Nat, Nat.add(Nat.add(i, Nat.mul(input, i)), Nat.mul(output, o)), Nat.add(i, Nat.add(Nat.mul(input, i), Nat.mul(output, o))), add_assoc(i, Nat.mul(input, i), Nat.mul(output, o))) : {Nat.add(Nat.mul(f, 1000000n), _) == Nat.add(i, Nat.add(Nat.mul(f, 1000000n), Nat.add(Nat.mul(input, i), Nat.mul(output, o)))) : Nat}
  add_swap(Nat.mul(f, 1000000n), i, Nat.add(Nat.mul(input, i), Nat.mul(output, o)))

def L.an_answer_token_costs_the_output_rate(i, o, f, input, output):
  %Equal.sym(Nat, Nat.add(Nat.mul(input, i), Nat.add(o, Nat.mul(output, o))), Nat.add(o, Nat.add(Nat.mul(input, i), Nat.mul(output, o))), add_swap(Nat.mul(input, i), o, Nat.mul(output, o))) : {Nat.add(Nat.mul(f, 1000000n), _) == Nat.add(o, Nat.add(Nat.mul(f, 1000000n), Nat.add(Nat.mul(input, i), Nat.mul(output, o)))) : Nat}
  add_swap(Nat.mul(f, 1000000n), o, Nat.add(Nat.mul(input, i), Nat.mul(output, o)))

def L.no_tokens_and_no_fee_cost_nothing(i, o):
  {==}

def L.a_prompt_past_counting_has_no_price(rate, over, output):
  %Equal.sym(Bool, Nat.is_le(1n+Nat.add(over, 100000000n), 100000000n), False{}, gt_add_r(100000000n, over)) : {K.priced(Bool.and(K.payable(rate), Bool.and(K.countable(output), _)), rate, 1n+Nat.add(over, 100000000n), output) == K.Beyond{} : K.Price}
  %Equal.sym(Bool, Bool.and(K.payable(rate), Bool.and(K.countable(output), False{})), False{}, and_and_false(K.payable(rate), K.countable(output))) : {K.priced(_, rate, 1n+Nat.add(over, 100000000n), output) == K.Beyond{} : K.Price}
  {==}

def L.no_price_is_the_dearest(price):
  match price:
    case K.Priced{x}:
      {==}
    case K.Beyond{}:
      {==}

# THE PROMPT

def L.the_template_is_always_counted(parts, overhead):
  match parts:
    case Nil{}:
      le_refl(overhead)
    case Con{bytes, rest}:
      le_trans(overhead, K.tokens(rest, overhead), Nat.add(bytes, K.tokens(rest, overhead)), L.the_template_is_always_counted(rest, overhead), le_add_r(bytes, K.tokens(rest, overhead)))

def L.one_more_byte_is_one_more_token(bytes, rest, overhead):
  {==}

def L.the_order_of_the_parts_does_not_matter(a, b, rest, overhead):
  add_swap(a, b, K.tokens(rest, overhead))

# THE STATEMENT LIST

def L.ids_over_the_cap_are_never_sent(count, headers, cap, over):
  %Equal.sym(Bool, Nat.is_le(1n+Nat.add(cap, over), cap), False{}, gt_add(cap, over)) : {K.cut(_, count, headers, cap) == K.Unfit{} : K.Plan}
  {==}

def L.headers_over_the_cap_send_bare_ids(count, cap, over):
  %Equal.sym(Bool, Nat.is_le(cap, cap), True{}, le_refl(cap)) : {K.cut(_, count, 1n+Nat.add(cap, over), cap) == K.Bare{} : K.Plan}
  %Equal.sym(Bool, Nat.is_le(1n+Nat.add(cap, over), cap), False{}, gt_add(cap, over)) : {K.shared(_, count, 1n+Nat.add(cap, over), cap) == K.Bare{} : K.Plan}
  {==}

def L.the_room_is_shared_equally(count, headers, room):
  %Equal.sym(Bool, Nat.is_le(headers, Nat.add(headers, room)), True{}, le_add(headers, room)) : {K.cut(_, count, headers, Nat.add(headers, room)) == K.Texts{Nat.div(room, count)} : K.Plan}
  %Equal.sym(Bool, Nat.is_le(headers, Nat.add(headers, room)), True{}, le_add(headers, room)) : {K.shared(_, count, headers, Nat.add(headers, room)) == K.Texts{Nat.div(room, count)} : K.Plan}
  %Equal.sym(Nat, Nat.sub(Nat.add(headers, room), headers), room, sub_add(headers, room)) : {K.Texts{Nat.div(_, count)} == K.Texts{Nat.div(room, count)} : K.Plan}
  {==}

# SHARES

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

law add_sub:
  for +a: Nat
  for +b: Nat
  for e: {Nat.is_le(a, b) == True{} : Bool}
  {Nat.add(a, Nat.sub(b, a)) == b : Nat}
def add_sub(a, b, e):
  match a b:
    case 0n 0n:
      {==}
    case 0n 1n+bp:
      {==}
    case 1n+ap 0n:
      Empty.absurd({Nat.add(1n+ap, Nat.sub(0n, 1n+ap)) == 0n : Nat}, clash(e))
    case 1n+ap 1n+bp:
      %add_sub(ap, bp, e) : {1n+Nat.add(ap, Nat.sub(bp, ap)) == 1n+_ : Nat}
      {==}

# While dividing, the quotient so far times the divisor, plus what was counted
# since, plus what is still to count, never grows.
law dividing_never_grows:
  for +n: Nat
  for +m: Nat
  for +d: Nat
  for +r: Nat
  {Nat.is_le(Nat.mul(Nat.div.go(Nat.divmod.go(n, m, d, r)), 1n+Nat.add(r, m)), Nat.add(n, Nat.add(r, Nat.mul(d, 1n+Nat.add(r, m))))) == True{} : Bool}
def dividing_never_grows(n, m, d, r):
  match n m:
    case 0n m:
      le_add_r(r, Nat.mul(d, 1n+Nat.add(r, m)))
    case 1n+np 0n:
      %Equal.sym(Nat, Nat.add(r, 0n), r, add_zero(r)) : {Nat.is_le(Nat.mul(Nat.div.go(Nat.divmod.go(np, r, 1n+d, 0n)), 1n+_), 1n+Nat.add(np, Nat.add(r, Nat.mul(d, 1n+_)))) == True{} : Bool}
      %add_succ(np, Nat.add(r, Nat.mul(d, 1n+r))) : {Nat.is_le(Nat.mul(Nat.div.go(Nat.divmod.go(np, r, 1n+d, 0n)), 1n+r), _) == True{} : Bool}
      dividing_never_grows(np, r, 1n+d, 0n)
    case 1n+np 1n+mp:
      %Equal.sym(Nat, Nat.add(r, 1n+mp), 1n+Nat.add(r, mp), add_succ(r, mp)) : {Nat.is_le(Nat.mul(Nat.div.go(Nat.divmod.go(np, mp, d, 1n+r)), 1n+_), 1n+Nat.add(np, Nat.add(r, Nat.mul(d, 1n+_)))) == True{} : Bool}
      %add_succ(np, Nat.add(r, Nat.mul(d, 2n+Nat.add(r, mp)))) : {Nat.is_le(Nat.mul(Nat.div.go(Nat.divmod.go(np, mp, d, 1n+r)), 2n+Nat.add(r, mp)), _) == True{} : Bool}
      dividing_never_grows(np, mp, d, 1n+r)

law shares_fit:
  for +count: Nat
  for +room: Nat
  {Nat.is_le(Nat.mul(Nat.div(room, count), count), room) == True{} : Bool}
def shares_fit(count, room):
  match count:
    case 0n:
      zero_le(room)
    case 1n+p:
      %add_zero(room) : {Nat.is_le(Nat.mul(Nat.div.go(Nat.divmod.go(room, p, 0n, 0n)), 1n+p), _) == True{} : Bool}
      dividing_never_grows(room, p, 0n, 0n)

law shared_fits:
  for +ok: Bool
  for +count: Nat
  for +bare: Nat
  for +headers: Nat
  for +cap: Nat
  for eb: {Nat.is_le(bare, cap) == True{} : Bool}
  for eh: {Nat.is_le(headers, cap) == ok : Bool}
  {Nat.is_le(L.sent(K.shared(ok, count, headers, cap), count, bare, headers), cap) == True{} : Bool}
def shared_fits(ok, count, bare, headers, cap, eb, eh):
  match ok:
    case True{}:
      %add_sub(headers, cap, eh) : {Nat.is_le(Nat.add(headers, Nat.mul(Nat.div(Nat.sub(cap, headers), count), count)), _) == True{} : Bool}
      le_add_left(headers, Nat.mul(Nat.div(Nat.sub(cap, headers), count), count), Nat.sub(cap, headers), shares_fit(count, Nat.sub(cap, headers)))
    case False{}:
      eb

law cut_fits:
  for +ok: Bool
  for +count: Nat
  for +bare: Nat
  for +headers: Nat
  for +cap: Nat
  for eb: {Nat.is_le(bare, cap) == ok : Bool}
  {Nat.is_le(L.sent(K.cut(ok, count, headers, cap), count, bare, headers), cap) == True{} : Bool}
def cut_fits(ok, count, bare, headers, cap, eb):
  match ok:
    case True{}:
      shared_fits(Nat.is_le(headers, cap), count, bare, headers, cap, eb, {==})
    case False{}:
      zero_le(cap)

def L.what_is_sent_fits_the_cap(count, bare, headers, cap):
  cut_fits(Nat.is_le(bare, cap), count, bare, headers, cap, {==})
