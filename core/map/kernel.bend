import Base

# CSR rows contain each answered column once, in ascending order. Encode
# disagree/pass/agree as 0/1/2. The four sufficient statistics are integers.
type Vote is Data:
  Vote{col: U32, code: Nat}

type Counts is Data:
  Counts{seen: Nat, left: Nat, right: Nat, product: Nat}

def observe(+a: Nat, +b: Nat, t: Counts) -> Counts:
  match t:
    case Counts{n, x, y, xy}:
      Counts{1n+n, Nat.add(a, x), Nat.add(b, y), Nat.add(Nat.mul(a, b), xy)}

# One strip per answer: its diagonal, then all later answers of this person.
type Strip is Data:
  Strip{first: Vote, partners: List<&2, Vote>}

def strips(+row: List<&2, Vote>) -> List<&2, Strip>:
  match row:
    case Nil{}:
      []
    case Con{v, tail}:
      Strip{v, row} <> strips(tail)

def record(r: Array<Counts> & Counts, at: U32, a: Nat, b: Nat) -> Array<Counts>:
  (table, t) = r
  Array.set(Counts, table, at, observe(a, b, t))

def pairs(row: List<&2, Vote>, +base: U32, +a: Nat, table: Array<Counts>) -> Array<Counts>:
  match row:
    case Nil{}:
      table
    case Con{Vote{j, b}, tail}:
      +at = U32.add(base, j)
      pairs(tail, base, a, record(Array.get(Counts, table, at), at, a, b))

def together(xs: List<&2, Strip>, +width: U32, table: Array<Counts>) -> Array<Counts>:
  match xs:
    case Nil{}:
      table
    case Con{Strip{Vote{i, a}, row}, rest}:
      together(rest, width, pairs(row, U32.mul(i, width), a, table))

def everyone(rows: List<&2, List<&2, Vote>>, +width: U32, table: Array<Counts>) -> Array<Counts>:
  match rows:
    case Nil{}:
      table
    case Con{row, rest}:
      everyone(rest, width, together(strips(row), width, table))

# Undo the offset before centering. Missing entries add nothing, even on
# the diagonal; a pass, unlike a missing entry, contributes to n.
def signed(+a: Nat, +b: Nat) -> F32:
  (F32.from_nat(Nat.sub(a, b)) - F32.from_nat(Nat.sub(b, a)) : F32)

# Near a tie, a tiny component of the seed can take hundreds of steps to
# grow. Carry the discarded F32 bits through the Gram matrix and dot products
# rather than introducing a new perturbation every step. All terms are F32.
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

def covariance(t: Counts, +a: Term, +b: Term) -> Term:
  match t:
    case Counts{+n, +x, +y, z}:
      xy = signed(Nat.add(z, n), Nat.add(x, y))
      left = minus(Term{xy, 0.0}, times(a, Term{signed(y, n), 0.0}))
      right = minus(Term{signed(x, n), 0.0}, times(a, Term{F32.from_nat(n), 0.0}))
      minus(left, times(b, right))

type Line is Type:
  Line{table: Array<Counts>, values: List<&2, Term>}

def prepend(r: Array<Counts> & Counts, a: Term, b: Term, xs: List<&2, Term>) -> Line:
  (t, c) = r
  Line{t, covariance(c, a, b) <> xs}

def line(means: List<&2, Term>, +i: U32, +j: U32, +width: U32, +a: Term, state: Line) -> Line:
  match means state:
    case Nil{} _:
      state
    case Con{+b, rest} Line{t, xs}:
      +upper = U32.is_le(i, j)
      at = Bool.pick(U32, upper, (i * width + j : U32), (j * width + i : U32))
      line(rest, i, U32.sub(j, 1), width, a,
        prepend(Array.get(Counts, t, at), Bool.pick(Term, upper, a, b), Bool.pick(Term, upper, b, a), xs))

type Square is Type:
  Square{table: Array<Counts>, rows: List<&2, List<&2, Term>>}

def insert_line(state: Line, xs: List<&2, List<&2, Term>>) -> Square:
  Line{t, row} = state
  Square{t, row <> xs}

def gram(ms: List<&2, Term>, +all: List<&2, Term>, +i: U32, +width: U32, state: Square) -> List<&2, List<&2, Term>>:
  match ms state:
    case Nil{} Square{t, rows}:
      rows
    case Con{a, rest} Square{t, rows}:
      gram(rest, all, U32.sub(i, 1), width,
        insert_line(line(all, i, U32.sub(width, 1), width, a, Line{t, []}), rows))

def dot(xs: List<&2, Term>, ys: List<&2, Term>, s: Term) -> Term:
  match xs ys:
    case Con{x, xt} Con{y, yt}:
      dot(xt, yt, plus(s, times(x, y)))
    case _ _:
      s

def multiply(rows: List<&2, List<&2, Term>>, +v: List<&2, Term>, acc: List<&2, Term>) -> List<&2, Term>:
  match rows:
    case Nil{}:
      List.reverse(&2, Term, acc)
    case Con{row, rest}:
      multiply(rest, v, dot(row, v, Term{0.0, 0.0}) <> acc)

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

