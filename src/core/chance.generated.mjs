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

function $left(_b_0) {
  const _a_0 = _b_0["agrees"];
  const _d_0 = _b_0["disagrees"];
  const _p_0 = _b_0["passes"];
  const _x_0 = nat_chk(_d_0 + _a_0);
  return nat_chk(_p_0 + _x_0);
}

function $after_agree(_disagree_0) {
  if (_disagree_0) {
    return {$: "Disagree"};
  } else {
    return {$: "Pass"};
  }
}

function $kind(_agree_0, _disagree_0) {
  if (_agree_0) {
    return {$: "Agree"};
  } else {
    return $after_agree(_disagree_0);
  }
}

function $vote(_b_0, _i_0) {
  const _a_0 = _b_0["agrees"];
  const _d_0 = _b_0["disagrees"];
  const _x_0 = nat_chk(_d_0 + _a_0);
  return $kind((_i_0 < _a_0), (_i_0 < _x_0));
}

function $less(_n_0) {
  if (_n_0 == 0) {
    return 0;
  } else {
    const _p_0 = (_n_0 - 1);
    return _p_0;
  }
}

function $take(_v_0, _b_0) {
  if (_v_0.$ === "Agree") {
    const _a_0 = _b_0["agrees"];
    const _d_0 = _b_0["disagrees"];
    const _p_0 = _b_0["passes"];
    return {$: "Box", "agrees": $$less(_a_0), "disagrees": _d_0, "passes": _p_0};
  } else if (_v_0.$ === "Disagree") {
    const _a_1 = _b_0["agrees"];
    const _d_1 = _b_0["disagrees"];
    const _p_1 = _b_0["passes"];
    return {$: "Box", "agrees": _a_1, "disagrees": $$less(_d_1), "passes": _p_1};
  } else {
    const _a_2 = _b_0["agrees"];
    const _d_2 = _b_0["disagrees"];
    const _p_2 = _b_0["passes"];
    return {$: "Box", "agrees": _a_2, "disagrees": _d_2, "passes": $$less(_p_2)};
  }
}

function $hand(_v_0, _b_0) {
  return {$: "Dealt", "vote": _v_0, "rest": $$take(_v_0, _b_0)};
}

function $deal(_b_0, _number_0) {
  return $hand($$vote(_b_0, $$Nat_mod(_number_0, $$left(_b_0))), _b_0);
}

function $none() {
  return {$: "Luck", "deals": 0, "first": 0, "second": 0};
}

function $matches(_dealt_0, _real_0) {
  return $Bool_not((_dealt_0 < _real_0));
}

function $more(_n_0, _one_0) {
  if (_one_0) {
    return nat_chk(_n_0 + 1);
  } else {
    return _n_0;
  }
}

function $count(_l_0, _first_0, _second_0) {
  const _n_0 = _l_0["deals"];
  const _f_0 = _l_0["first"];
  const _s_0 = _l_0["second"];
  return {$: "Luck", "deals": nat_chk(_n_0 + 1), "first": $$more(_f_0, _first_0), "second": $$more(_s_0, _second_0)};
}

function $enough() {
  return 99;
}

function $allowance(_shown_0) {
  if (_shown_0) {
    return 9;
  } else {
    return 0;
  }
}

function $beaten(_matched_0, _shown_0) {
  return $Nat_is_le(_matched_0, $$allowance(_shown_0));
}

function $undecided(_l_0, _groups_0) {
  const _n_0 = _l_0["deals"];
  const _f_0 = _l_0["first"];
  const _x_0 = $$enough();
  return $Bool_and((_n_0 < _x_0), $$beaten(_f_0, $$Nat_is_ge(_groups_0, 2)));
}

function $supported(_first_0, _second_0) {
  if (_first_0) {
    if (_second_0) {
      return 5;
    } else {
      return 2;
    }
  } else {
    return 1;
  }
}

function $most(_l_0, _groups_0) {
  const _n_0 = _l_0["deals"];
  const _f_0 = _l_0["first"];
  const _s_0 = _l_0["second"];
  return $supported($$Bool_and($$Nat_is_ge(_n_0, $$enough()), $$beaten(_f_0, $$Nat_is_ge(_groups_0, 2))), $$beaten(_s_0, $$Nat_is_ge(_groups_0, 3)));
}

function $Nat_mod(_a_0, _b_0) {
  return $Nat_mod_go(nat_divmod(_a_0, _b_0));
}

function $Bool_not(_b_0) {
  if (!_b_0) {
    return true;
  } else {
    return false;
  }
}

function $Nat_is_le(_a_0, _b_0) {
  return $Cmp_is_le(cmp_new(_a_0, _b_0));
}

function $Bool_and(_a_0, _b_0) {
  if (!_a_0) {
    return false;
  } else {
    return _b_0;
  }
}

function $Nat_is_ge(_a_0, _b_0) {
  return $Cmp_is_ge(cmp_new(_a_0, _b_0));
}

function $Nat_mod_go(_p_0) {
  const _r_0 = _p_0["snd"];
  return _r_0;
}

function $Cmp_is_le(_c_0) {
  if (_c_0.$ === "GT") {
    return false;
  } else {
    return true;
  }
}

function $Cmp_is_ge(_c_0) {
  if (_c_0.$ === "LT") {
    return false;
  } else {
    return true;
  }
}

const $$less = $less;
const $$take = $take;
const $$left = $left;
const $$Nat_mod = $Nat_mod;
const $$vote = $vote;
const $$more = $more;
const $$allowance = $allowance;
const $$enough = $enough;
const $$Nat_is_ge = $Nat_is_ge;
const $$beaten = $beaten;
const $$Bool_and = $Bool_and;export default {
  "left": run_lib((a0) => run_loop($left(a0)), 1),
  "after_agree": run_lib((a0) => run_loop($after_agree(a0)), 1),
  "kind": run_lib((a0,a1) => run_loop($kind(a0,a1)), 2),
  "vote": run_lib((a0,a1) => run_loop($vote(a0,nat_in(a1))), 2),
  "less": run_lib((a0) => run_loop($less(nat_in(a0))), 1),
  "take": run_lib((a0,a1) => run_loop($take(a0,a1)), 2),
  "hand": run_lib((a0,a1) => run_loop($hand(a0,a1)), 2),
  "deal": run_lib((a0,a1) => run_loop($deal(a0,nat_in(a1))), 2),
  "none": run_lib(() => run_loop($none()), 0),
  "matches": run_lib((a0,a1) => run_loop($matches(Math.fround(a0),Math.fround(a1))), 2),
  "more": run_lib((a0,a1) => run_loop($more(nat_in(a0),a1)), 2),
  "count": run_lib((a0,a1,a2) => run_loop($count(a0,a1,a2)), 3),
  "enough": run_lib(() => run_loop($enough()), 0),
  "allowance": run_lib((a0) => run_loop($allowance(a0)), 1),
  "beaten": run_lib((a0,a1) => run_loop($beaten(nat_in(a0),a1)), 2),
  "undecided": run_lib((a0,a1) => run_loop($undecided(a0,nat_in(a1))), 2),
  "supported": run_lib((a0,a1) => run_loop($supported(a0,a1)), 2),
  "most": run_lib((a0,a1) => run_loop($most(a0,nat_in(a1))), 2),
};
