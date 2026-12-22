import Base

# The two axes of the opinion map: the directions in which the votes differ
# most. A power iteration multiplies by the votes again and again, up to 300
# times per axis. Here the first few products span a small space, and the same
# iteration then runs inside that space.

# ---- One product. It adds up every vote twice and multiplies nothing.

# A vote names its statement. Disagree, pass and agree are 0, 1 and 2.
type Vote is Data:
  Vote{col: U32, code: Nat}

# A direction gives every statement a value. `share` is that value times the
# statement's average vote. Both are whole numbers, raised so that none is
# negative.
type Level is Data:
  Level{value: Nat, share: Nat}

# What speaks for one end of the direction and what for the other. Only the
# difference counts.
type Pull is Data:
  Pull{up: Nat, down: Nat}

# One answer, less the average answer. Whatever was raised on one side is
# raised on the other.
def lean(code: Nat, l: Level, p: Pull, +raise: Nat) -> Pull:
  match code l p:
    case 0n Level{v, m} Pull{a, b}:
      Pull{Nat.add(a, Nat.add(raise, raise)), Nat.add(b, Nat.add(v, m))}
    case 1n Level{v, m} Pull{a, b}:
      Pull{Nat.add(a, raise), Nat.add(b, m)}
    case 2n+x Level{v, m} Pull{a, b}:
      Pull{Nat.add(a, Nat.add(v, raise)), Nat.add(b, Nat.add(m, raise))}

type Reading is Type:
  Reading{levels: Array<Level>, pull: Pull}

def weigh(r: Array<Level> & Level, code: Nat, p: Pull, raise: Nat) -> Reading:
  (t, l) = r
  Reading{t, lean(code, l, p, raise)}

# Where one person stands.
def read(row: List<&2, Vote>, +raise: Nat, s: Reading) -> Reading:
  match row s:
    case Nil{} _:
      s
    case Con{Vote{j, code}, rest} Reading{t, p}:
      read(rest, raise, weigh(Array.get(Level, t, j), code, p, raise))

# The difference alone, on the side it belongs to.
def cancel(p: Pull) -> Pull:
  match p:
    case Pull{+a, +b}:
      Pull{Nat.sub(a, b), Nat.sub(b, a)}

# What the people who answered a statement add to it: by their answer, and
# whatever they answered.
type Sums is Data:
  Sums{up: Nat, down: Nat, seen_up: Nat, seen_down: Nat}

def add(code: Nat, s: Sums, p: Pull) -> Sums:
  match code s p:
    case 0n Sums{a, b, c, d} Pull{+u, +w}:
      Sums{Nat.add(a, w), Nat.add(b, u), Nat.add(c, u), Nat.add(d, w)}
    case 1n Sums{a, b, c, d} Pull{u, w}:
      Sums{a, b, Nat.add(c, u), Nat.add(d, w)}
    case 2n+x Sums{a, b, c, d} Pull{+u, +w}:
      Sums{Nat.add(a, u), Nat.add(b, w), Nat.add(c, u), Nat.add(d, w)}

def credit(r: Array<Sums> & Sums, at: U32, code: Nat, p: Pull) -> Array<Sums>:
  (t, s) = r
  Array.set(Sums, t, at, add(code, s, p))

def write(row: List<&2, Vote>, +p: Pull, t: Array<Sums>) -> Array<Sums>:
  match row:
    case Nil{}:
      t
    case Con{Vote{+j, code}, rest}:
      write(rest, p, credit(Array.get(Sums, t, j), j, code, p))

type Pass is Type:
  Pass{levels: Array<Level>, sums: Array<Sums>}

def person(row: List<&2, Vote>, s: Reading, t: Array<Sums>) -> Pass:
  match s:
    case Reading{levels, p}:
      Pass{levels, write(row, cancel(p), t)}

def everybody(people: List<&2, List<&2, Vote>>, +raise: Nat, s: Pass) -> Pass:
  match people s:
    case Nil{} _:
      s
    case Con{+row, rest} Pass{levels, sums}:
      everybody(rest, raise, person(row, read(row, raise, Reading{levels, Pull{0n, 0n}}), sums))

# ---- Numbers with their rounding error. Bend's floats have 24 bits. A second
# one carries what the first had to drop.

type Term is Data:
  Term{value: F32, error: F32}

