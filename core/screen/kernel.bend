import Base

# The host reads finite unit probabilities. Scores are rounded to thousandths;
# span probabilities are floored instead, so the original cutoffs stay exact.
type Scores is Data:
  Missing{}
  Full{civil: Nat, private: Nat, topic: Nat, clear: Nat, duplicate: Nat}

def collect(a: Maybe<Nat>, b: Maybe<Nat>, c: Maybe<Nat>, d: Maybe<Nat>, e: Maybe<Nat>) -> Scores:
  match a b c d e:
    case Some{s} Some{p} Some{t} Some{q} Some{r}:
      Full{s, p, t, q, r}
    case _ _ _ _ _:
      Missing{}

def complete(scores: Scores) -> Bool:
  match scores:
    case Missing{}:
      False{}
    case Full{s, p, t, q, r}:
      True{}

def language(confidence: Maybe<Nat>) -> Bool:
  match confidence:
    case None{}:
      False{}
    case Some{n}:
      Nat.is_le(550n, n)

type Span is Data:
  Broken{}
  Clean{}
  Flag{}

def span(text: Maybe<Bool>, confidence: Maybe<Nat>, absent: Maybe<Nat>) -> Span:
  match text confidence absent:
    case Some{present} Some{c} Some{p}:
      Bool.pick(Span, present && Nat.is_le(600n, c) && Nat.is_lt(p, 150n), Flag{}, Clean{})
    case _ _ _:
      Broken{}

type Evidence is Data:
  Spans{usable: Bool, flagged: Bool}

def evidence(a: Span, b: Span) -> Evidence:
  match a b:
    case Broken{} Flag{}:
      Spans{False{}, True{}}
    case Flag{} Broken{}:
      Spans{False{}, True{}}
    case Broken{} _:
      Spans{False{}, False{}}
    case _ Broken{}:
      Spans{False{}, False{}}
    case Clean{} Clean{}:
      Spans{True{}, False{}}
    case _ _:
      Spans{True{}, True{}}

type Reason is Data:
  Civility{}
  Contact{}
  Duplicate{}
  OffTopic{}
  Unclear{}
  Unavailable{}
  Borderline{}
  Budget{}

type Code is Data:
  Passed{}
  Stopped{reason: Reason}

type Action is Data:
  Approve{}
  Reject{}
  Pending{}

def rejects(r: Reason) -> Bool:
  match r:
    case Unavailable{}:
      False{}
    case Borderline{}:
      False{}
    case Budget{}:
      False{}
    case _:
      True{}

def approves(auto: Bool, code: Code) -> Bool:
  match code:
    case Passed{}:
      auto
    case Stopped{r}:
      False{}

def rejected(code: Code) -> Bool:
  match code:
    case Passed{}:
      False{}
    case Stopped{r}:
      rejects(r)

def decision(auto: Bool, +code: Code) -> Action:
  Bool.pick(Action, approves(auto, code), Approve{}, Bool.pick(Action, rejected(code), Reject{}, Pending{}))

def metered(exhausted: Bool, +code: Code) -> Code:
  match exhausted code:
    case False{} _:
      code
    case True{} Passed{}:
      Stopped{Budget{}}
    case True{} Stopped{+r}:
      Bool.pick(Code, rejects(r), Stopped{r}, Stopped{Budget{}})

def first(civil: Bool, private: Bool, repeated: Bool, topic: Bool, clear: Bool, usable: Bool) -> Reason:
  review = Bool.pick(Reason, usable, Borderline{}, Unavailable{})
  claim = Bool.pick(Reason, clear, review, Unclear{})
  content = Bool.pick(Reason, topic, claim, OffTopic{})
  original = Bool.pick(Reason, repeated, Duplicate{}, content)
  privacy = Bool.pick(Reason, private, original, Contact{})
  Bool.pick(Reason, civil, privacy, Civility{})

def grade(pass: Bool, fallback: Reason) -> Code:
  match pass:
    case True{}:
      Passed{}
    case False{}:
      Stopped{fallback}

def screen(scores: Scores, spans: Evidence) -> Code:
  match scores spans:
    case Missing{} Spans{u, f}:
      Stopped{Bool.pick(Reason, f, Contact{}, Unavailable{})}
    case Full{s, p, +t, +q, +r} Spans{+u, +f}:
      +civil = Nat.is_le(700n, s)
      +private = Nat.is_le(700n, p)
      quality = Nat.is_le(650n, t) && (Nat.is_le(650n, q) && Nat.is_lt(r, 650n))
      pass = Bool.not(f) && (u && (civil && (private && quality)))
      grade(pass, first(civil, Bool.not(f) && private, Nat.is_le(750n, r), Nat.is_le(450n, t), Nat.is_le(450n, q), u))

