# allow: SIZE_OK — the paired verdict file contains one proof for each screen law.
import Base
import ./LAWS.bend as L
import ./kernel.bend as K

def L.assist_never_approves(code):
  match code:
    case K.Passed{}:
      {==}
    case K.Stopped{r}:
      {==}

def L.five_are_enough(s, p, t, q, r):
  {==}
def L.need_civility(p, t, q, r):
  {==}
def L.need_privacy(s, t, q, r):
  {==}
def L.need_topic(s, p, q, r):
  {==}
def L.need_clarity(s, p, t, r):
  {==}
def L.need_duplicate(s, p, t, q):
  {==}
def L.incomplete_retries():
  {==}
def L.complete_stops(s, p, t, q, r):
  {==}
def L.missing_waits(usable):
  {==}

def L.broken_never_passes(scores, flagged):
  match scores flagged:
    case K.Missing{} _:
      {==}
    case K.Full{s, p, t, q, r} False{}:
      {==}
    case K.Full{s, p, t, q, r} True{}:
      {==}

def L.flag_survives():
  {==}
def L.span_order(a, b):
  match a b:
    case K.Broken{} K.Broken{}:
      {==}
    case K.Broken{} K.Clean{}:
      {==}
    case K.Broken{} K.Flag{}:
      {==}
    case K.Clean{} K.Broken{}:
      {==}
    case K.Clean{} K.Clean{}:
      {==}
    case K.Clean{} K.Flag{}:
      {==}
    case K.Flag{} K.Broken{}:
      {==}
    case K.Flag{} K.Clean{}:
      {==}
    case K.Flag{} K.Flag{}:
      {==}
def L.both_spans_needed():
  {==}
def L.absent_pair():
  {==}
def L.clean_pair():
  {==}
def L.one_flag():
  {==}
def L.two_flags():
  {==}

def flagged(auto: Bool, civil: Bool, r: Bool, t: Bool, q: Bool, u: Bool) -> {K.decision(auto, K.Stopped{K.first(civil, False{}, r, t, q, u)}) == K.Reject{} : K.Action}:
  match civil:
    case False{}:
      {==}
    case True{}:
      {==}

def L.flag_rejects(scores, usable, auto):
  match scores:
    case K.Missing{}:
      {==}
    case K.Full{s, p, t, q, r}:
      flagged(auto, Nat.is_le(700n, s), Nat.is_le(750n, r), Nat.is_le(450n, t), Nat.is_le(450n, q), usable)

def L.flag_edge():
  {==}
def L.null_tie():
  {==}
def L.weak_span():
  {==}
def L.empty_span(c, p):
  {==}
def L.malformed_span(c):
  {==}
def L.language_floor(n):
  {==}
def L.unknown_language():
  {==}

def graded(b: Bool, r: K.Reason) -> {K.approves(True{}, K.grade(b, r)) == b : Bool}:
  match b:
    case False{}:
      {==}
    case True{}:
      {==}

def L.approval_region(s, p, t, q, r):
  quality = Nat.is_le(650n, t) && (Nat.is_le(650n, q) && Nat.is_lt(r, 650n))
  graded(Nat.is_le(700n, s) && (Nat.is_le(700n, p) && quality), K.first(Nat.is_le(700n, s), Nat.is_le(700n, p), Nat.is_le(750n, r), Nat.is_le(450n, t), Nat.is_le(450n, q), True{}))

def disc(b: Bool) -> Type:
  match b:
    case False{}:
      Unit
    case True{}:
      Empty

def impossible(h: {False{} == True{} : Bool}) -> Empty:
  %h : disc(_)
  Unit{}

def clash(-A: Type, h: {False{} == True{} : Bool}) -> A:
  Empty.absurd(A, impossible(h))

def zero_le(n: Nat) -> {Nat.is_le(0n, n) == True{} : Bool}:
  match n:
    case 0n:
      {==}
    case 1n+p:
      {==}

def L.keep_minimum(k, x, extra, met):
  match k x:
    case 0n 0n:
      zero_le(extra)
    case 0n 1n+y:
      {==}
    case 1n+j 0n:
      clash({Nat.is_le(1n+j, extra) == True{} : Bool}, met)
    case 1n+j 1n+y:
      L.keep_minimum(j, y, extra, met)

def L.keep_ceiling(x, k, extra, below):
  match x k:
    case 0n 0n:
      match extra:
        case 0n:
          below
        case 1n+y:
          below
    case 0n 1n+j:
      {==}
    case 1n+y 0n:
      below
    case 1n+y 1n+j:
      L.keep_ceiling(y, j, extra, below)

def left(a: Bool, b: Bool, h: {Bool.and(a, b) == True{} : Bool}) -> {a == True{} : Bool}:
  match a:
    case False{}:
      h
    case True{}:
      {==}

