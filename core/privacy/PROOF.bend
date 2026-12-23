import Base
import ./LAWS.bend as L
import ./kernel.bend as K

# ---------------------------------------------------------------------------
# Logic
# ---------------------------------------------------------------------------

# Once False equals True, every equation holds.
law clash:
  for -T: Type
  for -x: T
  for -y: T
  for e: {False{} == True{} : Bool}
  {x == y : T}
def clash(T, x, y, e):
  Equal.cong(Bool, T, b => Bool.pick(T, b, y, x), False{}, True{}, e)

law and_false:
  for +b: Bool
  {Bool.and(b, False{}) == False{} : Bool}
def and_false(b):
  match b:
    case True{}:
      {==}
    case False{}:
      {==}

law or_true:
  for +b: Bool
  {Bool.or(b, True{}) == True{} : Bool}
def or_true(b):
  match b:
    case True{}:
      {==}
    case False{}:
      {==}

law and_intro:
  for -a: Bool
  for -b: Bool
  for ha: {a == True{} : Bool}
  for hb: {b == True{} : Bool}
  {Bool.and(a, b) == True{} : Bool}
def and_intro(a, b, ha, hb):
  %Equal.sym(Bool, a, True{}, ha) : {Bool.and(_, b) == True{} : Bool}
  hb

law and_right:
  for +a: Bool
  for -b: Bool
  for h: {Bool.and(a, b) == True{} : Bool}
  {b == True{} : Bool}
def and_right(a, b, h):
  match a:
    case True{}:
      h
    case False{}:
      clash(Bool, b, True{}, h)

# ---------------------------------------------------------------------------
# Numbers
# ---------------------------------------------------------------------------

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

law one_more:
  for +a: Nat
  {1n+a == Nat.add(a, 1n) : Nat}
def one_more(a):
  match a:
    case 0n:
      {==}
    case 1n+p:
      %one_more(p) : {2n+p == 1n+_ : Nat}
      {==}

law add_assoc:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  {Nat.add(a, Nat.add(b, c)) == Nat.add(Nat.add(a, b), c) : Nat}
def add_assoc(a, b, c):
  match a:
    case 0n:
      {==}
    case 1n+p:
      %add_assoc(p, b, c) : {1n+Nat.add(p, Nat.add(b, c)) == 1n+_ : Nat}
      {==}

law zero_le:
  for +x: Nat
  {Nat.is_le(0n, x) == True{} : Bool}
def zero_le(x):
  match x:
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

law sub_add:
  for +a: Nat
  for +x: Nat
  {Nat.sub(Nat.add(a, x), a) == x : Nat}
def sub_add(a, x):
  match a:
    case 0n:
      match x:
        case 0n:
          {==}
        case 1n+p:
          {==}
    case 1n+p:
      sub_add(p, x)

law no_lt_zero:
  for +p: Nat
  {False{} == Nat.is_lt(p, 0n) : Bool}
def no_lt_zero(p):
  match p:
    case 0n:
      {==}
    case 1n+q:
      {==}

law not_lt_add:
  for +k: Nat
  for +m: Nat
  {False{} == Nat.is_lt(Nat.add(k, m), k) : Bool}
def not_lt_add(k, m):
  match k:
    case 0n:
      no_lt_zero(m)
    case 1n+p:
      not_lt_add(p, m)

law lt_add_succ:
  for +f: Nat
  for +m: Nat
  {Nat.is_lt(f, 1n+Nat.add(f, m)) == True{} : Bool}
def lt_add_succ(f, m):
  match f:
    case 0n:
      {==}
    case 1n+p:
      lt_add_succ(p, m)

law overdrawn:
  for +w: Nat
  for +e: Nat
  {False{} == Nat.is_le(1n+Nat.add(w, e), w) : Bool}
def overdrawn(w, e):
  match w:
    case 0n:
      {==}
    case 1n+p:
      overdrawn(p, e)

law min_zero:
  for +p: Nat
  {0n == Nat.min(p, 0n) : Nat}
def min_zero(p):
  match p:
    case 0n:
      {==}
    case 1n+q:
      {==}

law min_le:
  for +a: Nat
  for +b: Nat
  {Nat.is_le(Nat.min(a, b), a) == True{} : Bool}
def min_le(a, b):
  match a:
    case 0n:
      {==}
    case 1n+p:
      match b:
        case 0n:
          {==}
        case 1n+q:
          min_le(p, q)

law le_sub_zero:
  for +n: Nat
  for +m: Nat
  for h: {Nat.is_le(n, m) == True{} : Bool}
  {0n == Nat.sub(n, m) : Nat}
def le_sub_zero(n, m, h):
  match n:
    case 0n:
      match m:
        case 0n:
          {==}
        case 1n+q:
          {==}
    case 1n+p:
      match m:
        case 0n:
          clash(Nat, 0n, 1n+p, h)
        case 1n+q:
          le_sub_zero(p, q, h)

# ---------------------------------------------------------------------------
# 1. Counting votes
# ---------------------------------------------------------------------------

law seen_cast:
  for +t: K.Tally
  for +b: K.Ballot
  {K.seen(K.cast(t, b)) == 1n+K.seen(t) : Nat}
def seen_cast(t, b):
  match t b:
    case K.Votes{a, d, p} K.Agree{}:
      {==}
    case K.Votes{a, d, p} K.Disagree{}:
      add_succ(a, Nat.add(d, p))
    case K.Votes{a, d, p} K.Pass{}:
      %Equal.sym(Nat, Nat.add(d, 1n+p), 1n+Nat.add(d, p), add_succ(d, p)) : {Nat.add(a, _) == 1n+Nat.add(a, Nat.add(d, p)) : Nat}
      add_succ(a, Nat.add(d, p))

def L.batches_count_like_one_list(xs, ys, t):
  match xs:
    case Nil{}:
      {==}
    case Con{x, rest}:
      L.batches_count_like_one_list(rest, ys, K.cast(t, x))

def L.no_votes_no_change(t):
  {==}

