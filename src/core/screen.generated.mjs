function word_to_u32(w) {
  let x = 0;
  for (let i = 0; w.$ === "WCon"; i++) {
    x |= Number(w.head) << i;
    w = w.tail;
  }
  return x >>> 0;
}

function u32_to_word(x) {
  let w = {$: "WNil"};
  for (let i = 31; i >= 0; i--) {
    w = {$: "WCon", head: ((x >>> i) & 1) === 1, tail: w};
  }
  return w;
}

function cmp_new(a, b) {
  return {$: a < b ? "LT" : a === b ? "EQ" : "GT"};
}

function tup_new(a, b) {
  return {$: "Tuple", fst: a, snd: b};
}

function nat_divmod(a, b) {
  return tup_new(b && Math.trunc(a / b), b ? a % b : a);
}

function nat_chk(n) {
  if (n > 281474976710655) {
    throw "bend: a Nat past the largest immediate 2^48-1";
  }
  return n;
}

function nat_in(n) {
  if (!Number.isInteger(n) || n < 0 || n > 2 ** 53) {
    throw "bend: expected a Nat host number: an integer from 0 to 2^53";
  }
  return n;
}

function f32_show(x) {
  let s = "nan";
  for (let p = 1; x === x && p <= 9 && f32_round(s) !== x; p += 1) {
    s = String(Number(x.toExponential(p - 1)));
  }
  return (Object.is(x, -0) ? "-0" : s).replace("Infinity", "inf");
}

function f32_bits(x) {
  return new Uint32Array(new Float32Array([x]).buffer)[0];
}

function f32_from_bits(u) {
  return new Float32Array(new Uint32Array([u]).buffer)[0];
}

function f32_read(s) {
  const re = /^[\t\n\v\f\r ]*[+-]?((\d+(?:\.\d*)?|\.\d+)(e[+-]?\d+)?|inf(inity)?|nan)$/i;
  return re.test(s) ? {$: "Some", value: f32_round(
    s.replace(/inf\w*/i, "Infinity"))} : {$: "None"};
}

const f32_round = function f32_round(s) {
  const d = Number(s);
  const a = Math.abs(d);
  const f = Math.fround(a);
  const g = 2 * a - Math.min(f, 2 ** 128);
  if (g === f || Math.fround(g) !== g || g === Infinity) {
    return Math.sign(d) * f;
  }
  let k = 0;
  while (a * 2 ** k % 1 !== 0) {
    k += 1;
  }
  const [, i, r, e] = /(\d*)\.?(\d*)(?:e([+-]?\d+))?$/i.exec(s);
  const n = Number(e ?? 0) - r.length;
  const x = BigInt(i + r) * 2n ** BigInt(k) * 10n ** BigInt(Math.max(n, 0));
  const y = BigInt(a * 2 ** k) * 10n ** BigInt(Math.max(-n, 0));
  return Math.sign(d) * (x === y || x > y !== g > f ? f : g);
};

const char_new = function char_new(c) {
  return c < 55296 ? String.fromCharCode(c) : c >= 57344 && c <= 1114111 ? String.fromCodePoint(c) : String.fromCharCode(56320, c >>> 22, c >>> 11 & 2047, c & 2047);
};

function char_len(s, at = 0) {
  const c = s.codePointAt(at);
  return c === 0xDC00 ? 4 : c > 0xFFFF ? 2 : 1;
}

function char_code(s) {
  return s.length < 4 ? s.codePointAt(0)
    : (s.charCodeAt(1) << 22 | s.charCodeAt(2) << 11 | s.charCodeAt(3)) >>> 0;
}

function string_contains(s, p) {
  // A match starts at a Char, not inside a packed U32 code.
  for (let at = 0; at <= s.length; at += char_len(s, at)) {
    if (s.startsWith(p, at)) {
      return true;
    }
  }
  return false;
}

function str_out(s) {
  return s.replace(/\uDC00[^]{3}/gu, "\uFFFD");
}

function str_in(s) {
  return s.replace(/\p{Cs}/gu, "\uFFFD");
}

// Array
// =====

function array_new(d, v, lgs) {
  if (d > 31 - lgs) {
    throw "bend: an array past the deepest block class 31 (depth + log2 words per cell)";
  }
  return Array(2 ** d).fill(v);
}

function array_node(a, b) {
  if (a.length !== b.length) {
    throw "bend: runtime fail-stop";
  }
  return a.concat(b);
}

function array_swap(a, i, v) {
  const old = a[i &= a.length - 1];
  a[i] = v;
  return tup_new(a, old);
}

// Run
// ===

