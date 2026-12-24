import Base
import ./LAWS.bend as L
import ./kernel.bend as K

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

def L.no_votes_no_point(threshold):
  match threshold:
    case 0n:
      {==}
    case 1n+p:
      {==}

law self_ge:
  for +n: Nat
  {Nat.is_ge(n, n) == True{} : Bool}
def self_ge(n):
  match n:
    case 0n:
      {==}
    case 1n+p:
      self_ge(p)

def L.the_threshold_counts(n):
  self_ge(n)

def L.a_cut_cannot_drop_or_duplicate_a_point(x, lo, hi, left):
  match left:
    case True{}:
      {==}
    case False{}:
      {==}

law put_one:
  for +b: K.Sides
  for x: K.Sample
  for left: Bool
  {L.population(K.put(left, x, b)) == 1n+L.population(b) : Nat}
def put_one(b, x, left):
  match b left:
    case K.Sides{lo, hi} True{}:
      {==}
    case K.Sides{lo, hi} False{}:
      add_succ(List.length(&2, K.Sample, lo), List.length(&2, K.Sample, hi))

law partition:
  for +xs: List<&2, K.Sample>
  for +cut: K.Cut
  for +b: K.Sides
  {L.population(K.split(xs, cut, b)) == Nat.add(List.length(&2, K.Sample, xs), L.population(b)) : Nat}
def partition(xs, cut, b):
  match xs:
    case Nil{}:
      {==}
    case Con{x, rest}:
      %add_succ(List.length(&2, K.Sample, rest), L.population(b)) :
        {L.population(K.split(x <> rest, cut, b)) == _ : Nat}
      %put_one(b, x, K.lower(cut, x)) :
        {L.population(K.split(x <> rest, cut, b)) == Nat.add(List.length(&2, K.Sample, rest), _) : Nat}
      partition(rest, cut, K.put(K.lower(cut, x), x, b))

def L.cutting_adds_every_point(xs, cut, bins):
  partition(xs, cut, bins)

def L.partition_preserves_population(xs, cut):
  %add_zero(List.length(&2, K.Sample, xs)) : {L.population(K.split(xs, cut, K.Sides{[], []})) == _ : Nat}
  partition(xs, cut, K.Sides{[], []})

law measured:
  for +xs: List<&2, K.Sample>
  for +b: K.Bounds
  {L.mass(K.cell(K.measure(xs, b))) == Nat.add(List.length(&2, K.Sample, xs), L.mass(K.cell(b))) : Nat}
def measured(xs, b):
  match xs b:
    case Nil{} _:
      {==}
    case Con{K.Sample{K.Point{x, y}, w}, rest} K.Box{K.Point{a, c}, K.Point{u, v}, total, n}:
      %add_succ(List.length(&2, K.Sample, rest), n) :
        {L.mass(K.cell(K.measure(rest, K.extend(b, K.Point{x, y})))) == _ : Nat}
      measured(rest, K.extend(b, K.Point{x, y}))

law one_leaf:
  for +xs: List<&2, K.Sample>
  {L.mass(K.cell(K.bounds(xs))) == List.length(&2, K.Sample, xs) : Nat}
def one_leaf(xs):
  match xs:
    case Nil{}:
      {==}
    case Con{K.Sample{p, w}, rest}:
      %add_zero(List.length(&2, K.Sample, rest)) : {L.mass(K.cell(K.bounds(xs))) == 1n+_ : Nat}
      %add_succ(List.length(&2, K.Sample, rest), 0n) : {L.mass(K.cell(K.bounds(xs))) == _ : Nat}
      measured(rest, K.Box{p, p, p, 1n})

law side_count:
  for +b: K.Sides
  {Nat.add(List.length(&2, K.Sample, K.side(b, True{})), List.length(&2, K.Sample, K.side(b, False{}))) == L.population(b) : Nat}
def side_count(b):
  match b:
    case K.Sides{lo, hi}:
      {==}

