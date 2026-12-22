import Base
import ./kernel.bend as K

# Even a perfect screen gives an assistant no authority to publish.
law assist_never_approves:
  for code: K.Code
  {K.approves(False{}, code) == False{} : Bool}

# The language question is optional; all five substantive answers count.
law five_are_enough:
  for s: Nat
  for p: Nat
  for t: Nat
  for q: Nat
  for r: Nat
  {K.collect(Some{s}, Some{p}, Some{t}, Some{q}, Some{r}) == K.Full{s, p, t, q, r} : K.Scores}

# No later answer fills a gap in the safety check.
law need_civility:
  for p: Maybe<Nat>
  for t: Maybe<Nat>
  for q: Maybe<Nat>
  for r: Maybe<Nat>
  {K.collect(None{}, p, t, q, r) == K.Missing{} : K.Scores}

# A clean span cannot replace the privacy score.
law need_privacy:
  for s: Nat
  for t: Maybe<Nat>
  for q: Maybe<Nat>
  for r: Maybe<Nat>
  {K.collect(Some{s}, None{}, t, q, r) == K.Missing{} : K.Scores}

# Topic relevance cannot be inferred from clarity.
law need_topic:
  for s: Nat
  for p: Nat
  for q: Maybe<Nat>
  for r: Maybe<Nat>
  {K.collect(Some{s}, Some{p}, None{}, q, r) == K.Missing{} : K.Scores}

# A relevant statement still needs a clarity score.
law need_clarity:
  for s: Nat
  for p: Nat
  for t: Nat
  for r: Maybe<Nat>
  {K.collect(Some{s}, Some{p}, Some{t}, None{}, r) == K.Missing{} : K.Scores}

# A missing duplicate score is not a zero.
law need_duplicate:
  for s: Nat
  for p: Nat
  for t: Nat
  for q: Nat
  {K.collect(Some{s}, Some{p}, Some{t}, Some{q}, None{}) == K.Missing{} : K.Scores}

# An incomplete tier cannot stop the search for valid scores.
law incomplete_retries:
  {K.complete(K.Missing{}) == False{} : Bool}

# The first complete answer counts even if a later tier might be kinder.
law complete_stops:
  for s: Nat
  for p: Nat
  for t: Nat
  for q: Nat
  for r: Nat
  {K.complete(K.Full{s, p, t, q, r}) == True{} : Bool}

# Without complete scores only a flag can justify a rejection.
law missing_waits:
  for usable: Bool
  {K.screen(K.Missing{}, K.Spans{usable, False{}}) == K.Stopped{K.Unavailable{}} : K.Code}

# A broken span never gives permission, even with excellent scores.
law broken_never_passes:
  for scores: K.Scores
  for flagged: Bool
  {K.approves(True{}, K.screen(scores, K.Spans{False{}, flagged})) == False{} : Bool}

# A flag from either extractor survives a broken partner.
law flag_survives:
  {K.evidence(K.Flag{}, K.Broken{}) == K.Spans{False{}, True{}} : K.Evidence}

# Neither extractor has priority over the other.
law span_order:
  for a: K.Span
  for b: K.Span
  {K.evidence(a, b) == K.evidence(b, a) : K.Evidence}

# A clean answer alone does not finish the span check.
law both_spans_needed:
  {K.evidence(K.Clean{}, K.Broken{}) == K.Spans{False{}, False{}} : K.Evidence}

# Total extractor failure is not evidence in either direction.
law absent_pair:
  {K.evidence(K.Broken{}, K.Broken{}) == K.Spans{False{}, False{}} : K.Evidence}

# A pair of clean answers clears the span requirement.
law clean_pair:
  {K.evidence(K.Clean{}, K.Clean{}) == K.Spans{True{}, False{}} : K.Evidence}

# A clean partner cannot neutralize a flag.
law one_flag:
  {K.evidence(K.Flag{}, K.Clean{}) == K.Spans{True{}, True{}} : K.Evidence}

# Flags do not cancel one another.
law two_flags:
  {K.evidence(K.Flag{}, K.Flag{}) == K.Spans{True{}, True{}} : K.Evidence}

# A flag with complete or incomplete scores always blocks publication outright.
law flag_rejects:
  for scores: K.Scores
  for usable: Bool
  for auto: Bool
  {K.decision(auto, K.screen(scores, K.Spans{usable, True{}})) == K.Reject{} : K.Action}