def corrected(+x: F32, +e: F32) -> Term:
  +v = F32.add(x, e)
  Term{v, (e - (v - x) : F32)}

def plus(a: Term, b: Term) -> Term:
  match a b:
    case Term{+x, ex} Term{+y, ey}:
      +s = F32.add(x, y)
      +z = F32.sub(s, x)
      corrected(s, ((x - (s - z)) + (y - z) + (ex + ey) : F32))

def minus(a: Term, b: Term) -> Term:
  match b:
    case Term{y, ey}:
      plus(a, Term{F32.neg(y), F32.neg(ey)})

# Split the 24 significant bits into two 12-bit parts for an exact
# residual of the leading product.
def high(+x: F32) -> F32:
  +s = F32.mul(x, 4097.0)
  (s - (s - x) : F32)

def times(a: Term, b: Term) -> Term:
  match a b:
    case Term{+x, ex} Term{+y, ey}:
      +p = F32.mul(x, y)
      +u = high(x)
      +v = high(y)
      +dx = F32.sub(x, u)
      +dy = F32.sub(y, v)
      error = ((u * v - p) + u * dy + dx * v + dx * dy : F32)
      corrected(p, (error + x * ey + y * ex : F32))

def leading(t: Term) -> F32:
  Term{x, e} = t
  x

def dot(xs: List<&2, Term>, ys: List<&2, Term>, s: Term) -> Term:
  match xs ys:
    case Con{x, xt} Con{y, yt}:
      dot(xt, yt, plus(s, times(x, y)))
    case _ _:
      s

def subtract(xs: List<&2, Term>, ys: List<&2, Term>, +scale: Term) -> List<&2, Term>:
  match xs ys:
    case Con{x, xt} Con{y, yt}:
      minus(x, times(scale, y)) <> subtract(xt, yt, scale)
    case _ _:
      xs

def deflate(+v: List<&2, Term>, +axis: List<&2, Term>) -> List<&2, Term>:
  subtract(v, axis, dot(v, axis, Term{0.0, 0.0}))

def unit(xs: List<&2, Term>, +norm: Term) -> List<&2, Term>:
  match xs:
    case Nil{}:
      []
    case Con{x, rest}:
      times(x, norm) <> unit(rest, norm)

def change(xs: List<&2, Term>, ys: List<&2, Term>, acc: F32) -> F32:
  match xs ys:
    case Con{x, xt} Con{y, yt}:
      change(xt, yt, F32.add(acc, F32.abs(leading(minus(x, y)))))
    case _ _:
      acc

def strongest(xs: List<&2, Term>, +best: F32) -> F32:
  match xs:
    case Nil{}:
      best
    case Con{Term{+x, e}, rest}:
      strongest(rest, Bool.pick(F32, F32.is_gt(F32.abs(x), F32.abs(best)), x, best))

def initial(draws: List<&2, Term>) -> List<&2, Term>:
  match draws:
    case Nil{}:
      []
    case Con{x, rest}:
      minus(x, Term{0.5, 0.0}) <> initial(rest)

def nothing() -> Term:
  Term{0.0, 0.0}

def signed(+a: Nat, +b: Nat) -> F32:
  (F32.from_nat(Nat.sub(a, b)) - F32.from_nat(Nat.sub(b, a)) : F32)

# A whole float from zero up to 2^48, taken over in two halves.
def count_of(+x: F32) -> Nat:
  +high_half = F32.floor(F32.div(x, 65536.0))
  Nat.add(Nat.mul(U32.to_nat(F32.to_u32(high_half)), 65536n), U32.to_nat(F32.to_u32((x - high_half * 65536.0 : F32))))

# Every bit of a whole number.
def exact(+n: Nat) -> Term:
  +x = F32.from_nat(n)
  Term{x, signed(n, count_of(x))}

def balance(+up: Nat, +down: Nat) -> Term:
  minus(exact(Nat.sub(up, down)), exact(Nat.sub(down, up)))

def moved_by(n: Nat, +y: F32) -> Nat:
  Nat.sub(Nat.add(n, count_of(F32.max(y, 0.0))), count_of(F32.max(F32.neg(y), 0.0)))