law conserve:
  for +d: Nat
  for stop: Bool
  for +limit: Nat
  for +xs: List<&2, K.Sample>
  {L.mass(K.tree(d, stop, limit, xs, K.bounds(xs))) == List.length(&2, K.Sample, xs) : Nat}
def conserve(d, stop, limit, xs):
  match d stop:
    case 0n _:
      one_leaf(xs)
    case 1n+p True{}:
      one_leaf(xs)
    case 1n+p False{}:
      +cut = K.pivot(K.bounds(xs))
      +bins = K.split(xs, cut, K.Sides{[], []})
      +lo = K.side(bins, True{})
      +hi = K.side(bins, False{})
      +a = K.leaf(K.bounds(lo), limit)
      +b = K.leaf(K.bounds(hi), limit)
      %L.partition_preserves_population(xs, cut) : {L.mass(K.tree(1n+p, False{}, limit, xs, K.bounds(xs))) == _ : Nat}
      %side_count(bins) : {L.mass(K.tree(1n+p, False{}, limit, xs, K.bounds(xs))) == _ : Nat}
      %conserve(p, a, limit, lo) :
        {L.mass(K.tree(1n+p, False{}, limit, xs, K.bounds(xs))) == Nat.add(_, List.length(&2, K.Sample, hi)) : Nat}
      %conserve(p, b, limit, hi) :
        {L.mass(K.tree(1n+p, False{}, limit, xs, K.bounds(xs))) == Nat.add(L.mass(K.tree(p, a, limit, lo, K.bounds(lo))), _) : Nat}
      {==}

def L.bins_lose_no_weight(depth, limit, xs):
  conserve(depth, K.leaf(K.bounds(xs), limit), limit, xs)

law reverse_length:
  for +xs: List<&2, Nat>
  for +acc: List<&2, Nat>
  {List.length(&2, Nat, List.reverse.go(&2, Nat, xs, acc)) ==
    Nat.add(List.length(&2, Nat, xs), List.length(&2, Nat, acc)) : Nat}
def reverse_length(xs, acc):
  match xs:
    case Nil{}:
      {==}
    case Con{x, rest}:
      %add_succ(List.length(&2, Nat, rest), List.length(&2, Nat, acc)) :
        {List.length(&2, Nat, List.reverse.go(&2, Nat, xs, acc)) == _ : Nat}
      reverse_length(rest, x <> acc)

law lookup_length:
  for +xs: List<&2, K.Sample>
  for +t: K.Tree
  for +acc: List<&2, Nat>
  {List.length(&2, Nat, K.lookups(xs, t, acc)) ==
    Nat.add(List.length(&2, K.Sample, xs), List.length(&2, Nat, acc)) : Nat}
def lookup_length(xs, t, acc):
  match xs:
    case Nil{}:
      %add_zero(List.length(&2, Nat, acc)) : {List.length(&2, Nat, List.reverse(&2, Nat, acc)) == _ : Nat}
      reverse_length(acc, [])
    case Con{x, rest}:
      %add_succ(List.length(&2, K.Sample, rest), List.length(&2, Nat, acc)) :
        {List.length(&2, Nat, K.lookups(xs, t, acc)) == _ : Nat}
      lookup_length(rest, t, K.locate(10n, t, x, 0n) <> acc)

def L.one_cell_per_person(xs, bins):
  %add_zero(List.length(&2, K.Sample, xs)) : {List.length(&2, Nat, K.lookups(xs, bins, [])) == _ : Nat}
  lookup_length(xs, bins, [])

def Never(b: Bool) -> Type:
  match b:
    case False{}:
      Unit
    case True{}:
      Empty

def impossible(-A: Type, e: Empty) -> A:
  match e:

def clash(h: {False{} == True{} : Bool}) -> Empty:
  %h : Never(_)
  Unit{}

law left:
  for +a: Bool
  for +b: Bool
  for h: {Bool.and(a, b) == True{} : Bool}
  {a == True{} : Bool}