def right(a: Bool, b: Bool, h: {Bool.and(a, b) == True{} : Bool}) -> {b == True{} : Bool}:
  match a:
    case False{}:
      clash({b == True{} : Bool}, h)
    case True{}:
      h

def join(a: Bool, b: Bool, ha: {a == True{} : Bool}, hb: {b == True{} : Bool}) -> {Bool.and(a, b) == True{} : Bool}:
  match a:
    case False{}:
      ha
    case True{}:
      hb

def L.improvements_keep_approval(s, p, t, q, r, a, b, c, d, e, ok):
  +old = Nat.add(r, e)
  +dup = Nat.is_lt(old, 650n)
  +clear = Nat.is_le(650n, q) && dup
  +topic = Nat.is_le(650n, t) && clear
  +privacy = Nat.is_le(700n, p) && topic
  +h = Equal.trans(Bool, Nat.is_le(700n, s) && privacy, K.approves(True{}, K.screen(K.Full{s, p, t, q, old}, K.Spans{True{}, False{}})), True{}, Equal.sym(Bool, K.approves(True{}, K.screen(K.Full{s, p, t, q, old}, K.Spans{True{}, False{}})), Nat.is_le(700n, s) && privacy, L.approval_region(s, p, t, q, old)), ok)
  hs = left(Nat.is_le(700n, s), privacy, h)
  +rest = right(Nat.is_le(700n, s), privacy, h)
  hp = left(Nat.is_le(700n, p), topic, rest)
  +more = right(Nat.is_le(700n, p), topic, rest)
  ht = left(Nat.is_le(650n, t), clear, more)
  +last = right(Nat.is_le(650n, t), clear, more)
  hq = left(Nat.is_le(650n, q), dup, last)
  hr = right(Nat.is_le(650n, q), dup, last)
  +new_s = Nat.add(s, a)
  +new_p = Nat.add(p, b)
  +new_t = Nat.add(t, c)
  +new_q = Nat.add(q, d)
  +nr = Nat.is_lt(r, 650n)
  +nq = Nat.is_le(650n, new_q)
  +nt = Nat.is_le(650n, new_t)
  +np = Nat.is_le(700n, new_p)
  +ns = Nat.is_le(700n, new_s)
  qr = join(nq, nr, L.keep_minimum(650n, q, d, hq), L.keep_ceiling(r, 650n, e, hr))
  tqr = join(nt, nq && nr, L.keep_minimum(650n, t, c, ht), qr)
  ptqr = join(np, nt && (nq && nr), L.keep_minimum(700n, p, b, hp), tqr)
  result = join(ns, np && (nt && (nq && nr)), L.keep_minimum(700n, s, a, hs), ptqr)
  Equal.trans(Bool, K.approves(True{}, K.screen(K.Full{new_s, new_p, new_t, new_q, r}, K.Spans{True{}, False{}})), ns && (np && (nt && (nq && nr))), True{}, L.approval_region(new_s, new_p, new_t, new_q, r), result)

def safety(u: Bool, f: Bool) -> {K.grade(Bool.not(f) && (u && False{}), K.Civility{}) == K.Stopped{K.Civility{}} : K.Code}:
  match u f:
    case False{} False{}:
      {==}
    case False{} True{}:
      {==}
    case True{} False{}:
      {==}
    case True{} True{}:
      {==}

def L.safety_first(s, p, t, q, r, spans, low):
  match spans:
    case K.Spans{u, f}:
      %Equal.sym(Bool, Nat.is_le(700n, s), False{}, low) : {K.grade(Bool.not(f) && (u && (_ && (Nat.is_le(700n, p) && (Nat.is_le(650n, t) && (Nat.is_le(650n, q) && Nat.is_lt(r, 650n)))))), K.first(_, Bool.not(f) && Nat.is_le(700n, p), Nat.is_le(750n, r), Nat.is_le(450n, t), Nat.is_le(450n, q), u)) == K.Stopped{K.Civility{}} : K.Code}
      safety(u, f)

def L.privacy_before_duplicate(t, q, r):
  {==}
def L.duplicate_before_topic():
  {==}
def L.topic_before_clarity():
  {==}
def L.clarity_before_outage():
  {==}
def L.borderline_is_reviewable():
  {==}
def L.pass_approves():
  {==}
def L.pass_refers():
  {==}
def L.reasons_bind(r):
  {==}
def L.civility_rejects(auto):
  {==}
def L.contact_rejects(auto):
  {==}
def L.duplicate_rejects(auto):
  {==}
def L.topic_rejects(auto):
  {==}
def L.unclear_rejects(auto):
  {==}
def L.outage_refers(auto):
  {==}
