import Base

# Unlike Chinese, each of these languages has just one supported regional form.
type Language is Data:
  En{}
  Ja{}
  Ko{}
  Vi{}
  Th{}
  Id{}
  Ms{}
  Tl{}
  Hi{}
  Bn{}
  Ta{}
  Es{}
  Pt{}
  Fr{}
  De{}
  It{}
  Nl{}
  Pl{}
  Uk{}
  Ru{}
  Sr{}
  Tr{}
  Sv{}
  Sw{}
  Am{}
  Ar{}
  Fa{}
  He{}
  Ur{}

type Locale is Data:
  Unknown{}
  Taiwan{}
  Mainland{}
  Local{lang: Language}

def base(lang: Language) -> String:
  match lang:
    case En{}: "en"
    case Ja{}: "ja"
    case Ko{}: "ko"
    case Vi{}: "vi"
    case Th{}: "th"
    case Id{}: "id"
    case Ms{}: "ms"
    case Tl{}: "tl"
    case Hi{}: "hi"
    case Bn{}: "bn"
    case Ta{}: "ta"
    case Es{}: "es"
    case Pt{}: "pt"
    case Fr{}: "fr"
    case De{}: "de"
    case It{}: "it"
    case Nl{}: "nl"
    case Pl{}: "pl"
    case Uk{}: "uk"
    case Ru{}: "ru"
    case Sr{}: "sr"
    case Tr{}: "tr"
    case Sv{}: "sv"
    case Sw{}: "sw"
    case Am{}: "am"
    case Ar{}: "ar"
    case Fa{}: "fa"
    case He{}: "he"
    case Ur{}: "ur"

def code(loc: Locale) -> String:
  match loc:
    case Unknown{}: ""
    case Taiwan{}: "zh-TW"
    case Mainland{}: "zh-CN"
    case Local{Pt{}}: "pt-BR"
    case Local{lang}: base(lang)

# Order also determines the order of the public translation targets.
def left() -> List<Locale>:
  [Local{En{}}, Taiwan{}, Mainland{}, Local{Ja{}}, Local{Ko{}}, Local{Vi{}},
   Local{Th{}}, Local{Id{}}, Local{Ms{}}, Local{Tl{}}, Local{Hi{}}, Local{Bn{}},
   Local{Ta{}}, Local{Es{}}, Local{Pt{}}, Local{Fr{}}, Local{De{}}, Local{It{}},
   Local{Nl{}}, Local{Pl{}}, Local{Uk{}}, Local{Ru{}}, Local{Sr{}}, Local{Tr{}},
   Local{Sv{}}, Local{Sw{}}, Local{Am{}}]

def right() -> List<Locale>:
  [Local{Ar{}}, Local{Fa{}}, Local{He{}}, Local{Ur{}}]

def regional(+tag: String, +stem: String) -> Bool:
  String.eq(tag, stem) || String.starts_with(tag, stem ++ "-")

def key(loc: Locale) -> String:
  String.to_lower(code(loc))

# The two script aliases are prefixes. Region aliases are whole tags.
def accepts(loc: Locale, +tag: String) -> Bool:
  match loc:
    case Unknown{}: False{}
    case Taiwan{}:
      String.eq(tag, "zh") || String.eq(tag, key(Taiwan{})) || String.eq(tag, "zh-hk")
        || String.eq(tag, "zh-mo") || String.starts_with(tag, "zh-hant")
    case Mainland{}:
      String.eq(tag, key(Mainland{})) || String.eq(tag, "zh-sg") || String.starts_with(tag, "zh-hans")
    case Local{Tl{}}:
      regional(tag, base(Tl{})) || regional(tag, "fil")
    case Local{lang}:
      regional(tag, base(lang))

def lookup(options: List<Locale>, +tag: String) -> Locale:
  match options:
    case Nil{}: Unknown{}
    case Con{+loc, rest}:
      Bool.pick(Locale, accepts(loc, tag), loc, lookup(rest, tag))

def choose(tag: String) -> Locale:
  lookup(List.append(&1, Locale, left(), right()), tag)

def known(loc: Locale) -> Bool:
  match loc:
    case Unknown{}: False{}
    case _: True{}

def rtl(loc: Locale) -> Bool:
  known(lookup(right(), code(loc)))

# The host supplies gate's deadline and capacity comparisons. A hit can
# change eviction order but never extends the lifetime of an entry.
type Cache is Data:
  Hot{}
  Approved{}
  Directory{}
  Negative{}
  Revisions{}

type Policy is Data:
  Limits{ttl: Nat, cap: Nat, touch_read: Bool, touch_write: Bool}