law swap_cast:
  for +t: K.Tally
  for +x: K.Ballot
  for +y: K.Ballot
  {K.cast(K.cast(t, x), y) == K.cast(K.cast(t, y), x) : K.Tally}
def swap_cast(t, x, y):
  match t x y:
    case K.Votes{a, d, p} K.Agree{} K.Agree{}:
      {==}
    case K.Votes{a, d, p} K.Agree{} K.Disagree{}:
      {==}
    case K.Votes{a, d, p} K.Agree{} K.Pass{}:
      {==}
    case K.Votes{a, d, p} K.Disagree{} K.Agree{}:
      {==}
    case K.Votes{a, d, p} K.Disagree{} K.Disagree{}:
      {==}
    case K.Votes{a, d, p} K.Disagree{} K.Pass{}:
      {==}
    case K.Votes{a, d, p} K.Pass{} K.Agree{}:
      {==}
    case K.Votes{a, d, p} K.Pass{} K.Disagree{}:
      {==}
    case K.Votes{a, d, p} K.Pass{} K.Pass{}:
      {==}

def L.every_vote_is_seen_once(b, rest, t):
  match rest:
    case Nil{}:
      seen_cast(t, b)
    case Con{c, r}:
      %swap_cast(t, c, b) : {K.seen(K.count(r, _)) == 1n+K.seen(K.count(r, K.cast(t, c))) : Nat}
      L.every_vote_is_seen_once(b, r, K.cast(t, c))

def L.the_order_of_votes_does_not_matter(x, y, rest, t):
  %swap_cast(t, x, y) : {K.count(rest, K.cast(K.cast(t, x), y)) == K.count(rest, _) : K.Tally}
  {==}

def L.the_rest_of_the_viewers_passed(a, d, p):
  %Equal.sym(Nat, Nat.sub(Nat.add(a, Nat.add(d, p)), a), Nat.add(d, p), sub_add(a, Nat.add(d, p))) : {Nat.sub(_, d) == p : Nat}
  sub_add(d, p)

# ---------------------------------------------------------------------------
# 2. Consensus needs enough viewers
# ---------------------------------------------------------------------------

# A quotient that starts one higher ends one higher.
law quotient_ahead:
  for +n: Nat
  for +m: Nat
  for +d: Nat
  for +r: Nat
  {Nat.div.go(Nat.divmod.go(n, m, 1n+d, r)) == 1n+Nat.div.go(Nat.divmod.go(n, m, d, r)) : Nat}
def quotient_ahead(n, m, d, r):
  match n m:
    case 0n m:
      {==}
    case 1n+np 0n:
      quotient_ahead(np, r, 1n+d, 0n)
    case 1n+np 1n+mp:
      quotient_ahead(np, mp, d, 1n+r)

def L.consensus_needs_three_viewers(people):
  zero_le(Nat.div(9n+Nat.sub(people, 30n), 10n))

def L.up_to_thirty_people_need_three(people, small):
  %le_sub_zero(people, 30n, small) : {3n+Nat.div(9n+_, 10n) == 3n : Nat}
  {==}

def L.thirty_one_to_forty_need_four(extra, few):
  match extra:
    case 0n:
      {==}
    case 1n:
      {==}
    case 2n:
      {==}
    case 3n:
      {==}
    case 4n:
      {==}
    case 5n:
      {==}
    case 6n:
      {==}
    case 7n:
      {==}
    case 8n:
      {==}
    case 9n:
      {==}
    case 10n+p:
      clash(Nat, K.coverage_floor(41n+p), 4n, Equal.trans(Bool, False{}, Nat.is_lt(p, 0n), True{}, no_lt_zero(p), few))

def L.ten_more_people_need_one_more_viewer(people):
  %quotient_ahead(people, 9n, 1n, 0n) : {3n+Nat.div.go(Nat.divmod.go(people, 9n, 2n, 0n)) == 3n+_ : Nat}
  {==}

def L.two_viewers_are_not_consensus(people):
  {==}

def L.the_floor_is_enough(people, more):
  le_add(K.coverage_floor(people), more)

# ---------------------------------------------------------------------------
# 3. Pools of people
# ---------------------------------------------------------------------------

def L.the_usual_k_is_three():
  {==}

def L.nobody_is_not_isolated(k):
  {==}

def L.k_people_hide_each_other(k, more):
  %not_lt_add(k, more) : {Bool.and(Nat.is_lt(0n, Nat.add(k, more)), _) == False{} : Bool}
  and_false(Nat.is_lt(0n, Nat.add(k, more)))

def L.fewer_than_k_are_isolated(few, more):
  lt_add_succ(few, more)

def L.subtraction_leaves_the_rest(k, part, rest):
  match part:
    case 0n:
      match rest:
        case 0n:
          {==}
        case 1n+r:
          {==}
    case 1n+p:
      L.subtraction_leaves_the_rest(k, p, rest)

def L.a_part_larger_than_the_whole_is_refused(k, whole, extra):
  %overdrawn(whole, extra) : {Bool.and(_, Bool.not(K.isolates(k, Nat.sub(whole, Nat.add(1n+whole, extra))))) == False{} : Bool}
  {==}

law hides_all:
  for +k: Nat
  for +x: Nat
  {K.hides(k, x, x) == True{} : Bool}
def hides_all(k, x):
  match x:
    case 0n:
      {==}
    case 1n+p:
      hides_all(k, p)

# ---------------------------------------------------------------------------
# 4. The cells of one statement
# ---------------------------------------------------------------------------

def L.a_small_group_reports_nothing(k, size, listed, seen, small):
  %Equal.sym(Bool, K.reaches(k, size), False{}, small) : {Bool.and(listed, _) == False{} : Bool}
  and_false(listed)

