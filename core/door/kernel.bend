import Base

# Origin outranks Fetch Metadata. "Other" excludes the one trusted embedder.
type Origin is Data:
  Absent{}
  Local{}
  Embed{}
  Other{}

type Site is Data:
  Missing{}
  Direct{}
  Same{}
  Outside{}

def write(origin: Origin, site: Site, embed: Bool) -> Bool:
  match origin:
    case Local{}: True{}
    case Embed{}: embed
    case Other{}: False{}
    case Absent{}:
      match site:
        case Outside{}: False{}
        case _: True{}

# Only equality bits and whole seconds cross this boundary, never credentials.
def live(poll: Bool, person: Bool, expires: Nat, now: Nat) -> Bool:
  poll && person && Nat.is_lt(now, expires)

def admit(valid: Bool, signed: Bool) -> Bool:
  valid && signed

# Decimal syntax over UTF-16 units. Zero is the invalid sentinel for positive
# numbers. Cursors can have leading zeroes, so their result is optional.
# Bound intermediate arithmetic even on eagerly evaluated invalid branches.
def digit(unit: Nat) -> Nat:
  Nat.min(9n, Nat.sub(unit, 48n))

def decimal(xs: List<Nat>, room: Nat, acc: Nat) -> Maybe<Nat>:
  match xs:
    case Nil{}: Some{acc}
    case Con{+u, rest}:
      match room:
        case 0n: None{}
        case 1n+r:
          Bool.pick(Maybe<Nat>, Nat.is_ge(u, 48n) && Nat.is_le(u, 57n),
            decimal(rest, r, Nat.add(Nat.mul(10n, acc), digit(u))), None{})

def value(n: Maybe<Nat>, fallback: Nat) -> Nat:
  match n:
    case None{}: fallback
    case Some{x}: x

def positive(xs: List<Nat>, extra: Nat) -> Nat:
  match xs:
    case Nil{}: 0n
    case Con{+u, rest}:
      Bool.pick(Nat, Nat.is_gt(u, 48n) && Nat.is_le(u, 57n),
        value(decimal(rest, extra, digit(u)), 0n), 0n)

def strict(xs: List<Nat>) -> Nat:
  positive(xs, 9n)

def value_or(n: Nat, fallback: Nat) -> Nat:
  match n:
    case 0n: fallback
    case 1n+p: 1n+p

def env(xs: List<Nat>, fallback: Nat) -> Nat:
  value_or(strict(xs), fallback)

def expiry(xs: List<Nat>) -> Nat:
  positive(xs, 11n)

def revision(xs: List<Nat>) -> Nat:
  positive(xs, 12n)

def lookup(personal: Bool, get: Bool, auth: Bool) -> Bool:
  Bool.not(personal) && get && Bool.not(auth)

def store(ok: Bool, restricted: Bool, cookie: Bool, vary_all: Bool) -> Bool:
  ok && Bool.not(restricted || cookie || vary_all)

type Policy is Data:
  Private{}
  Stale{}
  Public{browser: Nat, shared: Nat}

def results(personal: Bool) -> Policy:
  Bool.pick(Policy, personal, Private{}, Public{0n, 15n})

type Phase is Data:
  Published{refresh: Bool}
  Pending{}
  Insufficient{}
  Unavailable{}

def synthesis(phase: Phase) -> Policy:
  match phase:
    case Published{refresh}: Public{0n, Bool.pick(Nat, refresh, 3n, 30n)}
    case Pending{}: Public{0n, 3n}
    case Insufficient{}: Public{0n, 60n}
    case Unavailable{}: Private{}

def translation(negative: Bool, fallback: Bool) -> Policy:
  +ttl = Bool.pick(Nat, negative, 30n, Bool.pick(Nat, fallback, 60n, 300n))
  Public{ttl, ttl}

def translated(pinned: Bool, +rev: Nat, current: Nat, fallback: Bool) -> Policy:
  match pinned:
    case False{}: Public{0n, Bool.pick(Nat, fallback, 15n, 30n)}
    case True{}:
      Bool.pick(Policy, Nat.is_gt(rev, 0n) && Nat.is_eq(rev, current),
        translation(False{}, fallback), Stale{})