def left(a, b, h):
  match a:
    case True{}:
      {==}
    case False{}:
      h

law right:
  for +a: Bool
  for +b: Bool
  for h: {Bool.and(a, b) == True{} : Bool}
  {b == True{} : Bool}
def right(a, b, h):
  match a:
    case True{}:
      h
    case False{}:
      impossible({b == True{} : Bool}, clash(h))

law no:
  for +a: Bool
  {Bool.and(a, False{}) == False{} : Bool}
def no(a):
  match a:
    case True{}:
      {==}
    case False{}:
      {==}

law nothing_to_choose:
  for +n: Nat
  {List.drop(&2, Nat, List.range(1n+Nat.min(5n, Nat.min(1n, n))), 2n) == [] : List<&2, Nat>}
def nothing_to_choose(n):
  match n:
    case 0n:
      {==}
    case 1n+p:
      {==}

def L.one_group_leaves_nothing_to_choose(b):
  match b:
    case K.BaseSet{+ps, links}:
      nothing_to_choose(K.count(ps, 0n))

law only_two:
  for +n: Nat
  {L.below_limit(List.drop(&2, Nat, List.range(1n+Nat.min(5n, Nat.min(2n, n))), 2n), 3n) == True{} : Bool}
def only_two(n):
  match n:
    case 0n:
      {==}
    case 1n+0n:
      {==}
    case 1n+1n+p:
      {==}

def L.two_groups_are_the_only_choice(b):
  match b:
    case K.BaseSet{+ps, links}:
      only_two(K.count(ps, 0n))

def L.no_qualifying_split_means_united(xs, previous):
  {==}

law reject:
  for +xs: List<&2, K.Sample>
  for +k: Nat
  for +s: F32
  for +ids: List<&2, Nat>
  for +cs: List<&2, K.Point>
  for h: {K.allowed(k, K.floor_met(s), K.sufficient(k, ids)) == False{} : Bool}
  {K.publish(xs, K.Split{k, s, ids, cs}) == K.united(xs) : K.Grouping}
def reject(xs, k, s, ids, cs, h):
  %Equal.sym(Bool, K.allowed(k, K.floor_met(s), K.sufficient(k, ids)), False{}, h) :
    {Bool.pick(K.Grouping, Bool.and(_, Bool.and(K.covered(xs, ids, k, True{}), Nat.is_eq(k, List.length(&2, K.Point, cs)))),
      K.Grouping{k, ids, cs, Some{s}}, K.united(xs)) == K.united(xs) : K.Grouping}
  {==}

law weak:
  for +k: Nat
  for +met: Bool
  for +enough: Bool
  for h: {met == False{} : Bool}
  {K.allowed(k, met, enough) == False{} : Bool}
def weak(k, met, enough, h):
  %Equal.sym(Bool, met, False{}, h) : {K.allowed(k, _, enough) == False{} : Bool}
  {==}

def L.a_quarter_is_the_floor(s):
  {==}

def L.a_weak_split_falls_back(xs, k, s, ids, cs, h):
  reject(xs, k, s, ids, cs, weak(k, K.floor_met(s), K.sufficient(k, ids), h))

law small:
  for +n: Nat
  for h: {Nat.is_lt(n, 2n) == True{} : Bool}
  {Nat.is_ge(n, 2n) == False{} : Bool}
def small(n, h):
  match n:
    case 0n:
      {==}
    case 1n:
      {==}
    case 2n+p:
      match p:
        case 0n:
          impossible({True{} == False{} : Bool}, clash(h))
        case 1n+q:
          impossible({True{} == False{} : Bool}, clash(h))

def lift_case(+p: Nat, +g: Nat, e: {p == g : Nat} | {Nat.is_lt(g, p) == True{} : Bool}) ->
  {1n+p == 1n+g : Nat} | {Nat.is_lt(1n+g, 1n+p) == True{} : Bool}:
  match e:
    case Inl{h}:
      Inl{Equal.cong(Nat, Nat, x => 1n+x, p, g, h)}
    case Inr{h}:
      Inr{h}