def L.an_unreported_group_neither_shows_nor_blocks(k, before, cell, after, silent):
  match before:
    case Nil{}:
      %Equal.sym(Bool, K.reports(k, cell), False{}, silent) : {K.keep(_, K.viewers(cell), K.shown(k, after)) == K.shown(k, after) : +List<Nat>}
      {==}
    case Con{b, bs}:
      %L.an_unreported_group_neither_shows_nor_blocks(k, bs, cell, after, silent) : {K.keep(K.reports(k, b), K.viewers(b), K.shown(k, L.row(bs, cell <> after))) == K.keep(K.reports(k, b), K.viewers(b), _) : +List<Nat>}
      {==}

# A cell that fails to reach k keeps failing when another is put before it.
law keep_thin:
  for +k: Nat
  for +r: Bool
  for +n: Nat
  for +ns: +List<Nat>
  for h: {False{} == K.all_reach(k, ns) : Bool}
  {False{} == K.all_reach(k, K.keep(r, n, ns)) : Bool}
def keep_thin(k, r, n, ns, h):
  match r:
    case False{}:
      h
    case True{}:
      %h : {False{} == Bool.and(K.reaches(k, n), _) : Bool}
      Equal.sym(Bool, Bool.and(K.reaches(k, n), False{}), False{}, and_false(K.reaches(k, n)))

law thin_all:
  for +k: Nat
  for +before: +List<K.Cell>
  for +cell: K.Cell
  for +after: +List<K.Cell>
  for +reported: {K.reports(k, cell) == True{} : Bool}
  for +thin: {K.reaches(k, K.viewers(cell)) == False{} : Bool}
  {False{} == K.all_reach(k, K.shown(k, L.row(before, cell <> after))) : Bool}
def thin_all(k, before, cell, after, reported, thin):
  match before:
    case Nil{}:
      %Equal.sym(Bool, K.reports(k, cell), True{}, reported) : {False{} == K.all_reach(k, K.keep(_, K.viewers(cell), K.shown(k, after))) : Bool}
      %Equal.sym(Bool, K.reaches(k, K.viewers(cell)), False{}, thin) : {False{} == Bool.and(_, K.all_reach(k, K.shown(k, after))) : Bool}
      {==}
    case Con{b, bs}:
      keep_thin(k, K.reports(k, b), K.viewers(b), K.shown(k, L.row(bs, cell <> after)), thin_all(k, bs, cell, after, reported, thin))

law thin_verdict:
  for +k: Nat
  for +total: Nat
  for +ns: +List<Nat>
  for h: {False{} == K.all_reach(k, ns) : Bool}
  {K.verdict(k, total, ns) == False{} : Bool}
def thin_verdict(k, total, ns, h):
  %h : {Bool.and(Bool.not(List.is_empty(&2, Nat, ns)), Bool.and(_, K.hides(k, total, K.sum(ns)))) == False{} : Bool}
  and_false(Bool.not(List.is_empty(&2, Nat, ns)))

def L.a_thin_cell_withholds_the_statement_from_every_group(k, total, before, cell, after, reported, thin):
  thin_verdict(k, total, K.shown(k, L.row(before, cell <> after)), thin_all(k, before, cell, after, reported, thin))

# If the cell did not reach k, the statement would be both published and withheld.
law reaches_or_clashes:
  for +k: Nat
  for +total: Nat
  for +before: +List<K.Cell>
  for +cell: K.Cell
  for +after: +List<K.Cell>
  for +b: Bool
  for thin: {K.reaches(k, K.viewers(cell)) == b : Bool}
  for published: {K.publishable(k, total, L.row(before, cell <> after)) == True{} : Bool}
  for reported: {K.reports(k, cell) == True{} : Bool}
  {b == True{} : Bool}
def reaches_or_clashes(k, total, before, cell, after, b, thin, published, reported):
  match b:
    case True{}:
      {==}
    case False{}:
      Equal.trans(Bool, False{}, K.publishable(k, total, L.row(before, cell <> after)), True{},
        Equal.sym(Bool, K.publishable(k, total, L.row(before, cell <> after)), False{},
          L.a_thin_cell_withholds_the_statement_from_every_group(k, total, before, cell, after, reported, thin)),
        published)

def L.a_thin_cell_is_noticed(k, before, cell, after, reported, thin):
  Equal.sym(Bool, False{}, K.all_reach(k, K.shown(k, L.row(before, cell <> after))), thin_all(k, before, cell, after, reported, thin))

def L.every_published_cell_stands_for_k_people(k, total, before, cell, after, published, reported):
  reaches_or_clashes(k, total, before, cell, after, K.reaches(k, K.viewers(cell)), {==}, published, reported)

def L.subtraction_never_isolates_a_small_pool(k, total, cells, published):
  and_right(K.all_reach(k, K.shown(k, cells)), K.hides(k, total, K.sum(K.shown(k, cells))),
    and_right(Bool.not(List.is_empty(&2, Nat, K.shown(k, cells))), Bool.and(K.all_reach(k, K.shown(k, cells)), K.hides(k, total, K.sum(K.shown(k, cells)))), published))

def L.no_group_no_cells(k, total):
  {==}

def L.a_statement_seen_by_a_whole_group_is_published(k, more, bigger):
  %Equal.sym(Bool, Nat.is_le(k, Nat.add(k, bigger)), True{}, le_add(k, bigger)) : {K.verdict(k, Nat.add(k, more), K.keep(_, Nat.add(k, more), [])) == True{} : Bool}
  %Equal.sym(Bool, Nat.is_le(k, Nat.add(k, more)), True{}, le_add(k, more)) : {Bool.and(Bool.and(_, True{}), K.hides(k, Nat.add(k, more), Nat.add(Nat.add(k, more), 0n))) == True{} : Bool}
  %Equal.sym(Nat, Nat.add(Nat.add(k, more), 0n), Nat.add(k, more), add_zero(Nat.add(k, more))) : {K.hides(k, Nat.add(k, more), _) == True{} : Bool}
  hides_all(k, Nat.add(k, more))

# ---------------------------------------------------------------------------
# 5. Counts over the clustered people only
# ---------------------------------------------------------------------------

def L.one_rule_for_every_remainder(k, total, part):
  {==}