function run_tail(f, x) {
  return {$: "$JMP", f: f.j?.f === f ? f.j : f, x};
}

function run_clo(j) {
  const f = (x) => run_loop(j(x));
  f.j = j;
  j.f = f;
  return f;
}

function run_loop(r) {
  while (r !== null && typeof r === "object" && r.$ === "$JMP") {
    r = r.f(r.x);
  }
  return r;
}

function run_lib(f, n) {
  return (...a) => a.length < n ? run_lib((...b) => f(...a, ...b), n - a.length)
    : run_loop(f(...a));
}

// Effect
// ======

const $0eff = Object.create(null);
const io_file_append = new Set();

function io_eff(k, run) {
  if (arguments.length > 2) {
    throw new Error("bend: " + k + " takes no need: an effect that waits parks itself");
  }
  if (k in $0eff) {
    throw new Error("bend: two effects register " + k);
  }
  $0eff[k] = run;
}
// Program
// =======

function $collect(_a_0, _b_0, _c_0, _d_0, _e_0) {
  if (_a_0.$ === "Some") {
    const _s_0 = _a_0["value"];
    if (_b_0.$ === "Some") {
      const _p_0 = _b_0["value"];
      if (_c_0.$ === "Some") {
        const _t_0 = _c_0["value"];
        if (_d_0.$ === "Some") {
          const _q_0 = _d_0["value"];
          if (_e_0.$ === "Some") {
            const _r_0 = _e_0["value"];
            return {$: "Full", "civil": _s_0, "private": _p_0, "topic": _t_0, "clear": _q_0, "duplicate": _r_0};
          } else {
            return {$: "Missing"};
          }
        } else {
          return {$: "Missing"};
        }
      } else {
        return {$: "Missing"};
      }
    } else {
      return {$: "Missing"};
    }
  } else {
    return {$: "Missing"};
  }
}

function $complete(_scores_0) {
  if (_scores_0.$ === "Missing") {
    return false;
  } else {
    return true;
  }
}

function $language(_confidence_0) {
  if (_confidence_0.$ === "None") {
    return false;
  } else {
    const _n_0 = _confidence_0["value"];
    return $Nat_is_le((550 ), _n_0);
  }
}

function $span(_text_0, _confidence_0, _absent_0) {
  if (_text_0.$ === "Some") {
    const _present_0 = _text_0["value"];
    if (_confidence_0.$ === "Some") {
      const _c_0 = _confidence_0["value"];
      if (_absent_0.$ === "Some") {
        const _p_0 = _absent_0["value"];
        return $Bool_pick($$Bool_and($$Bool_and(_present_0, $$Nat_is_le((600 ), _c_0)), (_p_0 < 150)), {$: "Flag"}, {$: "Clean"});
      } else {
        return {$: "Broken"};
      }
    } else {
      return {$: "Broken"};
    }
  } else {
    return {$: "Broken"};
  }
}

function $evidence(_a_0, _b_0) {
  if (_a_0.$ === "Broken") {
    if (_b_0.$ === "Flag") {
      return {$: "Spans", "usable": false, "flagged": true};
    } else if (_b_0.$ === "Broken") {
      return {$: "Spans", "usable": false, "flagged": false};
    } else {
      return {$: "Spans", "usable": false, "flagged": false};
    }
  } else if (_a_0.$ === "Flag") {
    if (_b_0.$ === "Broken") {
      return {$: "Spans", "usable": false, "flagged": true};
    } else {
      return {$: "Spans", "usable": true, "flagged": true};
    }
  } else {
    if (_b_0.$ === "Broken") {
      return {$: "Spans", "usable": false, "flagged": false};
    } else if (_b_0.$ === "Clean") {
      return {$: "Spans", "usable": true, "flagged": false};
    } else {
      return {$: "Spans", "usable": true, "flagged": true};
    }
  }
}

function $rejects(_r_0) {
  if (_r_0.$ === "Unavailable") {
    return false;
  } else if (_r_0.$ === "Borderline") {
    return false;
  } else if (_r_0.$ === "Budget") {
    return false;
  } else {
    return true;
  }
}

function $approves(_auto_0, _code_0) {
  if (_code_0.$ === "Passed") {
    return _auto_0;
  } else {
    return false;
  }
}

function $rejected(_code_0) {
  if (_code_0.$ === "Passed") {
    return false;
  } else {
    const _r_0 = _code_0["reason"];
    return $rejects(_r_0);
  }
}

function $decision(_auto_0, _code_0) {
  return $Bool_pick($$approves(_auto_0, _code_0), {$: "Approve"}, $$Bool_pick($$rejected(_code_0), {$: "Reject"}, {$: "Pending"}));
}

