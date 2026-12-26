import Base
import ./kernel.bend as K
import ./LAWS.bend as L

# ============================================================================
# Machine-checked proofs (zero axioms, zero holes)
# ============================================================================

# --- Linear logic helpers ---

law clash:
  for -T: Type
  for -x: T
  for -y: T
  for e: {False{} == True{} : Bool}
  {x == y : T}
def clash(T, x, y, e):
  Equal.cong(Bool, T, b => Bool.pick(T, b, y, x), False{}, True{}, e)

law clash_tf:
  for -T: Type
  for -x: T
  for -y: T
  for e: {True{} == False{} : Bool}
  {x == y : T}
def clash_tf(T, x, y, e):
  clash(T, x, y, Equal.sym(Bool, True{}, False{}, e))

law and_intro:
  for -a: Bool
  for -b: Bool
  for ha: {a == True{} : Bool}
  for hb: {b == True{} : Bool}
  {Bool.and(a, b) == True{} : Bool}
def and_intro(a, b, ha, hb):
  %Equal.sym(Bool, a, True{}, ha) : {Bool.and(_, b) == True{} : Bool}
  hb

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

law and_elim:
  for +a: Bool
  for -b: Bool
  for -U: Type
  for -x: U
  for -y: U
  for f: {a == True{} : Bool} -> {b == True{} : Bool} -> {x == y : U}
  for h: {Bool.and(a, b) == True{} : Bool}
  {x == y : U}
def and_elim(a, b, U, x, y, f, h):
  match a:
    case True{}:
      f({==}, h)
    case False{}:
      clash(U, x, y, h)

law and3_elim:
  for +a: Bool
  for +b: Bool
  for -c: Bool
  for -U: Type
  for -x: U
  for -y: U
  for f: {a == True{} : Bool} -> {b == True{} : Bool} -> {c == True{} : Bool} -> {x == y : U}
  for h: {Bool.and(a, Bool.and(b, c)) == True{} : Bool}
  {x == y : U}
def and3_elim(a, b, c, U, x, y, f, h):
  match a b:
    case True{} True{}:
      f({==}, {==}, h)
    case True{} False{}:
      clash(U, x, y, h)
    case False{} _:
      clash(U, x, y, h)

law bool_dup:
  for +a: Bool
  for -U: Type
  for -x: U
  for -y: U
  for f: {a == True{} : Bool} -> {a == True{} : Bool} -> {x == y : U}
  for h: {a == True{} : Bool}
  {x == y : U}
def bool_dup(a, U, x, y, f, h):
  match a:
    case True{}:
      f({==}, {==})
    case False{}:
      clash(U, x, y, h)

law bool_dup3:
  for +a: Bool
  for -U: Type
  for -x: U
  for -y: U
  for f: {a == True{} : Bool} -> {a == True{} : Bool} -> {a == True{} : Bool} -> {x == y : U}
  for h: {a == True{} : Bool}
  {x == y : U}
def bool_dup3(a, U, x, y, f, h):
  match a:
    case True{}:
      f({==}, {==}, {==})
    case False{}:
      clash(U, x, y, h)

# --- Nat helpers ---

law nat_eq_refl:
  for +a: Nat
  {Nat.is_eq(a, a) == True{} : Bool}
def nat_eq_refl(a):
  match a:
    case 0n:
      {==}
    case 1n+p:
      nat_eq_refl(p)

law nat_eq_sound:
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_eq(a, b) == True{} : Bool}
  {a == b : Nat}
def nat_eq_sound(a, b, h):
  match a b:
    case 0n 0n:
      {==}
    case 0n 1n+q:
      clash(Nat, 0n, 1n+q, h)
    case 1n+p 0n:
      clash(Nat, 1n+p, 0n, h)
    case 1n+p 1n+q:
      Equal.cong(Nat, Nat, x => 1n+x, p, q, nat_eq_sound(p, q, h))

law nat_ge_refl:
  for +a: Nat
  {Nat.is_ge(a, a) == True{} : Bool}
def nat_ge_refl(a):
  match a:
    case 0n:
      {==}
    case 1n+p:
      nat_ge_refl(p)

law nat_le_refl:
  for +a: Nat
  {Nat.is_le(a, a) == True{} : Bool}
def nat_le_refl(a):
  match a:
    case 0n:
      {==}
    case 1n+p:
      nat_le_refl(p)

law nat_le_step:
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_le(a, b) == True{} : Bool}
  {Nat.is_le(a, 1n+b) == True{} : Bool}
def nat_le_step(a, b, h):
  match a b:
    case 0n _:
      {==}
    case 1n+p 0n:
      clash(Bool, Nat.is_le(1n+p, 1n), True{}, h)
    case 1n+p 1n+q:
      nat_le_step(p, q, h)

law nat_le_not_eq_succ:
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_le(a, b) == True{} : Bool}
  {Nat.is_eq(a, 1n+b) == False{} : Bool}
def nat_le_not_eq_succ(a, b, h):
  match a b:
    case 0n _:
      {==}
    case 1n+p 0n:
      clash(Bool, Nat.is_eq(1n+p, 1n), False{}, h)
    case 1n+p 1n+q:
      nat_le_not_eq_succ(p, q, h)

law nat_le_ge_eq:
  for +a: Nat
  for +b: Nat
  for hle: {Nat.is_le(a, b) == True{} : Bool}
  for hge: {Nat.is_ge(a, b) == True{} : Bool}
  {Nat.is_eq(a, b) == True{} : Bool}
def nat_le_ge_eq(a, b, hle, hge):
  match a b:
    case 0n 0n:
      {==}
    case 0n 1n+q:
      clash(Bool, False{}, True{}, hge)
    case 1n+p 0n:
      clash(Bool, False{}, True{}, hle)
    case 1n+p 1n+q:
      nat_le_ge_eq(p, q, hle, hge)

law nat_gt_not_le:
  for +a: Nat
  for +b: Nat
  for hle: {Nat.is_le(a, b) == True{} : Bool}
  {Nat.is_gt(a, b) == False{} : Bool}
def nat_gt_not_le(a, b, hle):
  match a b:
    case 0n 0n:
      {==}
    case 0n 1n+q:
      {==}
    case 1n+p 0n:
      clash(Bool, True{}, False{}, hle)
    case 1n+p 1n+q:
      nat_gt_not_le(p, q, hle)

law nat_gt_from_lt:
  for +a: Nat
  for +b: Nat
  for hle: {Nat.is_le(a, b) == True{} : Bool}
  for hne: {Nat.is_eq(a, b) == False{} : Bool}
  {Nat.is_gt(b, a) == True{} : Bool}
def nat_gt_from_lt(a, b, hle, hne):
  match a b:
    case 0n 0n:
      clash_tf(Bool, False{}, True{}, hne)
    case 0n 1n+q:
      {==}
    case 1n+p 0n:
      clash(Bool, False{}, True{}, hle)
    case 1n+p 1n+q:
      nat_gt_from_lt(p, q, hle, hne)

law nat_add_zero:
  for +a: Nat
  {Nat.add(a, 0n) == a : Nat}
def nat_add_zero(a):
  match a:
    case 0n:
      {==}
    case 1n+p:
      Equal.cong(Nat, Nat, x => 1n+x, Nat.add(p, 0n), p, nat_add_zero(p))

law nat_add_succ:
  for +a: Nat
  for +b: Nat
  {Nat.add(a, 1n+b) == 1n+Nat.add(a, b) : Nat}
def nat_add_succ(a, b):
  match a:
    case 0n:
      {==}
    case 1n+p:
      Equal.cong(Nat, Nat, x => 1n+x, Nat.add(p, 1n+b), 1n+Nat.add(p, b), nat_add_succ(p, b))

law nat_add_comm:
  for +a: Nat
  for +b: Nat
  {Nat.add(a, b) == Nat.add(b, a) : Nat}
def nat_add_comm(a, b):
  match a:
    case 0n:
      Equal.sym(Nat, Nat.add(b, 0n), b, nat_add_zero(b))
    case 1n+p:
      %Equal.sym(Nat, Nat.add(p, b), Nat.add(b, p), nat_add_comm(p, b)) : {1n+_ == Nat.add(b, 1n+p) : Nat}
      Equal.sym(Nat, Nat.add(b, 1n+p), 1n+Nat.add(b, p), nat_add_succ(b, p))

law nat_sub_add_cancel:
  for +a: Nat
  for +b: Nat
  {Nat.sub(Nat.add(a, b), a) == b : Nat}
def nat_sub_add_cancel(a, b):
  match a:
    case 0n:
      match b:
        case 0n:
          {==}
        case 1n+q:
          {==}
    case 1n+p:
      nat_sub_add_cancel(p, b)

law nat_sub_zero:
  for +a: Nat
  {Nat.sub(a, 0n) == a : Nat}
def nat_sub_zero(a):
  match a:
    case 0n:
      {==}
    case 1n+p:
      {==}

# --- Tally helpers ---

law tally_eq_refl:
  for +t: K.Tally
  {L.tally_eq(t, t) == True{} : Bool}
def tally_eq_refl(t):
  match t:
    case K.Count{a, d, p}:
      and_intro(Nat.is_eq(a, a), Bool.and(Nat.is_eq(d, d), Nat.is_eq(p, p)),
        nat_eq_refl(a),
        and_intro(Nat.is_eq(d, d), Nat.is_eq(p, p), nat_eq_refl(d), nat_eq_refl(p)))

law tally_eq_build:
  for +a1: Nat
  for +d1: Nat
  for +p1: Nat
  for +a2: Nat
  for +d2: Nat
  for +p2: Nat
  for ha: {Nat.is_eq(a1, a2) == True{} : Bool}
  for hd: {Nat.is_eq(d1, d2) == True{} : Bool}
  for hp: {Nat.is_eq(p1, p2) == True{} : Bool}
  {K.Count{a1, d1, p1} == K.Count{a2, d2, p2} : K.Tally}
def tally_eq_build(a1, d1, p1, a2, d2, p2, ha, hd, hp):
  ea = nat_eq_sound(a1, a2, ha)
  ed = nat_eq_sound(d1, d2, hd)
  ep = nat_eq_sound(p1, p2, hp)
  %ea : {K.Count{a1, d1, p1} == K.Count{_, d2, p2} : K.Tally}
  %ed : {K.Count{a1, d1, p1} == K.Count{a1, _, p2} : K.Tally}
  %ep : {K.Count{a1, d1, p1} == K.Count{a1, d1, _} : K.Tally}
  {==}