def L.no_public_total_is_not_settled(k, part):
  {==}

def L.an_isolated_remainder_switches_to_public_totals(k, part, rest, exposed):
  %Equal.sym(Bool, K.hides(k, Nat.add(part, rest), part), Bool.not(K.isolates(k, rest)), L.subtraction_leaves_the_rest(k, part, rest)) : {Bool.pick(K.Source, _, K.Clustered{}, K.Totals{}) == K.Totals{} : K.Source}
  %Equal.sym(Bool, K.isolates(k, rest), True{}, exposed) : {Bool.pick(K.Source, Bool.not(_), K.Clustered{}, K.Totals{}) == K.Totals{} : K.Source}
  {==}

def L.a_hidden_remainder_keeps_clustered_counts(k, part, rest, safe):
  %Equal.sym(Bool, K.hides(k, Nat.add(part, rest), part), Bool.not(K.isolates(k, rest)), L.subtraction_leaves_the_rest(k, part, rest)) : {Bool.pick(K.Source, _, K.Clustered{}, K.Totals{}) == K.Clustered{} : K.Source}
  %Equal.sym(Bool, K.isolates(k, rest), False{}, safe) : {Bool.pick(K.Source, Bool.not(_), K.Clustered{}, K.Totals{}) == K.Clustered{} : K.Source}
  {==}

def L.one_small_group_is_suppression(k, before, size, listed, seen, after, small):
  match before:
    case Nil{}:
      %Equal.sym(Bool, K.reaches(k, size), False{}, small) : {Bool.or(Bool.not(_), K.suppresses(k, after)) == True{} : Bool}
      {==}
    case Con{K.Cell{s, l, n}, bs}:
      %Equal.sym(Bool, K.suppresses(k, L.row(bs, K.Cell{size, listed, seen} <> after)), True{}, L.one_small_group_is_suppression(k, bs, size, listed, seen, after, small)) : {Bool.or(Bool.not(K.reaches(k, s)), _) == True{} : Bool}
      or_true(Bool.not(K.reaches(k, s)))

def L.suppression_drops_entries_without_published_cells():
  {==}

def L.no_suppression_drops_nothing(published):
  {==}

def L.one_group_has_no_smallest_share(k, people, published):
  and_false(K.reaches(k, people))

def L.another_k_needs_published_cells(k, people, reporting, other):
  %Equal.sym(Bool, Nat.is_eq(k, K.minimum()), False{}, other) : {Bool.and(K.reaches(k, people), Bool.and(Nat.is_le(2n, reporting), Bool.or(_, False{}))) == False{} : Bool}
  %Equal.sym(Bool, Bool.and(Nat.is_le(2n, reporting), False{}), False{}, and_false(Nat.is_le(2n, reporting))) : {Bool.and(K.reaches(k, people), _) == False{} : Bool}
  and_false(K.reaches(k, people))

law alone:
  for +k: Nat
  for +r: Bool
  for +n: Nat
  {K.backed(k, K.keep(r, n, [])) == False{} : Bool}
def alone(k, r, n):
  match r:
    case True{}:
      {==}
    case False{}:
      {==}

def L.one_group_is_no_corroboration(k, cell):
  alone(k, K.reports(k, cell), K.viewers(cell))

law thin_backed:
  for +k: Nat
  for +ns: +List<Nat>
  for h: {False{} == K.all_reach(k, ns) : Bool}
  {K.backed(k, ns) == False{} : Bool}
def thin_backed(k, ns, h):
  %h : {Bool.and(Nat.is_le(2n, List.length(&2, Nat, ns)), _) == False{} : Bool}
  and_false(Nat.is_le(2n, List.length(&2, Nat, ns)))

def L.a_thin_cell_is_no_corroboration(k, before, cell, after, reported, thin):
  thin_backed(k, K.shown(k, L.row(before, cell <> after)), thin_all(k, before, cell, after, reported, thin))

# ---------------------------------------------------------------------------
# 6. Tension stances
# ---------------------------------------------------------------------------

def L.too_few_clustered_people_publish_no_tensions(k, people, participants, ss, small):
  %Equal.sym(Bool, K.reaches(k, people), False{}, small) : {K.gate(Bool.and(_, K.all_thick(k, ss)), k, participants, ss) == K.Withheld{} : K.Tensions}
  {==}

law gate_empty:
  for +open: Bool
  for +k: Nat
  for +participants: Nat
  {K.gate(open, k, participants, []) == K.Withheld{} : K.Tensions}
def gate_empty(open, k, participants):
  match open:
    case True{}:
      {==}
    case False{}:
      {==}

def L.no_stances_no_tensions(k, people, participants):
  gate_empty(Bool.and(K.reaches(k, people), K.all_thick(k, [])), k, participants)

law thin_stances:
  for +k: Nat
  for +before: +List<K.Stance>
  for +s: K.Stance
  for +after: +List<K.Stance>
  for +thin: {K.thick(k, s) == False{} : Bool}
  {False{} == K.all_thick(k, L.line(before, s <> after)) : Bool}
def thin_stances(k, before, s, after, thin):
  match before:
    case Nil{}:
      %Equal.sym(Bool, K.thick(k, s), False{}, thin) : {False{} == Bool.and(_, K.all_thick(k, after)) : Bool}
      {==}
    case Con{b, bs}:
      %thin_stances(k, bs, s, after, thin) : {False{} == Bool.and(K.thick(k, b), _) : Bool}
      Equal.sym(Bool, Bool.and(K.thick(k, b), False{}), False{}, and_false(K.thick(k, b)))

def L.a_thin_stance_is_noticed(k, before, s, after, thin):
  Equal.sym(Bool, False{}, K.all_thick(k, L.line(before, s <> after)), thin_stances(k, before, s, after, thin))

