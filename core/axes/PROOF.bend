import Base
import ./LAWS.bend as L
import ./kernel.bend as K

# ---- Sums.

law same:
  for +a: Nat
  {a == a : Nat}
def same(a):
  {==}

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

law add_comm:
  for +a: Nat
  for +b: Nat
  {Nat.add(a, b) == Nat.add(b, a) : Nat}
def add_comm(a, b):
  match a:
    case 0n:
      Equal.sym(Nat, Nat.add(b, 0n), b, add_zero(b))
    case 1n+p:
      %Equal.sym(Nat, Nat.add(b, 1n+p), 1n+Nat.add(b, p), add_succ(b, p)) : {1n+Nat.add(p, b) == _ : Nat}
      %add_comm(p, b) : {1n+Nat.add(p, b) == 1n+_ : Nat}
      {==}

law swap_last:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  {Nat.add(Nat.add(a, b), c) == Nat.add(Nat.add(a, c), b) : Nat}
def swap_last(a, b, c):
  match a:
    case 0n:
      add_comm(b, c)
    case 1n+p:
      %swap_last(p, b, c) : {1n+Nat.add(Nat.add(p, b), c) == 1n+_ : Nat}
      {==}

law swap_first:
  for +a: Nat
  for +k: Nat
  for +z: Nat
  {Nat.add(a, Nat.add(k, z)) == Nat.add(k, Nat.add(a, z)) : Nat}
def swap_first(a, k, z):
  match a:
    case 0n:
      {==}
    case 1n+p:
      %Equal.sym(Nat, Nat.add(k, 1n+Nat.add(p, z)), 1n+Nat.add(k, Nat.add(p, z)), add_succ(k, Nat.add(p, z))) : {1n+Nat.add(p, Nat.add(k, z)) == _ : Nat}
      %swap_first(p, k, z) : {1n+Nat.add(p, Nat.add(k, z)) == 1n+_ : Nat}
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

# (r + x) + (r + y) = (r + r) + (x + y)
law pair_up:
  for +r: Nat
  for +x: Nat
  for +y: Nat
  {Nat.add(Nat.add(r, x), Nat.add(r, y)) == Nat.add(Nat.add(r, r), Nat.add(x, y)) : Nat}
def pair_up(r, x, y):
  %Equal.sym(Nat, Nat.add(Nat.add(r, r), Nat.add(x, y)), Nat.add(r, Nat.add(r, Nat.add(x, y))), add_assoc(r, r, Nat.add(x, y))) : {Nat.add(Nat.add(r, x), Nat.add(r, y)) == _ : Nat}
  %swap_first(x, r, y) : {Nat.add(Nat.add(r, x), Nat.add(r, y)) == Nat.add(r, _) : Nat}
  add_assoc(r, x, Nat.add(r, y))

# (r + x) + r = (r + r) + (x + 0)
law tuck:
  for +r: Nat
  for +x: Nat
  {Nat.add(Nat.add(r, x), r) == Nat.add(Nat.add(r, r), Nat.add(x, 0n)) : Nat}
def tuck(r, x):
  %Equal.sym(Nat, Nat.add(x, 0n), x, add_zero(x)) : {Nat.add(Nat.add(r, x), r) == Nat.add(Nat.add(r, r), _) : Nat}
  swap_last(r, x, r)

# ---- Differences.

law sub_shift:
  for +k: Nat
  for +a: Nat
  for +b: Nat
  {Nat.sub(Nat.add(k, a), Nat.add(k, b)) == Nat.sub(a, b) : Nat}
def sub_shift(k, a, b):
  match k:
    case 0n:
      {==}
    case 1n+p:
      sub_shift(p, a, b)

law both:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  for +d: Nat
  for e: {a == c : Nat}
  for f: {b == d : Nat}
  {K.Pull{a, b} == K.Pull{c, d} : K.Pull}
def both(a, b, c, d, e, f):
  %e : {K.Pull{a, b} == K.Pull{_, d} : K.Pull}
  %f : {K.Pull{a, b} == K.Pull{a, _} : K.Pull}
  {==}

law four:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  for +d: Nat
  for +e: Nat
  for +f: Nat
  for +g: Nat
  for +h: Nat
  for ae: {a == e : Nat}
  for bf: {b == f : Nat}
  for cg: {c == g : Nat}
  for dh: {d == h : Nat}
  {K.Sums{a, b, c, d} == K.Sums{e, f, g, h} : K.Sums}