law tally_eq_sound:
  for +x: K.Tally
  for +y: K.Tally
  for h: {L.tally_eq(x, y) == True{} : Bool}
  {x == y : K.Tally}
def tally_eq_sound(x, y, h):
  match x y:
    case K.Count{a1, d1, p1} K.Count{a2, d2, p2}:
      and3_elim(Nat.is_eq(a1, a2), Nat.is_eq(d1, d2), Nat.is_eq(p1, p2),
        K.Tally, K.Count{a1, d1, p1}, K.Count{a2, d2, p2},
        ha => hd => hp => tally_eq_build(a1, d1, p1, a2, d2, p2, ha, hd, hp), h)

law tally_swap:
  for +x: K.Ballot
  for +y: K.Ballot
  for +t: K.Tally
  {K.plus(K.one(x), K.plus(K.one(y), t)) == K.plus(K.one(y), K.plus(K.one(x), t)) : K.Tally}
def tally_swap(x, y, t):
  match x y t:
    case K.Agree{} K.Agree{} K.Count{a, d, p}:
      {==}
    case K.Agree{} K.Disagree{} K.Count{a, d, p}:
      {==}
    case K.Agree{} K.Pass{} K.Count{a, d, p}:
      {==}
    case K.Disagree{} K.Agree{} K.Count{a, d, p}:
      {==}
    case K.Disagree{} K.Disagree{} K.Count{a, d, p}:
      {==}
    case K.Disagree{} K.Pass{} K.Count{a, d, p}:
      {==}
    case K.Pass{} K.Agree{} K.Count{a, d, p}:
      {==}
    case K.Pass{} K.Disagree{} K.Count{a, d, p}:
      {==}
    case K.Pass{} K.Pass{} K.Count{a, d, p}:
      {==}

law tally_plus_comm:
  for +x: K.Tally
  for +y: K.Tally
  {K.plus(x, y) == K.plus(y, x) : K.Tally}
def tally_plus_comm(x, y):
  match x y:
    case K.Count{a1, d1, p1} K.Count{a2, d2, p2}:
      %nat_add_comm(a1, a2) : {K.Count{Nat.add(a1, a2), Nat.add(d1, d2), Nat.add(p1, p2)} == K.Count{_, Nat.add(d2, d1), Nat.add(p2, p1)} : K.Tally}
      %nat_add_comm(d1, d2) : {K.Count{Nat.add(a1, a2), Nat.add(d1, d2), Nat.add(p1, p2)} == K.Count{Nat.add(a1, a2), _, Nat.add(p2, p1)} : K.Tally}
      %nat_add_comm(p1, p2) : {K.Count{Nat.add(a1, a2), Nat.add(d1, d2), Nat.add(p1, p2)} == K.Count{Nat.add(a1, a2), Nat.add(d1, d2), _} : K.Tally}
      {==}

law tally_minus_plus_cancel:
  for +x: K.Tally
  for +y: K.Tally
  {K.minus(K.plus(x, y), x) == y : K.Tally}
def tally_minus_plus_cancel(x, y):
  match x y:
    case K.Count{a1, d1, p1} K.Count{a2, d2, p2}:
      %nat_sub_add_cancel(a1, a2) : {K.Count{Nat.sub(Nat.add(a1, a2), a1), Nat.sub(Nat.add(d1, d2), d1), Nat.sub(Nat.add(p1, p2), p1)} == K.Count{_, d2, p2} : K.Tally}
      %nat_sub_add_cancel(d1, d2) : {K.Count{Nat.sub(Nat.add(a1, a2), a1), Nat.sub(Nat.add(d1, d2), d1), Nat.sub(Nat.add(p1, p2), p1)} == K.Count{Nat.sub(Nat.add(a1, a2), a1), _, p2} : K.Tally}
      %nat_sub_add_cancel(p1, p2) : {K.Count{Nat.sub(Nat.add(a1, a2), a1), Nat.sub(Nat.add(d1, d2), d1), Nat.sub(Nat.add(p1, p2), p1)} == K.Count{Nat.sub(Nat.add(a1, a2), a1), Nat.sub(Nat.add(d1, d2), d1), _} : K.Tally}
      {==}

law tally_minus_zero:
  for +x: K.Tally
  {K.minus(x, K.zero()) == x : K.Tally}
def tally_minus_zero(x):
  match x:
    case K.Count{a, d, p}:
      %nat_sub_zero(a) : {K.Count{Nat.sub(a, 0n), Nat.sub(d, 0n), Nat.sub(p, 0n)} == K.Count{_, d, p} : K.Tally}
      %nat_sub_zero(d) : {K.Count{Nat.sub(a, 0n), Nat.sub(d, 0n), Nat.sub(p, 0n)} == K.Count{Nat.sub(a, 0n), _, p} : K.Tally}
      %nat_sub_zero(p) : {K.Count{Nat.sub(a, 0n), Nat.sub(d, 0n), Nat.sub(p, 0n)} == K.Count{Nat.sub(a, 0n), Nat.sub(d, 0n), _} : K.Tally}
      {==}

# ============================================================================
# Proofs of kernel guard laws
# ============================================================================

def L.version_bumps_on_change(v):
  {==}

def L.version_holds_on_noop(v):
  {==}

def L.stale_summary_rejected(v, gap):
  match v:
    case 0n:
      {==}
    case 1n+p:
      L.stale_summary_rejected(p, gap)

def L.duplicate_summary_ignored(v):
  match v:
    case 0n:
      {==}
    case 1n+p:
      L.duplicate_summary_ignored(p)

def L.newer_summary_applied(v, gap):
  match v:
    case 0n:
      {==}
    case 1n+p:
      L.newer_summary_applied(p, gap)

def L.stale_never_overwrites_slot(v, gap, cur, old):
  %Equal.sym(K.SummaryDecision, K.accept_summary(Nat.add(v, 1n+gap), v), K.Stale{}, L.stale_summary_rejected(v, gap)) :
    {K.apply_decision(_, K.SlotState{Nat.add(v, 1n+gap), cur}, v, old) == K.SlotState{Nat.add(v, 1n+gap), cur} : K.Slot}
  {==}

def L.duplicate_is_idempotent(v, cur, incoming):
  %Equal.sym(K.SummaryDecision, K.accept_summary(v, v), K.Duplicate{}, L.duplicate_summary_ignored(v)) :
    {K.apply_decision(_, K.SlotState{v, cur}, v, incoming) == K.SlotState{v, cur} : K.Slot}
  {==}

def L.flush_clears_only_matching_version(v):
  %Equal.sym(Bool, Nat.is_eq(v, v), True{}, nat_eq_refl(v)) : {Bool.pick(K.FlushEffect, _, K.ClearDirty{}, K.KeepDirty{}) == K.ClearDirty{} : K.FlushEffect}
  {==}

law nat_eq_add_succ_false:
  for +v: Nat
  for gap: Nat
  {Nat.is_eq(Nat.add(v, 1n+gap), v) == False{} : Bool}
def nat_eq_add_succ_false(v, gap):
  match v:
    case 0n:
      {==}
    case 1n+p:
      nat_eq_add_succ_false(p, gap)

def L.flush_keeps_dirty_after_newer_write(v, gap):
  %Equal.sym(Bool, Nat.is_eq(Nat.add(v, 1n+gap), v), False{}, nat_eq_add_succ_false(v, gap)) : {Bool.pick(K.FlushEffect, _, K.ClearDirty{}, K.KeepDirty{}) == K.KeepDirty{} : K.FlushEffect}
  {==}

# ============================================================================
# Proofs of ballot store recount laws
# ============================================================================

def opt_ballot_pick(T: Type, x: T, y: T, m: L.OptBallot) -> T:
  match m:
    case L.NoBallot{}:
      y
    case L.HasBallot{v}:
      x

def opt_ballot_or(a: K.Ballot, m: L.OptBallot) -> K.Ballot:
  match m:
    case L.NoBallot{}:
      a
    case L.HasBallot{v}:
      v

law has_not_no:
  for -b: K.Ballot
  for -T: Type
  for -x: T
  for -y: T
  for h: {L.HasBallot{b} == L.NoBallot{} : L.OptBallot}
  {x == y : T}
def has_not_no(b, T, x, y, h):
  Equal.cong(L.OptBallot, T, m => opt_ballot_pick(T, x, y, m), L.HasBallot{b}, L.NoBallot{}, h)

law no_not_has:
  for -b: K.Ballot
  for -T: Type
  for -x: T
  for -y: T
  for h: {L.NoBallot{} == L.HasBallot{b} : L.OptBallot}
  {x == y : T}
def no_not_has(b, T, x, y, h):
  has_not_no(b, T, x, y, Equal.sym(L.OptBallot, L.NoBallot{}, L.HasBallot{b}, h))

law has_inj:
  for -a: K.Ballot
  for -b: K.Ballot
  for h: {L.HasBallot{a} == L.HasBallot{b} : L.OptBallot}
  {a == b : K.Ballot}
def has_inj(a, b, h):
  Equal.cong(L.OptBallot, K.Ballot, m => opt_ballot_or(a, m), L.HasBallot{a}, L.HasBallot{b}, h)

law upsert_new_step:
  for +eq: Bool
  for +p: Nat
  for +b: K.Ballot
  for +rest: L.Store
  for +pid: Nat
  for +now: K.Ballot
  for ih_fn: {L.lookup(rest, pid) == L.NoBallot{} : L.OptBallot} -> {L.recount_store(L.upsert(rest, pid, now)) == K.plus(K.one(now), L.recount_store(rest)) : K.Tally}
  for h: {Bool.pick(L.OptBallot, eq, L.HasBallot{b}, L.lookup(rest, pid)) == L.NoBallot{} : L.OptBallot}
  {L.recount_store(Bool.pick(L.Store, eq, L.Entry{p, now, rest}, L.Entry{p, b, L.upsert(rest, pid, now)})) == K.plus(K.one(now), K.plus(K.one(b), L.recount_store(rest))) : K.Tally}