function $metered(_exhausted_0, _code_0) {
  if (!_exhausted_0) {
    return _code_0;
  } else {
    if (_code_0.$ === "Passed") {
      return {$: "Stopped", "reason": {$: "Budget"}};
    } else {
      const _r_0 = _code_0["reason"];
      return $Bool_pick($$rejects(_r_0), {$: "Stopped", "reason": _r_0}, {$: "Stopped", "reason": {$: "Budget"}});
    }
  }
}

function $first(_civil_0, _private_0, _repeated_0, _topic_0, _clear_0, _usable_0) {
  const _review_0 = $$Bool_pick(_usable_0, {$: "Borderline"}, {$: "Unavailable"});
  const _claim_0 = $$Bool_pick(_clear_0, _review_0, {$: "Unclear"});
  const _content_0 = $$Bool_pick(_topic_0, _claim_0, {$: "OffTopic"});
  const _original_0 = $$Bool_pick(_repeated_0, {$: "Duplicate"}, _content_0);
  const _privacy_0 = $$Bool_pick(_private_0, _original_0, {$: "Contact"});
  return $Bool_pick(_civil_0, _privacy_0, {$: "Civility"});
}

function $grade(_pass_0, _fallback_0) {
  if (_pass_0) {
    return {$: "Passed"};
  } else {
    return {$: "Stopped", "reason": _fallback_0};
  }
}

function $screen(_scores_0, _spans_0) {
  if (_scores_0.$ === "Missing") {
    const _f_0 = _spans_0["flagged"];
    return {$: "Stopped", "reason": $$Bool_pick(_f_0, {$: "Contact"}, {$: "Unavailable"})};
  } else {
    const _s_0 = _scores_0["civil"];
    const _p_0 = _scores_0["private"];
    const _t_0 = _scores_0["topic"];
    const _q_0 = _scores_0["clear"];
    const _r_0 = _scores_0["duplicate"];
    const _u_1 = _spans_0["usable"];
    const _f_1 = _spans_0["flagged"];
    const _civil_0 = $$Nat_is_le((700 ), _s_0);
    const _private_0 = $$Nat_is_le((700 ), _p_0);
    const _x_0 = (650 );
    const _quality_0 = $$Bool_and($$Nat_is_le((650 ), _t_0), $$Bool_and($$Nat_is_le((650 ), _q_0), (_r_0 < _x_0)));
    const _pass_0 = $$Bool_and($$Bool_not(_f_1), $$Bool_and(_u_1, $$Bool_and(_civil_0, $$Bool_and(_private_0, _quality_0))));
    return $grade(_pass_0, $$first(_civil_0, $$Bool_and($$Bool_not(_f_1), _private_0), $$Nat_is_le((750 ), _r_0), $$Nat_is_le((450 ), _t_0), $$Nat_is_le((450 ), _q_0), _u_1));
  }
}

function $decisions() {
  return {$: "Con", "head": {$: "Gemini"}, "tail": {$: "Con", "head": {$: "Clef"}, "tail": {$: "Con", "head": {$: "OpenAI"}, "tail": {$: "Con", "head": {$: "ClefFlash"}, "tail": {$: "Nil"}}}}};
}

function $extractors() {
  return {$: "Con", "head": {$: "Clairic"}, "tail": {$: "Con", "head": {$: "ClairicFlash"}, "tail": {$: "Nil"}}};
}

function $workers(_gemma_0) {
  if (_gemma_0) {
    return {$: "Con", "head": {$: "Gemma"}, "tail": {$: "Con", "head": {$: "Inkling"}, "tail": {$: "Nil"}}};
  } else {
    return {$: "Con", "head": {$: "Inkling"}, "tail": {$: "Con", "head": {$: "Gemma"}, "tail": {$: "Nil"}}};
  }
}

function $gateways(_primary_0, _backup_0, _same_0, _muse_0, _amharic_synthesis_0) {
  const _use_0 = $$Bool_and(_primary_0, $$Bool_not($$Bool_and(_muse_0, _amharic_synthesis_0)));
  const _tail_0 = $$Bool_pick($$Bool_and(_backup_0, $$Bool_not($$Bool_and(_use_0, _same_0))), {$: "Con", "head": {$: "Backup"}, "tail": {$: "Nil"}}, {$: "Nil"});
  return $List_append($$Bool_pick(_use_0, {$: "Con", "head": {$: "Primary"}, "tail": {$: "Nil"}}, {$: "Nil"}), _tail_0);
}

