import Base
import ./LAWS.bend as L
import ./kernel.bend as K

law add_succ:
  for a: Nat
  for b: Nat
  {Nat.add(a, 1n+b) == 1n+Nat.add(a, b) : Nat}
def add_succ(a, b):
  match a:
    case 0n:
      {==}
    case 1n+p:
      %add_succ(p, b) : {1n+Nat.add(p, 1n+b) == 1n+_ : Nat}
      {==}

def L.a_first_answer_counts_once(now, t):
  match now t:
    case K.Agree{} K.Count{a, d, p}:
      {==}
    case K.Disagree{} K.Count{a, d, p}:
      add_succ(a, Nat.add(d, p))
    case K.Pass{} K.Count{+a, +d, +p}:
      %Equal.sym(Nat, Nat.add(d, 1n+p), 1n+Nat.add(d, p), add_succ(d, p)) : {Nat.add(a, _) == 1n+Nat.add(a, Nat.add(d, p)) : Nat}
      add_succ(a, Nat.add(d, p))

def L.a_first_answer_is_written(now):
  {==}

def L.the_same_answer_changes_nothing(b):
  match b:
    case K.Agree{}:
      {==}
    case K.Disagree{}:
      {==}
    case K.Pass{}:
      {==}

law swap:
  for x: K.Ballot
  for y: K.Ballot
  for t: K.Tally
  {K.plus(K.one(x), K.plus(K.one(y), t)) == K.plus(K.one(y), K.plus(K.one(x), t)) : K.Tally}
def swap(x, y, t):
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

def L.counters_match_a_recount(before, now, rest):
  swap(now, before, K.recount(rest))

def L.order_does_not_matter(x, y, rest):
  swap(x, y, K.recount(rest))