def upsert_new_step(eq, p, b, rest, pid, now, ih_fn, h):
  match eq:
    case True{}:
      has_not_no(b, K.Tally, K.plus(K.one(now), L.recount_store(rest)), K.plus(K.one(now), K.plus(K.one(b), L.recount_store(rest))), h)
    case False{}:
      ih = ih_fn(h)
      %Equal.sym(K.Tally, L.recount_store(L.upsert(rest, pid, now)), K.plus(K.one(now), L.recount_store(rest)), ih) :
        {K.plus(K.one(b), _) == K.plus(K.one(now), K.plus(K.one(b), L.recount_store(rest))) : K.Tally}
      tally_swap(b, now, L.recount_store(rest))

def L.upsert_new_matches_recount(store, pid, now, h):
  match store:
    case L.Empty{}:
      {==}
    case L.Entry{p, b, rest}:
      upsert_new_step(Nat.is_eq(p, pid), p, b, rest, pid, now, hr => L.upsert_new_matches_recount(rest, pid, now, hr), h)

law upsert_revote_step:
  for +eq: Bool
  for +p: Nat
  for +b: K.Ballot
  for +rest: L.Store
  for +pid: Nat
  for +old: K.Ballot
  for +now: K.Ballot
  for ih_fn: {L.lookup(rest, pid) == L.HasBallot{old} : L.OptBallot} -> {K.plus(K.one(old), L.recount_store(L.upsert(rest, pid, now))) == K.plus(K.one(now), L.recount_store(rest)) : K.Tally}
  for h: {Bool.pick(L.OptBallot, eq, L.HasBallot{b}, L.lookup(rest, pid)) == L.HasBallot{old} : L.OptBallot}
  {K.plus(K.one(old), L.recount_store(Bool.pick(L.Store, eq, L.Entry{p, now, rest}, L.Entry{p, b, L.upsert(rest, pid, now)}))) == K.plus(K.one(now), K.plus(K.one(b), L.recount_store(rest))) : K.Tally}
def upsert_revote_step(eq, p, b, rest, pid, old, now, ih_fn, h):
  match eq:
    case True{}:
      eb = has_inj(b, old, h)
      %eb : {K.plus(K.one(_), K.plus(K.one(now), L.recount_store(rest))) == K.plus(K.one(now), K.plus(K.one(b), L.recount_store(rest))) : K.Tally}
      tally_swap(b, now, L.recount_store(rest))
    case False{}:
      ih = ih_fn(h)
      s1 = tally_swap(old, b, L.recount_store(L.upsert(rest, pid, now)))
      s2 = Equal.cong(K.Tally, K.Tally, t => K.plus(K.one(b), t), K.plus(K.one(old), L.recount_store(L.upsert(rest, pid, now))), K.plus(K.one(now), L.recount_store(rest)), ih)
      s3 = tally_swap(b, now, L.recount_store(rest))
      Equal.trans(K.Tally,
        K.plus(K.one(old), K.plus(K.one(b), L.recount_store(L.upsert(rest, pid, now)))),
        K.plus(K.one(b), K.plus(K.one(old), L.recount_store(L.upsert(rest, pid, now)))),
        K.plus(K.one(now), K.plus(K.one(b), L.recount_store(rest))),
        s1,
        Equal.trans(K.Tally,
          K.plus(K.one(b), K.plus(K.one(old), L.recount_store(L.upsert(rest, pid, now)))),
          K.plus(K.one(b), K.plus(K.one(now), L.recount_store(rest))),
          K.plus(K.one(now), K.plus(K.one(b), L.recount_store(rest))),
          s2, s3))

def L.upsert_revote_matches_recount(store, pid, old, now, h):
  match store:
    case L.Empty{}:
      no_not_has(old, K.Tally, K.plus(K.one(old), K.plus(K.one(now), K.zero())), K.plus(K.one(now), K.zero()), h)
    case L.Entry{p, b, rest}:
      upsert_revote_step(Nat.is_eq(p, pid), p, b, rest, pid, old, now, hr => L.upsert_revote_matches_recount(rest, pid, old, now, hr), h)

law upsert_same_step:
  for +eq: Bool
  for +p: Nat
  for +b: K.Ballot
  for +rest: L.Store
  for +pid: Nat
  for +now: K.Ballot
  for ih_fn: {L.lookup(rest, pid) == L.HasBallot{now} : L.OptBallot} -> {L.recount_store(L.upsert(rest, pid, now)) == L.recount_store(rest) : K.Tally}
  for h: {Bool.pick(L.OptBallot, eq, L.HasBallot{b}, L.lookup(rest, pid)) == L.HasBallot{now} : L.OptBallot}
  {L.recount_store(Bool.pick(L.Store, eq, L.Entry{p, now, rest}, L.Entry{p, b, L.upsert(rest, pid, now)})) == K.plus(K.one(b), L.recount_store(rest)) : K.Tally}
def upsert_same_step(eq, p, b, rest, pid, now, ih_fn, h):
  match eq:
    case True{}:
      eb = has_inj(b, now, h)
      %eb : {K.plus(K.one(_), L.recount_store(rest)) == K.plus(K.one(b), L.recount_store(rest)) : K.Tally}
      {==}
    case False{}:
      ih = ih_fn(h)
      Equal.cong(K.Tally, K.Tally, t => K.plus(K.one(b), t), L.recount_store(L.upsert(rest, pid, now)), L.recount_store(rest), ih)

def L.upsert_same_preserves_recount(store, pid, b, h):
  match store:
    case L.Empty{}:
      no_not_has(b, K.Tally, K.plus(K.one(b), K.zero()), K.zero(), h)
    case L.Entry{p, b0, rest}:
      upsert_same_step(Nat.is_eq(p, pid), p, b0, rest, pid, b, hr => L.upsert_same_preserves_recount(rest, pid, b, hr), h)

# ============================================================================
# Proofs of distributed soundness invariant & convergence
# ============================================================================

def L.valid_entry_bump_ver(store, store2, ver, v, t, h):
  hle = and_left(Nat.is_le(v, ver), Bool.pick(Bool, Nat.is_eq(v, ver), L.tally_eq(t, L.recount_store(store)), True{}), h)
  bool_dup(Nat.is_le(v, ver), Bool, L.valid_entry(store2, 1n+ver, v, t), True{},
    h1 => h2 =>
      and_intro(Nat.is_le(v, 1n+ver), Bool.pick(Bool, Nat.is_eq(v, 1n+ver), L.tally_eq(t, L.recount_store(store2)), True{}),
        nat_le_step(v, ver, h1),
        Equal.cong(Bool, Bool, b => Bool.pick(Bool, b, L.tally_eq(t, L.recount_store(store2)), True{}), Nat.is_eq(v, 1n+ver), False{}, nat_le_not_eq_succ(v, ver, h2))),
    hle)

def L.valid_msgs_bump_ver(store, store2, ver, msgs, h):
  match msgs:
    case L.NoMsgs{}:
      {==}
    case L.MoreMsgs{L.Summary{v, t}, rest}:
      and_elim(L.valid_entry(store, ver, v, t), L.valid_msgs(store, ver, rest),
        Bool, L.valid_msgs(store2, 1n+ver, L.MoreMsgs{L.Summary{v, t}, rest}), True{},
        h1 => h2 => and_intro(L.valid_entry(store2, 1n+ver, v, t), L.valid_msgs(store2, 1n+ver, rest),
          L.valid_entry_bump_ver(store, store2, ver, v, t, h1),
          L.valid_msgs_bump_ver(store, store2, ver, rest, h2)),
        h)

law valid_entry_self:
  for +store: L.Store
  for +ver: Nat
  {L.valid_entry(store, ver, ver, L.recount_store(store)) == True{} : Bool}
def valid_entry_self(store, ver):
  %Equal.sym(Bool, Nat.is_le(ver, ver), True{}, nat_le_refl(ver)) : {Bool.and(_, Bool.pick(Bool, Nat.is_eq(ver, ver), L.tally_eq(L.recount_store(store), L.recount_store(store)), True{})) == True{} : Bool}
  %Equal.sym(Bool, Nat.is_eq(ver, ver), True{}, nat_eq_refl(ver)) : {Bool.pick(Bool, _, L.tally_eq(L.recount_store(store), L.recount_store(store)), True{}) == True{} : Bool}
  tally_eq_refl(L.recount_store(store))

def L.valid_msgs_drop(store, ver, msgs, idx, h):
  match msgs idx:
    case L.NoMsgs{} _:
      {==}
    case L.MoreMsgs{L.Summary{v, t}, rest} 0n:
      and_right(L.valid_entry(store, ver, v, t), L.valid_msgs(store, ver, rest), h)
    case L.MoreMsgs{L.Summary{v, t}, rest} 1n+k:
      and_elim(L.valid_entry(store, ver, v, t), L.valid_msgs(store, ver, rest),
        Bool, L.valid_msgs(store, ver, L.MoreMsgs{L.Summary{v, t}, L.drop_msg(rest, k)}), True{},
        h1 => h2 => and_intro(L.valid_entry(store, ver, v, t), L.valid_msgs(store, ver, L.drop_msg(rest, k)),
          h1, L.valid_msgs_drop(store, ver, rest, k, h2)),
        h)

def opt_msg_is_some(m: L.OptMsg) -> Bool:
  match m:
    case L.NoMsg{}:
      False{}
    case L.HasMsg{x}:
      True{}

def opt_msg_or(d: L.Msg, m: L.OptMsg) -> L.Msg:
  match m:
    case L.NoMsg{}:
      d
    case L.HasMsg{x}:
      x

def msg_valid(store: L.Store, ver: Nat, m: L.Msg) -> Bool:
  match m:
    case L.Summary{a, b}:
      L.valid_entry(store, ver, a, b)