def normalized(tiny: Bool, v: List<&2, Term>, square: Term, length: F32) -> List<&2, Term>:
  match tiny:
    case True{}:
      List.replicate(Term, List.length(&2, Term, v), Term{0.0, 0.0})
    case False{}:
      +inv = F32.div(1.0, length)
      +r = {Term{inv, 0.0} : Term}
      err = leading(minus(Term{1.0, 0.0}, times(square, times(r, r))))
      unit(v, corrected(inv, (0.5 * inv * err : F32)))

def normalize(+v: List<&2, Term>, +axis: List<&2, Term>) -> List<&2, Term>:
  +u = deflate(v, axis)
  +square = dot(u, u, Term{0.0, 0.0})
  +length = F32.sqrt(leading(square))
  normalized(F32.is_lt(length, 1.0e-12), u, square, length)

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

def power(fuel: Nat, done: Bool, +rows: List<&2, List<&2, Term>>, +axis: List<&2, Term>, +v: List<&2, Term>) -> List<&2, Term>:
  match fuel done:
    case 1n+p False{}:
      +next = normalize(multiply(rows, v, []), axis)
      power(p, F32.is_lt(change(next, v, 0.0), 1.0e-9), rows, axis, next)
    case _ _:
      unit(v, Term{Bool.pick(F32, F32.is_lt(strongest(v, 0.0), 0.0), F32.neg(1.0), 1.0), 0.0})

def initial(draws: List<&2, Term>) -> List<&2, Term>:
  match draws:
    case Nil{}:
      []
    case Con{x, rest}:
      minus(x, Term{0.5, 0.0}) <> initial(rest)

def values(v: List<&2, Term>) -> List<&2, F32>:
  match v:
    case Nil{}:
      []
    case Con{x, rest}:
      leading(x) <> values(rest)

type Axes is Data:
  Axes{x: List<&2, F32>, y: List<&2, F32>}

def blank(depth: Nat) -> Array<Counts>:
  Array.new(Counts, depth, Counts{0n, 0n, 0n, 0n})

def axes(table: Array<Counts>, means: List<&2, Term>, +width: U32, x: List<&2, Term>, y: List<&2, Term>) -> Axes:
  +ms = List.reverse(&2, Term, means)
  +g = gram(ms, ms, U32.sub(width, 1), width, Square{table, []})
  +a = power(300n, False{}, g, [], normalize(initial(x), []))
  Axes{values(a), values(power(300n, False{}, g, a, normalize(initial(y), a)))}

type Point is Data:
  Point{x: F32, y: F32}

def origin() -> Point:
  Point{0.0, 0.0}

def distance(p: Point, q: Point) -> F32:
  match p q:
    case Point{x, y} Point{u, v}:
      +dx = F32.sub(x, u)
      +dy = F32.sub(y, v)
      (dx * dx + dy * dy : F32)

def add_scaled(p: Point, q: Point, +w: F32) -> Point:
  match p q:
    case Point{x, y} Point{u, v}:
      Point{(x + u * w : F32), (y + v * w : F32)}

def divide(p: Point, +w: F32) -> Point:
  match p:
    case Point{x, y}:
      Point{F32.div(x, w), F32.div(y, w)}

type Loading is Data:
  Loading{mean: F32, axis: Point}

type Projection is Type:
  Projection{model: Array<Loading>, value: Point}

def contribute(r: Array<Loading> & Loading, code: Nat, acc: Point) -> Projection:
  (model, Loading{mean, axis}) = r
  Projection{model, add_scaled(acc, axis, (F32.from_nat(code) - 1.0 - mean : F32))}

def project(row: List<&2, Vote>, n: Nat, +columns: F32, state: Projection) -> Projection:
  match row state:
    case Nil{} Projection{model, acc}:
      scale = F32.sqrt(F32.div(columns, F32.from_nat(Nat.max(n, 1n))))
      Projection{model, add_scaled(origin(), acc, scale)}
    case Con{Vote{j, code}, tail} Projection{model, acc}:
      project(tail, 1n+n, columns, contribute(Array.get(Loading, model, j), code, acc))

type Projected is Type:
  Projected{last: Projection, points: List<&2, Point>}

def projections(rows: List<&2, List<&2, Vote>>, +columns: F32, state: Projected) -> List<&2, Point>:
  match rows state:
    case Nil{} Projected{Projection{model, p}, acc}:
      List.reverse(&2, Point, p <> acc)
    case Con{row, rest} Projected{Projection{model, p}, acc}:
      projections(rest, columns, Projected{project(row, 0n, columns, Projection{model, origin()}), p <> acc})

def participants(rows: List<&2, List<&2, Vote>>, +columns: F32, model: Array<Loading>) -> List<&2, Point>:
  match rows:
    case Nil{}:
      []
    case Con{row, rest}:
      projections(rest, columns, Projected{project(row, 0n, columns, Projection{model, origin()}), []})

def eligible(votes: Nat, threshold: Nat) -> Bool:
  Nat.is_ge(votes, Nat.max(1n, threshold))

# Ties go to the first centre. The same search places a returning voter.
def closest(cs: List<&2, Point>, +p: Point, +i: Nat, best: Nat, +d: F32) -> Nat:
  match cs:
    case Nil{}:
      best
    case Con{c, rest}:
      +gap = distance(p, c)
      +nearer = F32.is_lt(gap, d)
      closest(rest, p, 1n+i, Bool.pick(Nat, nearer, i, best), Bool.pick(F32, nearer, gap, d))