def below(+p: Nat, +g: Nat, h: {Nat.is_lt(g, 1n+p) == True{} : Bool}) ->
  {p == g : Nat} | {Nat.is_lt(g, p) == True{} : Bool}:
  match p g:
    case 0n 0n:
      Inl{{==}}
    case 0n 1n+q:
      match q:
        case 0n:
          Inr{h}
        case 1n+j:
          Inr{h}
    case 1n+n 0n:
      Inr{{==}}
    case 1n+n 1n+j:
      lift_case(n, j, below(n, j, h))

def member_step(+p: Nat, +g: Nat, +ids: List<&2, Nat>,
  e: {p == g : Nat} | {Nat.is_lt(g, p) == True{} : Bool},
  tiny: {Nat.is_ge(K.size(ids, g, 0n), 2n) == False{} : Bool},
  ih: {Nat.is_lt(g, p) == True{} : Bool} -> {Nat.is_ge(K.size(ids, g, 0n), 2n) == False{} : Bool} -> {K.sufficient(p, ids) == False{} : Bool}) ->
  {K.sufficient(1n+p, ids) == False{} : Bool}:
  match e:
    case Inl{h}:
      %Equal.sym(Nat, p, g, h) :
        {Bool.and(Nat.is_ge(K.size(ids, _, 0n), 2n), K.sufficient(p, ids)) == False{} : Bool}
      %Equal.sym(Bool, Nat.is_ge(K.size(ids, g, 0n), 2n), False{}, tiny) :
        {Bool.and(_, K.sufficient(p, ids)) == False{} : Bool}
      {==}
    case Inr{h}:
      %Equal.sym(Bool, K.sufficient(p, ids), False{}, ih(h, tiny)) :
        {Bool.and(Nat.is_ge(K.size(ids, p, 0n), 2n), _) == False{} : Bool}
      no(Nat.is_ge(K.size(ids, p, 0n), 2n))

law insufficient:
  for +k: Nat
  for +g: Nat
  for +ids: List<&2, Nat>
  for inside: {Nat.is_lt(g, k) == True{} : Bool}
  for tiny: {Nat.is_ge(K.size(ids, g, 0n), 2n) == False{} : Bool}
  {K.sufficient(k, ids) == False{} : Bool}
def insufficient(k, g, ids, inside, tiny):
  match k:
    case 0n:
      match g:
        case 0n:
          impossible({True{} == False{} : Bool}, clash(inside))
        case 1n+j:
          impossible({True{} == False{} : Bool}, clash(inside))
    case 1n+p:
      member_step(p, g, ids, below(p, g, inside), tiny, h => t => insufficient(p, g, ids, h, t))

def L.a_small_group_is_noticed(k, g, ids, inside, tiny):
  insufficient(k, g, ids, inside, small(K.size(ids, g, 0n), tiny))

def L.no_singleton_group(xs, k, g, s, ids, cs, inside, tiny):
  h = insufficient(k, g, ids, inside, small(K.size(ids, g, 0n), tiny))
  %Equal.sym(Bool, K.sufficient(k, ids), False{}, h) :
    {Bool.pick(K.Grouping, Bool.and(K.allowed(k, K.floor_met(s), _),
      Bool.and(K.covered(xs, ids, k, True{}), Nat.is_eq(k, List.length(&2, K.Point, cs)))),
      K.Grouping{k, ids, cs, Some{s}}, K.united(xs)) == K.united(xs) : K.Grouping}
  %Equal.sym(Bool, Bool.and(K.floor_met(s), False{}), False{}, no(K.floor_met(s))) :
    {Bool.pick(K.Grouping, Bool.and(_,
      Bool.and(K.covered(xs, ids, k, True{}), Nat.is_eq(k, List.length(&2, K.Point, cs)))),
      K.Grouping{k, ids, cs, Some{s}}, K.united(xs)) == K.united(xs) : K.Grouping}
  {==}

