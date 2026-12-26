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

function $one(_b_0) {
  if (_b_0.$ === "Agree") {
    return {$: "Count", "agrees": 1, "disagrees": 0, "passes": 0};
  } else if (_b_0.$ === "Disagree") {
    return {$: "Count", "agrees": 0, "disagrees": 1, "passes": 0};
  } else {
    return {$: "Count", "agrees": 0, "disagrees": 0, "passes": 1};
  }
}

function $zero() {
  return {$: "Count", "agrees": 0, "disagrees": 0, "passes": 0};
}

function $same(_x_0, _y_0) {
  if (_x_0.$ === "Agree") {
    if (_y_0.$ === "Agree") {
      return true;
    } else {
      return false;
    }
  } else if (_x_0.$ === "Disagree") {
    if (_y_0.$ === "Disagree") {
      return true;
    } else {
      return false;
    }
  } else {
    if (_y_0.$ === "Pass") {
      return true;
    } else {
      return false;
    }
  }
}

function $changes(_before_0, _now_0) {
  if (_before_0.$ === "None") {
    return true;
  } else {
    const _b_0 = _before_0["value"];
    return $Bool_not($$same(_b_0, _now_0));
  }
}

function $plus(_x_0, _y_0) {
  const _a_0 = _x_0["agrees"];
  const _b_0 = _x_0["disagrees"];
  const _c_0 = _x_0["passes"];
  const _d_0 = _y_0["agrees"];
  const _e_0 = _y_0["disagrees"];
  const _f_0 = _y_0["passes"];
  return {$: "Count", "agrees": nat_chk(_a_0 + _d_0), "disagrees": nat_chk(_b_0 + _e_0), "passes": nat_chk(_c_0 + _f_0)};
}

function $minus(_x_0, _y_0) {
  const _a_0 = _x_0["agrees"];
  const _b_0 = _x_0["disagrees"];
  const _c_0 = _x_0["passes"];
  const _d_0 = _y_0["agrees"];
  const _e_0 = _y_0["disagrees"];
  const _f_0 = _y_0["passes"];
  return {$: "Count", "agrees": (_a_0 < _d_0 ? 0 : _a_0 - _d_0), "disagrees": (_b_0 < _e_0 ? 0 : _b_0 - _e_0), "passes": (_c_0 < _f_0 ? 0 : _c_0 - _f_0)};
}

function $gain(_now_0) {
  return $one(_now_0);
}

function $loss(_before_0) {
  if (_before_0.$ === "None") {
    return {$: "Count", "agrees": 0, "disagrees": 0, "passes": 0};
  } else {
    const _b_0 = _before_0["value"];
    return $one(_b_0);
  }
}

function $next_version(_stored_0, _changed_0) {
  return $Bool_pick(_changed_0, nat_chk(_stored_0 + 1), _stored_0);
}

function $after_flush(_current_0, _acked_0) {
  return $Bool_pick($$Nat_is_eq(_current_0, _acked_0), {$: "ClearDirty"}, {$: "KeepDirty"});
}

function $accept_summary(_accepted_0, _incoming_0) {
  return $Bool_pick($$Nat_is_gt(_incoming_0, _accepted_0), {$: "Apply"}, $$Bool_pick($$Nat_is_eq(_incoming_0, _accepted_0), {$: "Duplicate"}, {$: "Stale"}));
}

function $apply_decision(_dec_0, _slot_0, _incoming_ver_0, _incoming_tally_0) {
  if (_dec_0.$ === "Apply") {
    return {$: "SlotState", "ver": _incoming_ver_0, "tally": _incoming_tally_0};
  } else if (_dec_0.$ === "Duplicate") {
    return _slot_0;
  } else {
    return _slot_0;
  }
}

function $apply_summary(_slot_0, _incoming_ver_0, _incoming_tally_0) {
  const _ver_0 = _slot_0["ver"];
  const _tally_0 = _slot_0["tally"];
  return $apply_decision($$accept_summary(_ver_0, _incoming_ver_0), {$: "SlotState", "ver": _ver_0, "tally": _tally_0}, _incoming_ver_0, _incoming_tally_0);
}

function $sum_tallies(_ts_0) {
  if (_ts_0.$ === "Nil") {
    return {$: "Count", "agrees": 0, "disagrees": 0, "passes": 0};
  } else {
    const _t_0 = _ts_0["head"];
    const _rest_0 = _ts_0["tail"];
    return $plus(_t_0, $$sum_tallies(_rest_0));
  }
}

function $Bool_not(_b_0) {
  if (!_b_0) {
    return true;
  } else {
    return false;
  }
}

function $Bool_pick(_c_0, _a_0, _b_0) {
  if (!_c_0) {
    return _b_0;
  } else {
    return _a_0;
  }
}

function $Nat_is_eq(_a_0, _b_0) {
  return $Cmp_is_eq(cmp_new(_a_0, _b_0));
}

function $Nat_is_gt(_a_0, _b_0) {
  return $Cmp_is_gt(cmp_new(_a_0, _b_0));
}

function $Cmp_is_eq(_c_0) {
  if (_c_0.$ === "EQ") {
    return true;
  } else {
    return false;
  }
}

function $Cmp_is_gt(_c_0) {
  if (_c_0.$ === "GT") {
    return true;
  } else {
    return false;
  }
}

const $$same = $same;
const $$Nat_is_eq = $Nat_is_eq;
const $$Nat_is_gt = $Nat_is_gt;
const $$Bool_pick = $Bool_pick;
const $$accept_summary = $accept_summary;
const $$sum_tallies = $sum_tallies;export default {
  "one": run_lib((a0) => run_loop($one(a0)), 1),
  "zero": run_lib(() => run_loop($zero()), 0),
  "same": run_lib((a0,a1) => run_loop($same(a0,a1)), 2),
  "changes": run_lib((a0,a1) => run_loop($changes(a0,a1)), 2),
  "plus": run_lib((a0,a1) => run_loop($plus(a0,a1)), 2),
  "minus": run_lib((a0,a1) => run_loop($minus(a0,a1)), 2),
  "gain": run_lib((a0) => run_loop($gain(a0)), 1),
  "loss": run_lib((a0) => run_loop($loss(a0)), 1),
  "next_version": run_lib((a0,a1) => run_loop($next_version(nat_in(a0),a1)), 2),
  "after_flush": run_lib((a0,a1) => run_loop($after_flush(nat_in(a0),nat_in(a1))), 2),
  "accept_summary": run_lib((a0,a1) => run_loop($accept_summary(nat_in(a0),nat_in(a1))), 2),
  "apply_decision": run_lib((a0,a1,a2,a3) => run_loop($apply_decision(a0,a1,nat_in(a2),a3)), 4),
  "apply_summary": run_lib((a0,a1,a2) => run_loop($apply_summary(a0,nat_in(a1),a2)), 3),
  "sum_tallies": run_lib((a0) => run_loop($sum_tallies(a0)), 1),
};