def L.valid_nth_msg(store, ver, msgs, idx, mv, mt, h, hn):
  match msgs idx:
    case L.NoMsgs{} _:
      clash(Bool, L.valid_entry(store, ver, mv, mt), True{}, Equal.cong(L.OptMsg, Bool, opt_msg_is_some, L.NoMsg{}, L.HasMsg{L.Summary{mv, mt}}, hn))
    case L.MoreMsgs{L.Summary{v, t}, rest} 0n:
      h1 = and_left(L.valid_entry(store, ver, v, t), L.valid_msgs(store, ver, rest), h)
      em = Equal.cong(L.OptMsg, L.Msg, m => opt_msg_or(L.Summary{v, t}, m), L.HasMsg{L.Summary{v, t}}, L.HasMsg{L.Summary{mv, mt}}, hn)
      Equal.trans(Bool, L.valid_entry(store, ver, mv, mt), L.valid_entry(store, ver, v, t), True{},
        Equal.sym(Bool, L.valid_entry(store, ver, v, t), L.valid_entry(store, ver, mv, mt), Equal.cong(L.Msg, Bool, x => msg_valid(store, ver, x), L.Summary{v, t}, L.Summary{mv, mt}, em)),
        h1)
    case L.MoreMsgs{L.Summary{v, t}, rest} 1n+k:
      h2 = and_right(L.valid_entry(store, ver, v, t), L.valid_msgs(store, ver, rest), h)
      L.valid_nth_msg(store, ver, rest, k, mv, mt, h2, hn)

law valid_msgs_dup_case:
  for +store: L.Store
  for +ver: Nat
  for +msgs: L.MsgBag
  for +idx: Nat
  for +res: L.OptMsg
  for h: {L.valid_msgs(store, ver, msgs) == True{} : Bool}
  for heq: {L.nth_msg(msgs, idx) == res : L.OptMsg}
  {L.valid_msgs(store, ver, L.dup_msg_opt(res, msgs)) == True{} : Bool}
def valid_msgs_dup_case(store, ver, msgs, idx, res, h, heq):
  match res:
    case L.NoMsg{}:
      h
    case L.HasMsg{L.Summary{mv, mt}}:
      bool_dup(L.valid_msgs(store, ver, msgs), Bool,
        L.valid_msgs(store, ver, L.MoreMsgs{L.Summary{mv, mt}, msgs}), True{},
        h1 => h2 => and_intro(L.valid_entry(store, ver, mv, mt), L.valid_msgs(store, ver, msgs),
          L.valid_nth_msg(store, ver, msgs, idx, mv, mt, h1, heq), h2),
        h)

def L.valid_msgs_dup(store, ver, msgs, idx, h):
  valid_msgs_dup_case(store, ver, msgs, idx, L.nth_msg(msgs, idx), h, {==})

law cast_preserves_sound:
  for +changed: Bool
  for +store: L.Store
  for +pid: Nat
  for +now: K.Ballot
  for +ver: Nat
  for +dirty: Bool
  for +alarm_set: Bool
  for +cver: Nat
  for +ctally: K.Tally
  for +msgs: L.MsgBag
  for h: {L.sound(L.Node{L.ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, msgs}) == True{} : Bool}
  {L.sound(L.Node{L.ShardState{Bool.pick(L.Store, changed, L.upsert(store, pid, now), store), K.next_version(ver, changed), Bool.or(dirty, changed), Bool.or(alarm_set, Bool.or(dirty, changed))}, K.SlotState{cver, ctally}, msgs}) == True{} : Bool}
def cast_preserves_sound(changed, store, pid, now, ver, dirty, alarm_set, cver, ctally, msgs, h):
  match changed dirty:
    case False{} False{}:
      h
    case False{} True{}:
      h
    case True{} False{}:
      +store2 = L.upsert(store, pid, now)
      and3_elim(L.valid_entry(store, ver, cver, ctally), L.valid_msgs(store, ver, msgs), Nat.is_eq(cver, ver),
        Bool, L.sound(L.Node{L.ShardState{store2, 1n+ver, True{}, True{}}, K.SlotState{cver, ctally}, msgs}), True{},
        hc => hm => hcl => and_intro(L.valid_entry(store2, 1n+ver, cver, ctally), Bool.and(L.valid_msgs(store2, 1n+ver, msgs), True{}),
          L.valid_entry_bump_ver(store, store2, ver, cver, ctally, hc),
          and_intro(L.valid_msgs(store2, 1n+ver, msgs), True{}, L.valid_msgs_bump_ver(store, store2, ver, msgs, hm), {==})),
        h)
    case True{} True{}:
      +store2 = L.upsert(store, pid, now)
      and3_elim(L.valid_entry(store, ver, cver, ctally), L.valid_msgs(store, ver, msgs), True{},
        Bool, L.sound(L.Node{L.ShardState{store2, 1n+ver, True{}, True{}}, K.SlotState{cver, ctally}, msgs}), True{},
        hc => hm => hcl => and_intro(L.valid_entry(store2, 1n+ver, cver, ctally), Bool.and(L.valid_msgs(store2, 1n+ver, msgs), True{}),
          L.valid_entry_bump_ver(store, store2, ver, cver, ctally, hc),
          and_intro(L.valid_msgs(store2, 1n+ver, msgs), True{}, L.valid_msgs_bump_ver(store, store2, ver, msgs, hm), {==})),
        h)

def is_apply(d: K.SummaryDecision) -> Bool:
  match d:
    case K.Apply{}:
      True{}
    case K.Duplicate{}:
      False{}
    case K.Stale{}:
      False{}

law is_apply_non_apply:
  for +b: Bool
  {is_apply(Bool.pick(K.SummaryDecision, b, K.Duplicate{}, K.Stale{})) == False{} : Bool}
def is_apply_non_apply(b):
  match b:
    case True{}:
      {==}
    case False{}:
      {==}

law deliver_apply_preserves_sound:
  for +store: L.Store
  for +ver: Nat
  for +dirty: Bool
  for +alarm_set: Bool
  for +cver: Nat
  for +ctally: K.Tally
  for +msgs: L.MsgBag
  for +idx: Nat
  for +mv: Nat
  for +mt: K.Tally
  for +dec: K.SummaryDecision
  for hc: {L.valid_entry(store, ver, cver, ctally) == True{} : Bool}
  for hm: {L.valid_msgs(store, ver, msgs) == True{} : Bool}
  for hcl: {Bool.pick(Bool, dirty, True{}, Nat.is_eq(cver, ver)) == True{} : Bool}
  for hmv: {L.valid_entry(store, ver, mv, mt) == True{} : Bool}
  for hdec: {K.accept_summary(cver, mv) == dec : K.SummaryDecision}
  {L.sound(L.Node{L.ShardState{store, ver, dirty, alarm_set}, K.apply_decision(dec, K.SlotState{cver, ctally}, mv, mt), L.drop_msg(msgs, idx)}) == True{} : Bool}
def deliver_apply_preserves_sound(store, ver, dirty, alarm_set, cver, ctally, msgs, idx, mv, mt, dec, hc, hm, hcl, hmv, hdec):
  match dirty dec:
    case True{} K.Apply{}:
      hm2 = L.valid_msgs_drop(store, ver, msgs, idx, hm)
      and_intro(L.valid_entry(store, ver, mv, mt), Bool.and(L.valid_msgs(store, ver, L.drop_msg(msgs, idx)), True{}),
        hmv, and_intro(L.valid_msgs(store, ver, L.drop_msg(msgs, idx)), True{}, hm2, {==}))
    case False{} K.Apply{}:
      ecv = nat_eq_sound(cver, ver, hcl)
      hle_mv = and_left(Nat.is_le(mv, ver), Bool.pick(Bool, Nat.is_eq(mv, ver), L.tally_eq(mt, L.recount_store(store)), True{}), hmv)
      hgt_false = nat_gt_not_le(mv, ver, hle_mv)
      hgt_cver = Equal.cong(Nat, Bool, x => Nat.is_gt(mv, x), ver, cver, Equal.sym(Nat, cver, ver, ecv))
      hgt_cver_false = Equal.trans(Bool, Nat.is_gt(mv, cver), Nat.is_gt(mv, ver), False{}, Equal.sym(Bool, Nat.is_gt(mv, ver), Nat.is_gt(mv, cver), hgt_cver), hgt_false)
      goal_bool = L.sound(L.Node{L.ShardState{store, ver, False{}, alarm_set}, K.SlotState{mv, mt}, L.drop_msg(msgs, idx)})
      h_pick = Equal.cong(Bool, K.SummaryDecision, b => Bool.pick(K.SummaryDecision, b, K.Apply{}, Bool.pick(K.SummaryDecision, Nat.is_eq(mv, cver), K.Duplicate{}, K.Stale{})), Nat.is_gt(mv, cver), False{}, hgt_cver_false)
      h_eq_app = Equal.trans(K.SummaryDecision,
        Bool.pick(K.SummaryDecision, Nat.is_eq(mv, cver), K.Duplicate{}, K.Stale{}),
        K.accept_summary(cver, mv),
        K.Apply{},
        Equal.sym(K.SummaryDecision, K.accept_summary(cver, mv), Bool.pick(K.SummaryDecision, Nat.is_eq(mv, cver), K.Duplicate{}, K.Stale{}), h_pick),
        hdec)
      h_false_true = Equal.trans(Bool,
        False{},
        is_apply(Bool.pick(K.SummaryDecision, Nat.is_eq(mv, cver), K.Duplicate{}, K.Stale{})),
        True{},
        Equal.sym(Bool, is_apply(Bool.pick(K.SummaryDecision, Nat.is_eq(mv, cver), K.Duplicate{}, K.Stale{})), False{}, is_apply_non_apply(Nat.is_eq(mv, cver))),
        Equal.cong(K.SummaryDecision, Bool, is_apply, Bool.pick(K.SummaryDecision, Nat.is_eq(mv, cver), K.Duplicate{}, K.Stale{}), K.Apply{}, h_eq_app))
      clash(Bool, goal_bool, True{}, h_false_true)
    case True{} K.Duplicate{}:
      hm2 = L.valid_msgs_drop(store, ver, msgs, idx, hm)
      and_intro(L.valid_entry(store, ver, cver, ctally), Bool.and(L.valid_msgs(store, ver, L.drop_msg(msgs, idx)), True{}),
        hc, and_intro(L.valid_msgs(store, ver, L.drop_msg(msgs, idx)), True{}, hm2, hcl))
    case False{} K.Duplicate{}:
      hm2 = L.valid_msgs_drop(store, ver, msgs, idx, hm)
      and_intro(L.valid_entry(store, ver, cver, ctally), Bool.and(L.valid_msgs(store, ver, L.drop_msg(msgs, idx)), Nat.is_eq(cver, ver)),
        hc, and_intro(L.valid_msgs(store, ver, L.drop_msg(msgs, idx)), Nat.is_eq(cver, ver), hm2, hcl))
    case True{} K.Stale{}:
      hm2 = L.valid_msgs_drop(store, ver, msgs, idx, hm)
      and_intro(L.valid_entry(store, ver, cver, ctally), Bool.and(L.valid_msgs(store, ver, L.drop_msg(msgs, idx)), True{}),
        hc, and_intro(L.valid_msgs(store, ver, L.drop_msg(msgs, idx)), True{}, hm2, hcl))
    case False{} K.Stale{}:
      hm2 = L.valid_msgs_drop(store, ver, msgs, idx, hm)
      and_intro(L.valid_entry(store, ver, cver, ctally), Bool.and(L.valid_msgs(store, ver, L.drop_msg(msgs, idx)), Nat.is_eq(cver, ver)),
        hc, and_intro(L.valid_msgs(store, ver, L.drop_msg(msgs, idx)), Nat.is_eq(cver, ver), hm2, hcl))