law zeros_cons:
  for +xs: List<&2, K.Sample>
  for +acc: List<&2, Nat>
  {K.zeros(xs, 0n <> acc) == 0n <> K.zeros(xs, acc) : List<&2, Nat>}
def zeros_cons(xs, acc):
  match xs:
    case Nil{}:
      {==}
    case Con{x, rest}:
      zeros_cons(rest, 0n <> acc)

law zeros_cover:
  for +xs: List<&2, K.Sample>
  {K.covered(xs, K.zeros(xs, []), 1n, True{}) == True{} : Bool}
def zeros_cover(xs):
  match xs:
    case Nil{}:
      {==}
    case Con{x, rest}:
      %Equal.sym(List<&2, Nat>, K.zeros(rest, [0n]), 0n <> K.zeros(rest, []), zeros_cons(rest, [])) :
        {K.covered(x <> rest, _, 1n, True{}) == True{} : Bool}
      zeros_cover(rest)

law united_safe:
  for +xs: List<&2, K.Sample>
  {L.accounted(xs, K.united(xs)) == True{} : Bool}
def united_safe(xs):
  match xs:
    case Nil{}:
      {==}
    case Con{x, rest}:
      %Equal.sym(Bool, K.covered(xs, K.zeros(xs, []), 1n, True{}), True{}, zeros_cover(xs)) :
        {Bool.and(_, True{}) == True{} : Bool}
      {==}

law extract:
  for +a: Bool
  for +b: Bool
  for +c: Bool
  for +d: Bool
  for +e: Bool
  for +f: Bool
  for h: {Bool.and(Bool.and(a, Bool.and(b, Bool.and(c, d))), Bool.and(e, f)) == True{} : Bool}
  {Bool.and(e, c) == True{} : Bool}
def extract(a, b, c, d, e, f, h):
  match a b c d e:
    case True{} True{} True{} True{} True{}:
      {==}
    case True{} True{} True{} True{} False{}:
      h
    case True{} True{} True{} False{} _:
      impossible({Bool.and(e, True{}) == True{} : Bool}, clash(h))
    case True{} True{} False{} _ _:
      impossible({Bool.and(e, False{}) == True{} : Bool}, clash(h))
    case True{} False{} _ _ _:
      impossible({Bool.and(e, c) == True{} : Bool}, clash(h))
    case False{} _ _ _ _:
      impossible({Bool.and(e, c) == True{} : Bool}, clash(h))

law checked:
  for +xs: List<&2, K.Sample>
  for +k: Nat
  for +s: F32
  for +ids: List<&2, Nat>
  for +cs: List<&2, K.Point>
  for +pass: Bool
  for h: {K.valid(xs, k, s, ids, cs) == pass : Bool}
  {L.accounted(xs, Bool.pick(K.Grouping, pass, K.Grouping{k, ids, cs, Some{s}}, K.united(xs))) == True{} : Bool}
def checked(xs, k, s, ids, cs, pass, h):
  match pass:
    case False{}:
      united_safe(xs)
    case True{}:
      extract(K.floor_met(s), K.sufficient(k, ids), Nat.is_le(k, 5n), Nat.is_ge(k, 2n),
        K.covered(xs, ids, k, True{}), Nat.is_eq(k, List.length(&2, K.Point, cs)), h)

law publication:
  for +xs: List<&2, K.Sample>
  for +choice: K.Choice
  {L.accounted(xs, K.publish(xs, choice)) == True{} : Bool}
def publication(xs, choice):
  match choice:
    case K.United{}:
      united_safe(xs)
    case K.Split{k, s, ids, cs}:
      checked(xs, k, s, ids, cs, K.valid(xs, k, s, ids, cs), {==})

law settled:
  for +xs: List<&2, K.Sample>
  for +field: K.Listed
  for +prior: Maybe<&2, Nat>
  {L.accounted(xs, K.settle(xs, field, prior)) == True{} : Bool}
