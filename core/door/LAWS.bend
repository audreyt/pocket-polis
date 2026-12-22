import Base
import ./kernel.bend as K

# No Fetch Metadata value can rescue an untrusted Origin.
law foreign_refused:
  for site: K.Site
  for embed: Bool
  {K.write(K.Other{}, site, embed) == False{} : Bool}

# Without Origin a cross-site or unknown site is not a CLI request.
law outside_refused:
  for embed: Bool
  {K.write(K.Absent{}, K.Outside{}, embed) == False{} : Bool}

# Command-line clients need neither browser header.
law cli_allowed:
  for embed: Bool
  {K.write(K.Absent{}, K.Missing{}, embed) == True{} : Bool}

# Matching Origin is authoritative even when metadata disagrees.
law local_allowed:
  for site: K.Site
  for embed: Bool
  {K.write(K.Local{}, site, embed) == True{} : Bool}

# The trusted embedder has participant access only, never host access.
law embed_scoped:
  for site: K.Site
  for allowed: Bool
  {K.write(K.Embed{}, site, allowed) == allowed : Bool}

# Expiry itself is too late, as is every later second.
law expired:
  for end: Nat
  for late: Nat
  {K.admit(K.live(True{}, True{}, end, Nat.add(end, late)), True{}) == False{} : Bool}

# Moving a signed token between polls never works.
law wrong_poll:
  for end: Nat
  for now: Nat
  {K.admit(K.live(False{}, True{}, end, now), True{}) == False{} : Bool}

# Knowing somebody else's participant identifier grants no vote.
law wrong_person:
  for end: Nat
  for now: Nat
  {K.admit(K.live(True{}, False{}, end, now), True{}) == False{} : Bool}

# Matching identifiers and time do not replace a signature.
law unsigned:
  for valid: Bool
  {K.admit(valid, False{}) == False{} : Bool}

# A signed matching token still works in its last second.
law last_second:
  for now: Nat
  {K.admit(K.live(True{}, True{}, 1n+now, now), True{}) == True{} : Bool}

# No bearer means no administrator, regardless of the digest bits.
law anonymous:
  for configured: Bool
  for a: Bool
  for b: Bool
  {K.admin(configured, False{}, a, b) == False{} : Bool}

# With both configured slots empty the role is disabled.
law disabled:
  for supplied: Bool
  for a: Bool
  for b: Bool
  {K.admin(False{}, supplied, a, b) == False{} : Bool}

# A nonempty but unmatched bearer cannot grant the role.
law unmatched:
  {K.admin(True{}, True{}, False{}, False{}) == False{} : Bool}

# A matching rotation slot suffices even after the former token stops matching.
law rotation:
  {K.admin(True{}, True{}, False{}, True{}) == True{} : Bool}

# Public listings omit private polls, delisted polls and administrative fields.
law public_only:
  {K.listing(False{}, False{}) == K.Access{True{}, False{}, False{}, False{}} : K.Access}

# Scope escalation fails rather than silently broadening the query.
law no_escalation:
  {K.listing(False{}, True{}) == K.Access{False{}, False{}, False{}, False{}} : K.Access}

# Moderation flags and reasons are not public registry data.
law hidden_fields:
  {K.redactions() == K.Hide{"delisted", "delistedReason", "autoApprove"} : K.Redactions}

# An anonymous MCP client cannot request another person's point.
law no_point:
  for supplied: Bool
  {K.personal_point(False{}, supplied) == False{} : Bool}

# A challenge-enabled poll cannot mint a web admission through MCP.
law challenge_required:
  {K.admission(False{}, True{}) == K.RequireWeb{} : K.Admission}

# A supplied token must be checked even without a challenge.
law no_remint:
  for challenge: Bool
  {K.admission(True{}, challenge) == K.Verify{} : K.Admission}

# An answered row anywhere has exactly the same lottery as a deleted row.
law answered_excluded:
  for +before: +List<K.Row>
  for +after: +List<K.Row>
  {K.remaining(List.append(&2, K.Row, before, K.Answered{} <> after)) == K.remaining(List.append(&2, K.Row, before, after)) : +List<K.Ticket>}

# Every approved row is accounted for once, regardless of answer order.
law progress:
  for +xs: +List<K.Row>
  {Nat.add(K.answered(xs), List.length(&2, K.Ticket, K.remaining(xs))) == List.length(&2, K.Row, xs) : Nat}

# Even a single remaining candidate guarantees a draw for every ticket.
law always_draw:
  for head: K.Ticket
  for rest: +List<K.Ticket>
  for n: Nat
  {K.present(K.draw(head <> rest, n)) == True{} : Bool}

# Completion never manufactures a statement.
law finished:
  for n: Nat
  {K.draw([], n) == None{} : Maybe<Nat>}

def contains(xs: +List<K.Ticket>, +i: Nat) -> Bool:
  match xs:
    case Nil{}: False{}
    case Con{K.Ticket{j, w}, rest}: Nat.is_eq(i, j) || contains(rest, i)