def L.one_thin_stance_withholds_every_stance(k, people, participants, before, s, after, thin):
  %thin_stances(k, before, s, after, thin) : {K.gate(Bool.and(K.reaches(k, people), _), k, participants, L.line(before, s <> after)) == K.Withheld{} : K.Tensions}
  %Equal.sym(Bool, Bool.and(K.reaches(k, people), False{}), False{}, and_false(K.reaches(k, people))) : {K.gate(_, k, participants, L.line(before, s <> after)) == K.Withheld{} : K.Tensions}
  {==}

def L.a_stance_stays_by_the_remainder_rule(k, seen, support, newly, total, part):
  {==}

def L.an_unsettled_stance_is_dropped(k, before, s, after, loose):
  match before:
    case Nil{}:
      %Equal.sym(Bool, K.stays(k, s), False{}, loose) : {K.hold(_, s, K.kept(k, after)) == K.kept(k, after) : +List<K.Stance>}
      {==}
    case Con{b, bs}:
      %L.an_unsettled_stance_is_dropped(k, bs, s, after, loose) : {K.hold(K.stays(k, b), b, K.kept(k, L.line(bs, s <> after))) == K.hold(K.stays(k, b), b, _) : +List<K.Stance>}
      {==}

def L.a_settled_stance_is_kept(k, s, rest, firm):
  %Equal.sym(Bool, K.stays(k, s), True{}, firm) : {K.hold(_, s, K.kept(k, rest)) == s <> K.kept(k, rest) : +List<K.Stance>}
  {==}

def L.the_recount_stays_within_the_participants(participants, ss):
  min_le(participants, Nat.max(K.fresh(ss), K.widest(ss)))

# ---------------------------------------------------------------------------
# 7. The display budget
#
# A place moves from a group's room to its quota, one at a time. So the two
# add up to the group's count throughout, and each place of the budget lands
# somewhere while any group has room.
# ---------------------------------------------------------------------------


def pred(n: Nat) -> Nat:
  match n:
    case 0n:
      0n
    case 1n+p:
      p

def some(n: Nat) -> Nat:
  match n:
    case 0n:
      0n
    case 1n+p:
      1n

law eager_has_room:
  for +ss: +List<K.Share>
  for h: {K.eager(ss) == True{} : Bool}
  {L.spare(ss) == 1n+pred(L.spare(ss)) : Nat}
def eager_has_room(ss, h):
  match ss:
    case Nil{}:
      clash(Nat, 0n, 1n, h)
    case Con{K.Share{q, 0n, w}, rest}:
      eager_has_room(rest, h)
    case Con{K.Share{q, 1n+r, w}, rest}:
      {==}

law eager_is_some:
  for +ss: +List<K.Share>
  for h: {K.eager(ss) == True{} : Bool}
  {1n == some(L.spare(ss)) : Nat}
def eager_is_some(ss, h):
  %Equal.sym(Nat, L.spare(ss), 1n+pred(L.spare(ss)), eager_has_room(ss, h)) : {1n == some(_) : Nat}
  {==}

law idle_spare:
  for +e: Bool
  for +q: Nat
  for +r: Nat
  for +rest: +List<K.Share>
  for he: {K.eager(rest) == e : Bool}
  for ih: {L.spare(K.place(rest)) == pred(L.spare(rest)) : Nat}
  {L.spare(K.idle(e, q, r, rest, K.place(rest))) == Nat.add(r, L.spare(rest)) : Nat}
def idle_spare(e, q, r, rest, he, ih):
  match e:
    case False{}:
      {==}
    case True{}:
      %Equal.sym(Nat, L.spare(K.place(rest)), pred(L.spare(rest)), ih) : {1n+Nat.add(r, _) == Nat.add(r, L.spare(rest)) : Nat}
      %Equal.sym(Nat, L.spare(rest), 1n+pred(L.spare(rest)), eager_has_room(rest, he)) : {1n+Nat.add(r, pred(L.spare(rest))) == Nat.add(r, _) : Nat}
      Equal.sym(Nat, Nat.add(r, 1n+pred(L.spare(rest))), 1n+Nat.add(r, pred(L.spare(rest))), add_succ(r, pred(L.spare(rest))))

law place_spare:
  for +ss: +List<K.Share>
  {L.spare(K.place(ss)) == pred(L.spare(ss)) : Nat}
def place_spare(ss):
  match ss:
    case Nil{}:
      {==}
    case Con{K.Share{q, 0n, w}, rest}:
      place_spare(rest)
    case Con{K.Share{q, 1n+r, 1n+w}, rest}:
      {==}
    case Con{K.Share{q, 1n+r, 0n}, rest}:
      idle_spare(K.eager(rest), q, r, rest, {==}, place_spare(rest))

law idle_quota:
  for +e: Bool
  for +q: Nat
  for +r: Nat
  for +rest: +List<K.Share>
  for he: {K.eager(rest) == e : Bool}
  for ih: {K.sum(K.quotas(K.place(rest))) == Nat.add(K.sum(K.quotas(rest)), some(L.spare(rest))) : Nat}
  {K.sum(K.quotas(K.idle(e, q, r, rest, K.place(rest)))) == Nat.add(Nat.add(q, K.sum(K.quotas(rest))), 1n) : Nat}
def idle_quota(e, q, r, rest, he, ih):
  match e:
    case False{}:
      one_more(Nat.add(q, K.sum(K.quotas(rest))))
    case True{}:
      %Equal.sym(Nat, K.sum(K.quotas(K.place(rest))), Nat.add(K.sum(K.quotas(rest)), some(L.spare(rest))), ih) : {Nat.add(q, _) == Nat.add(Nat.add(q, K.sum(K.quotas(rest))), 1n) : Nat}
      %eager_is_some(rest, he) : {Nat.add(q, Nat.add(K.sum(K.quotas(rest)), _)) == Nat.add(Nat.add(q, K.sum(K.quotas(rest))), 1n) : Nat}
      add_assoc(q, K.sum(K.quotas(rest)), 1n)

law place_quota:
  for +ss: +List<K.Share>
  {K.sum(K.quotas(K.place(ss))) == Nat.add(K.sum(K.quotas(ss)), some(L.spare(ss))) : Nat}