law deliver_preserves_sound:
  for +store: L.Store
  for +ver: Nat
  for +dirty: Bool
  for +alarm_set: Bool
  for +cver: Nat
  for +ctally: K.Tally
  for +msgs: L.MsgBag
  for +idx: Nat
  for +res: L.OptMsg
  for h: {L.sound(L.Node{L.ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, msgs}) == True{} : Bool}
  for heq: {L.nth_msg(msgs, idx) == res : L.OptMsg}
  {L.sound(L.deliver_opt(L.ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, msgs, idx, res)) == True{} : Bool}
def deliver_preserves_sound(store, ver, dirty, alarm_set, cver, ctally, msgs, idx, res, h, heq):
  match res:
    case L.NoMsg{}:
      h
    case L.HasMsg{L.Summary{mv, mt}}:
      and3_elim(L.valid_entry(store, ver, cver, ctally), L.valid_msgs(store, ver, msgs), Bool.pick(Bool, dirty, True{}, Nat.is_eq(cver, ver)),
        Bool, L.sound(L.deliver_opt(L.ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, msgs, idx, L.HasMsg{L.Summary{mv, mt}})), True{},
        hc => hm => hcl =>
          bool_dup(L.valid_msgs(store, ver, msgs), Bool,
            L.sound(L.deliver_opt(L.ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, msgs, idx, L.HasMsg{L.Summary{mv, mt}})), True{},
            hm1 => hm2 => deliver_apply_preserves_sound(store, ver, dirty, alarm_set, cver, ctally, msgs, idx, mv, mt, K.accept_summary(cver, mv), hc, hm1, hcl, L.valid_nth_msg(store, ver, msgs, idx, mv, mt, hm2, heq), {==}),
            hm),
        h)

law ack_preserves_sound:
  for +store: L.Store
  for +ver: Nat
  for +dirty: Bool
  for +alarm_set: Bool
  for +cver: Nat
  for +ctally: K.Tally
  for +msgs: L.MsgBag
  for +acked_ver: Nat
  for +can_ack: Bool
  for +eq_ver: Bool
  for h: {L.sound(L.Node{L.ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, msgs}) == True{} : Bool}
  for hcan: {Nat.is_ge(cver, acked_ver) == can_ack : Bool}
  for heqv: {Nat.is_eq(ver, acked_ver) == eq_ver : Bool}
  {L.sound(L.Node{L.ShardState{store, ver, Bool.pick(Bool, can_ack, L.dirty_after_effect(Bool.pick(K.FlushEffect, eq_ver, K.ClearDirty{}, K.KeepDirty{}), dirty), dirty), alarm_set}, K.SlotState{cver, ctally}, msgs}) == True{} : Bool}
def ack_preserves_sound(store, ver, dirty, alarm_set, cver, ctally, msgs, acked_ver, can_ack, eq_ver, h, hcan, heqv):
  match can_ack eq_ver:
    case False{} _:
      h
    case True{} False{}:
      h
    case True{} True{}:
      and3_elim(L.valid_entry(store, ver, cver, ctally), L.valid_msgs(store, ver, msgs), Bool.pick(Bool, dirty, True{}, Nat.is_eq(cver, ver)),
        Bool, L.sound(L.Node{L.ShardState{store, ver, False{}, alarm_set}, K.SlotState{cver, ctally}, msgs}), True{},
        hc => hm => hcl =>
          bool_dup(L.valid_entry(store, ver, cver, ctally), Bool,
            L.sound(L.Node{L.ShardState{store, ver, False{}, alarm_set}, K.SlotState{cver, ctally}, msgs}), True{},
            hc1 => hc2 =>
              and_intro(L.valid_entry(store, ver, cver, ctally), Bool.and(L.valid_msgs(store, ver, msgs), Nat.is_eq(cver, ver)),
                hc1,
                and_intro(L.valid_msgs(store, ver, msgs), Nat.is_eq(cver, ver), hm,
                  nat_le_ge_eq(cver, ver,
                    and_left(Nat.is_le(cver, ver), Bool.pick(Bool, Nat.is_eq(cver, ver), L.tally_eq(ctally, L.recount_store(store)), True{}), hc2),
                    Equal.trans(Bool, Nat.is_ge(cver, ver), Nat.is_ge(cver, acked_ver), True{},
                      Equal.cong(Nat, Bool, x => Nat.is_ge(cver, x), ver, acked_ver, nat_eq_sound(ver, acked_ver, heqv)), hcan)))),
            hc),
        h)

def L.step_preserves_soundness(st, ev, h):
  match st:
    case L.Node{L.ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, msgs}:
      match ev:
        case L.Cast{+pid, +ballot}:
          cast_preserves_sound(K.changes(L.to_maybe(L.lookup(store, pid)), ballot), store, pid, ballot, ver, dirty, alarm_set, cver, ctally, msgs, h)
        case L.SendSnapshot{}:
          and3_elim(L.valid_entry(store, ver, cver, ctally), L.valid_msgs(store, ver, msgs), Bool.pick(Bool, dirty, True{}, Nat.is_eq(cver, ver)),
            Bool, L.sound(L.Node{L.ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, L.MoreMsgs{L.Summary{ver, L.recount_store(store)}, msgs}}), True{},
            hc => hm => hcl =>
              and_intro(L.valid_entry(store, ver, cver, ctally), Bool.and(L.valid_msgs(store, ver, L.MoreMsgs{L.Summary{ver, L.recount_store(store)}, msgs}), Bool.pick(Bool, dirty, True{}, Nat.is_eq(cver, ver))),
                hc,
                and_intro(L.valid_msgs(store, ver, L.MoreMsgs{L.Summary{ver, L.recount_store(store)}, msgs}), Bool.pick(Bool, dirty, True{}, Nat.is_eq(cver, ver)),
                  and_intro(L.valid_entry(store, ver, ver, L.recount_store(store)), L.valid_msgs(store, ver, msgs), valid_entry_self(store, ver), hm),
                  hcl)),
            h)
        case L.Deliver{idx}:
          deliver_preserves_sound(store, ver, dirty, alarm_set, cver, ctally, msgs, idx, L.nth_msg(msgs, idx), h, {==})
        case L.DuplicateMessage{idx}:
          and3_elim(L.valid_entry(store, ver, cver, ctally), L.valid_msgs(store, ver, msgs), Bool.pick(Bool, dirty, True{}, Nat.is_eq(cver, ver)),
            Bool, L.sound(L.Node{L.ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, L.dup_msg(msgs, idx)}), True{},
            hc => hm => hcl =>
              and_intro(L.valid_entry(store, ver, cver, ctally), Bool.and(L.valid_msgs(store, ver, L.dup_msg(msgs, idx)), Bool.pick(Bool, dirty, True{}, Nat.is_eq(cver, ver))),
                hc,
                and_intro(L.valid_msgs(store, ver, L.dup_msg(msgs, idx)), Bool.pick(Bool, dirty, True{}, Nat.is_eq(cver, ver)), L.valid_msgs_dup(store, ver, msgs, idx, hm), hcl)),
            h)
        case L.DropMessage{idx}:
          and3_elim(L.valid_entry(store, ver, cver, ctally), L.valid_msgs(store, ver, msgs), Bool.pick(Bool, dirty, True{}, Nat.is_eq(cver, ver)),
            Bool, L.sound(L.Node{L.ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, L.drop_msg(msgs, idx)}), True{},
            hc => hm => hcl =>
              and_intro(L.valid_entry(store, ver, cver, ctally), Bool.and(L.valid_msgs(store, ver, L.drop_msg(msgs, idx)), Bool.pick(Bool, dirty, True{}, Nat.is_eq(cver, ver))),
                hc,
                and_intro(L.valid_msgs(store, ver, L.drop_msg(msgs, idx)), Bool.pick(Bool, dirty, True{}, Nat.is_eq(cver, ver)), L.valid_msgs_drop(store, ver, msgs, idx, hm), hcl)),
            h)
        case L.Ack{acked_ver}:
          ack_preserves_sound(store, ver, dirty, alarm_set, cver, ctally, msgs, acked_ver, Nat.is_ge(cver, acked_ver), Nat.is_eq(ver, acked_ver), h, {==}, {==})
        case L.CrashShard{}:
          h
        case L.CrashCoord{}:
          h

def L.run_preserves_sound(h, st, hs):
  match h:
    case L.NoEvents{}:
      hs
    case L.Step{ev, rest}:
      L.run_preserves_sound(rest, L.step(st, ev), L.step_preserves_soundness(st, ev, hs))

def L.history_preserves_soundness(h):
  L.run_preserves_sound(h, L.init_node(), {==})

# --- Sound + clean => published == recount ---

