import Base
import ./LAWS.bend as L
import ./kernel.bend as K

def L.canonical_tags_are_fixed(loc):
  match loc:
    case K.Unknown{}: {==}
    case K.Taiwan{}: {==}
    case K.Mainland{}: {==}
    case K.Local{lang}:
      match lang:
        case K.En{}: {==}
        case K.Ja{}: {==}
        case K.Ko{}: {==}
        case K.Vi{}: {==}
        case K.Th{}: {==}
        case K.Id{}: {==}
        case K.Ms{}: {==}
        case K.Tl{}: {==}
        case K.Hi{}: {==}
        case K.Bn{}: {==}
        case K.Ta{}: {==}
        case K.Es{}: {==}
        case K.Pt{}: {==}
        case K.Fr{}: {==}
        case K.De{}: {==}
        case K.It{}: {==}
        case K.Nl{}: {==}
        case K.Pl{}: {==}
        case K.Uk{}: {==}
        case K.Ru{}: {==}
        case K.Sr{}: {==}
        case K.Tr{}: {==}
        case K.Sv{}: {==}
        case K.Sw{}: {==}
        case K.Am{}: {==}
        case K.Ar{}: {==}
        case K.Fa{}: {==}
        case K.He{}: {==}
        case K.Ur{}: {==}

def L.only_public_codes(loc):
  match loc:
    case K.Unknown{}: {==}
    case K.Taiwan{}: {==}
    case K.Mainland{}: {==}
    case K.Local{lang}:
      match lang:
        case K.En{}: {==}
        case K.Ja{}: {==}
        case K.Ko{}: {==}
        case K.Vi{}: {==}
        case K.Th{}: {==}
        case K.Id{}: {==}
        case K.Ms{}: {==}
        case K.Tl{}: {==}
        case K.Hi{}: {==}
        case K.Bn{}: {==}
        case K.Ta{}: {==}
        case K.Es{}: {==}
        case K.Pt{}: {==}
        case K.Fr{}: {==}
        case K.De{}: {==}
        case K.It{}: {==}
        case K.Nl{}: {==}
        case K.Pl{}: {==}
        case K.Uk{}: {==}
        case K.Ru{}: {==}
        case K.Sr{}: {==}
        case K.Tr{}: {==}
        case K.Sv{}: {==}
        case K.Sw{}: {==}
        case K.Am{}: {==}
        case K.Ar{}: {==}
        case K.Fa{}: {==}
        case K.He{}: {==}
        case K.Ur{}: {==}

def L.choosing_twice_changes_nothing(tag):
  L.canonical_tags_are_fixed(K.choose(tag))

def L.region_preserves_language(lang, suffix):
  match lang:
    case K.En{}: {==}
    case K.Ja{}: {==}
    case K.Ko{}: {==}
    case K.Vi{}: {==}
    case K.Th{}: {==}
    case K.Id{}: {==}
    case K.Ms{}: {==}
    case K.Tl{}: {==}
    case K.Hi{}: {==}
    case K.Bn{}: {==}
    case K.Ta{}: {==}
    case K.Es{}: {==}
    case K.Pt{}: {==}
    case K.Fr{}: {==}
    case K.De{}: {==}
    case K.It{}: {==}
    case K.Nl{}: {==}
    case K.Pl{}: {==}
    case K.Uk{}: {==}
    case K.Ru{}: {==}
    case K.Sr{}: {==}
    case K.Tr{}: {==}
    case K.Sv{}: {==}
    case K.Sw{}: {==}
    case K.Am{}: {==}
    case K.Ar{}: {==}
    case K.Fa{}: {==}
    case K.He{}: {==}
    case K.Ur{}: {==}