def place_quota(ss):
  match ss:
    case Nil{}:
      {==}
    case Con{K.Share{q, 0n, w}, rest}:
      %Equal.sym(Nat, K.sum(K.quotas(K.place(rest))), Nat.add(K.sum(K.quotas(rest)), some(L.spare(rest))), place_quota(rest)) : {Nat.add(q, _) == Nat.add(Nat.add(q, K.sum(K.quotas(rest))), some(L.spare(rest))) : Nat}
      add_assoc(q, K.sum(K.quotas(rest)), some(L.spare(rest)))
    case Con{K.Share{q, 1n+r, 1n+w}, rest}:
      one_more(Nat.add(q, K.sum(K.quotas(rest))))
    case Con{K.Share{q, 1n+r, 0n}, rest}:
      idle_quota(K.eager(rest), q, r, rest, {==}, place_quota(rest))

# One round of dealing, in numbers: x is what was placed before, r the room.
law one_round:
  for +x: Nat
  for +p: Nat
  for +r: Nat
  {Nat.add(Nat.add(x, some(r)), Nat.min(p, pred(r))) == Nat.add(x, Nat.min(1n+p, r)) : Nat}
def one_round(x, p, r):
  match r:
    case 0n:
      %min_zero(p) : {Nat.add(Nat.add(x, 0n), _) == Nat.add(x, 0n) : Nat}
      add_zero(Nat.add(x, 0n))
    case 1n+s:
      %one_more(x) : {Nat.add(_, Nat.min(p, s)) == Nat.add(x, 1n+Nat.min(p, s)) : Nat}
      Equal.sym(Nat, Nat.add(x, 1n+Nat.min(p, s)), 1n+Nat.add(x, Nat.min(p, s)), add_succ(x, Nat.min(p, s)))

law deal_quota:
  for +b: Nat
  for +ss: +List<K.Share>
  {K.sum(K.quotas(K.deal(b, ss))) == Nat.add(K.sum(K.quotas(ss)), Nat.min(b, L.spare(ss))) : Nat}
def deal_quota(b, ss):
  match b:
    case 0n:
      Equal.sym(Nat, Nat.add(K.sum(K.quotas(ss)), 0n), K.sum(K.quotas(ss)), add_zero(K.sum(K.quotas(ss))))
    case 1n+p:
      %one_round(K.sum(K.quotas(ss)), p, L.spare(ss)) : {K.sum(K.quotas(K.deal(p, K.place(ss)))) == _ : Nat}
      %place_quota(ss) : {K.sum(K.quotas(K.deal(p, K.place(ss)))) == Nat.add(_, Nat.min(p, pred(L.spare(ss)))) : Nat}
      %place_spare(ss) : {K.sum(K.quotas(K.deal(p, K.place(ss)))) == Nat.add(K.sum(K.quotas(K.place(ss))), Nat.min(p, _)) : Nat}
      deal_quota(p, K.place(ss))

law seed_quota:
  for +counts: +List<Nat>
  for +asked: +List<Nat>
  {K.sum(K.quotas(K.seed(counts, asked))) == 0n : Nat}
def seed_quota(counts, asked):
  match counts:
    case Nil{}:
      match asked:
        case Nil{}:
          {==}
        case Con{w, ws}:
          {==}
    case Con{c, cs}:
      match asked:
        case Nil{}:
          seed_quota(cs, Nil{})
        case Con{w, ws}:
          seed_quota(cs, ws)

def L.at_the_start_there_is_room_for_everybody(counts, asked):
  match counts:
    case Nil{}:
      match asked:
        case Nil{}:
          {==}
        case Con{w, ws}:
          {==}
    case Con{c, cs}:
      match asked:
        case Nil{}:
          %L.at_the_start_there_is_room_for_everybody(cs, Nil{}) : {Nat.add(c, L.spare(K.seed(cs, Nil{}))) == Nat.add(c, _) : Nat}
          {==}
        case Con{w, ws}:
          %L.at_the_start_there_is_room_for_everybody(cs, ws) : {Nat.add(c, L.spare(K.seed(cs, ws))) == Nat.add(c, _) : Nat}
          {==}

law pred_is_sub:
  for +n: Nat
  {pred(n) == Nat.sub(n, 1n) : Nat}
def pred_is_sub(n):
  match n:
    case 0n:
      {==}
    case 1n:
      {==}
    case 2n+p:
      {==}

law some_is_min:
  for +n: Nat
  {some(n) == Nat.min(1n, n) : Nat}
def some_is_min(n):
  match n:
    case 0n:
      {==}
    case 1n:
      {==}
    case 2n+p:
      {==}

def L.the_quotas_add_up_to_what_is_given(ss):
  {==}

def L.a_promise_means_there_is_room(ss, h):
  %Equal.sym(Nat, L.spare(ss), 1n+pred(L.spare(ss)), eager_has_room(ss, h)) : {Nat.is_lt(0n, _) == True{} : Bool}
  {==}

def L.one_round_leaves_one_place_less(ss):
  %pred_is_sub(L.spare(ss)) : {L.spare(K.place(ss)) == _ : Nat}
  place_spare(ss)

def L.one_round_gives_one_place(ss):
  %some_is_min(L.spare(ss)) : {K.sum(K.quotas(K.place(ss))) == Nat.add(K.sum(K.quotas(ss)), _) : Nat}
  place_quota(ss)

def L.dealing_gives_what_there_is_room_for(b, ss):
  deal_quota(b, ss)

def L.nothing_is_given_at_the_start(counts, asked):
  seed_quota(counts, asked)

def L.the_budget_is_spent_while_points_remain(counts, budget):
  %L.at_the_start_there_is_room_for_everybody(counts, K.wishes(counts, budget)) : {K.sum(K.quotas(K.deal(budget, K.seed(counts, K.wishes(counts, budget))))) == Nat.min(budget, _) : Nat}
  %seed_quota(counts, K.wishes(counts, budget)) : {K.sum(K.quotas(K.deal(budget, K.seed(counts, K.wishes(counts, budget))))) == Nat.add(_, Nat.min(budget, L.spare(K.seed(counts, K.wishes(counts, budget))))) : Nat}
  deal_quota(budget, K.seed(counts, K.wishes(counts, budget)))