def L.sound_clean_exact(st, hs, clean):
  match st:
    case L.Node{L.ShardState{store, ver, True{}, alarm_set}, K.SlotState{cver, ctally}, msgs}:
      clash_tf(K.Tally, ctally, L.recount_store(store), clean)
    case L.Node{L.ShardState{store, ver, False{}, alarm_set}, K.SlotState{cver, ctally}, msgs}:
      and3_elim(L.valid_entry(store, ver, cver, ctally), L.valid_msgs(store, ver, msgs), Nat.is_eq(cver, ver),
        K.Tally, ctally, L.recount_store(store),
        hc => hm => h_eq =>
          tally_eq_sound(ctally, L.recount_store(store),
            Equal.trans(Bool, L.tally_eq(ctally, L.recount_store(store)),
              Bool.pick(Bool, Nat.is_eq(cver, ver), L.tally_eq(ctally, L.recount_store(store)), True{}),
              True{},
              Equal.sym(Bool, Bool.pick(Bool, Nat.is_eq(cver, ver), L.tally_eq(ctally, L.recount_store(store)), True{}), L.tally_eq(ctally, L.recount_store(store)),
                Equal.cong(Bool, Bool, b => Bool.pick(Bool, b, L.tally_eq(ctally, L.recount_store(store)), True{}), Nat.is_eq(cver, ver), True{}, h_eq)),
              and_right(Nat.is_le(cver, ver), Bool.pick(Bool, Nat.is_eq(cver, ver), L.tally_eq(ctally, L.recount_store(store)), True{}), hc))),
        hs)

def L.clean_implies_published_equals_recount(h, clean):
  L.sound_clean_exact(L.run(h, L.init_node()), L.history_preserves_soundness(h), clean)

# --- sync_node produces a sound, clean state with unchanged store/recount ---

def mk_node(store: L.Store, ver: Nat, dirty: Bool, alarm_set: Bool, coord: K.Slot, msgs: L.MsgBag) -> L.NetState:
  L.Node{L.ShardState{store, ver, dirty, alarm_set}, coord, msgs}

def L.sync_sound_and_clean(st, hs):
  match st:
    case L.Node{L.ShardState{store, ver, False{}, alarm_set}, coord, msgs}:
      hs
    case L.Node{L.ShardState{store, ver, True{}, alarm_set}, coord, msgs}:
      +s0 = mk_node(store, ver, True{}, alarm_set, coord, msgs)
      +s1 = L.step(s0, L.SendSnapshot{})
      hs1 = L.step_preserves_soundness(s0, L.SendSnapshot{}, hs)
      +s2 = L.step(s1, L.Deliver{0n})
      hs2 = L.step_preserves_soundness(s1, L.Deliver{0n}, hs1)
      L.step_preserves_soundness(s2, L.Ack{ver}, hs2)

def slot_ver(s: K.Slot) -> Nat:
  match s:
    case K.SlotState{v, _}:
      v

law apply_self_ver_ge:
  for +cver: Nat
  for +ver: Nat
  for +ctally: K.Tally
  for +t: K.Tally
  for +eq_cv: Bool
  for hle: {Nat.is_le(cver, ver) == True{} : Bool}
  for heq: {Nat.is_eq(cver, ver) == eq_cv : Bool}
  {Nat.is_ge(slot_ver(K.apply_summary(K.SlotState{cver, ctally}, ver, t)), ver) == True{} : Bool}
def apply_self_ver_ge(cver, ver, ctally, t, eq_cv, hle, heq):
  match eq_cv:
    case True{}:
      ecv = nat_eq_sound(cver, ver, heq)
      %ecv : {Nat.is_ge(slot_ver(K.apply_summary(K.SlotState{cver, ctally}, _, t)), _) == True{} : Bool}
      hdup = L.duplicate_is_idempotent(cver, ctally, t)
      %Equal.sym(K.Slot, K.apply_summary(K.SlotState{cver, ctally}, cver, t), K.SlotState{cver, ctally}, hdup) :
        {Nat.is_ge(slot_ver(_), cver) == True{} : Bool}
      nat_ge_refl(cver)
    case False{}:
      hgt = nat_gt_from_lt(cver, ver, hle, heq)
      hpick = Equal.cong(Bool, K.SummaryDecision, b => Bool.pick(K.SummaryDecision, b, K.Apply{}, Bool.pick(K.SummaryDecision, Nat.is_eq(ver, cver), K.Duplicate{}, K.Stale{})), Nat.is_gt(ver, cver), True{}, hgt)
      %Equal.sym(K.SummaryDecision, K.accept_summary(cver, ver), K.Apply{}, hpick) :
        {Nat.is_ge(slot_ver(K.apply_decision(_, K.SlotState{cver, ctally}, ver, t)), ver) == True{} : Bool}
      nat_ge_refl(ver)

law sync_is_clean_any:
  for +store: L.Store
  for +ver: Nat
  for +alarm_set: Bool
  for +msgs: L.MsgBag
  for +slot2: K.Slot
  for hge: {Nat.is_ge(slot_ver(slot2), ver) == True{} : Bool}
  {L.is_dirty(L.step(L.Node{L.ShardState{store, ver, True{}, alarm_set}, slot2, msgs}, L.Ack{ver})) == False{} : Bool}
def sync_is_clean_any(store, ver, alarm_set, msgs, slot2, hge):
  match slot2:
    case K.SlotState{cver2, ctally2}:
      %Equal.sym(Bool, Nat.is_ge(cver2, ver), True{}, hge) :
        {Bool.pick(Bool, _, L.dirty_after_effect(K.after_flush(ver, ver), True{}), True{}) == False{} : Bool}
      %Equal.sym(K.FlushEffect, K.after_flush(ver, ver), K.ClearDirty{}, L.flush_clears_only_matching_version(ver)) :
        {L.dirty_after_effect(_, True{}) == False{} : Bool}
      {==}

def L.sync_is_clean(st, hs):
  match st:
    case L.Node{L.ShardState{store, ver, False{}, alarm_set}, K.SlotState{cver, ctally}, msgs}:
      {==}
    case L.Node{L.ShardState{store, ver, True{}, alarm_set}, K.SlotState{cver, ctally}, msgs}:
      hc = and_left(L.valid_entry(store, ver, cver, ctally), Bool.and(L.valid_msgs(store, ver, msgs), True{}), hs)
      hle = and_left(Nat.is_le(cver, ver), Bool.pick(Bool, Nat.is_eq(cver, ver), L.tally_eq(ctally, L.recount_store(store)), True{}), hc)
      hge = apply_self_ver_ge(cver, ver, ctally, L.recount_store(store), Nat.is_eq(cver, ver), hle, {==})
      sync_is_clean_any(store, ver, alarm_set, msgs, K.apply_summary(K.SlotState{cver, ctally}, ver, L.recount_store(store)), hge)

law ack_keeps_recount:
  for +store: L.Store
  for +ver: Nat
  for +dirty: Bool
  for +alarm_set: Bool
  for +slot2: K.Slot
  for +msgs: L.MsgBag
  for +av: Nat
  {L.recount_node(L.step(L.Node{L.ShardState{store, ver, dirty, alarm_set}, slot2, msgs}, L.Ack{av})) == L.recount_store(store) : K.Tally}
def ack_keeps_recount(store, ver, dirty, alarm_set, slot2, msgs, av):
  match slot2:
    case K.SlotState{cver2, ctally2}:
      {==}

def L.sync_keeps_recount(st):
  match st:
    case L.Node{L.ShardState{store, ver, False{}, alarm_set}, K.SlotState{cver, ctally}, msgs}:
      {==}
    case L.Node{L.ShardState{store, ver, True{}, alarm_set}, K.SlotState{cver, ctally}, msgs}:
      ack_keeps_recount(store, ver, True{}, alarm_set, K.apply_summary(K.SlotState{cver, ctally}, ver, L.recount_store(store)), msgs, ver)

def L.sound_sync_converges(st, hs):
  bool_dup(L.sound(st), K.Tally, L.published_node(L.sync_node(st)), L.recount_node(st),
    hs1 => hs2 =>
      Equal.trans(K.Tally,
        L.published_node(L.sync_node(st)),
        L.recount_node(L.sync_node(st)),
        L.recount_node(st),
        L.sound_clean_exact(L.sync_node(st), L.sync_sound_and_clean(st, hs1), L.sync_is_clean(st, hs2)),
        L.sync_keeps_recount(st)),
    hs)

def L.sync_converges_to_recount(h):
  L.sound_sync_converges(L.run(h, L.init_node()), L.history_preserves_soundness(h))

# --- Drain events preserve soundness, cleanliness, and recount ---

law drain_step_preserves_sound:
  for +st: L.NetState
  for +ev: L.DrainEvent
  for hs: {L.sound(st) == True{} : Bool}
  {L.sound(L.drain_step(st, ev)) == True{} : Bool}
def drain_step_preserves_sound(st, ev, hs):
  match ev:
    case L.DrainDeliver{idx}:
      L.step_preserves_soundness(st, L.Deliver{idx}, hs)
    case L.DrainDuplicate{idx}:
      L.step_preserves_soundness(st, L.DuplicateMessage{idx}, hs)
    case L.DrainDrop{idx}:
      L.step_preserves_soundness(st, L.DropMessage{idx}, hs)
    case L.DrainCrashShard{}:
      L.step_preserves_soundness(st, L.CrashShard{}, hs)
    case L.DrainCrashCoord{}:
      L.step_preserves_soundness(st, L.CrashCoord{}, hs)

law deliver_opt_keeps_dirty:
  for +sh: L.Shard
  for +coord: K.Slot
  for +msgs: L.MsgBag
  for +idx: Nat
  for +res: L.OptMsg
  {L.is_dirty(L.deliver_opt(sh, coord, msgs, idx, res)) == L.is_dirty(L.Node{sh, coord, msgs}) : Bool}
def deliver_opt_keeps_dirty(sh, coord, msgs, idx, res):
  match sh res:
    case L.ShardState{store, ver, dirty, alarm_set} L.NoMsg{}:
      {==}
    case L.ShardState{store, ver, dirty, alarm_set} L.HasMsg{L.Summary{mv, mt}}:
      {==}

law deliver_opt_keeps_recount:
  for +sh: L.Shard
  for +coord: K.Slot
  for +msgs: L.MsgBag
  for +idx: Nat
  for +res: L.OptMsg
  {L.recount_node(L.deliver_opt(sh, coord, msgs, idx, res)) == L.recount_node(L.Node{sh, coord, msgs}) : K.Tally}
def deliver_opt_keeps_recount(sh, coord, msgs, idx, res):
  match sh res:
    case L.ShardState{store, ver, dirty, alarm_set} L.NoMsg{}:
      {==}
    case L.ShardState{store, ver, dirty, alarm_set} L.HasMsg{L.Summary{mv, mt}}:
      {==}