def nearest(cs: List<&2, Point>, p: Point) -> Nat:
  closest(cs, p, 0n, 0n, 3.4028234e38)

type Sample is Data:
  Sample{p: Point, w: F32}

def count(xs: List<&2, Sample>, n: Nat) -> Nat:
  match xs:
    case Nil{}:
      n
    case Con{x, rest}:
      count(rest, 1n+n)

def point_at(xs: List<&2, Point>, i: Nat) -> Point:
  match xs i:
    case Nil{} _:
      origin()
    case Con{p, rest} 0n:
      p
    case Con{p, rest} 1n+j:
      point_at(rest, j)

def index_at(xs: List<&2, Nat>, i: Nat) -> Nat:
  match xs i:
    case Nil{} _:
      0n
    case Con{g, rest} 0n:
      g
    case Con{g, rest} 1n+j:
      index_at(rest, j)

# Each additional k-means++ seed updates only the distance to the new
# centre. Preserve the input order for draws and ties.
type Ticket is Data:
  Ticket{sample: Sample, gap: F32, mass: F32}

type DrawPool is Data:
  Pool{tickets: List<&2, Ticket>, total: F32, size: Nat}

def pool(xs: List<&2, Sample>, acc: List<&2, Ticket>, total: F32, size: Nat) -> DrawPool:
  match xs:
    case Nil{}:
      Pool{List.reverse(&2, Ticket, acc), total, size}
    case Con{Sample{p, +w}, rest}:
      pool(rest, Ticket{Sample{p, w}, 3.4028234e38, w} <> acc, F32.add(total, w), 1n+size)

def update(xs: List<&2, Ticket>, +c: Point, acc: List<&2, Ticket>, total: F32, n: Nat) -> DrawPool:
  match xs:
    case Nil{}:
      Pool{List.reverse(&2, Ticket, acc), total, n}
    case Con{Ticket{Sample{+p, +w}, gap, old}, rest}:
      +d = F32.min(gap, distance(p, c))
      +mass = F32.mul(d, w)
      update(rest, c, Ticket{Sample{p, w}, d, mass} <> acc, F32.add(total, mass), n)

def draw(xs: List<&2, Ticket>, t: F32, +uniform: Bool, last: Point, done: Bool) -> Point:
  match xs done:
    case Con{Ticket{Sample{p, w}, d, mass}, rest} False{}:
      +left = F32.sub(t, Bool.pick(F32, uniform, 1.0, mass))
      draw(rest, left, uniform, p, F32.is_le(left, 0.0))
    case _ _:
      last

def seed(draws: List<&2, F32>, bag: DrawPool, first: Bool, acc: List<&2, Point>) -> List<&2, Point>:
  match draws bag:
    case Nil{} _:
      List.reverse(&2, Point, acc)
    case Con{+r, rest} Pool{+xs, +total, +n}:
      +flat = Bool.pick(Bool, first, F32.is_le(total, 0.0), F32.is_lt(total, 1.0e-12))
      # draw returns the last point on exhaustion, even when r rounds to 1.
      t = Bool.pick(F32, flat, (F32.floor(F32.mul(r, F32.from_nat(n))) + 1.0 : F32), F32.mul(r, total))
      +c = draw(xs, t, flat, origin(), False{})
      seed(rest, update(xs, c, [], 0.0, n), False{}, c <> acc)

def assignments(xs: List<&2, Sample>, +cs: List<&2, Point>, acc: List<&2, Nat>) -> List<&2, Nat>:
  match xs:
    case Nil{}:
      List.reverse(&2, Nat, acc)
    case Con{Sample{p, w}, rest}:
      assignments(rest, cs, nearest(cs, p) <> acc)

def same(xs: List<&2, Nat>, ys: List<&2, Nat>, ok: Bool) -> Bool:
  match xs ys ok:
    case Nil{} Nil{} True{}:
      True{}
    case Con{x, xt} Con{y, yt} True{}:
      same(xt, yt, Nat.is_eq(x, y))
    case _ _ _:
      False{}

def add_if(t: Sample, s: Sample, include: Bool) -> Sample:
  match t s include:
    case Sample{p, w} Sample{q, +v} True{}:
      Sample{add_scaled(p, q, v), F32.add(w, v)}
    case _ _ False{}:
      t

def sum_group(xs: List<&2, Sample>, ids: List<&2, Nat>, +g: Nat, acc: Sample) -> Sample:
  match xs ids:
    case Con{x, xt} Con{i, it}:
      sum_group(xt, it, g, add_if(acc, x, Nat.is_eq(i, g)))
    case _ _:
      acc

def totals(cs: List<&2, Point>, +xs: List<&2, Sample>, +ids: List<&2, Nat>, +g: Nat) -> List<&2, Sample>:
  match cs:
    case Nil{}:
      []
    case Con{c, rest}:
      sum_group(xs, ids, g, Sample{origin(), 0.0}) <> totals(rest, xs, ids, 1n+g)

def sample_at(xs: List<&2, Sample>, i: Nat) -> Sample:
  match xs i:
    case Nil{} _:
      Sample{origin(), 0.0}
    case Con{x, rest} 0n:
      x
    case Con{x, rest} 1n+j:
      sample_at(rest, j)

def weight(s: Sample) -> F32:
  Sample{p, w} = s
  w

type Move is Data:
  Transfer{at: Nat, old: Nat, sample: Sample, gap: F32}