def four(a, b, c, d, e, f, g, h, ae, bf, cg, dh):
  %ae : {K.Sums{a, b, c, d} == K.Sums{_, f, g, h} : K.Sums}
  %bf : {K.Sums{a, b, c, d} == K.Sums{a, _, g, h} : K.Sums}
  %cg : {K.Sums{a, b, c, d} == K.Sums{a, b, _, h} : K.Sums}
  %dh : {K.Sums{a, b, c, d} == K.Sums{a, b, c, _} : K.Sums}
  {==}

# Two sides that both grew by k differ as before.
law shifted:
  for +k: Nat
  for +a: Nat
  for +b: Nat
  for +x: Nat
  for +y: Nat
  for ex: {x == Nat.add(k, a) : Nat}
  for ey: {y == Nat.add(k, b) : Nat}
  {K.cancel(K.Pull{x, y}) == K.cancel(K.Pull{a, b}) : K.Pull}
def shifted(k, a, b, x, y, ex, ey):
  %Equal.sym(Nat, x, Nat.add(k, a), ex) : {K.cancel(K.Pull{_, y}) == K.cancel(K.Pull{a, b}) : K.Pull}
  %Equal.sym(Nat, y, Nat.add(k, b), ey) : {K.cancel(K.Pull{Nat.add(k, a), _}) == K.cancel(K.Pull{a, b}) : K.Pull}
  both(Nat.sub(Nat.add(k, a), Nat.add(k, b)), Nat.sub(Nat.add(k, b), Nat.add(k, a)), Nat.sub(a, b), Nat.sub(b, a), sub_shift(k, a, b), sub_shift(k, b, a))

# a + (k + z) with k in front, once something equal to k + z is known.
law forward:
  for +a: Nat
  for +k: Nat
  for +z: Nat
  for +w: Nat
  for e: {w == Nat.add(k, z) : Nat}
  {Nat.add(a, w) == Nat.add(k, Nat.add(a, z)) : Nat}
def forward(a, k, z, w, e):
  %Equal.sym(Nat, w, Nat.add(k, z), e) : {Nat.add(a, _) == Nat.add(k, Nat.add(a, z)) : Nat}
  swap_first(a, k, z)

law plus_nothing:
  for +k: Nat
  {k == Nat.add(k, 0n) : Nat}
def plus_nothing(k):
  Equal.sym(Nat, Nat.add(k, 0n), k, add_zero(k))

def L.raising_a_direction_changes_nothing(code, raise, v, m, a, b):
  match code:
    case 0n:
      shifted(Nat.add(raise, raise), Nat.add(a, 0n), Nat.add(b, Nat.add(v, m)), Nat.add(a, Nat.add(raise, raise)), Nat.add(b, Nat.add(Nat.add(raise, v), Nat.add(raise, m))), forward(a, Nat.add(raise, raise), 0n, Nat.add(raise, raise), plus_nothing(Nat.add(raise, raise))), forward(b, Nat.add(raise, raise), Nat.add(v, m), Nat.add(Nat.add(raise, v), Nat.add(raise, m)), pair_up(raise, v, m)))
    case 1n:
      shifted(raise, Nat.add(a, 0n), Nat.add(b, m), Nat.add(a, raise), Nat.add(b, Nat.add(raise, m)), forward(a, raise, 0n, raise, plus_nothing(raise)), forward(b, raise, m, Nat.add(raise, m), {==}))
    case 2n+x:
      shifted(Nat.add(raise, raise), Nat.add(a, Nat.add(v, 0n)), Nat.add(b, Nat.add(m, 0n)), Nat.add(a, Nat.add(Nat.add(raise, v), raise)), Nat.add(b, Nat.add(Nat.add(raise, m), raise)), forward(a, Nat.add(raise, raise), Nat.add(v, 0n), Nat.add(Nat.add(raise, v), raise), tuck(raise, v)), forward(b, Nat.add(raise, raise), Nat.add(m, 0n), Nat.add(Nat.add(raise, m), raise), tuck(raise, m)))

law either_way:
  for +a: Nat
  for +b: Nat
  {Nat.add(a, Nat.sub(b, a)) == Nat.add(b, Nat.sub(a, b)) : Nat}