# Lengths here are UTF-16 units, not encoded response bytes.
type Field is Data:
  ShortText{}
  Description{}
  Locales{}
  Seeds{}
  Items{}
  Actions{}
  Batch{}
  Token{}
  SeedText{}

def cap(field: Field) -> Nat:
  match field:
    case ShortText{}: 500n
    case Description{}: 4000n
    case Locales{}: 60n
    case Seeds{}: 50n
    case Items{}: 2000n
    case Actions{}: 500n
    case Batch{}: 10n
    case Token{}: 4096n
    case SeedText{}: 2000n

def fits(field: Field, size: Nat) -> Bool:
  Nat.is_le(size, cap(field))

def nonempty(field: Field, +size: Nat) -> Bool:
  Nat.is_gt(size, 0n) && fits(field, size)

type ToolSize is Data:
  Size{elements: Nat, depth: Nat, chars: Nat}

def defaults() -> ToolSize:
  Size{2000n, 6n, 262144n}

# First forbidden count (zero means even the empty input is over budget).
def exceeds(count: Nat, first: Nat) -> Bool:
  Nat.is_ge(count, first)

type Check is Data:
  Proceed{}
  TooDeep{}
  TooMany{}

def visit(depth: Nat, elements: Nat, bounds: ToolSize) -> Check:
  Size{nodes, levels, chars} = bounds
  Bool.pick(Check, exceeds(depth, levels), TooDeep{},
    Bool.pick(Check, exceeds(1n+elements, nodes), TooMany{}, Proceed{}))

def over(used: Nat, units: Nat, first: Nat) -> Bool:
  exceeds(Nat.add(used, units), first)

def admin(configured: Bool, supplied: Bool, first: Bool, second: Bool) -> Bool:
  configured && supplied && (first || second)

type Access is Data:
  Access{allowed: Bool, private_polls: Bool, delisted: Bool, full: Bool}

def listing(+admin: Bool, +all: Bool) -> Access:
  Access{admin || Bool.not(all), admin && all, admin, admin}

type Redactions is Data:
  Hide{status: String, reason: String, approval: String}

def redactions() -> Redactions:
  Hide{"delisted", "delistedReason", "autoApprove"}

def personal_point(admin: Bool, supplied: Bool) -> Bool:
  admin && supplied

type Admission is Data:
  Verify{}
  RequireWeb{}
  Mint{}

def admission(supplied: Bool, challenge: Bool) -> Admission:
  Bool.pick(Admission, supplied, Verify{}, Bool.pick(Admission, challenge, RequireWeb{}, Mint{}))

# MCP accepts leading zeroes here, unlike the strict HTTP overrides.
def moderation_budget(parsed: Nat, +global: Nat) -> Nat:
  match parsed:
    case 0n: Nat.max(1n, Nat.div(global, 5n))
    case 1n+p: Nat.min(1n+p, global)

type Quota is Data:
  Allowed{}
  PidLimit{}
  VoteLimit{}

type Charge is Data:
  Charge{reset_votes: Bool, reset_pids: Bool, votes: Nat, result: Quota}

def charge(+reset_votes: Bool, +reset_pids: Bool, votes: Nat, pids: Nat, known: Bool) -> Charge:
  +used = Bool.pick(Nat, reset_votes, 0n, votes)
  +full = Nat.is_ge(used, 60n)
  +blocked = Bool.not(reset_pids || known) && Nat.is_ge(pids, 12n)
  Charge{reset_votes, reset_pids, Bool.pick(Nat, blocked || full, used, 1n+used),
    Bool.pick(Quota, blocked, PidLimit{}, Bool.pick(Quota, full, VoteLimit{}, Allowed{}))}

def rate(vote_age: Nat, pid_age: Nat, votes: Nat, pids: Nat, known: Bool) -> Charge:
  charge(Nat.is_ge(vote_age, 60000n), Nat.is_ge(pid_age, 600000n), votes, pids, known)