def farther(best: Move, +i: Nat, g: Nat, x: Sample, +d: F32, valid: Bool) -> Move:
  match best:
    case Transfer{j, h, y, +gap}:
      Bool.pick(Move, valid && F32.is_gt(d, gap), Transfer{i, g, x, d}, Transfer{j, h, y, gap})

# An empty centre may take a point only from a donor with weight left over.
def farthest(xs: List<&2, Sample>, ids: List<&2, Nat>, +cs: List<&2, Point>, +sums: List<&2, Sample>, +i: Nat, best: Move) -> Move:
  match xs ids:
    case Con{Sample{+p, +w}, xt} Con{+g, it}:
      valid = F32.is_gt(w, 0.0) && F32.is_gt(weight(sample_at(sums, g)), w)
      farthest(xt, it, cs, sums, 1n+i, farther(best, i, g, Sample{p, w}, distance(p, point_at(cs, g)), valid))
    case _ _:
      best

type Fit is Data:
  Fit{ids: List<&2, Nat>, centers: List<&2, Point>, sums: List<&2, Sample>, moved: Bool}

def remove_weight(t: Sample, w: F32) -> Sample:
  Sample{p, total} = t
  Sample{p, F32.sub(total, w)}

def repair(m: Move, +g: Nat, fit: Fit) -> Fit:
  match m fit:
    case Transfer{i, +old, Sample{+p, +w}, d} Fit{+ids, +cs, +ss, changed}:
      donor = remove_weight(sample_at(ss, old), w)
      sums = List.set(&2, Sample, List.set(&2, Sample, ss, old, donor), g, Sample{p, w})
      Bool.pick(Fit, F32.is_gt(d, 0.0),
        Fit{List.set(&2, Nat, ids, i, g), List.set(&2, Point, cs, g, p), sums, True{}},
        Fit{ids, cs, ss, changed})

def relocate(filled: Bool, t: Sample, xs: List<&2, Sample>, g: Nat, fit: Fit) -> Fit:
  match filled t fit:
    case True{} Sample{p, w} Fit{ids, cs, ss, changed}:
      Fit{ids, List.set(&2, Point, cs, g, divide(p, w)), ss, changed}
    case False{} _ Fit{+ids, +cs, +ss, changed}:
      repair(farthest(xs, ids, cs, ss, 0n, Transfer{0n, 0n, Sample{origin(), 0.0}, 0.0}),
        g, Fit{ids, cs, ss, changed})

def centers(left: Nat, +g: Nat, +xs: List<&2, Sample>, +fit: Fit) -> Fit:
  match left fit:
    case 0n _:
      fit
    case 1n+n Fit{ids, cs, ss, changed}:
      +t = sample_at(ss, g)
      centers(n, 1n+g, xs, relocate(F32.is_gt(weight(t), 0.0), t, xs, g, fit))

def lloyd(fuel: Nat, +xs: List<&2, Sample>, +k: Nat, +fit: Fit) -> Fit:
  match fuel fit:
    case 1n+n Fit{old, cs, sums, True{}}:
      +ids = assignments(xs, cs, [])
      ss = totals(cs, xs, ids, 0n)
      changed = Bool.not(same(old, ids, True{}))
      lloyd(n, xs, k, centers(k, 0n, xs, Fit{ids, cs, ss, changed}))
    case _ _:
      fit

def inertia(xs: List<&2, Sample>, ids: List<&2, Nat>, +cs: List<&2, Point>, acc: F32) -> F32:
  match xs ids:
    case Con{Sample{p, w}, xt} Con{g, it}:
      inertia(xt, it, cs, (acc + w * distance(p, point_at(cs, g)) : F32))
    case _ _:
      acc

type Run is Data:
  Run{fit: Fit, loss: F32}

def compete(best: Run, +fit: Fit, xs: List<&2, Sample>) -> Run:
  match best fit:
    case Run{Fit{old, Nil{}, sums, changed}, loss} Fit{ids, cs, ss, moved}:
      Run{fit, inertia(xs, ids, cs, 0.0)}
    case Run{prev, +loss} Fit{ids, cs, ss, changed}:
      +cost = inertia(xs, ids, cs, 0.0)
      Bool.pick(Run, F32.is_lt(cost, loss), Run{fit, cost}, Run{prev, loss})

def restarts(rounds: List<&2, List<&2, F32>>, +xs: List<&2, Sample>, +bag: DrawPool, best: Run) -> Run:
  match rounds:
    case Nil{}:
      best
    case Con{+draws, rest}:
      initial_fit = {Fit{[], seed(draws, bag, True{}, []), [], True{}} : Fit}
      result = lloyd(100n, xs, List.length(&2, F32, draws), initial_fit)
      restarts(rest, xs, bag, compete(best, result, xs))

def kmeans(+xs: List<&2, Sample>, rounds: List<&2, List<&2, F32>>) -> Run:
  restarts(rounds, xs, pool(xs, [], 0.0, 0n), Run{Fit{[], [], [], False{}}, 3.4028234e38})

# Spatial bins. A cut is shared by construction and lookup. A leaf's
# weight is its population, not the number of different coordinates.
type Bounds is Data:
  Box{low: Point, high: Point, sum: Point, size: Nat}

