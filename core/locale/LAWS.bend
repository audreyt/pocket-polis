import Base
import ./kernel.bend as K

# Every supported choice survives printing and asking again, including both
# Chinese scripts and Brazilian Portuguese. The empty result stays empty.
law canonical_tags_are_fixed:
  for +loc: K.Locale
  {K.choose(K.key(loc)) == loc : K.Locale}

# Even an arbitrary request can only yield one of the thirty-one public codes
# or the empty result. A region supplied by a client cannot leak into a key.
law only_public_codes:
  for +loc: K.Locale
  {String.eq(K.code(loc), "") || String.eq(K.code(loc), "en")
    || String.eq(K.code(loc), "zh-TW") || String.eq(K.code(loc), "zh-CN")
    || String.eq(K.code(loc), "ja") || String.eq(K.code(loc), "ko")
    || String.eq(K.code(loc), "vi") || String.eq(K.code(loc), "th")
    || String.eq(K.code(loc), "id") || String.eq(K.code(loc), "ms")
    || String.eq(K.code(loc), "tl") || String.eq(K.code(loc), "hi")
    || String.eq(K.code(loc), "bn") || String.eq(K.code(loc), "ta")
    || String.eq(K.code(loc), "es") || String.eq(K.code(loc), "pt-BR")
    || String.eq(K.code(loc), "fr") || String.eq(K.code(loc), "de")
    || String.eq(K.code(loc), "it") || String.eq(K.code(loc), "nl")
    || String.eq(K.code(loc), "pl") || String.eq(K.code(loc), "uk")
    || String.eq(K.code(loc), "ru") || String.eq(K.code(loc), "sr")
    || String.eq(K.code(loc), "tr")
    || String.eq(K.code(loc), "sv") || String.eq(K.code(loc), "sw")
    || String.eq(K.code(loc), "am") || String.eq(K.code(loc), "ar")
    || String.eq(K.code(loc), "fa") || String.eq(K.code(loc), "he")
    || String.eq(K.code(loc), "ur") == True{} : Bool}

# Reusing the result as a request never changes the language or invents one.
law choosing_twice_changes_nothing:
  for +tag: String
  {K.choose(K.key(K.choose(tag))) == K.choose(tag) : K.Locale}

# A region, even a compound or empty suffix, cannot override a language
# with one supported form. Portuguese always resolves to Brazil.
law region_preserves_language:
  for +lang: K.Language
  for suffix: String
  {K.choose(K.base(lang) ++ "-" ++ suffix) == K.Local{lang} : K.Locale}

# Only Arabic, Persian, Hebrew and Urdu use right-to-left layout.
law exactly_four_read_right_to_left:
  for +loc: K.Locale
  {K.rtl(loc) == (String.eq(K.code(loc), "ar") || String.eq(K.code(loc), "fa")
    || String.eq(K.code(loc), "he") || String.eq(K.code(loc), "ur")) : Bool}

# Taiwan, Hong Kong, Macao and bare Chinese all request Traditional Chinese.
law traditional_regions:
  {[K.choose("zh"), K.choose("zh-tw"), K.choose("zh-hk"), K.choose("zh-mo")]
    == [K.Taiwan{}, K.Taiwan{}, K.Taiwan{}, K.Taiwan{}] : List<K.Locale>}

# Mainland China and Singapore request Simplified Chinese.
law simplified_regions:
  {[K.choose("zh-cn"), K.choose("zh-sg")] == [K.Mainland{}, K.Mainland{}] : List<K.Locale>}

# An explicit script prefix wins over all following text, even another region.
law script_wins:
  for +tail: String
  {[K.choose("zh-hant" ++ tail), K.choose("zh-hans" ++ tail)]
    == [K.Taiwan{}, K.Mainland{}] : List<K.Locale>}

# Portuguese and Filipino aliases are whole bases, not arbitrary prefixes.
law base_aliases:
  for tail: String
  {[K.choose("pt"), K.choose("fil"), K.choose("fil-" ++ tail)]
    == [K.Local{K.Pt{}}, K.Local{K.Tl{}}, K.Local{K.Tl{}}] : List<K.Locale>}

# There is no fallback for unlisted Chinese regions or lookalike bases.
law no_guessed_language:
  {[K.choose("zh-us"), K.choose("zh-hk-x"), K.choose("ptx"), K.choose("file"), K.choose("xx-en")]
    == [K.Unknown{}, K.Unknown{}, K.Unknown{}, K.Unknown{}, K.Unknown{}] : List<K.Locale>}

# Any search result must accept the original tag. With no match, the
# only possible answer is Unknown, never a default voting language.
law lookup_requires_a_match:
  for options: List<K.Locale>
  for +tag: String
  {Bool.pick(K.Locale, K.accepts(K.lookup(options, tag), tag), K.lookup(options, tag), K.Unknown{})
    == K.lookup(options, tag) : K.Locale}