def evict(buckets: Nat) -> Bool:
  Nat.is_ge(buckets, 2000n)

def rows() -> Nat:
  5000n

def bytes() -> Nat:
  524288n

def csv(sent: Nat, total: Nat) -> Bool:
  Nat.is_lt(sent, rows()) && Nat.is_le(total, bytes())

def batch(sent: Nat) -> Nat:
  Nat.min(1000n, 1n+Nat.sub(rows(), sent))

def page_max() -> Nat:
  50n

def mcp_limit(n: Maybe<Nat>) -> Nat:
  Nat.min(page_max(), Nat.max(1n, value(n, 25n)))

def page(n: Nat) -> Nat:
  Nat.min(page_max(), value_or(n, 24n))

def query_size(n: Nat) -> Nat:
  Nat.min(120n, n)

def status(raw: String) -> String:
  match raw:
    case "open": "open"
    case "closed": "closed"
    case _: "all"

def present(n: Maybe<Nat>) -> Bool:
  match n:
    case Some{x}: True{}
    case None{}: False{}

def cursor(xs: List<Nat>) -> Bool:
  match xs:
    case Nil{}: False{}
    case Con{h, t}: present(decimal(h <> t, 9n, 0n))

def setting(raw: Maybe<Bool>, fallback: Bool) -> Bool:
  match raw:
    case Some{b}: b
    case None{}: fallback

def moderation(raw: String) -> String:
  match raw:
    case "assist": "assist"
    case "auto": "auto"
    case _: "off"

type Settings is Data:
  Settings{approval: Bool, submissions: Bool, public_data: Bool, status: String, mode: String}

def create(approval: Maybe<Bool>, submissions: Maybe<Bool>, publish: Maybe<Bool>, mode: String) -> Settings:
  Settings{setting(approval, True{}), setting(submissions, True{}), setting(publish, False{}), "open", moderation(mode)}

def seed_length() -> Nat:
  280n

# Positions refer to the caller's approved rows. Neither text nor a possibly
# very large database identifier has to cross this boundary.
type Row is Data:
  Answered{}
  Left{index: Nat, votes: Nat}

type Ticket is Data:
  Ticket{index: Nat, width: Nat}

def weight(votes: Nat) -> Nat:
  1n+Nat.div(4294967295n, 1n+votes)

def answered(xs: +List<Row>) -> Nat:
  match xs:
    case Nil{}: 0n
    case Con{Answered{}, rest}: 1n+answered(rest)
    case Con{Left{i, v}, rest}: answered(rest)

def remaining(xs: +List<Row>) -> +List<Ticket>:
  match xs:
    case Nil{}: Nil{}
    case Con{Answered{}, rest}: remaining(rest)
    case Con{Left{i, v}, rest}: Ticket{i, weight(v)} <> remaining(rest)

def tickets(xs: +List<Ticket>, sum: Nat) -> Nat:
  match xs:
    case Nil{}: sum
    case Con{Ticket{i, w}, rest}: tickets(rest, Nat.add(sum, w))

type Pool is Data:
  Pool{total: Nat, voted: Nat, entries: +List<Ticket>, width: Nat}

def pool(+xs: +List<Row>) -> Pool:
  +entries = remaining(xs)
  Pool{List.length(&2, Row, xs), answered(xs), entries, tickets(entries, 0n)}

# Zero-based half-open intervals. A nonempty draw always has a last row,
# even when the host rounds the random variate up to the full width.
def choose(xs: +List<Ticket>, head: Ticket, n: Nat) -> Nat:
  match xs:
    case Nil{}:
      Ticket{i, w} = head
      i
    case Con{next, rest}:
      Ticket{i, +w} = head
      +slot = n
      Bool.pick(Nat, Nat.is_lt(slot, w), i, choose(rest, next, Nat.sub(slot, w)))

def draw(xs: +List<Ticket>, n: Nat) -> Maybe<Nat>:
  match xs:
    case Nil{}: None{}
    case Con{head, rest}: Some{choose(rest, head, n)}