def extend(box: Bounds, +p: Point) -> Bounds:
  match box p:
    case Box{Point{a, b}, Point{u, v}, total, n} Point{x, y}:
      Box{Point{F32.min(a, x), F32.min(b, y)}, Point{F32.max(u, x), F32.max(v, y)},
        add_scaled(total, p, 1.0), 1n+n}

def measure(xs: List<&2, Sample>, box: Bounds) -> Bounds:
  match xs:
    case Nil{}:
      box
    case Con{Sample{p, w}, rest}:
      measure(rest, extend(box, p))

def bounds(xs: List<&2, Sample>) -> Bounds:
  match xs:
    case Nil{}:
      Box{origin(), origin(), origin(), 0n}
    case Con{Sample{+p, w}, rest}:
      measure(rest, Box{p, p, p, 1n})

type Cut is Data:
  Cut{xaxis: Bool, pivot: F32}

def coordinate(p: Point, xaxis: Bool) -> F32:
  Point{x, y} = p
  Bool.pick(F32, xaxis, x, y)

def lower(c: Cut, s: Sample) -> Bool:
  match c s:
    case Cut{axis, pivot} Sample{p, w}:
      F32.is_le(coordinate(p, axis), pivot)

type Sides is Data:
  Sides{low: List<&2, Sample>, high: List<&2, Sample>}

def put(left: Bool, x: Sample, bins: Sides) -> Sides:
  match left bins:
    case True{} Sides{lo, hi}:
      Sides{x <> lo, hi}
    case False{} Sides{lo, hi}:
      Sides{lo, x <> hi}

def split(xs: List<&2, Sample>, +cut: Cut, bins: Sides) -> Sides:
  match xs:
    case Nil{}:
      bins
    case Con{+x, rest}:
      split(rest, cut, put(lower(cut, x), x, bins))

type Tree is Data:
  Cell{center: Point, size: Nat}
  Branch{cut: Cut, low: Tree, high: Tree, offset: Nat}

def cells(t: Tree) -> Nat:
  match t:
    case Cell{p, n}:
      1n
    case Branch{cut, lo, hi, offset}:
      Nat.add(cells(lo), cells(hi))

def side(b: Sides, left: Bool) -> List<&2, Sample>:
  Sides{lo, hi} = b
  Bool.pick(List<&2, Sample>, left, lo, hi)

def midpoint(+a: F32, +b: F32, +mean: F32) -> F32:
  +mid = ((a + b) * 0.5 : F32)
  Bool.pick(F32, F32.is_ge(mean, a) && F32.is_lt(mean, b), mean,
    Bool.pick(F32, F32.is_lt(mid, b), mid, a))

def pivot(+box: Bounds) -> Cut:
  match box:
    case Box{Point{a, b}, Point{u, v}, total, n}:
      +axis = F32.is_ge(F32.sub(u, a), F32.sub(v, b))
      mean = coordinate(divide(total, F32.from_nat(n)), axis)
      Cut{axis, midpoint(Bool.pick(F32, axis, a, b), Bool.pick(F32, axis, u, v), mean)}

def leaf(box: Bounds, size: Nat) -> Bool:
  match box:
    case Box{Point{a, b}, Point{u, v}, total, n}:
      Nat.is_le(n, size) || (F32.is_le(F32.sub(u, a), 1.0e-9) && F32.is_le(F32.sub(v, b), 1.0e-9))

def cell(box: Bounds) -> Tree:
  Box{a, b, total, +n} = box
  Cell{divide(total, F32.from_nat(Nat.max(1n, n))), n}

def tree(+depth: Nat, stop: Bool, +size: Nat, xs: List<&2, Sample>, box: Bounds) -> Tree:
  match depth stop:
    case 1n+d False{}:
      +cut = pivot(box)
      +sides = split(xs, cut, Sides{[], []})
      +lo = side(sides, True{})
      +hi = side(sides, False{})
      +l = bounds(lo)
      +h = bounds(hi)
      +left = tree(d, leaf(l, size), size, lo, l)
      Branch{cut, left, tree(d, leaf(h, size), size, hi, h), cells(left)}
    case _ _:
      cell(box)

def flatten(t: Tree, acc: List<&2, Sample>) -> List<&2, Sample>:
  match t:
    case Cell{p, n}:
      Sample{p, F32.from_nat(n)} <> acc
    case Branch{cut, lo, hi, offset}:
      flatten(lo, flatten(hi, acc))

def locate(fuel: Nat, t: Tree, +x: Sample, +start: Nat) -> Nat:
  match fuel t:
    case 1n+d Branch{cut, lo, hi, offset}:
      +left = lower(cut, x)
      locate(d, Bool.pick(Tree, left, lo, hi), x, Bool.pick(Nat, left, start, Nat.add(start, offset)))
    case _ _:
      start

def lookups(xs: List<&2, Sample>, +t: Tree, acc: List<&2, Nat>) -> List<&2, Nat>:
  match xs:
    case Nil{}:
      List.reverse(&2, Nat, acc)
    case Con{x, rest}:
      lookups(rest, t, locate(10n, t, x, 0n) <> acc)

def key(x: F32) -> F32:
  F32.round(F32.mul(x, 1000000000.0))

def contains(xs: List<&2, Point>, +p: Point, found: Bool) -> Bool:
  match xs p found:
    case Con{Point{x, y}, rest} Point{a, b} False{}:
      contains(rest, p, F32.is_eq(x, a) && F32.is_eq(y, b))
    case _ _ _:
      found