def settled(xs, field, prior):
  match field:
    case K.Listed{cs, ss}:
      publication(xs, K.chosen(cs, K.select(ss, prior)))

def L.everybody_has_a_group(xs, choices, prior):
  settled(xs, K.listed(choices), prior)

law length_from_cover:
  for +xs: List<&2, K.Sample>
  for +ids: List<&2, Nat>
  for +k: Nat
  for +ok: Bool
  for h: {K.covered(xs, ids, k, ok) == True{} : Bool}
  {List.length(&2, Nat, ids) == List.length(&2, K.Sample, xs) : Nat}
def length_from_cover(xs, ids, k, ok, h):
  match xs ids:
    case Nil{} Nil{}:
      {==}
    case Nil{} Con{i, it}:
      impossible({1n+List.length(&2, Nat, it) == 0n : Nat}, clash(h))
    case Con{x, xt} Nil{}:
      impossible({0n == 1n+List.length(&2, K.Sample, xt) : Nat}, clash(h))
    case Con{x, xt} Con{i, it}:
      match ok:
        case True{}:
          %length_from_cover(xt, it, k, Nat.is_lt(i, k), h) :
            {1n+List.length(&2, Nat, it) == 1n+_ : Nat}
          {==}
        case False{}:
          impossible({1n+List.length(&2, Nat, it) == 1n+List.length(&2, K.Sample, xt) : Nat}, clash(h))

law length_from_result:
  for +xs: List<&2, K.Sample>
  for +out: K.Grouping
  for h: {L.accounted(xs, out) == True{} : Bool}
  {List.length(&2, Nat, L.labels(out)) == List.length(&2, K.Sample, xs) : Nat}
def length_from_result(xs, out, h):
  match out:
    case K.Grouping{k, ids, cs, sil}:
      length_from_cover(xs, ids, k, True{}, left(K.covered(xs, ids, k, True{}), Nat.is_le(k, 5n), h))

def L.one_assignment_per_person(xs, choice):
  length_from_result(xs, K.publish(xs, choice), publication(xs, choice))

law passed_step:
  for +xs: List<&2, K.Sample>
  for +ids: List<&2, Nat>
  for +k: Nat
  for +ok: Bool
  for h: {K.covered(xs, ids, k, ok) == True{} : Bool}
  {ok == True{} : Bool}
def passed_step(xs, ids, k, ok, h):
  match xs ids ok:
    case _ _ True{}:
      {==}
    case Nil{} Nil{} False{}:
      h
    case Nil{} Con{i, it} False{}:
      h
    case Con{x, xt} Nil{} False{}:
      h
    case Con{x, xt} Con{i, it} False{}:
      h

def below_step(+xs: List<&2, K.Sample>, +ids: List<&2, Nat>, +k: Nat, +ok: Bool,
  h: {K.covered(xs, ids, k, ok) == True{} : Bool},
  ih: {K.covered(xs, ids, k, True{}) == True{} : Bool} -> {L.below_limit(ids, k) == True{} : Bool}) ->
  {Bool.and(ok, L.below_limit(ids, k)) == True{} : Bool}:
  match ok:
    case True{}:
      ih(h)
    case False{}:
      passed_step(xs, ids, k, False{}, h)

law below_all:
  for +xs: List<&2, K.Sample>
  for +ids: List<&2, Nat>
  for +k: Nat
  for h: {K.covered(xs, ids, k, True{}) == True{} : Bool}
  {L.below_limit(ids, k) == True{} : Bool}
def below_all(xs, ids, k, h):
  match xs ids:
    case _ Nil{}:
      {==}
    case Nil{} Con{i, it}:
      impossible({L.below_limit(i <> it, k) == True{} : Bool}, clash(h))
    case Con{x, xt} Con{i, it}:
      below_step(xt, it, k, Nat.is_lt(i, k), h, e => below_all(xt, it, k, e))

law below_result:
  for +xs: List<&2, K.Sample>
  for +out: K.Grouping
  for h: {L.accounted(xs, out) == True{} : Bool}
  {L.below_limit(L.labels(out), L.groups(out)) == True{} : Bool}