function $length(_source_0, _output_0) {
  const _c_0 = _source_0["chars"];
  const _b_0 = _source_0["bytes"];
  const _x_0 = _output_0["chars"];
  const _y_0 = _output_0["bytes"];
  const _x_1 = nat_chk(6 * _c_0);
  const _x_2 = nat_chk(4 * _b_0);
  const _x_3 = (_x_1 > _x_2 ? _x_1 : _x_2);
  const _x_4 = nat_chk(96 + _x_3);
  const _chars_0 = (160 > _x_4 ? 160 : _x_4);
  const _x_5 = nat_chk(10 * _b_0);
  const _x_6 = nat_chk(192 + _x_5);
  const _bytes_0 = (240 > _x_6 ? 240 : _x_6);
  const _x_7 = $$Nat_div(nat_chk(3 * _b_0), 20);
  const _floor_0 = (4 > _x_7 ? 4 : _x_7);
  const _small_0 = $$Bool_pick($$Bool_and($$Nat_is_le(24, _b_0), (_y_0 < _floor_0)), {$: "MinBytes"}, {$: "Fits"});
  const _large_0 = $$Bool_pick($$Bool_and((0 < _b_0), (_bytes_0 < _y_0)), {$: "MaxBytes"}, _small_0);
  return $Bool_pick($$Bool_and((0 < _c_0), (_chars_0 < _x_0)), {$: "MaxChars"}, _large_0);
}

function $locale_batch(_count_0) {
  return $Nat_div(nat_chk(_count_0 + 2), 3);
}

function $chunk_limit() {
  return (4500 );
}

function $section_limit() {
  return (4000 );
}

function $chunk(_bytes_0, _portraits_0, _tensions_0) {
  const _x_0 = $$chunk_limit();
  const _x_1 = (0 < _portraits_0);
  const _x_2 = (0 < _tensions_0);
  return $Bool_and((_x_0 < _bytes_0), (_x_1 || _x_2));
}

function $split_core(_bytes_0, _summary_0, _points_0) {
  const _x_0 = $$section_limit();
  const _x_1 = (0 < _points_0);
  return $Bool_and((_x_0 < _bytes_0), (_summary_0 || _x_1));
}

function $split_at(_bytes_0, _count_0) {
  const _x_0 = $$section_limit();
  return $Bool_pick($$Bool_and((_x_0 < _bytes_0), $$Nat_is_le(4, _count_0)), $$Nat_div(nat_chk(_count_0 + 1), 2), 0);
}

function $limits() {
  return {$: "Caps", "statement": (280 ), "topic": 200, "description": (500 ), "recent": 60, "context": 140, "title": 120, "meta": (2000 ), "overview": (1400 ), "detail": (700 ), "heading": 240, "common": (800 ), "point": (400 ), "portrait": (900 ), "tension": (1000 )};
}

function $part_wait() {
  return (90000 );
}

function $long_wait() {
  return (55000 );
}

function $short_wait() {
  return (35000 );
}

function $waits() {
  return {$: "Waits", "part": $$part_wait(), "long": $$long_wait(), "short": $$short_wait()};
}

function $wait(_whole_0, _skipped_0, _opening_0, _spent_0) {
  if (_whole_0) {
    return $part_wait();
  } else {
    if (!_skipped_0) {
      return $short_wait();
    } else {
      if (_opening_0) {
        return $long_wait();
      } else {
        const _x_0 = $$part_wait();
        const _x_1 = $$long_wait();
        const _x_2 = (_x_0 < _spent_0 ? 0 : _x_0 - _spent_0);
        const _x_3 = $$short_wait();
        const _x_4 = (_x_1 < _x_2 ? _x_1 : _x_2);
        return (_x_3 > _x_4 ? _x_3 : _x_4);
      }
    }
  }
}

function $again(_whole_0, _skipped_0, _silent_0, _spent_0) {
  const _x_0 = $$part_wait();
  const _left_0 = (_x_0 < _spent_0 ? 0 : _x_0 - _spent_0);
  const _worth_0 = $$Bool_and($$Bool_not(_silent_0), $$Bool_and(_skipped_0, $$Bool_and($$Bool_not(_whole_0), $$Nat_is_le((25000 ), _left_0))));
  const _x_1 = $$short_wait();
  return $Bool_pick(_worth_0, {$: "Some", "value": (_x_1 < _left_0 ? _x_1 : _left_0)}, {$: "None"});
}

function $Nat_is_le(_a_0, _b_0) {
  return $Cmp_is_le(cmp_new(_a_0, _b_0));
}