def policy(cache: Cache) -> Policy:
  match cache:
    case Hot{}: Limits{1500n, 500n, False{}, False{}}
    case Approved{}: Limits{2000n, 500n, False{}, False{}}
    case Directory{}: Limits{15000n, 200n, True{}, True{}}
    case Negative{}: Limits{30000n, 1000n, False{}, True{}}
    case Revisions{}: Limits{0n, 500n, False{}, True{}}

type Action is Data:
  Forget{}
  Keep{}
  Touch{}
  Evict{}

def read_hit(fresh: Bool, rule: Policy) -> Action:
  match fresh rule:
    case False{} _: Forget{}
    case True{} Limits{_, _, touch, _}: Bool.pick(Action, touch, Touch{}, Keep{})

def write_slot(full: Bool, rule: Policy) -> Action:
  match full rule:
    case True{} _: Evict{}
    case False{} Limits{_, _, _, touch}: Bool.pick(Action, touch, Touch{}, Keep{})

# Revisions are opaque decimal strings, not machine integers.
def digits(s: String, ok: Bool) -> Bool:
  match s ok:
    case _ False{}: False{}
    case SNil{} True{}: True{}
    case SCon{h, t} True{}: digits(t, Char.is_digit(h))

def valid_rev(s: String) -> Bool:
  match s:
    case SNil{}: False{}
    case SCon{h, t}: digits(t, Char.is_digit(h))

def older(history: +List<String>, +rev: String) -> +List<String>:
  match history:
    case Nil{}: Nil{}
    case Con{+h, t}:
      List.filter.put(String, h, older(t, rev), Bool.not(String.eq(h, rev)))

def remember(+rev: String, history: +List<String>) -> +List<String>:
  rev <> List.take(&2, String, older(history, rev), 3n)

def between(+x: U32, lo: U32, hi: U32) -> Bool:
  U32.is_ge(x, lo) && U32.is_le(x, hi)

# The clamp accepts raw UTF-16, even a lone high surrogate at the natural end.
def cut(+size: Nat, +limit: Nat, last: U32) -> Nat:
  Bool.pick(Nat, Nat.is_gt(size, limit) && between(last, 55296, 56319),
    Nat.sub(limit, 1n), Nat.min(size, limit))

# C0/C1, Arabic letter mark, Mongolian vowel separator, zero-width and
# directional controls, BOM, tags and supplementary variation selectors.
def hidden(+x: U32) -> Bool:
  U32.is_lt(x, 32) || between(x, 127, 159) || U32.is_eq(x, 1564)
    || U32.is_eq(x, 6158) || between(x, 8203, 8207) || between(x, 8234, 8238)
    || between(x, 8288, 8303) || U32.is_eq(x, 65279)
    || between(x, 917504, 917631) || between(x, 917760, 917999)

# The remaining ECMAScript whitespace after hidden characters are removed.
def space(+x: U32) -> Bool:
  U32.is_eq(x, 32) || U32.is_eq(x, 160) || U32.is_eq(x, 5760)
    || between(x, 8192, 8202) || between(x, 8232, 8233) || U32.is_eq(x, 8239)
    || U32.is_eq(x, 8287) || U32.is_eq(x, 12288)

# Zero means skip. Only adjacent CR and LF form a single description break.
def visible(+x: U32, +lines: Bool, cr: Bool) -> U32:
  newline = U32.is_eq(x, 13) || U32.is_eq(x, 10)
  Bool.pick(U32, newline,
    Bool.pick(U32, lines, Bool.pick(U32, cr && U32.is_eq(x, 10), 0, 10), 32),
    Bool.pick(U32, Bool.not(lines) && U32.is_eq(x, 9), 32,
      Bool.pick(U32, hidden(x), 0, Bool.pick(U32, space(x), 32, x))))

type Line is Data:
  Written{out: String, gap: Bool, cr: Bool}

def emit(out: String, +gap: Bool, cr: Bool, +x: U32) -> Line:
  +blank = U32.is_eq(x, 32)
  +skip = U32.is_eq(x, 0) || (blank && gap)
  piece = Bool.pick(String, skip, "", SCon{Chr{x}, SNil{}})
  Written{out ++ piece, blank || (skip && gap), cr}

def clean(s: String, +lines: Bool, state: Line) -> String:
  match s state:
    case SNil{} Written{out, _, _}: out
    case SCon{Chr{+x}, tail} Written{out, gap, cr}:
      clean(tail, lines, emit(out, gap, U32.is_eq(x, 13), visible(x, lines, cr)))

def sanitize(text: String, lines: Bool) -> String:
  clean(text, lines, Written{"", False{}, False{}})