def below_result(xs, out, h):
  match out:
    case K.Grouping{k, ids, cs, sil}:
      below_all(xs, ids, k, left(K.covered(xs, ids, k, True{}), Nat.is_le(k, 5n), h))

def L.an_approved_split_has_no_label_too_high(xs, k, s, ids, cs, h):
  below_all(xs, ids, k, left(K.covered(xs, ids, k, True{}), Nat.is_le(k, 5n),
    extract(K.floor_met(s), K.sufficient(k, ids), Nat.is_le(k, 5n), Nat.is_ge(k, 2n),
      K.covered(xs, ids, k, True{}), Nat.is_eq(k, List.length(&2, K.Point, cs)), h)))

def L.group_zero_is_below_one_group(xs):
  below_all(xs, K.zeros(xs, []), 1n, zeros_cover(xs))

def L.labels_are_strictly_below_the_count(xs, choice):
  below_result(xs, K.publish(xs, choice), publication(xs, choice))

def L.a_validated_split_is_published(xs, k, s, ids, cs, h):
  %Equal.sym(Bool, K.valid(xs, k, s, ids, cs), True{}, h) :
    {Bool.pick(K.Grouping, _, K.Grouping{k, ids, cs, Some{s}}, K.united(xs)) ==
      K.Grouping{k, ids, cs, Some{s}} : K.Grouping}
  {==}

law cap:
  for +xs: List<&2, K.Sample>
  for +out: K.Grouping
  for h: {L.accounted(xs, out) == True{} : Bool}
  {Nat.is_le(L.groups(out), 5n) == True{} : Bool}
def cap(xs, out, h):
  match out:
    case K.Grouping{k, ids, cs, sil}:
      right(K.covered(xs, ids, k, True{}), Nat.is_le(k, 5n), h)

def L.never_six_groups(xs, choice):
  cap(xs, K.publish(xs, choice), publication(xs, choice))

def L.fallback_is_one_group(x, xs):
  {==}

def L.labels_below_one_all_count_for_group_zero(ids, n, h):
  match ids:
    case Nil{}:
      {==}
    case Con{0n, rest}:
      %add_succ(List.length(&2, Nat, rest), n) : {K.size(rest, 0n, 1n+n) == _ : Nat}
      L.labels_below_one_all_count_for_group_zero(rest, 1n+n, h)
    case Con{1n+j, rest}:
      match j:
        case 0n:
          impossible({K.size(Con{1n, rest}, 0n, n) == 1n+Nat.add(List.length(&2, Nat, rest), n) : Nat}, clash(h))
        case 1n+i:
          impossible({K.size(Con{2n+i, rest}, 0n, n) == 1n+Nat.add(List.length(&2, Nat, rest), n) : Nat}, clash(h))

law alone:
  for +xs: List<&2, K.Sample>
  for +out: K.Grouping
  for +h: {L.accounted(xs, out) == True{} : Bool}
  for one: {L.groups(out) == 1n : Nat}
  {L.members(L.labels(out), 0n) == List.length(&2, K.Sample, xs) : Nat}
def alone(xs, out, h, one):
  match out:
    case K.Grouping{k, ids, cs, sil}:
      +cover = left(K.covered(xs, ids, k, True{}), Nat.is_le(k, 5n), h)
      %length_from_cover(xs, ids, k, True{}, cover) : {K.size(ids, 0n, 0n) == _ : Nat}
      %add_zero(List.length(&2, Nat, ids)) : {K.size(ids, 0n, 0n) == _ : Nat}
      L.labels_below_one_all_count_for_group_zero(ids, 0n,
        %one : {L.below_limit(ids, _) == True{} : Bool}
        below_all(xs, ids, k, cover))

def L.a_single_group_holds_everybody(xs, choices, prior, h):
  alone(xs, K.choose(xs, choices, prior), settled(xs, K.listed(choices), prior), h)