def distinct(xs: List<&2, Sample>, +limit: Nat, +seen: List<&2, Point>, +n: Nat, full: Bool) -> Nat:
  match xs full:
    case Con{Sample{Point{x, y}, w}, rest} False{}:
      +p = {Point{key(x), key(y)} : Point}
      +known = contains(seen, p, False{})
      +next = Bool.pick(Nat, known, n, 1n+n)
      distinct(rest, limit, Bool.pick(List<&2, Point>, known, seen, p <> seen), next, Nat.is_ge(next, limit))
    case _ _:
      n

type BaseSet is Data:
  BaseSet{points: List<&2, Sample>, links: List<&2, Nat>}

type Plan is Data:
  Plan{base: BaseSet, k: Nat, limit: Nat}

def plan_bins(+xs: List<&2, Sample>, +n: Nat, limit: Nat) -> Plan:
  +size = Nat.max(4n, Nat.div(Nat.add(n, 511n), 512n))
  +box = bounds(xs)
  +bins = tree(10n, leaf(box, size), size, xs, box)
  k = Bool.pick(Nat, Nat.is_gt(cells(bins), 100n), 100n, 0n)
  Plan{BaseSet{flatten(bins, []), lookups(xs, bins, [])}, k, limit}

def prepare(+xs: List<&2, Sample>, n: Nat, +d: Nat, large: Bool, medium: Bool, enough: Bool) -> Plan:
  match large medium enough:
    case _ _ False{}:
      Plan{BaseSet{xs, []}, 0n, 0n}
    case True{} _ True{}:
      plan_bins(xs, n, Nat.min(d, 5n))
    case False{} True{} True{}:
      Plan{BaseSet{xs, []}, d, Nat.min(d, 5n)}
    case False{} False{} True{}:
      Plan{BaseSet{xs, []}, 0n, Nat.min(d, Nat.div(n, 2n))}

def plan(+xs: List<&2, Sample>) -> Plan:
  +n = count(xs, 0n)
  +large = Nat.is_gt(n, 2000n)
  +medium = Nat.is_gt(n, 100n)
  +d = distinct(xs, Bool.pick(Nat, medium && Bool.not(large), 100n, 5n), [], 0n, False{})
  prepare(xs, n, d, large, medium, Nat.is_ge(n, 4n) && Nat.is_ge(d, 2n))

def remap(ids: List<&2, Nat>, +keys: List<&2, Nat>, acc: List<&2, Nat>) -> List<&2, Nat>:
  match ids:
    case Nil{}:
      List.reverse(&2, Nat, acc)
    case Con{i, rest}:
      remap(rest, keys, index_at(keys, i) <> acc)

def expand(links: List<&2, Nat>, ids: List<&2, Nat>) -> List<&2, Nat>:
  match links:
    case Nil{}:
      ids
    case Con{x, rest}:
      remap(x <> rest, ids, [])

def compact(cs: List<&2, Point>, ss: List<&2, Sample>, +i: Nat, +acc: List<&2, Sample>, keys: List<&2, Nat>, ids: List<&2, Nat>) -> BaseSet:
  match cs ss:
    case Con{p, ct} Con{Sample{sum, +w}, st}:
      +keep = F32.is_gt(w, 0.0)
      compact(ct, st, Bool.pick(Nat, keep, 1n+i, i),
        Bool.pick(List<&2, Sample>, keep, Sample{p, w} <> acc, acc), i <> keys, ids)
    case _ _:
      BaseSet{List.reverse(&2, Sample, acc), remap(ids, List.reverse(&2, Nat, keys), [])}

def compress(run: Run, links: List<&2, Nat>) -> BaseSet:
  Run{Fit{ids, cs, sums, moved}, cost} = run
  compact(cs, sums, 0n, [], [], expand(links, ids))

def base(plan: Plan, rounds: List<&2, List<&2, F32>>) -> BaseSet:
  match plan:
    case Plan{b, 0n, limit}:
      b
    case Plan{BaseSet{xs, links}, 1n+k, limit}:
      compress(kmeans(xs, rounds), links)

# Weighted silhouette: a person's other copies are at distance zero;
# remove just one copy from the denominator of their own group.
def distances(xs: List<&2, Sample>, ids: List<&2, Nat>, +g: Nat, +p: Point, acc: F32) -> F32:
  match xs ids:
    case Con{Sample{q, w}, xt} Con{i, it}:
      term = F32.mul(w, F32.sqrt(distance(p, q)))
      distances(xt, it, g, p, F32.add(acc, Bool.pick(F32, Nat.is_eq(i, g), term, 0.0)))
    case _ _:
      acc

type Separation is Data:
  Separation{within: F32, other: F32}

def compare_group(own: Bool, d: F32, +w: F32, acc: Separation) -> Separation:
  match own acc:
    case True{} Separation{a, b}:
      Separation{(d / (w - 1.0) : F32), b}
    case False{} Separation{a, +b}:
      Separation{a, Bool.pick(F32, F32.is_gt(w, 0.0), F32.min(b, F32.div(d, w)), b)}

def nearby(ss: List<&2, Sample>, +xs: List<&2, Sample>, +ids: List<&2, Nat>, +own: Nat, +p: Point, +i: Nat, acc: Separation) -> Separation:
  match ss:
    case Nil{}:
      acc
    case Con{Sample{q, w}, rest}:
      nearby(rest, xs, ids, own, p, 1n+i,
        compare_group(Nat.is_eq(i, own), distances(xs, ids, i, p, 0.0), w, acc))