law idle_keeps:
  for +e: Bool
  for +q: Nat
  for +r: Nat
  for +rest: +List<K.Share>
  for ih: {L.counts_of(K.place(rest)) == L.counts_of(rest) : +List<Nat>}
  {L.counts_of(K.idle(e, q, r, rest, K.place(rest))) == Nat.add(q, 1n+r) <> L.counts_of(rest) : +List<Nat>}
def idle_keeps(e, q, r, rest, ih):
  match e:
    case False{}:
      %add_succ(q, r) : {_ <> L.counts_of(rest) == Nat.add(q, 1n+r) <> L.counts_of(rest) : +List<Nat>}
      {==}
    case True{}:
      %ih : {Nat.add(q, 1n+r) <> L.counts_of(K.place(rest)) == Nat.add(q, 1n+r) <> _ : +List<Nat>}
      {==}

def L.one_round_moves_nobody(ss):
  match ss:
    case Nil{}:
      {==}
    case Con{K.Share{q, 0n, w}, rest}:
      %L.one_round_moves_nobody(rest) : {Nat.add(q, 0n) <> L.counts_of(K.place(rest)) == Nat.add(q, 0n) <> _ : +List<Nat>}
      {==}
    case Con{K.Share{q, 1n+r, 1n+w}, rest}:
      %add_succ(q, r) : {_ <> L.counts_of(rest) == Nat.add(q, 1n+r) <> L.counts_of(rest) : +List<Nat>}
      {==}
    case Con{K.Share{q, 1n+r, 0n}, rest}:
      idle_keeps(K.eager(rest), q, r, rest, L.one_round_moves_nobody(rest))

def L.dealing_moves_nobody(b, ss):
  match b:
    case 0n:
      {==}
    case 1n+p:
      %L.one_round_moves_nobody(ss) : {L.counts_of(K.deal(p, K.place(ss))) == _ : +List<Nat>}
      L.dealing_moves_nobody(p, K.place(ss))

def L.at_the_start_everybody_is_counted(counts, asked):
  match counts:
    case Nil{}:
      match asked:
        case Nil{}:
          {==}
        case Con{w, ws}:
          {==}
    case Con{c, cs}:
      match asked:
        case Nil{}:
          %L.at_the_start_everybody_is_counted(cs, Nil{}) : {c <> L.counts_of(K.seed(cs, Nil{})) == c <> _ : +List<Nat>}
          {==}
        case Con{w, ws}:
          %L.at_the_start_everybody_is_counted(cs, ws) : {c <> L.counts_of(K.seed(cs, ws)) == c <> _ : +List<Nat>}
          {==}

def L.nobody_is_given_more_than_they_hold(ss):
  match ss:
    case Nil{}:
      {==}
    case Con{K.Share{q, r, w}, rest}:
      and_intro(Nat.is_le(q, Nat.add(q, r)), L.fits(K.quotas(rest), L.counts_of(rest)), le_add(q, r), L.nobody_is_given_more_than_they_hold(rest))

def L.no_group_shows_more_than_it_has(counts, budget):
  %L.at_the_start_everybody_is_counted(counts, K.wishes(counts, budget)) : {L.fits(K.quotas(K.deal(budget, K.seed(counts, K.wishes(counts, budget)))), _) == True{} : Bool}
  %L.dealing_moves_nobody(budget, K.seed(counts, K.wishes(counts, budget))) : {L.fits(K.quotas(K.deal(budget, K.seed(counts, K.wishes(counts, budget)))), _) == True{} : Bool}
  L.nobody_is_given_more_than_they_hold(K.deal(budget, K.seed(counts, K.wishes(counts, budget))))

def L.equal_claims_go_in_order():
  {==}

# ---------------------------------------------------------------------------
# 7. Who makes a short list
# ---------------------------------------------------------------------------

law and_left:
  for +a: Bool
  for -b: Bool
  for h: {Bool.and(a, b) == True{} : Bool}
  {a == True{} : Bool}
def and_left(a, b, h):
  match a:
    case True{}:
      {==}
    case False{}:
      h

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

law add_swap:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  {Nat.add(a, Nat.add(b, c)) == Nat.add(b, Nat.add(a, c)) : Nat}
def add_swap(a, b, c):
  %Equal.sym(Nat, Nat.add(b, Nat.add(a, c)), Nat.add(Nat.add(b, a), c), add_assoc(b, a, c)) : {Nat.add(a, Nat.add(b, c)) == _ : Nat}
  %add_comm(a, b) : {Nat.add(a, Nat.add(b, c)) == Nat.add(_, c) : Nat}
  add_assoc(a, b, c)

law not_before_itself:
  for +m: Nat
  {False{} == Nat.is_lt(m, m) : Bool}
def not_before_itself(m):
  match m:
    case 0n:
      {==}
    case 1n+p:
      not_before_itself(p)

law lt_wider:
  for +x: Nat
  for +y: Nat
  for h: {Nat.is_lt(x, y) == True{} : Bool}
  {Nat.is_lt(x, 1n+y) == True{} : Bool}
def lt_wider(x, y, h):
  match x:
    case 0n:
      {==}
    case 1n+p:
      match y:
        case 0n:
          clash(Bool, Nat.is_lt(1n+p, 1n), True{}, h)
        case 1n+q:
          lt_wider(p, q, h)

law one_step:
  for +b: Bool
  for +x: Nat
  for +y: Nat
  for h: {Nat.is_lt(x, y) == True{} : Bool}
  {Nat.is_lt(Nat.add(K.unit(b), x), 1n+y) == True{} : Bool}
def one_step(b, x, y, h):
  match b:
    case True{}:
      h
    case False{}:
      lt_wider(x, y, h)