def L.exactly_four_read_right_to_left(loc):
  match loc:
    case K.Unknown{}: {==}
    case K.Taiwan{}: {==}
    case K.Mainland{}: {==}
    case K.Local{lang}:
      match lang:
        case K.En{}: {==}
        case K.Ja{}: {==}
        case K.Ko{}: {==}
        case K.Vi{}: {==}
        case K.Th{}: {==}
        case K.Id{}: {==}
        case K.Ms{}: {==}
        case K.Tl{}: {==}
        case K.Hi{}: {==}
        case K.Bn{}: {==}
        case K.Ta{}: {==}
        case K.Es{}: {==}
        case K.Pt{}: {==}
        case K.Fr{}: {==}
        case K.De{}: {==}
        case K.It{}: {==}
        case K.Nl{}: {==}
        case K.Pl{}: {==}
        case K.Uk{}: {==}
        case K.Ru{}: {==}
        case K.Sr{}: {==}
        case K.Tr{}: {==}
        case K.Sv{}: {==}
        case K.Sw{}: {==}
        case K.Am{}: {==}
        case K.Ar{}: {==}
        case K.Fa{}: {==}
        case K.He{}: {==}
        case K.Ur{}: {==}

def L.traditional_regions():
  {==}

def L.simplified_regions():
  {==}

def L.script_wins(tail):
  {==}

def L.base_aliases(tail):
  {==}

def L.no_guessed_language():
  {==}

law candidate:
  for +hit: Bool
  for +loc: K.Locale
  for +tag: String
  for -rest: K.Locale
  for reason: {K.accepts(loc, tag) == hit : Bool}
  for ih: {Bool.pick(K.Locale, K.accepts(rest, tag), rest, K.Unknown{}) == rest : K.Locale}
  {Bool.pick(K.Locale, K.accepts(Bool.pick(K.Locale, hit, loc, rest), tag),
    Bool.pick(K.Locale, hit, loc, rest), K.Unknown{}) == Bool.pick(K.Locale, hit, loc, rest) : K.Locale}
def candidate(hit, loc, tag, rest, reason, ih):
  match hit:
    case False{}: ih
    case True{}:
      %Equal.sym(Bool, K.accepts(loc, tag), True{}, reason) : {Bool.pick(K.Locale, _, loc, K.Unknown{}) == loc : K.Locale}
      {==}

def L.lookup_requires_a_match(options, tag):
  match options:
    case Nil{}: {==}
    case Con{+loc, rest}:
      candidate(K.accepts(loc, tag), loc, tag, K.lookup(rest, tag), {==}, L.lookup_requires_a_match(rest, tag))

def L.retention_budgets():
  {==}

def L.expired_is_forgotten(cache):
  {==}

def L.only_directory_hits_move():
  {==}

def L.full_inserts_evict(cache):
  {==}

def L.replacements_preserve_neighbours():
  {==}

def L.decimal_revisions_only():
  {==}

def L.repeats_do_not_consume_slots():
  {==}

def L.taking_twice_is_taking_once(xs, n):
  match xs n:
    case Nil{} _: {==}
    case Con{_, _} 0n: {==}
    case Con{h, t} 1n+p:
      %L.taking_twice_is_taking_once(t, p) : {h <> List.take(&2, String, List.take(&2, String, t, p), p) == h <> _ : +List<String>}
      {==}

def L.at_most_four_revisions(rev, history):
  %L.taking_twice_is_taking_once(K.older(history, rev), 3n) : {List.take(&2, String, K.remember(rev, history), 4n) == rev <> _ : +List<String>}
  {==}

law gt_self:
  for +n: Nat
  {Nat.is_gt(n, n) == False{} : Bool}
def gt_self(n):
  match n:
    case 0n: {==}
    case 1n+p: gt_self(p)

law min_self:
  for +n: Nat
  {Nat.min(n, n) == n : Nat}
def min_self(n):
  match n:
    case 0n: {==}
    case 1n+p:
      %min_self(p) : {1n+Nat.min(p, p) == 1n+_ : Nat}
      {==}

def L.no_loss_at_exact_fit(n, last):
  %Equal.sym(Bool, Nat.is_gt(n, n), False{}, gt_self(n)) : {Bool.pick(Nat, _ && K.between(last, 55296, 56319), Nat.sub(n, 1n), Nat.min(n, n)) == n : Nat}
  min_self(n)

def L.cut_between_halves():
  {==}

def L.invisible_controls_disappear(lines, tail):
  match lines:
    case True{}: {==}
    case False{}: {==}

def L.statement_gaps_collapse(tail):
  {==}

def L.description_breaks_survive(tail):
  {==}

def L.visible_text_survives(lines):
  match lines:
    case True{}: {==}
    case False{}: {==}