# The least confident flag and greatest admissible null probability still count.
law flag_edge:
  {K.span(Some{True{}}, Some{600n}, Some{149n}) == K.Flag{} : K.Span}

# The null cutoff itself is excluded.
law null_tie:
  {K.span(Some{True{}}, Some{1000n}, Some{150n}) == K.Clean{} : K.Span}

# A confidence just below the floor is too weak even with zero null probability.
law weak_span:
  {K.span(Some{True{}}, Some{599n}, Some{0n}) == K.Clean{} : K.Span}

# Null and whitespace are valid answers but cannot be flagged.
law empty_span:
  for c: Nat
  for p: Nat
  {K.span(Some{False{}}, Some{c}, Some{p}) == K.Clean{} : K.Span}

# Even a nonempty extraction needs a null probability.
law malformed_span:
  for c: Nat
  {K.span(Some{True{}}, Some{c}, None{}) == K.Broken{} : K.Span}

# Language identification starts at 550 rounded thousandths, not below.
law language_floor:
  for n: Nat
  {K.language(Some{n}) == Nat.is_le(550n, n) : Bool}

# A language guess without confidence carries no weight.
law unknown_language:
  {K.language(None{}) == False{} : Bool}

# Given usable unflagged spans, automatic approval is exactly this region:
# safety and privacy at least 700, topic and clarity at least 650, duplication below 650.
law approval_region:
  for +s: Nat
  for +p: Nat
  for +t: Nat
  for +q: Nat
  for +r: Nat
  {K.approves(True{}, K.screen(K.Full{s, p, t, q, r}, K.Spans{True{}, False{}})) == Bool.and(Nat.is_le(700n, s), Bool.and(Nat.is_le(700n, p), Bool.and(Nat.is_le(650n, t), Bool.and(Nat.is_le(650n, q), Nat.is_lt(r, 650n))))) : Bool}

# Extra evidence cannot lose a minimum already reached.
law keep_minimum:
  for k: Nat
  for x: Nat
  for extra: Nat
  for met: {Nat.is_le(k, x) == True{} : Bool}
  {Nat.is_le(k, Nat.add(x, extra)) == True{} : Bool}

# Removing any part of a score below a strict ceiling preserves that margin.
law keep_ceiling:
  for x: Nat
  for k: Nat
  for extra: Nat
  for below: {Nat.is_lt(Nat.add(x, extra), k) == True{} : Bool}
  {Nat.is_lt(x, k) == True{} : Bool}

# Improve any or all four good scores and reduce duplication by any amount.
# A statement that qualified before still qualifies.
law improvements_keep_approval:
  for +s: Nat
  for +p: Nat
  for +t: Nat
  for +q: Nat
  for +r: Nat
  for +a: Nat
  for +b: Nat
  for +c: Nat
  for +d: Nat
  for +e: Nat
  for ok: {K.approves(True{}, K.screen(K.Full{s, p, t, q, Nat.add(r, e)}, K.Spans{True{}, False{}})) == True{} : Bool}
  {K.approves(True{}, K.screen(K.Full{Nat.add(s, a), Nat.add(p, b), Nat.add(t, c), Nat.add(q, d), r}, K.Spans{True{}, False{}})) == True{} : Bool}

# With complete scores a safety failure takes priority even over a flag.
law safety_first:
  for +s: Nat
  for p: Nat
  for t: Nat
  for q: Nat
  for r: Nat
  for spans: K.Evidence
  for low: {Nat.is_le(700n, s) == False{} : Bool}
  {K.screen(K.Full{s, p, t, q, r}, spans) == K.Stopped{K.Civility{}} : K.Code}

# Once civil, a privacy failure outranks even certain duplication.
law privacy_before_duplicate:
  for t: Nat
  for q: Nat
  for r: Nat
  {K.screen(K.Full{700n, 699n, t, q, r}, K.Spans{True{}, False{}}) == K.Stopped{K.Contact{}} : K.Code}

# A duplicate at the cutoff outranks both content defects.
law duplicate_before_topic:
  {K.screen(K.Full{700n, 700n, 0n, 0n, 750n}, K.Spans{True{}, False{}}) == K.Stopped{K.Duplicate{}} : K.Code}

# Below the duplicate cutoff, relevance comes before clarity.
law topic_before_clarity:
  {K.screen(K.Full{700n, 700n, 449n, 0n, 749n}, K.Spans{True{}, False{}}) == K.Stopped{K.OffTopic{}} : K.Code}