type Average is Data:
  Average{sum: F32, mass: F32}

def contribution(s: Separation, +w: F32, +acc: Average, multiple: Bool) -> Average:
  match s acc:
    case Separation{+a, +b} Average{sum, mass}:
      +denom = F32.max(a, b)
      value = Bool.pick(F32, F32.is_gt(denom, 0.0), ((b - a) / denom : F32), 0.0)
      Bool.pick(Average, multiple && F32.is_lt(b, 3.4028234e38),
        Average{(sum + w * value : F32), F32.add(mass, w)}, acc)

def average(a: Average) -> F32:
  Average{sum, +mass} = a
  Bool.pick(F32, F32.is_gt(mass, 0.0), F32.div(sum, mass), 0.0)

def silhouettes(ps: List<&2, Sample>, gs: List<&2, Nat>, +xs: List<&2, Sample>, +ids: List<&2, Nat>, +ss: List<&2, Sample>, acc: Average) -> F32:
  match ps gs:
    case Con{Sample{p, w}, pt} Con{+g, gt}:
      sep = nearby(ss, xs, ids, g, p, 0n, Separation{0.0, 3.4028234e38})
      enough = F32.is_gt(weight(sample_at(ss, g)), 1.0)
      silhouettes(pt, gt, xs, ids, ss, contribution(sep, w, acc, enough))
    case _ _:
      average(acc)

def silhouette(+xs: List<&2, Sample>, +ids: List<&2, Nat>, k: Nat) -> F32:
  ss = totals(List.replicate(Point, k, origin()), xs, ids, 0n)
  silhouettes(xs, ids, xs, ids, ss, Average{0.0, 0.0})

def populated(ss: List<&2, Sample>) -> Bool:
  match ss:
    case Nil{}:
      True{}
    case Con{Sample{p, w}, rest}:
      F32.is_ge(w, 2.0) && populated(rest)

def means(ss: List<&2, Sample>) -> List<&2, Point>:
  match ss:
    case Nil{}:
      []
    case Con{Sample{p, w}, rest}:
      divide(p, w) <> means(rest)

# Undo a refinement that would strand one person or lose a whole group.
def refine(fuel: Nat, +xs: List<&2, Sample>, +fit: Fit) -> Fit:
  match fuel fit:
    case 1n+n Fit{old, cs, sums, True{}}:
      +ids = assignments(xs, cs, [])
      +ss = totals(cs, xs, ids, 0n)
      next = {Fit{ids, means(ss), ss, Bool.not(same(old, ids, True{}))} : Fit}
      refine(n, xs, Bool.pick(Fit, populated(ss), next, Fit{old, cs, sums, False{}}))
    case _ _:
      fit

type Choice is Data:
  United{}
  Split{k: Nat, sil: F32, ids: List<&2, Nat>, centers: List<&2, Point>}

def proposal(k: Nat, sil: F32, fit: Fit) -> Choice:
  Fit{ids, cs, sums, moved} = fit
  Split{k, sil, ids, cs}

def align(pass: Bool, xs: List<&2, Sample>, links: List<&2, Nat>, k: Nat, sil: F32, fit: Fit) -> Choice:
  match pass links fit:
    case False{} _ _:
      United{}
    case True{} Nil{} _:
      proposal(k, sil, fit)
    case True{} Con{i, rest} Fit{ids, cs, ss, moved}:
      initial_ids = remap(i <> rest, ids, [])
      proposal(k, sil, refine(4n, xs, Fit{initial_ids, cs, ss, True{}}))

def floor_met(sil: F32) -> Bool:
  F32.is_ge(sil, 0.25)

def assess(+run: Run, xs: List<&2, Sample>, b: BaseSet, k: Nat) -> Choice:
  match run b:
    case Run{Fit{ids, cs, ss, moved}, loss} BaseSet{+ps, links}:
      +sil = silhouettes(ps, ids, ps, ids, ss, Average{0.0, 0.0})
      align(floor_met(sil) && populated(ss), xs, links, k, sil, Fit{ids, cs, ss, moved})

def candidate(xs: List<&2, Sample>, +b: BaseSet, k: Nat, rounds: List<&2, List<&2, F32>>) -> Choice:
  match b:
    case BaseSet{ps, links}:
      assess(kmeans(ps, rounds), xs, b, k)

def candidates(limit: Nat, b: BaseSet) -> List<&2, Nat>:
  match b:
    case BaseSet{ps, links}:
      List.drop(&2, Nat, List.range(1n+Nat.min(5n, Nat.min(limit, count(ps, 0n)))), 2n)

def attempts(base_run: Bool) -> Nat:
  Bool.pick(Nat, base_run, 2n, 4n)

# Only validated candidates enter this list. Keep the earliest on a tie,
# including the first score recorded for the previous group count.
type Score is Data:
  Score{k: Nat, sil: F32}

def better(+s: Score, +best: Score) -> Score:
  match s best:
    case Score{i, a} Score{j, b}:
      Bool.pick(Score, F32.is_gt(a, b), s, best)

def leader(xs: List<&2, Score>, best: Score) -> Score:
  match xs:
    case Nil{}:
      best
    case Con{s, rest}:
      leader(rest, better(s, best))