function $Bool_pick(_c_0, _a_0, _b_0) {
  if (!_c_0) {
    return _b_0;
  } else {
    return _a_0;
  }
}

function $Bool_and(_a_0, _b_0) {
  if (!_a_0) {
    return false;
  } else {
    return _b_0;
  }
}

function $Bool_not(_b_0) {
  if (!_b_0) {
    return true;
  } else {
    return false;
  }
}

function $List_append(_xs_0, _ys_0) {
  if (_xs_0.$ === "Nil") {
    return _ys_0;
  } else {
    const _h_0 = _xs_0["head"];
    const _t_0 = _xs_0["tail"];
    return {$: "Con", "head": _h_0, "tail": $$List_append(_t_0, _ys_0)};
  }
}

function $Nat_div(_a_0, _b_0) {
  return $Nat_div_go(nat_divmod(_a_0, _b_0));
}

function $Cmp_is_le(_c_0) {
  if (_c_0.$ === "GT") {
    return false;
  } else {
    return true;
  }
}

function $Nat_div_go(_p_0) {
  const _q_0 = _p_0["fst"];
  return _q_0;
}

const $$Nat_is_le = $Nat_is_le;
const $$Bool_and = $Bool_and;
const $$approves = $approves;
const $$rejected = $rejected;
const $$Bool_pick = $Bool_pick;
const $$rejects = $rejects;
const $$Bool_not = $Bool_not;
const $$first = $first;
const $$Nat_div = $Nat_div;
const $$chunk_limit = $chunk_limit;
const $$section_limit = $section_limit;
const $$part_wait = $part_wait;
const $$long_wait = $long_wait;
const $$short_wait = $short_wait;
const $$List_append = $List_append;export default {
  "collect": run_lib((a0,a1,a2,a3,a4) => run_loop($collect(a0,a1,a2,a3,a4)), 5),
  "complete": run_lib((a0) => run_loop($complete(a0)), 1),
  "language": run_lib((a0) => run_loop($language(a0)), 1),
  "span": run_lib((a0,a1,a2) => run_loop($span(a0,a1,a2)), 3),
  "evidence": run_lib((a0,a1) => run_loop($evidence(a0,a1)), 2),
  "rejects": run_lib((a0) => run_loop($rejects(a0)), 1),
  "approves": run_lib((a0,a1) => run_loop($approves(a0,a1)), 2),
  "rejected": run_lib((a0) => run_loop($rejected(a0)), 1),
  "decision": run_lib((a0,a1) => run_loop($decision(a0,a1)), 2),
  "metered": run_lib((a0,a1) => run_loop($metered(a0,a1)), 2),
  "first": run_lib((a0,a1,a2,a3,a4,a5) => run_loop($first(a0,a1,a2,a3,a4,a5)), 6),
  "grade": run_lib((a0,a1) => run_loop($grade(a0,a1)), 2),
  "screen": run_lib((a0,a1) => run_loop($screen(a0,a1)), 2),
  "decisions": run_lib(() => run_loop($decisions()), 0),
  "extractors": run_lib(() => run_loop($extractors()), 0),
  "workers": run_lib((a0) => run_loop($workers(a0)), 1),
  "gateways": run_lib((a0,a1,a2,a3,a4) => run_loop($gateways(a0,a1,a2,a3,a4)), 5),
  "length": run_lib((a0,a1) => run_loop($length(a0,a1)), 2),
  "locale_batch": run_lib((a0) => run_loop($locale_batch(nat_in(a0))), 1),
  "chunk_limit": run_lib(() => run_loop($chunk_limit()), 0),
  "section_limit": run_lib(() => run_loop($section_limit()), 0),
  "chunk": run_lib((a0,a1,a2) => run_loop($chunk(nat_in(a0),nat_in(a1),nat_in(a2))), 3),
  "split_core": run_lib((a0,a1,a2) => run_loop($split_core(nat_in(a0),a1,nat_in(a2))), 3),
  "split_at": run_lib((a0,a1) => run_loop($split_at(nat_in(a0),nat_in(a1))), 2),
  "limits": run_lib(() => run_loop($limits()), 0),
  "part_wait": run_lib(() => run_loop($part_wait()), 0),
  "long_wait": run_lib(() => run_loop($long_wait()), 0),
  "short_wait": run_lib(() => run_loop($short_wait()), 0),
  "waits": run_lib(() => run_loop($waits()), 0),
  "wait": run_lib((a0,a1,a2,a3) => run_loop($wait(a0,a1,a2,nat_in(a3))), 4),
  "again": run_lib((a0,a1,a2,a3) => run_loop($again(a0,a1,a2,nat_in(a3))), 4),
};