# The directory has room for 200 keys, translation misses 1000, the rest
# 500. Only the four timed stores have a positive lifetime in milliseconds.
law retention_budgets:
  {[K.policy(K.Hot{}), K.policy(K.Approved{}), K.policy(K.Directory{}),
    K.policy(K.Negative{}), K.policy(K.Revisions{})]
    == [K.Limits{1500n, 500n, False{}, False{}}, K.Limits{2000n, 500n, False{}, False{}},
        K.Limits{15000n, 200n, True{}, True{}}, K.Limits{30000n, 1000n, False{}, True{}},
        K.Limits{0n, 500n, False{}, True{}}] : List<K.Policy>}

# A stale entry cannot be returned or promoted, even in the directory.
law expired_is_forgotten:
  for cache: K.Cache
  {K.read_hit(False{}, K.policy(cache)) == K.Forget{} : K.Action}

# Reading a fresh directory entry protects it from eviction. No other read does.
law only_directory_hits_move:
  {[K.read_hit(True{}, K.policy(K.Hot{})), K.read_hit(True{}, K.policy(K.Approved{})),
    K.read_hit(True{}, K.policy(K.Directory{})), K.read_hit(True{}, K.policy(K.Negative{})),
    K.read_hit(True{}, K.policy(K.Revisions{}))]
    == [K.Keep{}, K.Keep{}, K.Touch{}, K.Keep{}, K.Keep{}] : List<K.Action>}

# When a new key needs room, every store must surrender its oldest key.
law full_inserts_evict:
  for cache: K.Cache
  {K.write_slot(True{}, K.policy(cache)) == K.Evict{} : K.Action}

# Replacements never displace another key. Metadata and statements retain
# insertion order; directory, translation misses and revisions move to the back.
law replacements_preserve_neighbours:
  {[K.write_slot(False{}, K.policy(K.Hot{})), K.write_slot(False{}, K.policy(K.Approved{})),
    K.write_slot(False{}, K.policy(K.Directory{})), K.write_slot(False{}, K.policy(K.Negative{})),
    K.write_slot(False{}, K.policy(K.Revisions{}))]
    == [K.Keep{}, K.Keep{}, K.Touch{}, K.Touch{}, K.Touch{}] : List<K.Action>}

# A revision is a nonempty decimal label. Leading zeroes are significant;
# signs, fractions, whitespace and empty labels are not revisions.
law decimal_revisions_only:
  {[K.valid_rev("007"), K.valid_rev("0"), K.valid_rev(""), K.valid_rev("-1"),
    K.valid_rev("1.5"), K.valid_rev("2 "), K.valid_rev("3a")]
    == [True{}, True{}, False{}, False{}, False{}, False{}, False{}] : List<Bool>}

# Seeing a label again promotes it once, without losing a distinct neighbour.
law repeats_do_not_consume_slots:
  {K.remember("7", ["8", "007", "7", "6"]) == ["7", "8", "007", "6"] : +List<String>}

law taking_twice_is_taking_once:
  for +xs: +List<String>
  for +n: Nat
  {List.take(&2, String, List.take(&2, String, xs, n), n) == List.take(&2, String, xs, n) : +List<String>}

# The purge list never needs more than four URLs per language and conversation.
law at_most_four_revisions:
  for +rev: String
  for +history: +List<String>
  {List.take(&2, String, K.remember(rev, history), 4n) == K.remember(rev, history) : +List<String>}

# Even a high surrogate at the natural end is not a cut through a pair.
law no_loss_at_exact_fit:
  for +n: Nat
  for last: U32
  {K.cut(n, n, last) == n : Nat}

# At a real cut both ends of the high-surrogate range step back. Adjacent
# values and the low half of a completed pair keep their place.
law cut_between_halves:
  {[K.cut(3n, 2n, 55295), K.cut(3n, 2n, 55296), K.cut(3n, 2n, 56319),
    K.cut(3n, 2n, 56320), K.cut(3n, 2n, 57343)] == [2n, 1n, 1n, 2n, 2n] : List<Nat>}

# Directional overrides, invisible separators, BOM, tags and supplementary
# selectors cannot change the displayed vote text. Emoji presentation survives.
law invisible_controls_disappear:
  for lines: Bool
  for tail: String
  {K.sanitize("\u{061C}\u{180E}\u{200B}\u{202E}\u{2066}\u{FEFF}\u{E0000}\u{E01EF}\u{FE0F}" ++ tail, lines)
    == K.sanitize("\u{FE0F}" ++ tail, lines) : String}

# A single-line statement has one space across any of these breaks,
# including when a stripped character sits between two spaces.
law statement_gaps_collapse:
  for tail: String
  {K.sanitize("a\r\n\t \u{200B}\u{3000}" ++ tail, False{}) == K.sanitize("a " ++ tail, False{}) : String}

# Description tabs disappear, CRLF counts once and separate lines stay separate.
law description_breaks_survive:
  for tail: String
  {K.sanitize("a\tb\r\n\rc" ++ tail, True{}) == K.sanitize("ab\n\nc" ++ tail, True{}) : String}

# Emoji selectors are visible; a C1 control, unlike a regular space, is not.
law visible_text_survives:
  for lines: Bool
  {K.sanitize("甲\u{0085}乙 ❤\u{FE0F}", lines) == "甲乙 ❤\u{FE0F}" : String}