def previous(xs: List<&2, Score>, +k: Nat, found: Maybe<&2, Score>) -> Maybe<&2, Score>:
  match xs found:
    case Con{Score{+i, sil}, rest} None{}:
      previous(rest, k, Bool.pick(Maybe<&2, Score>, Nat.is_eq(i, k), Some{Score{i, sil}}, None{}))
    case _ _:
      found

def buffer_hundredths() -> Nat:
  2n

def improves(best: F32, prior: F32) -> Bool:
  F32.is_gt(F32.sub(best, prior), F32.div(F32.from_nat(buffer_hundredths()), 100.0))

def smooth(best: Score, prior: Maybe<&2, Score>) -> Nat:
  match best prior:
    case Score{k, sil} None{}:
      k
    case Score{k, sil} Some{Score{p, old}}:
      Bool.pick(Nat, improves(sil, old), k, p)

def select(+scores: List<&2, Score>, prior: Maybe<&2, Nat>) -> Nat:
  match scores prior:
    case Nil{} _:
      1n
    case Con{s, rest} None{}:
      smooth(leader(rest, s), None{})
    case Con{s, rest} Some{k}:
      smooth(leader(rest, s), previous(scores, k, None{}))

def chosen(xs: List<&2, Choice>, +k: Nat) -> Choice:
  match xs:
    case Nil{}:
      United{}
    case Con{United{}, rest}:
      chosen(rest, k)
    case Con{Split{+i, sil, ids, cs}, rest}:
      Bool.pick(Choice, Nat.is_eq(k, i), Split{i, sil, ids, cs}, chosen(rest, k))

# Final publication uses integer head counts from the original people,
# never the number of base centres, or a rounded floating-point weight.
def size(ids: List<&2, Nat>, +g: Nat, +n: Nat) -> Nat:
  match ids:
    case Nil{}:
      n
    case Con{i, rest}:
      size(rest, g, Bool.pick(Nat, Nat.is_eq(i, g), 1n+n, n))

def sufficient(+k: Nat, +ids: List<&2, Nat>) -> Bool:
  match k:
    case 0n:
      True{}
    case 1n+p:
      Nat.is_ge(size(ids, p, 0n), 2n) && sufficient(p, ids)

def covered(xs: List<&2, Sample>, ids: List<&2, Nat>, +k: Nat, ok: Bool) -> Bool:
  match xs ids ok:
    case Nil{} Nil{} True{}:
      True{}
    case Con{x, xt} Con{g, gt} True{}:
      covered(xt, gt, k, Nat.is_lt(g, k))
    case _ _ _:
      False{}

def allowed(+k: Nat, reached: Bool, enough: Bool) -> Bool:
  reached && (enough && (Nat.is_le(k, 5n) && Nat.is_ge(k, 2n)))

def valid(xs: List<&2, Sample>, +k: Nat, sil: F32, +ids: List<&2, Nat>, cs: List<&2, Point>) -> Bool:
  allowed(k, floor_met(sil), sufficient(k, ids)) &&
    (covered(xs, ids, k, True{}) && Nat.is_eq(k, List.length(&2, Point, cs)))

type Grouping is Data:
  Grouping{k: Nat, ids: List<&2, Nat>, centers: List<&2, Point>, sil: Maybe<&2, F32>}

def zeros(xs: List<&2, Sample>, acc: List<&2, Nat>) -> List<&2, Nat>:
  match xs:
    case Nil{}:
      acc
    case Con{x, rest}:
      zeros(rest, 0n <> acc)

def centroid(b: Bounds) -> Point:
  Box{low, high, sum, n} = b
  divide(sum, F32.from_nat(n))

def united(+xs: List<&2, Sample>) -> Grouping:
  match xs:
    case Nil{}:
      Grouping{0n, [], [], None{}}
    case Con{x, rest}:
      Grouping{1n, zeros(xs, []), [centroid(bounds(xs))], None{}}

def publish(+xs: List<&2, Sample>, choice: Choice) -> Grouping:
  match choice:
    case United{}:
      united(xs)
    case Split{+k, +sil, +ids, +cs}:
      Bool.pick(Grouping, valid(xs, k, sil, ids, cs), Grouping{k, ids, cs, Some{sil}}, united(xs))

# The splits on the shortlist, and their scores in the same order.
type Listed is Data:
  Listed{splits: List<&2, Choice>, scores: List<&2, Score>}

def note(c: Choice, rest: Listed) -> Listed:
  match c rest:
    case United{} Listed{cs, ss}:
      Listed{cs, ss}
    case Split{+k, +sil, ids, centers} Listed{cs, ss}:
      Listed{Split{k, sil, ids, centers} <> cs, Score{k, sil} <> ss}

def listed(xs: List<&2, Choice>) -> Listed:
  match xs:
    case Nil{}:
      Listed{[], []}
    case Con{c, rest}:
      note(c, listed(rest))

def settle(xs: List<&2, Sample>, field: Listed, prior: Maybe<&2, Nat>) -> Grouping:
  match field:
    case Listed{cs, ss}:
      publish(xs, chosen(cs, select(ss, prior)))

def choose(xs: List<&2, Sample>, choices: List<&2, Choice>, prior: Maybe<&2, Nat>) -> Grouping:
  settle(xs, listed(choices), prior)