law lt_shrink:
  for +a: Nat
  for +b: Nat
  for +room: Nat
  for h: {Nat.is_lt(a, room) == False{} : Bool}
  {Nat.is_lt(Nat.add(a, b), room) == False{} : Bool}
def lt_shrink(a, b, room, h):
  match a:
    case 0n:
      match room:
        case 0n:
          Equal.sym(Bool, False{}, Nat.is_lt(b, 0n), no_lt_zero(b))
        case 1n+r:
          clash(Bool, Nat.is_lt(b, 1n+r), False{}, Equal.sym(Bool, True{}, False{}, h))
    case 1n+p:
      match room:
        case 0n:
          {==}
        case 1n+r:
          lt_shrink(p, b, r, h)

law before_queue:
  for +xs: +List<Nat>
  for +ys: +List<Nat>
  for +mine: Nat
  {K.before(L.queue(xs, ys), mine) == Nat.add(K.before(xs, mine), K.before(ys, mine)) : Nat}
def before_queue(xs, ys, mine):
  match xs:
    case Nil{}:
      {==}
    case Con{p, rest}:
      %add_assoc(K.unit(Nat.is_lt(p, mine)), K.before(rest, mine), K.before(ys, mine)) : {Nat.add(K.unit(Nat.is_lt(p, mine)), K.before(L.queue(rest, ys), mine)) == _ : Nat}
      %before_queue(rest, ys, mine) : {Nat.add(K.unit(Nat.is_lt(p, mine)), K.before(L.queue(rest, ys), mine)) == Nat.add(K.unit(Nat.is_lt(p, mine)), _) : Nat}
      {==}

law before_fits:
  for +places: +List<Nat>
  for +mine: Nat
  {Nat.is_lt(K.before(places, mine), 1n+List.length(&2, Nat, places)) == True{} : Bool}
def before_fits(places, mine):
  match places:
    case Nil{}:
      {==}
    case Con{p, rest}:
      one_step(Nat.is_lt(p, mine), K.before(rest, mine), 1n+List.length(&2, Nat, rest), before_fits(rest, mine))

law all_are_counted:
  for +places: +List<Nat>
  for +mine: Nat
  for +better: {L.all_before(places, mine) == True{} : Bool}
  {List.length(&2, Nat, places) == K.before(places, mine) : Nat}
def all_are_counted(places, mine, better):
  match places:
    case Nil{}:
      {==}
    case Con{p, rest}:
      %Equal.sym(Bool, Nat.is_lt(p, mine), True{}, and_left(Nat.is_lt(p, mine), L.all_before(rest, mine), better)) : {1n+List.length(&2, Nat, rest) == Nat.add(K.unit(_), K.before(rest, mine)) : Nat}
      %all_are_counted(rest, mine, and_right(Nat.is_lt(p, mine), L.all_before(rest, mine), better)) : {1n+List.length(&2, Nat, rest) == 1n+_ : Nat}
      {==}

def L.rotating_the_queue_changes_nothing(front, back, mine, room):
  %Equal.sym(Nat, K.before(L.queue(front, back), mine), Nat.add(K.before(front, mine), K.before(back, mine)), before_queue(front, back, mine)) : {Nat.is_lt(_, room) == K.admitted(L.queue(back, front), mine, room) : Bool}
  %Equal.sym(Nat, K.before(L.queue(back, front), mine), Nat.add(K.before(back, mine), K.before(front, mine)), before_queue(back, front, mine)) : {Nat.is_lt(Nat.add(K.before(front, mine), K.before(back, mine)), room) == Nat.is_lt(_, room) : Bool}
  %add_comm(K.before(front, mine), K.before(back, mine)) : {Nat.is_lt(Nat.add(K.before(front, mine), K.before(back, mine)), room) == Nat.is_lt(_, room) : Bool}
  {==}

def L.swapping_neighbours_changes_nothing(x, y, rest, mine, room):
  %add_swap(K.unit(Nat.is_lt(x, mine)), K.unit(Nat.is_lt(y, mine)), K.before(rest, mine)) : {K.admitted(x <> y <> rest, mine, room) == Nat.is_lt(_, room) : Bool}
  {==}

def L.with_room_for_all_nobody_is_left_out(front, back, mine):
  match front:
    case Nil{}:
      %not_before_itself(mine) : {Nat.is_lt(Nat.add(K.unit(_), K.before(back, mine)), 1n+List.length(&2, Nat, back)) == True{} : Bool}
      before_fits(back, mine)
    case Con{p, rest}:
      one_step(Nat.is_lt(p, mine), K.before(L.queue(rest, mine <> back), mine), 1n+Nat.add(List.length(&2, Nat, rest), List.length(&2, Nat, back)), L.with_room_for_all_nobody_is_left_out(rest, back, mine))

def L.only_better_scores_count(places, other, mine, room, no_better):
  %Equal.sym(Bool, Nat.is_lt(other, mine), False{}, no_better) : {Nat.is_lt(Nat.add(K.unit(_), K.before(places, mine)), room) == K.admitted(places, mine, room) : Bool}
  {==}

def L.a_full_list_of_better_scores_is_closed(places, mine, better):
  %all_are_counted(places, mine, better) : {Nat.is_lt(_, List.length(&2, Nat, places)) == False{} : Bool}
  Equal.sym(Bool, False{}, Nat.is_lt(List.length(&2, Nat, places), List.length(&2, Nat, places)), not_before_itself(List.length(&2, Nat, places)))

def L.more_people_never_open_a_place(places, more, mine, room, closed):
  %Equal.sym(Nat, K.before(L.queue(places, more), mine), Nat.add(K.before(places, mine), K.before(more, mine)), before_queue(places, more, mine)) : {Nat.is_lt(_, room) == False{} : Bool}
  lt_shrink(K.before(places, mine), K.before(more, mine), room, closed)

def L.eight_equals_share_five_places():
  {==}

def L.the_fifth_place_is_the_limit():
  {==}