def either_way(a, b):
  match a b:
    case 0n 0n:
      {==}
    case 0n 1n+q:
      %Equal.sym(Nat, Nat.add(q, 0n), q, add_zero(q)) : {1n+q == 1n+_ : Nat}
      {==}
    case 1n+p 0n:
      %add_zero(p) : {1n+Nat.add(p, 0n) == 1n+_ : Nat}
      {==}
    case 1n+p 1n+q:
      %either_way(p, q) : {1n+Nat.add(p, Nat.sub(q, p)) == 1n+_ : Nat}
      {==}

def L.cancelling_keeps_the_difference(a, b):
  either_way(b, a)

law one_side:
  for +a: Nat
  for +b: Nat
  {Nat.min(Nat.sub(a, b), Nat.sub(b, a)) == 0n : Nat}
def one_side(a, b):
  match a b:
    case 0n 0n:
      {==}
    case 0n 1n+q:
      {==}
    case 1n+p 0n:
      {==}
    case 1n+p 1n+q:
      one_side(p, q)

def L.cancelling_leaves_one_side_empty(p):
  match p:
    case K.Pull{a, b}:
      one_side(a, b)

# ---- Orders.

def L.the_order_of_answers_does_not_matter(c, d, l, n, p, raise):
  match c d l n p:
    case 0n 0n K.Level{v, m} K.Level{h, k} K.Pull{a, b}:
      both(Nat.add(Nat.add(a, Nat.add(raise, raise)), Nat.add(raise, raise)), Nat.add(Nat.add(b, Nat.add(h, k)), Nat.add(v, m)), Nat.add(Nat.add(a, Nat.add(raise, raise)), Nat.add(raise, raise)), Nat.add(Nat.add(b, Nat.add(v, m)), Nat.add(h, k)), swap_last(a, Nat.add(raise, raise), Nat.add(raise, raise)), swap_last(b, Nat.add(h, k), Nat.add(v, m)))
    case 0n 1n K.Level{v, m} K.Level{h, k} K.Pull{a, b}:
      both(Nat.add(Nat.add(a, raise), Nat.add(raise, raise)), Nat.add(Nat.add(b, k), Nat.add(v, m)), Nat.add(Nat.add(a, Nat.add(raise, raise)), raise), Nat.add(Nat.add(b, Nat.add(v, m)), k), swap_last(a, raise, Nat.add(raise, raise)), swap_last(b, k, Nat.add(v, m)))
    case 0n 2n+j K.Level{v, m} K.Level{h, k} K.Pull{a, b}:
      both(Nat.add(Nat.add(a, Nat.add(h, raise)), Nat.add(raise, raise)), Nat.add(Nat.add(b, Nat.add(k, raise)), Nat.add(v, m)), Nat.add(Nat.add(a, Nat.add(raise, raise)), Nat.add(h, raise)), Nat.add(Nat.add(b, Nat.add(v, m)), Nat.add(k, raise)), swap_last(a, Nat.add(h, raise), Nat.add(raise, raise)), swap_last(b, Nat.add(k, raise), Nat.add(v, m)))
    case 1n 0n K.Level{v, m} K.Level{h, k} K.Pull{a, b}:
      both(Nat.add(Nat.add(a, Nat.add(raise, raise)), raise), Nat.add(Nat.add(b, Nat.add(h, k)), m), Nat.add(Nat.add(a, raise), Nat.add(raise, raise)), Nat.add(Nat.add(b, m), Nat.add(h, k)), swap_last(a, Nat.add(raise, raise), raise), swap_last(b, Nat.add(h, k), m))
    case 1n 1n K.Level{v, m} K.Level{h, k} K.Pull{a, b}:
      both(Nat.add(Nat.add(a, raise), raise), Nat.add(Nat.add(b, k), m), Nat.add(Nat.add(a, raise), raise), Nat.add(Nat.add(b, m), k), swap_last(a, raise, raise), swap_last(b, k, m))
    case 1n 2n+j K.Level{v, m} K.Level{h, k} K.Pull{a, b}:
      both(Nat.add(Nat.add(a, Nat.add(h, raise)), raise), Nat.add(Nat.add(b, Nat.add(k, raise)), m), Nat.add(Nat.add(a, raise), Nat.add(h, raise)), Nat.add(Nat.add(b, m), Nat.add(k, raise)), swap_last(a, Nat.add(h, raise), raise), swap_last(b, Nat.add(k, raise), m))
    case 2n+i 0n K.Level{v, m} K.Level{h, k} K.Pull{a, b}:
      both(Nat.add(Nat.add(a, Nat.add(raise, raise)), Nat.add(v, raise)), Nat.add(Nat.add(b, Nat.add(h, k)), Nat.add(m, raise)), Nat.add(Nat.add(a, Nat.add(v, raise)), Nat.add(raise, raise)), Nat.add(Nat.add(b, Nat.add(m, raise)), Nat.add(h, k)), swap_last(a, Nat.add(raise, raise), Nat.add(v, raise)), swap_last(b, Nat.add(h, k), Nat.add(m, raise)))
    case 2n+i 1n K.Level{v, m} K.Level{h, k} K.Pull{a, b}:
      both(Nat.add(Nat.add(a, raise), Nat.add(v, raise)), Nat.add(Nat.add(b, k), Nat.add(m, raise)), Nat.add(Nat.add(a, Nat.add(v, raise)), raise), Nat.add(Nat.add(b, Nat.add(m, raise)), k), swap_last(a, raise, Nat.add(v, raise)), swap_last(b, k, Nat.add(m, raise)))
    case 2n+i 2n+j K.Level{v, m} K.Level{h, k} K.Pull{a, b}:
      both(Nat.add(Nat.add(a, Nat.add(h, raise)), Nat.add(v, raise)), Nat.add(Nat.add(b, Nat.add(k, raise)), Nat.add(m, raise)), Nat.add(Nat.add(a, Nat.add(v, raise)), Nat.add(h, raise)), Nat.add(Nat.add(b, Nat.add(m, raise)), Nat.add(k, raise)), swap_last(a, Nat.add(h, raise), Nat.add(v, raise)), swap_last(b, Nat.add(k, raise), Nat.add(m, raise)))

