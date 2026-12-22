import Base
import ./LAWS.bend as L
import ./kernel.bend as K

law add_zero:
  for a: Nat
  {Nat.add(a, 0n) == a : Nat}
def add_zero(a):
  match a:
    case 0n:
      {==}
    case 1n+p:
      %add_zero(p) : {1n+Nat.add(p, 0n) == 1n+_ : Nat}
      {==}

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

law below_sum:
  for +m: Nat
  for +r: Nat
  {Nat.is_lt(r, 1n+Nat.add(m, r)) == True{} : Bool}
def below_sum(m, r):
  match r:
    case 0n:
      {==}
    case 1n+q:
      %Equal.sym(Nat, Nat.add(m, 1n+q), 1n+Nat.add(m, q), add_succ(m, q)) : {Nat.is_lt(q, _) == True{} : Bool}
      below_sum(m, q)

# The remainder that long division carries never passes what is left to count.
law remainder_is_small:
  for +n: Nat
  for +m: Nat
  for +d: Nat
  for +r: Nat
  {Nat.is_lt(Nat.mod.go(Nat.divmod.go(n, m, d, r)), 1n+Nat.add(m, r)) == True{} : Bool}
def remainder_is_small(n, m, d, r):
  match n:
    case 0n:
      below_sum(m, r)
    case 1n+np:
      match m:
        case 0n:
          %add_zero(r) : {Nat.is_lt(Nat.mod.go(Nat.divmod.go(np, r, 1n+d, 0n)), 1n+_) == True{} : Bool}
          remainder_is_small(np, r, 1n+d, 0n)
        case 1n+mp:
          %add_succ(mp, r) : {Nat.is_lt(Nat.mod.go(Nat.divmod.go(np, mp, d, 1n+r)), 1n+_) == True{} : Bool}
          remainder_is_small(np, mp, d, 1n+r)

law place_is_in_range:
  for +h: Nat
  for +count: Nat
  {Nat.is_lt(K.place(h, count), K.width(count)) == True{} : Bool}
def place_is_in_range(h, count):
  match count:
    case 0n:
      remainder_is_small(h, 0n, 0n, 0n)
    case 1n+p:
      %add_zero(p) : {Nat.is_lt(Nat.mod.go(Nat.divmod.go(h, p, 0n, 0n)), 1n+_) == True{} : Bool}
      remainder_is_small(h, p, 0n, 0n)

def L.every_participant_has_a_shard(units, count):
  place_is_in_range(U32.to_nat(K.hash(units)), count)

def L.an_empty_text_has_the_offset_basis():
  {==}

def L.a_unit_is_mixed_in_before_the_product(u, rest, h):
  {==}

def L.a_hash_can_be_read_in_parts(a, b, h):
  match a:
    case Nil{}:
      {==}
    case Con{u, rest}:
      L.a_hash_can_be_read_in_parts(rest, b, U32.mul(U32.xor(h, u), 16777619))

def L.the_state_is_a_counter(s):
  {==}