# Provider plans contain labels only. The host stops at the first usable
# answer, or immediately if a reservation fails.
type Tier is Data:
  Gemini{}
  Clef{}
  OpenAI{}
  ClefFlash{}
  Clairic{}
  ClairicFlash{}
  Inkling{}
  Gemma{}
  Primary{}
  Backup{}

def decisions() -> List<Tier>:
  [Gemini{}, Clef{}, OpenAI{}, ClefFlash{}]

def extractors() -> List<Tier>:
  [Clairic{}, ClairicFlash{}]

def workers(gemma: Bool) -> List<Tier>:
  match gemma:
    case True{}:
      [Gemma{}, Inkling{}]
    case False{}:
      [Inkling{}, Gemma{}]

def gateways(primary: Bool, backup: Bool, same: Bool, muse: Bool, amharic_synthesis: Bool) -> List<Tier>:
  +use = primary && Bool.not(muse && amharic_synthesis)
  tail = Bool.pick(List<Tier>, backup && Bool.not(use && same), [Backup{}], [])
  List.append(&1, Tier, Bool.pick(List<Tier>, use, [Primary{}], []), tail)

type Size is Data:
  SizeOf{chars: Nat, bytes: Nat}

type Length is Data:
  Fits{}
  MaxChars{}
  MaxBytes{}
  MinBytes{}

def length(source: Size, output: Size) -> Length:
  match source output:
    case SizeOf{+c, +b} SizeOf{x, +y}:
      chars = Nat.max(160n, Nat.add(96n, Nat.max(Nat.mul(6n, c), Nat.mul(4n, b))))
      bytes = Nat.max(240n, Nat.add(192n, Nat.mul(10n, b)))
      floor = Nat.max(4n, Nat.div(Nat.mul(3n, b), 20n))
      small = Bool.pick(Length, Nat.is_le(24n, b) && Nat.is_lt(y, floor), MinBytes{}, Fits{})
      large = Bool.pick(Length, Nat.is_lt(0n, b) && Nat.is_lt(bytes, y), MaxBytes{}, small)
      Bool.pick(Length, Nat.is_lt(0n, c) && Nat.is_lt(chars, x), MaxChars{}, large)

def locale_batch(count: Nat) -> Nat:
  Nat.div(2n+count, 3n)

def chunk_limit() -> Nat:
  4500n

def section_limit() -> Nat:
  4000n

def chunk(bytes: Nat, portraits: Nat, tensions: Nat) -> Bool:
  Nat.is_lt(chunk_limit(), bytes) && (Nat.is_lt(0n, portraits) || Nat.is_lt(0n, tensions))

def split_core(bytes: Nat, summary: Bool, points: Nat) -> Bool:
  Nat.is_lt(section_limit(), bytes) && (summary || Nat.is_lt(0n, points))

def split_at(bytes: Nat, +count: Nat) -> Nat:
  Bool.pick(Nat, Nat.is_lt(section_limit(), bytes) && Nat.is_le(4n, count), Nat.div(1n+count, 2n), 0n)

type Limits is Data:
  Caps{statement: Nat, topic: Nat, description: Nat, recent: Nat, context: Nat, title: Nat, meta: Nat, overview: Nat, detail: Nat, heading: Nat, common: Nat, point: Nat, portrait: Nat, tension: Nat}

def limits() -> Limits:
  Caps{280n, 200n, 500n, 60n, 140n, 120n, 2000n, 1400n, 700n, 240n, 800n, 400n, 900n, 1000n}

# Milliseconds a translated report may take. A report in parts has this long for
# every part, with all attempts at it together.
type Waits is Data:
  Waits{part: Nat, long: Nat, short: Nat}

def part_wait() -> Nat:
  90000n

def long_wait() -> Nat:
  55000n

def short_wait() -> Nat:
  35000n

def waits() -> Waits:
  Waits{part_wait(), long_wait(), short_wait()}

# A language that skips the gateway has more time for its first open model, and
# whatever is left for the next.
def wait(whole: Bool, skipped: Bool, opening: Bool, spent: Nat) -> Nat:
  match whole skipped opening:
    case True{} _ _:
      part_wait()
    case False{} False{} _:
      short_wait()
    case False{} True{} True{}:
      long_wait()
    case False{} True{} False{}:
      Nat.max(short_wait(), Nat.min(long_wait(), Nat.sub(part_wait(), spent)))

# Without a gateway the first model gets a second try, unless it fell silent or
# less than 25 seconds are left.
def again(whole: Bool, skipped: Bool, silent: Bool, spent: Nat) -> Maybe<Nat>:
  +left = Nat.sub(part_wait(), spent)
  +worth = Bool.not(silent) && (skipped && (Bool.not(whole) && Nat.is_le(25000n, left)))
  Bool.pick(Maybe<Nat>, worth, Some{Nat.min(short_wait(), left)}, None{})