# A hard rejection still counts when the extractors fail.
law clarity_before_outage:
  {K.screen(K.Full{700n, 700n, 450n, 449n, 749n}, K.Spans{False{}, False{}}) == K.Stopped{K.Unclear{}} : K.Code}

# The two lower ties and the last tolerable duplicate go to a person.
law borderline_is_reviewable:
  {K.screen(K.Full{700n, 700n, 450n, 450n, 749n}, K.Spans{True{}, False{}}) == K.Stopped{K.Borderline{}} : K.Code}

# Passing means approval only in automatic mode.
law pass_approves:
  {K.decision(True{}, K.Passed{}) == K.Approve{} : K.Action}

# The very same pass code asks a human in assist mode.
law pass_refers:
  {K.decision(False{}, K.Passed{}) == K.Pending{} : K.Action}

# Every stopping code has the same consequence in both modes.
law reasons_bind:
  for r: K.Reason
  {K.decision(True{}, K.Stopped{r}) == K.decision(False{}, K.Stopped{r}) : K.Action}

# A civility violation is a refusal, not a request for review.
law civility_rejects:
  for auto: Bool
  {K.decision(auto, K.Stopped{K.Civility{}}) == K.Reject{} : K.Action}

# Contact or promotional content is refused in both modes.
law contact_rejects:
  for auto: Bool
  {K.decision(auto, K.Stopped{K.Contact{}}) == K.Reject{} : K.Action}

# A duplicate must not enter the moderation queue.
law duplicate_rejects:
  for auto: Bool
  {K.decision(auto, K.Stopped{K.Duplicate{}}) == K.Reject{} : K.Action}

# Irrelevance is a rejection rather than a weak pass.
law topic_rejects:
  for auto: Bool
  {K.decision(auto, K.Stopped{K.OffTopic{}}) == K.Reject{} : K.Action}

# An unclear claim is refused even in assist mode.
law unclear_rejects:
  for auto: Bool
  {K.decision(auto, K.Stopped{K.Unclear{}}) == K.Reject{} : K.Action}

# An outage is never a rejection.
law outage_refers:
  for auto: Bool
  {K.decision(auto, K.Stopped{K.Unavailable{}}) == K.Pending{} : K.Action}

# A borderline result must not be treated as a rejection.
law borderline_refers:
  for auto: Bool
  {K.decision(auto, K.Stopped{K.Borderline{}}) == K.Pending{} : K.Action}

# Exhausted credit cannot publish a pass.
law exhaustion_refers:
  for auto: Bool
  {K.decision(auto, K.metered(True{}, K.Passed{})) == K.Pending{} : K.Action}

# A paid screen keeps its reason without any override.
law funded_unchanged:
  for code: K.Code
  {K.metered(False{}, code) == code : K.Code}

# An outage caused by lack of credit must be identified as such.
law budget_explains_outage:
  {K.metered(True{}, K.Stopped{K.Unavailable{}}) == K.Stopped{K.Budget{}} : K.Code}

# Running out of credit cannot erase a rejection.
law rejection_survives:
  for +code: K.Code
  for blocked: {K.rejected(code) == True{} : Bool}
  {K.metered(True{}, code) == code : K.Code}

# The two lists describe independent attempts, not votes to average.
law decision_order:
  {K.decisions() == [K.Gemini{}, K.Clef{}, K.OpenAI{}, K.ClefFlash{}] : List<K.Tier>}

# Only the smaller extractor follows a failed extraction.
law extractor_order:
  {K.extractors() == [K.Clairic{}, K.ClairicFlash{}] : List<K.Tier>}

# A skipped primary does not suppress a separately configured backup.
law skip_muse:
  for same: Bool
  {K.gateways(True{}, True{}, same, True{}, True{}) == [K.Backup{}] : List<K.Tier>}

# A gateway with two names for one model is billed at most once.
law unique_gateway:
  {K.gateways(True{}, True{}, True{}, False{}, False{}) == [K.Primary{}] : List<K.Tier>}

# Requesting Gemma first still leaves Inkling as a fallback.
law gemma_first:
  {K.workers(True{}) == [K.Gemma{}, K.Inkling{}] : List<K.Tier>}

# All 29 other locales fit in three batches of at most ten.
law locale_fanout:
  {K.locale_batch(29n) == 10n : Nat}

# A payload exactly at the limit stays together regardless of section counts.
law chunk_tie:
  for groups: Nat
  for tensions: Nat
  {K.chunk(4500n, groups, tensions) == False{} : Bool}