def L.borderline_refers(auto):
  {==}
def L.exhaustion_refers(auto):
  {==}
def L.funded_unchanged(code):
  {==}
def L.budget_explains_outage():
  {==}
def L.rejection_survives(code, blocked):
  match code:
    case K.Passed{}:
      clash({K.Stopped{K.Budget{}} == K.Passed{} : K.Code}, blocked)
    case K.Stopped{r}:
      %Equal.sym(Bool, K.rejects(r), True{}, blocked) : {Bool.pick(K.Code, _, K.Stopped{r}, K.Stopped{K.Budget{}}) == K.Stopped{r} : K.Code}
      {==}

def L.decision_order():
  {==}
def L.extractor_order():
  {==}
def L.skip_muse(same):
  {==}
def L.unique_gateway():
  {==}
def L.gemma_first():
  {==}
def L.locale_fanout():
  {==}
def L.chunk_tie(groups, tensions):
  {==}
def L.chunk_above():
  {==}
def L.indivisible_core():
  {==}
def L.small_section():
  {==}
def L.odd_section():
  {==}
def L.character_tie():
  {==}
def L.character_excess():
  {==}
def L.byte_excess():
  {==}
def L.truncation():
  {==}

def L.text_limits():
  {==}

# ---- Time.

law le_next:
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_le(a, b) == True{} : Bool}
  {Nat.is_le(a, 1n+b) == True{} : Bool}
def le_next(a, b, h):
  match a b:
    case 0n _:
      {==}
    case 1n+p 0n:
      clash({Nat.is_le(1n+p, 1n) == True{} : Bool}, h)
    case 1n+p 1n+q:
      le_next(p, q, h)

law min_is_within:
  for +b: Nat
  for +y: Nat
  {Nat.is_le(Nat.min(b, y), y) == True{} : Bool}
def min_is_within(b, y):
  match b y:
    case 0n +y:
      zero_le(y)
    case 1n+c 0n:
      {==}
    case 1n+c 1n+z:
      min_is_within(c, z)

law le_same:
  for +a: Nat
  {Nat.is_le(a, a) == True{} : Bool}
def le_same(a):
  match a:
    case 0n:
      {==}
    case 1n+p:
      le_same(p)

law max_reaches:
  for +a: Nat
  for +x: Nat
  {Nat.is_le(a, Nat.max(a, x)) == True{} : Bool}
def max_reaches(a, x):
  match a x:
    case 0n +x:
      zero_le(x)
    case 1n+p 0n:
      le_same(p)
    case 1n+p 1n+q:
      max_reaches(p, q)

law max_is_within:
  for +a: Nat
  for +x: Nat
  for +t: Nat
  for ha: {Nat.is_le(a, t) == True{} : Bool}
  for hx: {Nat.is_le(x, t) == True{} : Bool}
  {Nat.is_le(Nat.max(a, x), t) == True{} : Bool}
def max_is_within(a, x, t, ha, hx):
  match a x t:
    case 0n _ _:
      hx
    case 1n+p 0n _:
      ha
    case 1n+p 1n+q 0n:
      ha
    case 1n+p 1n+q 1n+u:
      max_is_within(p, q, u, ha, hx)

law part_is_within:
  for +b: Nat
  for +a: Nat
  for +t: Nat
  for h: {Nat.is_le(Nat.add(b, a), t) == True{} : Bool}
  {Nat.is_le(a, t) == True{} : Bool}
def part_is_within(b, a, t, h):
  match b t:
    case 0n _:
      h
    case 1n+c 0n:
      clash({Nat.is_le(a, 0n) == True{} : Bool}, h)
    case 1n+c 1n+u:
      le_next(a, u, part_is_within(c, a, u, h))

# Less time spent leaves at least as much.
law sooner_is_within:
  for +s: Nat
  for +b: Nat
  for +a: Nat
  for +t: Nat
  for hs: {Nat.is_le(s, b) == True{} : Bool}
  for h: {Nat.is_le(Nat.add(b, a), t) == True{} : Bool}
  {Nat.is_le(Nat.add(s, a), t) == True{} : Bool}
def sooner_is_within(s, b, a, t, hs, h):
  match s b t:
    case 0n b t:
      part_is_within(b, a, t, h)
    case 1n+p 0n t:
      clash({Nat.is_le(1n+Nat.add(p, a), t) == True{} : Bool}, hs)
    case 1n+p 1n+c 0n:
      h
    case 1n+p 1n+c 1n+u:
      sooner_is_within(p, c, a, u, hs, h)

law spent_is_within:
  for +s: Nat
  for +a: Nat
  for +t: Nat
  for h: {Nat.is_le(Nat.add(s, a), t) == True{} : Bool}
  {Nat.is_le(s, t) == True{} : Bool}