# A number as a whole count of the smallest step, raised.
def fixed(t: Term, +fine: F32, raise: Nat) -> Nat:
  match t:
    case Term{x, e}:
      +y = F32.mul(x, fine)
      +whole = F32.floor(y)
      moved_by(moved_by(raise, whole), F32.round((y - whole + e * fine : F32)))

def lift(q: List<&2, Term>, ms: List<&2, Term>, +i: U32, +fine: F32, +raise: Nat, t: Array<Level>) -> Array<Level>:
  match q ms:
    case Con{+v, vt} Con{m, mt}:
      lift(vt, mt, U32.add(i, 1), fine, raise, Array.set(Level, t, i, Level{fixed(v, fine, raise), fixed(times(m, v), fine, raise)}))
    case _ _:
      t

def shrink(t: Term, +by: F32) -> Term:
  match t:
    case Term{x, e}:
      Term{F32.mul(x, by), F32.mul(e, by)}

def column(s: Sums, mean: Term, by: F32) -> Term:
  match s:
    case Sums{a, b, c, d}:
      shrink(minus(balance(a, b), times(mean, balance(c, d))), by)

type Columns is Type:
  Columns{sums: Array<Sums>, values: List<&2, Term>}

def prepend(r: Array<Sums> & Sums, mean: Term, by: F32, xs: List<&2, Term>) -> Columns:
  (t, s) = r
  Columns{t, column(s, mean, by) <> xs}

def collect(back: List<&2, Term>, +i: U32, +by: F32, state: Columns) -> Columns:
  match back state:
    case Nil{} _:
      state
    case Con{m, rest} Columns{t, xs}:
      collect(rest, U32.sub(i, 1), by, prepend(Array.get(Sums, t, i), m, by, xs))

def sums_of(p: Pass) -> Columns:
  match p:
    case Pass{levels, sums}:
      Columns{sums, []}

def values_of(c: Columns) -> List<&2, Term>:
  match c:
    case Columns{t, xs}:
      xs

# `means` are the average votes, `back` the same from the last statement to
# the first. The tables hold 2^depth statements. `fine` steps make a one.
type Votes is Data:
  Votes{people: List<&2, List<&2, Vote>>, means: List<&2, Term>, back: List<&2, Term>, depth: Nat, last: U32, fine: Nat}

def product(votes: Votes, q: List<&2, Term>) -> List<&2, Term>:
  match votes:
    case Votes{people, means, back, +depth, last, +fine}:
      +raise = Nat.add(fine, fine)
      +one = F32.from_nat(fine)
      levels = lift(q, means, 0, one, raise, Array.new(Level, depth, Level{0n, 0n}))
      sums = Array.new(Sums, depth, Sums{0n, 0n, 0n, 0n})
      values_of(collect(back, last, F32.div(1.0, one), sums_of(everybody(people, raise, Pass{levels, sums}))))

# ---- The small space.

# A direction of length one, and the length it had. No direction at all is [].
type Direction is Data:
  Direction{vector: List<&2, Term>, length: Term}

def scaled(tiny: Bool, v: List<&2, Term>, +square: Term, +length: F32) -> Direction:
  match tiny:
    case True{}:
      Direction{[], nothing()}
    case False{}:
      +inv = F32.div(1.0, length)
      +r = {Term{inv, 0.0} : Term}
      err = leading(minus(Term{1.0, 0.0}, times(square, times(r, r))))
      +s = corrected(inv, (0.5 * inv * err : F32))
      Direction{unit(v, s), times(square, s)}

def normal(+v: List<&2, Term>) -> Direction:
  +square = dot(v, v, nothing())
  +length = F32.sqrt(leading(square))
  scaled(F32.is_lt(length, 1.0e-12), v, square, length)

def vector(u: Direction) -> List<&2, Term>:
  match u:
    case Direction{v, l}:
      v

def sweep(basis: List<&2, List<&2, Term>>, v: List<&2, Term>) -> List<&2, Term>:
  match basis:
    case Nil{}:
      v
    case Con{q, rest}:
      sweep(rest, deflate(v, q))

# Inside the space a product needs three terms per direction: its own factor
# and the links to its two neighbours. The newest direction comes first.
def small(own: List<&2, Term>, links: List<&2, Term>, ys: List<&2, Term>, carry: Term) -> List<&2, Term>:
  match own links ys:
    case Con{a, at} Con{+b, bt} Con{+y, Con{+z, yt}}:
      plus(plus(times(a, y), carry), times(b, z)) <> small(at, bt, z <> yt, times(b, y))
    case Con{a, at} _ Con{y, yt}:
      [plus(times(a, y), carry)]
    case _ _ _:
      []

