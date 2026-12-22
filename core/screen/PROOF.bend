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