law drain_step_keeps_dirty:
  for +st: L.NetState
  for +ev: L.DrainEvent
  {L.is_dirty(L.drain_step(st, ev)) == L.is_dirty(st) : Bool}
def drain_step_keeps_dirty(st, ev):
  match st:
    case L.Node{L.ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, msgs}:
      match ev:
        case L.DrainDeliver{idx}:
          deliver_opt_keeps_dirty(L.ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, msgs, idx, L.nth_msg(msgs, idx))
        case L.DrainDuplicate{idx}:
          {==}
        case L.DrainDrop{idx}:
          {==}
        case L.DrainCrashShard{}:
          {==}
        case L.DrainCrashCoord{}:
          {==}

law drain_step_keeps_recount:
  for +st: L.NetState
  for +ev: L.DrainEvent
  {L.recount_node(L.drain_step(st, ev)) == L.recount_node(st) : K.Tally}
def drain_step_keeps_recount(st, ev):
  match st:
    case L.Node{L.ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, msgs}:
      match ev:
        case L.DrainDeliver{idx}:
          deliver_opt_keeps_recount(L.ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, msgs, idx, L.nth_msg(msgs, idx))
        case L.DrainDuplicate{idx}:
          {==}
        case L.DrainDrop{idx}:
          {==}
        case L.DrainCrashShard{}:
          {==}
        case L.DrainCrashCoord{}:
          {==}

def L.run_drain_preserves_sound(ds, st, hs):
  match ds:
    case L.NoDrain{}:
      hs
    case L.Drain{ev, rest}:
      L.run_drain_preserves_sound(rest, L.drain_step(st, ev), drain_step_preserves_sound(st, ev, hs))

def L.run_drain_keeps_dirty(ds, st):
  match ds:
    case L.NoDrain{}:
      {==}
    case L.Drain{ev, rest}:
      Equal.trans(Bool,
        L.is_dirty(L.run_drain(rest, L.drain_step(st, ev))),
        L.is_dirty(L.drain_step(st, ev)),
        L.is_dirty(st),
        L.run_drain_keeps_dirty(rest, L.drain_step(st, ev)),
        drain_step_keeps_dirty(st, ev))

def L.run_drain_keeps_recount(ds, st):
  match ds:
    case L.NoDrain{}:
      {==}
    case L.Drain{ev, rest}:
      Equal.trans(K.Tally,
        L.recount_node(L.run_drain(rest, L.drain_step(st, ev))),
        L.recount_node(L.drain_step(st, ev)),
        L.recount_node(st),
        L.run_drain_keeps_recount(rest, L.drain_step(st, ev)),
        drain_step_keeps_recount(st, ev))

def L.post_sync_drain_preserves_recount(h, ds):
  +st = L.run(h, L.init_node())
  +synced = L.sync_node(st)
  +drained = L.run_drain(ds, synced)
  hs_sync = L.sync_sound_and_clean(st, L.history_preserves_soundness(h))
  hc_sync = L.sync_is_clean(st, L.history_preserves_soundness(h))
  hs_drain = L.run_drain_preserves_sound(ds, synced, hs_sync)
  hc_drain = Equal.trans(Bool, L.is_dirty(drained), L.is_dirty(synced), False{}, L.run_drain_keeps_dirty(ds, synced), hc_sync)
  e1 = L.sound_clean_exact(drained, hs_drain, hc_drain)
  e2 = L.run_drain_keeps_recount(ds, synced)
  e3 = L.sync_keeps_recount(st)
  Equal.trans(K.Tally, L.published_node(drained), L.recount_node(drained), L.recount_node(st),
    e1, Equal.trans(K.Tally, L.recount_node(drained), L.recount_node(synced), L.recount_node(st), e2, e3))

# ============================================================================
# Multi-shard cluster convergence proofs
# ============================================================================

def L.init_cluster_sound(n):
  match n:
    case 0n:
      {==}
    case 1n+k:
      L.init_cluster_sound(k)

def L.update_shard_preserves_sound(cs, idx, ev, h):
  match cs idx:
    case L.NoShards{} _:
      {==}
    case L.MoreShards{s, rest} 0n:
      and_elim(L.sound(s), L.cluster_sound(rest),
        Bool, L.cluster_sound(L.MoreShards{L.step(s, ev), rest}), True{},
        h1 => h2 => and_intro(L.sound(L.step(s, ev)), L.cluster_sound(rest), L.step_preserves_soundness(s, ev, h1), h2),
        h)
    case L.MoreShards{s, rest} 1n+k:
      and_elim(L.sound(s), L.cluster_sound(rest),
        Bool, L.cluster_sound(L.MoreShards{s, L.update_shard(rest, k, ev)}), True{},
        h1 => h2 => and_intro(L.sound(s), L.cluster_sound(L.update_shard(rest, k, ev)), h1, L.update_shard_preserves_sound(rest, k, ev, h2)),
        h)

def L.run_cluster_preserves_sound(h, cs, hs):
  match h:
    case L.NoClusterEvents{}:
      hs
    case L.ClusterStep{idx, ev, rest}:
      L.run_cluster_preserves_sound(rest, L.update_shard(cs, idx, ev), L.update_shard_preserves_sound(cs, idx, ev, hs))

def L.sync_cluster_sound(cs, h):
  match cs:
    case L.NoShards{}:
      {==}
    case L.MoreShards{s, rest}:
      and_elim(L.sound(s), L.cluster_sound(rest),
        Bool, L.cluster_sound(L.MoreShards{L.sync_node(s), L.sync_cluster(rest)}), True{},
        h1 => h2 => and_intro(L.sound(L.sync_node(s)), L.cluster_sound(L.sync_cluster(rest)),
          L.sync_sound_and_clean(s, h1), L.sync_cluster_sound(rest, h2)),
        h)

def L.sync_cluster_clean(cs, h):
  match cs:
    case L.NoShards{}:
      {==}
    case L.MoreShards{s, rest}:
      and_elim(L.sound(s), L.cluster_sound(rest),
        Bool, L.cluster_clean(L.MoreShards{L.sync_node(s), L.sync_cluster(rest)}), True{},
        h1 => h2 => and_intro(Bool.not(L.is_dirty(L.sync_node(s))), L.cluster_clean(L.sync_cluster(rest)),
          Equal.cong(Bool, Bool, b => Bool.not(b), L.is_dirty(L.sync_node(s)), False{}, L.sync_is_clean(s, h1)),
          L.sync_cluster_clean(rest, h2)),
        h)

def L.sync_cluster_keeps_recount(cs):
  match cs:
    case L.NoShards{}:
      {==}
    case L.MoreShards{s, rest}:
      e1 = L.sync_keeps_recount(s)
      e2 = L.sync_cluster_keeps_recount(rest)
      %Equal.sym(K.Tally, L.recount_node(L.sync_node(s)), L.recount_node(s), e1) :
        {K.plus(_, L.cluster_recount(L.sync_cluster(rest))) == K.plus(L.recount_node(s), L.cluster_recount(rest)) : K.Tally}
      Equal.cong(K.Tally, K.Tally, t => K.plus(L.recount_node(s), t), L.cluster_recount(L.sync_cluster(rest)), L.cluster_recount(rest), e2)

law not_true_is_false:
  for +b: Bool
  for h: {Bool.not(b) == True{} : Bool}
  {b == False{} : Bool}
def not_true_is_false(b, h):
  match b:
    case False{}:
      {==}
    case True{}:
      clash(Bool, True{}, False{}, h)

law cluster_sound_clean_step:
  for +s: L.NetState
  for +rest: L.Cluster
  for hs1: {L.sound(s) == True{} : Bool}
  for hc1: {Bool.not(L.is_dirty(s)) == True{} : Bool}
  for e2: {L.cluster_published(rest) == L.cluster_recount(rest) : K.Tally}
  {K.plus(L.published_node(s), L.cluster_published(rest)) == K.plus(L.recount_node(s), L.cluster_recount(rest)) : K.Tally}
def cluster_sound_clean_step(s, rest, hs1, hc1, e2):
  e1 = L.sound_clean_exact(s, hs1, not_true_is_false(L.is_dirty(s), hc1))
  %Equal.sym(K.Tally, L.published_node(s), L.recount_node(s), e1) :
    {K.plus(_, L.cluster_published(rest)) == K.plus(L.recount_node(s), L.cluster_recount(rest)) : K.Tally}
  Equal.cong(K.Tally, K.Tally, t => K.plus(L.recount_node(s), t), L.cluster_published(rest), L.cluster_recount(rest), e2)

def L.cluster_sound_clean_exact(cs, hs, hc):
  match cs:
    case L.NoShards{}:
      {==}
    case L.MoreShards{s, rest}:
      and_elim(L.sound(s), L.cluster_sound(rest),
        K.Tally, K.plus(L.published_node(s), L.cluster_published(rest)), K.plus(L.recount_node(s), L.cluster_recount(rest)),
        hs1 => hs2 =>
          and_elim(Bool.not(L.is_dirty(s)), L.cluster_clean(rest),
            K.Tally, K.plus(L.published_node(s), L.cluster_published(rest)), K.plus(L.recount_node(s), L.cluster_recount(rest)),
            hc1 => hc2 => cluster_sound_clean_step(s, rest, hs1, hc1, L.cluster_sound_clean_exact(rest, hs2, hc2)),
            hc),
        hs)

def L.cluster_history_converges_to_recount(n, h):
  +cs = L.run_cluster(h, L.init_cluster(n))
  hs1 = L.run_cluster_preserves_sound(h, L.init_cluster(n), L.init_cluster_sound(n))
  hs2 = L.run_cluster_preserves_sound(h, L.init_cluster(n), L.init_cluster_sound(n))
  Equal.trans(K.Tally,
    L.cluster_published(L.sync_cluster(cs)),
    L.cluster_recount(L.sync_cluster(cs)),
    L.cluster_recount(cs),
    L.cluster_sound_clean_exact(L.sync_cluster(cs), L.sync_cluster_sound(cs, hs1), L.sync_cluster_clean(cs, hs2)),
    L.sync_cluster_keeps_recount(cs))