def L.the_order_of_people_does_not_matter(c, d, s, p, q):
  match c d s p q:
    case 0n 0n K.Sums{a, b, c, e} K.Pull{u, w} K.Pull{x, y}:
      four(Nat.add(Nat.add(a, y), w), Nat.add(Nat.add(b, x), u), Nat.add(Nat.add(c, x), u), Nat.add(Nat.add(e, y), w), Nat.add(Nat.add(a, w), y), Nat.add(Nat.add(b, u), x), Nat.add(Nat.add(c, u), x), Nat.add(Nat.add(e, w), y), swap_last(a, y, w), swap_last(b, x, u), swap_last(c, x, u), swap_last(e, y, w))
    case 0n 1n K.Sums{a, b, c, e} K.Pull{u, w} K.Pull{x, y}:
      four(Nat.add(a, w), Nat.add(b, u), Nat.add(Nat.add(c, x), u), Nat.add(Nat.add(e, y), w), Nat.add(a, w), Nat.add(b, u), Nat.add(Nat.add(c, u), x), Nat.add(Nat.add(e, w), y), same(Nat.add(a, w)), same(Nat.add(b, u)), swap_last(c, x, u), swap_last(e, y, w))
    case 0n 2n+n K.Sums{a, b, c, e} K.Pull{u, w} K.Pull{x, y}:
      four(Nat.add(Nat.add(a, x), w), Nat.add(Nat.add(b, y), u), Nat.add(Nat.add(c, x), u), Nat.add(Nat.add(e, y), w), Nat.add(Nat.add(a, w), x), Nat.add(Nat.add(b, u), y), Nat.add(Nat.add(c, u), x), Nat.add(Nat.add(e, w), y), swap_last(a, x, w), swap_last(b, y, u), swap_last(c, x, u), swap_last(e, y, w))
    case 1n 0n K.Sums{a, b, c, e} K.Pull{u, w} K.Pull{x, y}:
      four(Nat.add(a, y), Nat.add(b, x), Nat.add(Nat.add(c, x), u), Nat.add(Nat.add(e, y), w), Nat.add(a, y), Nat.add(b, x), Nat.add(Nat.add(c, u), x), Nat.add(Nat.add(e, w), y), same(Nat.add(a, y)), same(Nat.add(b, x)), swap_last(c, x, u), swap_last(e, y, w))
    case 1n 1n K.Sums{a, b, c, e} K.Pull{u, w} K.Pull{x, y}:
      four(a, b, Nat.add(Nat.add(c, x), u), Nat.add(Nat.add(e, y), w), a, b, Nat.add(Nat.add(c, u), x), Nat.add(Nat.add(e, w), y), same(a), same(b), swap_last(c, x, u), swap_last(e, y, w))
    case 1n 2n+n K.Sums{a, b, c, e} K.Pull{u, w} K.Pull{x, y}:
      four(Nat.add(a, x), Nat.add(b, y), Nat.add(Nat.add(c, x), u), Nat.add(Nat.add(e, y), w), Nat.add(a, x), Nat.add(b, y), Nat.add(Nat.add(c, u), x), Nat.add(Nat.add(e, w), y), same(Nat.add(a, x)), same(Nat.add(b, y)), swap_last(c, x, u), swap_last(e, y, w))
    case 2n+m 0n K.Sums{a, b, c, e} K.Pull{u, w} K.Pull{x, y}:
      four(Nat.add(Nat.add(a, y), u), Nat.add(Nat.add(b, x), w), Nat.add(Nat.add(c, x), u), Nat.add(Nat.add(e, y), w), Nat.add(Nat.add(a, u), y), Nat.add(Nat.add(b, w), x), Nat.add(Nat.add(c, u), x), Nat.add(Nat.add(e, w), y), swap_last(a, y, u), swap_last(b, x, w), swap_last(c, x, u), swap_last(e, y, w))
    case 2n+m 1n K.Sums{a, b, c, e} K.Pull{u, w} K.Pull{x, y}:
      four(Nat.add(a, u), Nat.add(b, w), Nat.add(Nat.add(c, x), u), Nat.add(Nat.add(e, y), w), Nat.add(a, u), Nat.add(b, w), Nat.add(Nat.add(c, u), x), Nat.add(Nat.add(e, w), y), same(Nat.add(a, u)), same(Nat.add(b, w)), swap_last(c, x, u), swap_last(e, y, w))
    case 2n+m 2n+n K.Sums{a, b, c, e} K.Pull{u, w} K.Pull{x, y}:
      four(Nat.add(Nat.add(a, x), u), Nat.add(Nat.add(b, y), w), Nat.add(Nat.add(c, x), u), Nat.add(Nat.add(e, y), w), Nat.add(Nat.add(a, u), x), Nat.add(Nat.add(b, w), y), Nat.add(Nat.add(c, u), x), Nat.add(Nat.add(e, w), y), swap_last(a, x, u), swap_last(b, y, w), swap_last(c, x, u), swap_last(e, y, w))