# The selected position is a real remaining row, not just a nonempty result.
law real_candidate:
  for +rest: +List<K.Ticket>
  for +head: K.Ticket
  for +n: Nat
  {contains(head <> rest, K.choose(rest, head, n)) == True{} : Bool}

# The first ticket belongs to the first remaining statement.
law first_ticket:
  for i: Nat
  for votes: Nat
  for rest: +List<K.Row>
  {K.draw(K.remaining(K.Left{i, votes} <> rest), 0n) == Some{i} : Maybe<Nat>}

# Extra votes cannot buy extra tickets; rounding may produce ties.
law fewer_votes_favoured:
  for +votes: Nat
  for gap: Nat
  {Nat.is_le(K.weight(Nat.add(gap, votes)), K.weight(votes)) == True{} : Bool}

# No finite vote count removes the last chance to be heard.
law positive_weight:
  for votes: Nat
  {Nat.is_gt(K.weight(votes), 0n) == True{} : Bool}

# A personal request cannot hit or populate the shared cache.
law bypass:
  for get: Bool
  for auth: Bool
  {K.lookup(True{}, get, auth) == False{} : Bool}

# A participant's result also forbids browser storage.
law personal_private:
  {K.results(True{}) == K.Private{} : K.Policy}

# No response marked private or no-store may be written, even on success.
law restricted:
  for cookie: Bool
  for vary: Bool
  {K.store(True{}, True{}, cookie, vary) == False{} : Bool}

# A malformed pinned revision cannot name either a real or a fallback translation.
law bad_pin:
  for current: Nat
  for fallback: Bool
  {K.translated(True{}, 0n, current, fallback) == K.Stale{} : K.Policy}

# While refreshing, active readers do not wait out the normal 30 seconds.
law refreshing:
  {K.synthesis(K.Published{True{}}) == K.Public{0n, 3n} : K.Policy}

# A leading zero is never an alternate statement identifier.
law no_alias:
  for tail: List<Nat>
  {K.strict(48n <> tail) == 0n : Nat}

# A missing override preserves the caller's own default.
law missing_override:
  for fallback: Nat
  {K.env([], fallback) == fallback : Nat}

# Unlike identifiers, a cursor may be zero.
law zero_cursor:
  {K.cursor([48n]) == True{} : Bool}

# A typo in the page size is not a request for the full registry.
law directory_default:
  {K.page(0n) == 24n : Nat}

# Even a very large request stays on a single public page.
law bounded_page:
  for n: Nat
  {K.page(51n+n) == 50n : Nat}

# Publishing data and using AI require opt-in; participation starts open.
law new_poll:
  {K.create(None{}, None{}, None{}, "") == K.Settings{True{}, True{}, False{}, "open", "off"} : K.Settings}

# The first excess locale is refused regardless of its text.
law locale_limit:
  for extra: Nat
  {K.fits(K.Locales{}, 61n+extra) == False{} : Bool}

# An empty patch string may clear a description.
law clear_description:
  {K.fits(K.Description{}, 0n) == True{} : Bool}

# An exhausted node budget refuses a child even if its value is empty.
law node_budget:
  for count: Nat
  {K.visit(0n, count, K.Size{1n+count, 1n, 1n}) == K.TooMany{} : K.Check}

# A zero depth allowance permits the root but not its children.
law depth_budget:
  for n: Nat
  {K.visit(1n+n, 0n, K.Size{2n, 1n, 1n}) == K.TooDeep{} : K.Check}

# No number of spare bytes permits an additional row after 5,000.
law row_limit:
  for total: Nat
  {K.csv(5000n, total) == False{} : Bool}

# The last distinct participant may vote again in an otherwise open window.
law returning_voter:
  {K.rate(0n, 0n, 59n, 12n, True{}) == K.Charge{False{}, False{}, 60n, K.Allowed{}} : K.Charge}

# A thirteenth distinct identity cannot consume another vote.
law pid_limit:
  {K.rate(0n, 0n, 59n, 12n, False{}) == K.Charge{False{}, False{}, 59n, K.PidLimit{}} : K.Charge}

# Reusing a participant never bypasses the vote limit.
law vote_limit:
  {K.rate(0n, 0n, 60n, 1n, True{}) == K.Charge{False{}, False{}, 60n, K.VoteLimit{}} : K.Charge}

# Every slot strictly inside the first interval belongs to that row.
law inside_interval:
  for +n: Nat
  for extra: Nat
  for i: Nat
  for j: Nat
  for w: Nat
  {K.draw([K.Ticket{i, Nat.add(n, 1n+extra)}, K.Ticket{j, w}], n) == Some{i} : Maybe<Nat>}

# At the boundary the next row takes over, with no extra ticket for the first.
law next_interval:
  for +n: Nat
  for i: Nat
  for j: Nat
  for w: Nat
  {K.draw([K.Ticket{i, n}, K.Ticket{j, 1n+w}], n) == Some{j} : Maybe<Nat>}