def L.gain_is_strict_and_absolute(s, old):
  {==}

def L.the_buffer_protects_the_previous_count(k, s, p, old, h):
  %Equal.sym(Bool, K.improves(s, old), False{}, h) : {Bool.pick(Nat, _, k, p) == p : Nat}
  {==}

def L.a_clear_improvement_wins(k, s, p, old, h):
  %Equal.sym(Bool, K.improves(s, old), True{}, h) : {Bool.pick(Nat, _, k, p) == k : Nat}
  {==}

def L.the_shortlist_respects_history(first, rest, k, s, p, old, top, found, close):
  %Equal.sym(K.Score, K.leader(rest, first), K.Score{k, s}, top) :
    {K.smooth(_, K.previous(first <> rest, p, None{})) == p : Nat}
  %Equal.sym(Maybe<&2, K.Score>, K.previous(first <> rest, p, None{}), Some{K.Score{p, old}}, found) :
    {K.smooth(K.Score{k, s}, _) == p : Nat}
  L.the_buffer_protects_the_previous_count(k, s, p, old, close)

def L.buffer_is_two_hundredths():
  {==}

def L.measuring_counts_every_point(xs, box):
  match xs box:
    case Nil{} _:
      {==}
    case Con{K.Sample{K.Point{x, y}, w}, rest} K.Box{K.Point{a, c}, K.Point{u, v}, total, n}:
      %add_succ(List.length(&2, K.Sample, rest), n) :
        {L.head_count(K.measure(rest, K.extend(box, K.Point{x, y}))) == _ : Nat}
      L.measuring_counts_every_point(rest, K.extend(box, K.Point{x, y}))

def L.a_box_counts_its_points(xs):
  match xs:
    case Nil{}:
      {==}
    case Con{K.Sample{p, w}, rest}:
      %add_zero(List.length(&2, K.Sample, rest)) : {L.head_count(K.bounds(xs)) == 1n+_ : Nat}
      %add_succ(List.length(&2, K.Sample, rest), 0n) : {L.head_count(K.bounds(xs)) == _ : Nat}
      L.measuring_counts_every_point(rest, K.Box{p, p, p, 1n})

def L.a_leaf_weighs_what_its_box_counts(box):
  match box:
    case K.Box{low, high, sum, n}:
      {==}

def L.an_approved_split_accounts_for_everybody(xs, k, s, ids, cs, h):
  extract(K.floor_met(s), K.sufficient(k, ids), Nat.is_le(k, 5n), Nat.is_ge(k, 2n),
    K.covered(xs, ids, k, True{}), Nat.is_eq(k, List.length(&2, K.Point, cs)), h)

def L.bins_lose_no_weight_at_any_depth(d, stop, limit, xs):
  conserve(d, stop, limit, xs)

def L.both_sides_together_are_everybody(b):
  side_count(b)

def L.a_zero_can_be_put_in_front(xs, acc):
  zeros_cons(xs, acc)

def L.one_group_covers_everybody(xs):
  zeros_cover(xs)

def L.a_united_map_accounts_for_everybody(xs):
  united_safe(xs)

def L.what_is_published_accounts_for_everybody(xs, choice):
  publication(xs, choice)

def L.a_cover_has_one_label_for_each_person(xs, ids, k, ok, h):
  length_from_cover(xs, ids, k, ok, h)

def L.a_cover_has_no_label_too_high(xs, ids, k, h):
  below_all(xs, ids, k, h)

def L.turning_a_list_round_keeps_its_length(xs, acc):
  reverse_length(xs, acc)

def L.looking_up_adds_one_cell_per_person(xs, t, acc):
  lookup_length(xs, t, acc)

def L.an_accounted_map_has_no_label_too_high(xs, out, h):
  below_result(xs, out, h)

def L.an_accounted_map_has_one_label_for_each_person(xs, out, h):
  length_from_result(xs, out, h)

def L.a_settled_map_accounts_for_everybody(xs, field, prior):
  settled(xs, field, prior)