def L.a_pass_adds_no_answer(s, p):
  match s p:
    case K.Sums{a, b, c, d} K.Pull{u, w}:
      {==}

def L.every_answer_counts_for_the_average(c, s, p):
  match c s p:
    case 0n K.Sums{a, b, e, f} K.Pull{u, w}:
      {==}
    case 1n K.Sums{a, b, e, f} K.Pull{u, w}:
      {==}
    case 2n+x K.Sums{a, b, e, f} K.Pull{u, w}:
      {==}

def L.disagreeing_is_agreeing_with_the_opposite(s, p):
  match s p:
    case K.Sums{a, b, c, d} K.Pull{u, w}:
      {==}

# ---- Parts.

def L.votes_can_be_read_in_parts(xs, ys, raise, s):
  match xs s:
    case Nil{} _:
      {==}
    case Con{K.Vote{j, code}, rest} K.Reading{t, p}:
      L.votes_can_be_read_in_parts(rest, ys, raise, K.weigh(Array.get(K.Level, t, j), code, p, raise))

def L.votes_can_be_credited_in_parts(xs, ys, p, t):
  match xs:
    case Nil{}:
      {==}
    case Con{K.Vote{j, code}, rest}:
      L.votes_can_be_credited_in_parts(rest, ys, p, K.credit(Array.get(K.Sums, t, j), j, code, p))

def L.people_can_be_read_in_parts(xs, ys, raise, s):
  match xs s:
    case Nil{} _:
      {==}
    case Con{row, rest} K.Pass{levels, sums}:
      L.people_can_be_read_in_parts(rest, ys, raise, K.person(row, K.read(row, raise, K.Reading{levels, K.Pull{0n, 0n}}), sums))