def L.drain_shard_preserves_sound(cs, idx, ev, h):
  match cs idx:
    case L.NoShards{} _:
      {==}
    case L.MoreShards{s, rest} 0n:
      and_elim(L.sound(s), L.cluster_sound(rest),
        Bool, L.cluster_sound(L.MoreShards{L.drain_step(s, ev), rest}), True{},
        h1 => h2 => and_intro(L.sound(L.drain_step(s, ev)), L.cluster_sound(rest), drain_step_preserves_sound(s, ev, h1), h2),
        h)
    case L.MoreShards{s, rest} 1n+k:
      and_elim(L.sound(s), L.cluster_sound(rest),
        Bool, L.cluster_sound(L.MoreShards{s, L.drain_shard(rest, k, ev)}), True{},
        h1 => h2 => and_intro(L.sound(s), L.cluster_sound(L.drain_shard(rest, k, ev)), h1, L.drain_shard_preserves_sound(rest, k, ev, h2)),
        h)

def L.drain_shard_preserves_clean(cs, idx, ev, h):
  match cs idx:
    case L.NoShards{} _:
      {==}
    case L.MoreShards{s, rest} 0n:
      and_elim(Bool.not(L.is_dirty(s)), L.cluster_clean(rest),
        Bool, L.cluster_clean(L.MoreShards{L.drain_step(s, ev), rest}), True{},
        h1 => h2 => and_intro(Bool.not(L.is_dirty(L.drain_step(s, ev))), L.cluster_clean(rest),
          Equal.trans(Bool, Bool.not(L.is_dirty(L.drain_step(s, ev))), Bool.not(L.is_dirty(s)), True{},
            Equal.cong(Bool, Bool, b => Bool.not(b), L.is_dirty(L.drain_step(s, ev)), L.is_dirty(s), drain_step_keeps_dirty(s, ev)), h1),
          h2),
        h)
    case L.MoreShards{s, rest} 1n+k:
      and_elim(Bool.not(L.is_dirty(s)), L.cluster_clean(rest),
        Bool, L.cluster_clean(L.MoreShards{s, L.drain_shard(rest, k, ev)}), True{},
        h1 => h2 => and_intro(Bool.not(L.is_dirty(s)), L.cluster_clean(L.drain_shard(rest, k, ev)), h1, L.drain_shard_preserves_clean(rest, k, ev, h2)),
        h)

def L.drain_shard_keeps_recount(cs, idx, ev):
  match cs idx:
    case L.NoShards{} _:
      {==}
    case L.MoreShards{s, rest} 0n:
      Equal.cong(K.Tally, K.Tally, t => K.plus(t, L.cluster_recount(rest)), L.recount_node(L.drain_step(s, ev)), L.recount_node(s), drain_step_keeps_recount(s, ev))
    case L.MoreShards{s, rest} 1n+k:
      Equal.cong(K.Tally, K.Tally, t => K.plus(L.recount_node(s), t), L.cluster_recount(L.drain_shard(rest, k, ev)), L.cluster_recount(rest), L.drain_shard_keeps_recount(rest, k, ev))

def L.run_cluster_drain_preserves_sound(ds, cs, h):
  match ds:
    case L.NoClusterDrain{}:
      h
    case L.ClusterDrainStep{idx, ev, rest}:
      L.run_cluster_drain_preserves_sound(rest, L.drain_shard(cs, idx, ev), L.drain_shard_preserves_sound(cs, idx, ev, h))

def L.run_cluster_drain_preserves_clean(ds, cs, h):
  match ds:
    case L.NoClusterDrain{}:
      h
    case L.ClusterDrainStep{idx, ev, rest}:
      L.run_cluster_drain_preserves_clean(rest, L.drain_shard(cs, idx, ev), L.drain_shard_preserves_clean(cs, idx, ev, h))

def L.run_cluster_drain_keeps_recount(ds, cs):
  match ds:
    case L.NoClusterDrain{}:
      {==}
    case L.ClusterDrainStep{idx, ev, rest}:
      Equal.trans(K.Tally,
        L.cluster_recount(L.run_cluster_drain(rest, L.drain_shard(cs, idx, ev))),
        L.cluster_recount(L.drain_shard(cs, idx, ev)),
        L.cluster_recount(cs),
        L.run_cluster_drain_keeps_recount(rest, L.drain_shard(cs, idx, ev)),
        L.drain_shard_keeps_recount(cs, idx, ev))

def L.cluster_post_sync_drain_preserves_recount(n, h, ds):
  +cs = L.run_cluster(h, L.init_cluster(n))
  +synced = L.sync_cluster(cs)
  +drained = L.run_cluster_drain(ds, synced)
  hs_sync = L.sync_cluster_sound(cs, L.run_cluster_preserves_sound(h, L.init_cluster(n), L.init_cluster_sound(n)))
  hc_sync = L.sync_cluster_clean(cs, L.run_cluster_preserves_sound(h, L.init_cluster(n), L.init_cluster_sound(n)))
  e1 = L.cluster_sound_clean_exact(drained, L.run_cluster_drain_preserves_sound(ds, synced, hs_sync), L.run_cluster_drain_preserves_clean(ds, synced, hc_sync))
  e2 = L.run_cluster_drain_keeps_recount(ds, synced)
  e3 = L.sync_cluster_keeps_recount(cs)
  Equal.trans(K.Tally, L.cluster_published(drained), L.cluster_recount(drained), L.cluster_recount(cs),
    e1, Equal.trans(K.Tally, L.cluster_recount(drained), L.cluster_recount(synced), L.cluster_recount(cs), e2, e3))

# ============================================================================
# Non-sharded local delta-store invariant over arbitrary vote histories
# ============================================================================

law step_local_some_case:
  for +store: L.Store
  for +pub: K.Tally
  for +pid: Nat
  for +old: K.Ballot
  for +now: K.Ballot
  for +same_b: Bool
  for hpub: {pub == L.recount_store(store) : K.Tally}
  for hprev: {L.lookup(store, pid) == L.HasBallot{old} : L.OptBallot}
  {L.local_published(L.step_local_opt(Bool.not(same_b), store, pub, pid, now, L.HasBallot{old})) == L.recount_store(L.local_store(L.step_local_opt(Bool.not(same_b), store, pub, pid, now, L.HasBallot{old}))) : K.Tally}
def step_local_some_case(store, pub, pid, old, now, same_b, hpub, hprev):
  match same_b:
    case True{}:
      hpub
    case False{}:
      e1 = Equal.cong(K.Tally, K.Tally, t => K.plus(t, K.one(now)), pub, L.recount_store(store), hpub)
      e2 = tally_plus_comm(L.recount_store(store), K.one(now))
      e3 = Equal.sym(K.Tally, K.plus(K.one(old), L.recount_store(L.upsert(store, pid, now))), K.plus(K.one(now), L.recount_store(store)),
        L.upsert_revote_matches_recount(store, pid, old, now, hprev))
      ep = Equal.trans(K.Tally, K.plus(pub, K.one(now)), K.plus(L.recount_store(store), K.one(now)), K.plus(K.one(old), L.recount_store(L.upsert(store, pid, now))),
        e1, Equal.trans(K.Tally, K.plus(L.recount_store(store), K.one(now)), K.plus(K.one(now), L.recount_store(store)), K.plus(K.one(old), L.recount_store(L.upsert(store, pid, now))), e2, e3))
      Equal.trans(K.Tally,
        K.minus(K.plus(pub, K.one(now)), K.one(old)),
        K.minus(K.plus(K.one(old), L.recount_store(L.upsert(store, pid, now))), K.one(old)),
        L.recount_store(L.upsert(store, pid, now)),
        Equal.cong(K.Tally, K.Tally, t => K.minus(t, K.one(old)), K.plus(pub, K.one(now)), K.plus(K.one(old), L.recount_store(L.upsert(store, pid, now))), ep),
        tally_minus_plus_cancel(K.one(old), L.recount_store(L.upsert(store, pid, now))))

law step_local_case:
  for +store: L.Store
  for +pub: K.Tally
  for +pid: Nat
  for +now: K.Ballot
  for +prev: L.OptBallot
  for hpub: {pub == L.recount_store(store) : K.Tally}
  for hprev: {L.lookup(store, pid) == prev : L.OptBallot}
  {L.local_published(L.step_local_opt(K.changes(L.to_maybe(prev), now), store, pub, pid, now, prev)) == L.recount_store(L.local_store(L.step_local_opt(K.changes(L.to_maybe(prev), now), store, pub, pid, now, prev))) : K.Tally}
def step_local_case(store, pub, pid, now, prev, hpub, hprev):
  match prev:
    case L.NoBallot{}:
      e0 = tally_minus_zero(K.plus(pub, K.one(now)))
      e1 = Equal.cong(K.Tally, K.Tally, t => K.plus(t, K.one(now)), pub, L.recount_store(store), hpub)
      e2 = tally_plus_comm(L.recount_store(store), K.one(now))
      e3 = Equal.sym(K.Tally, L.recount_store(L.upsert(store, pid, now)), K.plus(K.one(now), L.recount_store(store)), L.upsert_new_matches_recount(store, pid, now, hprev))
      Equal.trans(K.Tally, K.minus(K.plus(pub, K.one(now)), K.zero()), K.plus(pub, K.one(now)), L.recount_store(L.upsert(store, pid, now)),
        e0, Equal.trans(K.Tally, K.plus(pub, K.one(now)), K.plus(L.recount_store(store), K.one(now)), L.recount_store(L.upsert(store, pid, now)),
          e1, Equal.trans(K.Tally, K.plus(L.recount_store(store), K.one(now)), K.plus(K.one(now), L.recount_store(store)), L.recount_store(L.upsert(store, pid, now)), e2, e3)))
    case L.HasBallot{old}:
      step_local_some_case(store, pub, pid, old, now, K.same(old, now), hpub, hprev)

def L.step_local_preserves(st, pid, now, h):
  match st:
    case L.Local{store, pub}:
      step_local_case(store, pub, pid, now, L.lookup(store, pid), h, {==})

def L.run_local_preserves(ops, st, h):
  match ops st:
    case L.NoLocalVotes{} L.Local{store, pub}:
      h
    case L.LocalStep{pid, now, rest} L.Local{store, pub}:
      h1 = step_local_case(store, pub, pid, now, L.lookup(store, pid), h, {==})
      L.run_local_preserves(rest, L.step_local(L.Local{store, pub}, pid, now), h1)

def L.local_delta_history_matches_recount(ops):
  L.run_local_preserves(ops, L.init_local(), {==})