def spent_is_within(s, a, t, h):
  match s t:
    case 0n t:
      zero_le(t)
    case 1n+p 0n:
      h
    case 1n+p 1n+u:
      spent_is_within(p, a, u, h)

law the_rest_is_within:
  for +s: Nat
  for +b: Nat
  for +t: Nat
  for h: {Nat.is_le(s, t) == True{} : Bool}
  {Nat.is_le(Nat.add(s, Nat.min(b, Nat.sub(t, s))), t) == True{} : Bool}
def the_rest_is_within(s, b, t, h):
  match s t:
    case 0n 0n:
      min_is_within(b, 0n)
    case 0n 1n+u:
      min_is_within(b, 1n+u)
    case 1n+p 0n:
      h
    case 1n+p 1n+u:
      the_rest_is_within(p, b, u, h)

law the_larger_is_within:
  for +s: Nat
  for +a: Nat
  for +x: Nat
  for +t: Nat
  for ha: {Nat.is_le(Nat.add(s, a), t) == True{} : Bool}
  for hx: {Nat.is_le(Nat.add(s, x), t) == True{} : Bool}
  {Nat.is_le(Nat.add(s, Nat.max(a, x)), t) == True{} : Bool}
def the_larger_is_within(s, a, x, t, ha, hx):
  match s t:
    case 0n t:
      max_is_within(a, x, t, ha, hx)
    case 1n+p 0n:
      ha
    case 1n+p 1n+u:
      the_larger_is_within(p, a, x, u, ha, hx)

law both_fit:
  for +s: Nat
  for +a: Nat
  for +b: Nat
  for +t: Nat
  for +hs: {Nat.is_le(s, b) == True{} : Bool}
  for +h: {Nat.is_le(Nat.add(b, a), t) == True{} : Bool}
  {Nat.is_le(Nat.add(s, Nat.max(a, Nat.min(b, Nat.sub(t, s)))), t) == True{} : Bool}
def both_fit(s, a, b, t, hs, h):
  +first = sooner_is_within(s, b, a, t, hs, h)
  the_larger_is_within(s, a, Nat.min(b, Nat.sub(t, s)), t, first, the_rest_is_within(s, b, t, spent_is_within(s, a, t, first)))

def L.a_gateway_leaves_time_for_an_open_model(opening, spent):
  {==}

def L.both_open_models_fit(spent, kept):
  both_fit(spent, 35000n, 55000n, 90000n, kept, {==})

def L.everyone_gets_35_seconds(whole, skipped, opening, spent):
  match whole skipped opening:
    case True{} _ _:
      {==}
    case False{} False{} _:
      {==}
    case False{} True{} True{}:
      {==}
    case False{} True{} False{}:
      max_reaches(35000n, Nat.min(55000n, Nat.sub(90000n, spent)))

law a_try_fits:
  for worth: Bool
  for +left: Nat
  {Nat.is_le(L.allowed(Bool.pick(Maybe<Nat>, worth, Some{Nat.min(35000n, left)}, None{})), left) == True{} : Bool}
def a_try_fits(worth, left):
  match worth:
    case True{}:
      min_is_within(35000n, left)
    case False{}:
      zero_le(left)

def L.a_second_try_fits(whole, skipped, silent, spent):
  a_try_fits(Bool.not(silent) && (skipped && (Bool.not(whole) && Nat.is_le(25000n, Nat.sub(90000n, spent)))), Nat.sub(90000n, spent))

def L.silence_ends_it(whole, skipped, spent):
  {==}

def L.a_gateway_replaces_the_second_try(whole, silent, spent):
  match silent:
    case True{}:
      {==}
    case False{}:
      {==}

def L.twenty_five_seconds_suffice(spent, enough):
  %Equal.sym(Bool, Nat.is_le(25000n, Nat.sub(K.part_wait(), spent)), True{}, enough) : {Bool.pick(Maybe<Nat>, _, Some{Nat.min(35000n, Nat.sub(K.part_wait(), spent))}, None{}) == Some{Nat.min(35000n, Nat.sub(K.part_wait(), spent))} : Maybe<Nat>}
  {==}

def L.less_is_not_worth_a_try(whole, skipped, silent, spent, short):
  match whole skipped silent:
    case _ _ True{}:
      {==}
    case _ False{} False{}:
      {==}
    case True{} True{} False{}:
      {==}
    case False{} True{} False{}:
      %Equal.sym(Bool, Nat.is_le(25000n, Nat.sub(K.part_wait(), spent)), False{}, short) : {Bool.pick(Maybe<Nat>, _, Some{Nat.min(35000n, Nat.sub(K.part_wait(), spent))}, None{}) == None{} : Maybe<Nat>}
      {==}