# ---- The search ends.

law le_refl:
  for +a: Nat
  {Nat.is_le(a, a) == True{} : Bool}
def le_refl(a):
  match a:
    case 0n:
      {==}
    case 1n+p:
      le_refl(p)

law le_step:
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_le(a, b) == True{} : Bool}
  {Nat.is_le(a, 1n+b) == True{} : Bool}
def le_step(a, b, h):
  match a b:
    case 0n 0n:
      {==}
    case 0n 1n+q:
      {==}
    case 1n 0n:
      {==}
    case 2n+o 0n:
      h
    case 1n+p 1n+q:
      le_step(p, q, h)

law le_more:
  for +k: Nat
  for +a: Nat
  {Nat.is_le(a, Nat.add(k, a)) == True{} : Bool}
def le_more(k, a):
  match k:
    case 0n:
      le_refl(a)
    case 1n+p:
      le_step(a, Nat.add(p, a), le_more(p, a))

# One more direction is one more product.
law one_more:
  for +u: K.Direction
  for +basis: List<&2, List<&2, K.Term>>
  for +a: K.Term
  for +own: List<&2, K.Term>
  for +links: List<&2, K.Term>
  for +y: List<&2, K.Term>
  {L.products(K.extend(u, basis, a <> own, links, y)) == 1n+List.length(&2, K.Term, own) : Nat}
def one_more(u, basis, a, own, links, y):
  match u:
    case K.Direction{v, l}:
      {==}

def L.never_more_products_than_allowed(allowed, done, votes, other, s):
  match allowed done s:
    case 0n _ K.Space{basis, own, links, y}:
      le_refl(List.length(&2, K.Term, own))
    case 1n+p True{} K.Space{basis, own, links, y}:
      le_more(1n+p, List.length(&2, K.Term, own))
    case 1n+p False{} K.Space{Nil{}, own, links, y}:
      le_more(1n+p, List.length(&2, K.Term, own))
    case 1n+p False{} K.Space{Con{q, rest}, own, links, y}:
      %add_succ(p, List.length(&2, K.Term, own)) : {Nat.is_le(L.products(K.grow(p, Bool.or(K.ended(K.normal(K.sweep(q <> rest, K.sweep(q <> rest, K.deflate(K.product(votes, q), other))))), F32.is_lt(K.moved(K.steps(300n, False{}, K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own, links, K.start(K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own)), y), 1.0e-8)), votes, other, K.extend(K.normal(K.sweep(q <> rest, K.sweep(q <> rest, K.deflate(K.product(votes, q), other)))), q <> rest, K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own, links, K.steps(300n, False{}, K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own, links, K.start(K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own))))), _) == True{} : Bool}
      %one_more(K.normal(K.sweep(q <> rest, K.sweep(q <> rest, K.deflate(K.product(votes, q), other)))), q <> rest, K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()), own, links, K.steps(300n, False{}, K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own, links, K.start(K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own))) : {Nat.is_le(L.products(K.grow(p, Bool.or(K.ended(K.normal(K.sweep(q <> rest, K.sweep(q <> rest, K.deflate(K.product(votes, q), other))))), F32.is_lt(K.moved(K.steps(300n, False{}, K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own, links, K.start(K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own)), y), 1.0e-8)), votes, other, K.extend(K.normal(K.sweep(q <> rest, K.sweep(q <> rest, K.deflate(K.product(votes, q), other)))), q <> rest, K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own, links, K.steps(300n, False{}, K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own, links, K.start(K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own))))), Nat.add(p, _)) == True{} : Bool}
      L.never_more_products_than_allowed(p, Bool.or(K.ended(K.normal(K.sweep(q <> rest, K.sweep(q <> rest, K.deflate(K.product(votes, q), other))))), F32.is_lt(K.moved(K.steps(300n, False{}, K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own, links, K.start(K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own)), y), 1.0e-8)), votes, other, K.extend(K.normal(K.sweep(q <> rest, K.sweep(q <> rest, K.deflate(K.product(votes, q), other)))), q <> rest, K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own, links, K.steps(300n, False{}, K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own, links, K.start(K.dot(K.deflate(K.product(votes, q), other), q, K.nothing()) <> own))))