def start(own: List<&2, Term>) -> List<&2, Term>:
  match own:
    case Nil{}:
      []
    case Con{a, Nil{}}:
      [Term{1.0, 0.0}]
    case Con{a, Con{b, rest}}:
      nothing() <> start(b <> rest)

def steps(fuel: Nat, done: Bool, +own: List<&2, Term>, +links: List<&2, Term>, +y: List<&2, Term>) -> List<&2, Term>:
  match fuel done:
    case 1n+p False{}:
      +next = vector(normal(small(own, links, y, nothing())))
      steps(p, F32.is_lt(change(next, y, 0.0), 1.0e-10), own, links, next)
    case _ _:
      y

# How far the result moved since the space was one direction smaller.
def moved(next: List<&2, Term>, old: List<&2, Term>) -> F32:
  match next:
    case Nil{}:
      0.0
    case Con{+x, rest}:
      change(rest, old, F32.abs(leading(x)))

type Space is Data:
  Space{basis: List<&2, List<&2, Term>>, own: List<&2, Term>, links: List<&2, Term>, y: List<&2, Term>}

def extend(u: Direction, basis: List<&2, List<&2, Term>>, own: List<&2, Term>, links: List<&2, Term>, y: List<&2, Term>) -> Space:
  match u:
    case Direction{v, l}:
      Space{v <> basis, own, l <> links, y}

def ended(u: Direction) -> Bool:
  match u:
    case Direction{v, l}:
      List.is_empty(&2, Term, v)

def grow(fuel: Nat, done: Bool, +votes: Votes, +other: List<&2, Term>, s: Space) -> Space:
  match fuel done s:
    case 1n+p False{} Space{Con{+q, rest}, own, +links, y}:
      +basis = {q <> rest : List<&2, List<&2, Term>>}
      +w = deflate(product(votes, q), other)
      +mine = {dot(w, q, nothing()) <> own : List<&2, Term>}
      +u = normal(sweep(basis, sweep(basis, w)))
      +next = steps(300n, False{}, mine, links, start(mine))
      grow(p, Bool.or(ended(u), F32.is_lt(moved(next, y), 1.0e-8)), votes, other, extend(u, basis, mine, links, next))
    case _ _ s:
      s

# ---- Back to the statements.

def sum(xs: List<&2, Term>, ys: List<&2, Term>) -> List<&2, Term>:
  match xs ys:
    case Con{x, xt} Con{y, yt}:
      plus(x, y) <> sum(xt, yt)
    case Nil{} ys:
      ys
    case xs Nil{}:
      xs

def combine(basis: List<&2, List<&2, Term>>, ys: List<&2, Term>, acc: List<&2, Term>) -> List<&2, Term>:
  match basis ys:
    case Con{q, qt} Con{y, yt}:
      combine(qt, yt, sum(acc, unit(q, y)))
    case _ _:
      acc

# The newest direction has not been multiplied yet, so nothing stands on it.
def answer(s: Space) -> List<&2, Term>:
  match s:
    case Space{Con{q, basis}, own, links, y}:
      combine(basis, y, [])
    case _:
      []

# The largest value is positive, so that a new vote does not turn the map around.
def upright(+v: List<&2, Term>) -> List<&2, Term>:
  unit(v, Term{Bool.pick(F32, F32.is_lt(strongest(v, 0.0), 0.0), F32.neg(1.0), 1.0), 0.0})

def axis(+votes: Votes, limit: Nat, draws: List<&2, Term>, +other: List<&2, Term>) -> List<&2, Term>:
  first = vector(normal(deflate(initial(draws), other)))
  upright(vector(normal(deflate(answer(grow(limit, False{}, votes, other, Space{[first], [], [], []})), other))))

type Axes is Data:
  Axes{x: List<&2, Term>, y: List<&2, Term>}

def axes(+votes: Votes, +limit: Nat, x: List<&2, Term>, y: List<&2, Term>) -> Axes:
  +a = axis(votes, limit, x, [])
  Axes{a, axis(votes, limit, y, a)}