# One byte more and one portrait suffice.
law chunk_above:
  {K.chunk(4501n, 1n, 0n) == True{} : Bool}

# A large core without common ground cannot be divided.
law indivisible_core:
  {K.split_core(4001n, False{}, 0n) == False{} : Bool}

# Three entries never split, even above the section limit.
law small_section:
  {K.split_at(4001n, 3n) == 0n : Nat}

# In an odd split the first slice takes the extra entry.
law odd_section:
  {K.split_at(4001n, 5n) == 3n : Nat}

# For short text the absolute character allowance is inclusive.
law character_tie:
  {K.length(K.SizeOf{1n, 1n}, K.SizeOf{160n, 160n}) == K.Fits{} : K.Length}

# Character overflow takes priority over byte overflow.
law character_excess:
  {K.length(K.SizeOf{1n, 1n}, K.SizeOf{161n, 483n}) == K.MaxChars{} : K.Length}

# Multibyte output can exceed the byte limit alone.
law byte_excess:
  {K.length(K.SizeOf{1n, 1n}, K.SizeOf{81n, 243n}) == K.MaxBytes{} : K.Length}

# At 24 source bytes a three-byte translation is too short.
law truncation:
  {K.length(K.SizeOf{24n, 24n}, K.SizeOf{1n, 3n}) == K.MinBytes{} : K.Length}

# A statement has at most 280 characters, a title 120 and a description 2,000.
# The rest are the most a translated report may put into each field.
law text_limits:
  {K.limits() == K.Caps{280n, 200n, 500n, 60n, 140n, 120n, 2000n, 1400n, 700n, 240n, 800n, 400n, 900n, 1000n} : K.Limits}

# The gateway and one open model fit into the time for a part.
law a_gateway_leaves_time_for_an_open_model:
  for opening: Bool
  for spent: Nat
  {Nat.is_le(Nat.add(K.long_wait(), K.wait(False{}, False{}, opening, spent)), K.part_wait()) == True{} : Bool}

# So do both open models, however long the first one took.
law both_open_models_fit:
  for +spent: Nat
  for +kept: {Nat.is_le(spent, K.wait(False{}, True{}, True{}, 0n)) == True{} : Bool}
  {Nat.is_le(Nat.add(spent, K.wait(False{}, True{}, False{}, spent)), K.part_wait()) == True{} : Bool}

# Nobody is cut off before 35 seconds.
law everyone_gets_35_seconds:
  for whole: Bool
  for skipped: Bool
  for opening: Bool
  for +spent: Nat
  {Nat.is_le(35000n, K.wait(whole, skipped, opening, spent)) == True{} : Bool}

def allowed(more: Maybe<Nat>) -> Nat:
  match more:
    case None{}:
      0n
    case Some{n}:
      n

# A second try never outlasts the time that is left.
law a_second_try_fits:
  for whole: Bool
  for skipped: Bool
  for silent: Bool
  for +spent: Nat
  {Nat.is_le(allowed(K.again(whole, skipped, silent, spent)), Nat.sub(K.part_wait(), spent)) == True{} : Bool}

# A model that fell silent is not asked again.
law silence_ends_it:
  for whole: Bool
  for skipped: Bool
  for spent: Nat
  {K.again(whole, skipped, True{}, spent) == None{} : Maybe<Nat>}

# Where a gateway was asked first, no open model gets a second try.
law a_gateway_replaces_the_second_try:
  for whole: Bool
  for silent: Bool
  for spent: Nat
  {K.again(whole, False{}, silent, spent) == None{} : Maybe<Nat>}

# With at least 25 seconds left a second try takes them, up to 35.
law twenty_five_seconds_suffice:
  for +spent: Nat
  for enough: {Nat.is_le(25000n, Nat.sub(K.part_wait(), spent)) == True{} : Bool}
  {K.again(False{}, True{}, False{}, spent) == Some{Nat.min(35000n, Nat.sub(K.part_wait(), spent))} : Maybe<Nat>}

# With less there is none.
law less_is_not_worth_a_try:
  for whole: Bool
  for skipped: Bool
  for silent: Bool
  for +spent: Nat
  for short: {Nat.is_le(25000n, Nat.sub(K.part_wait(), spent)) == False{} : Bool}
  {K.again(whole, skipped, silent, spent) == None{} : Maybe<Nat>}
