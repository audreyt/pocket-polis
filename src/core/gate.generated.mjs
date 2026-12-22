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

function $vote(_closed_0, _stored_0, _sent_0) {
  return $Bool_pick($$Nat_is_gt(_sent_0, _stored_0), {$: "Reopen"}, $$Bool_pick(_closed_0, {$: "Closed"}, $$Bool_pick((_sent_0 < _stored_0), {$: "Stale"}, {$: "Accept"})));
}

function $install(_stored_0, _incoming_0) {
  return $Nat_is_ge(_incoming_0, _stored_0);
}

function $revoked(_open_0, _shard_0, _stored_0, _expected_0) {
  const _x_0 = $$Bool_not(_open_0);
  const _x_1 = $$Bool_pick(_shard_0, (_expected_0 < _stored_0), $$Bool_not($$Nat_is_eq(_expected_0, _stored_0)));
  return (_x_0 || _x_1);
}

function $full(_existing_0, _count_0, _cap_0) {
  return $Bool_and($$Bool_not(_existing_0), $$Nat_is_ge(_count_0, _cap_0));
}

function $overflow(_count_0, _cap_0) {
  return $Nat_is_gt(_count_0, _cap_0);
}

function $scope(_exempt_0, _identified_0) {
  return $Bool_pick(_exempt_0, {$: "Exempt"}, $$Bool_pick(_identified_0, {$: "WithNetwork"}, {$: "Local"}));
}

function $creation_full(_hour_0, _day_0) {
  const _x_0 = $$full(false, _hour_0, 10);
  const _x_1 = $$full(false, _day_0, 50);
  return (_x_0 || _x_1);
}

function $admission_cap(_override_0, _verified_0) {
  if (_override_0 == 0) {
    return $Bool_pick(_verified_0, 120, 12);
  } else {
    return _override_0;
  }
}

function $charge(_reset_0, _used_0, _cap_0) {
  return $Bool_pick($$full(false, _used_0, _cap_0), {$: "Blocked"}, {$: "Charge", "reset": _reset_0, "count": nat_chk(_used_0 + 1)});
}

function $window(_age_0, _width_0, _used_0, _cap_0) {
  return $Bool_pick((_age_0 < _width_0), $$charge(false, _used_0, _cap_0), $$charge(true, 0, _cap_0));
}

function $reserve(_q_0, _age_0, _used_0) {
  if (_q_0.$ === "Burst") {
    const _width_0 = _q_0["width"];
    const _limit_0 = _q_0["limit"];
    return $window(_age_0, _width_0, _used_0, _limit_0);
  } else if (_q_0.$ === "Admission") {
    const _limit_1 = _q_0["limit"];
    return $window(_age_0, (600000 ), _used_0, _limit_1);
  } else if (_q_0.$ === "Author") {
    return $window(_age_0, (300000 ), _used_0, 3);
  } else if (_q_0.$ === "Network") {
    return $window(_age_0, (300000 ), _used_0, 5);
  } else if (_q_0.$ === "Hour") {
    return $window(_age_0, (3600000 ), _used_0, 3);
  } else {
    return $window(_age_0, (86400000 ), _used_0, 8);
  }
}

function $author_full(_total_0) {
  return $full(false, _total_0, 10);
}

function $rotate(_age_0, _width_0) {
  const _x_0 = (_age_0 < _width_0 ? 0 : _age_0 - _width_0);
  return $Bool_pick((_age_0 < _width_0), {$: "Keep"}, $$Bool_pick((_x_0 < _width_0), {$: "Slide"}, {$: "Restart"}));
}

function $round_up(_parts_0) {
  const _q_0 = _parts_0["fst"];
  const _r_0 = _parts_0["snd"];
  const _x_0 = $$Bool_pick($$Nat_is_gt(_r_0, 0), 1, 0);
  return nat_chk(_q_0 + _x_0);
}

function $ceiling(_n_0, _d_0) {
  return $round_up(nat_divmod(_n_0, _d_0));
}

function $rate(_allowed_0, _count_0, _left_0) {
  if (_allowed_0) {
    return {$: "RateResult", "allowed": true, "count": nat_chk(_count_0 + 1), "retry": 0};
  } else {
    const _x_0 = $$ceiling(_left_0, (1000 ));
    return {$: "RateResult", "allowed": false, "count": _count_0, "retry": (1 > _x_0 ? 1 : _x_0)};
  }
}

function $weighted(_load_0, _left_0, _width_0) {
  const _current_0 = _load_0["current"];
  const _previous_0 = _load_0["previous"];
  const _limit_0 = _load_0["limit"];
  const _gap_0 = (_limit_0 < _current_0 ? 0 : _limit_0 - _current_0);
  const _numerator_0 = nat_chk(_previous_0 * _left_0);
  const _x_0 = (_gap_0 < _previous_0 ? _gap_0 : _previous_0);
  const _x_1 = nat_chk(_x_0 * _width_0);
  const _x_2 = $$Nat_is_gt(_gap_0, _previous_0);
  const _x_3 = (_numerator_0 < _x_1);
  const _fits_0 = (_x_2 || _x_3);
  const _x_4 = $$ceiling(_numerator_0, _width_0);
  return $rate(_fits_0, nat_chk(_current_0 + _x_4), _left_0);
}

function $expected(_mode_0) {
  if (_mode_0.$ === "Off") {
    const _automatic_0 = _mode_0["automatic"];
    return $Bool_pick(_automatic_0, {$: "Approved"}, {$: "Pending"});
  } else if (_mode_0.$ === "Assist") {
    return {$: "Pending"};
  } else {
    return {$: "Approved"};
  }
}

function $target(_changed_0, _decision_0, _mode_0) {
  if (_changed_0) {
    return {$: "Pending"};
  } else {
    if (_decision_0.$ === "Reject") {
      return {$: "Rejected"};
    } else if (_decision_0.$ === "Refer") {
      return {$: "Pending"};
    } else if (_decision_0.$ === "Approve") {
      if (_mode_0.$ === "Assist") {
        return {$: "Pending"};
      } else {
        return {$: "Approved"};
      }
    } else {
      if (_mode_0.$ === "Off") {
        const _automatic_0 = _mode_0["automatic"];
        return $expected({$: "Off", "automatic": _automatic_0});
      } else {
        return {$: "Pending"};
      }
    }
  }
}

function $status_cap(_s_0) {
  if (_s_0.$ === "Rejected") {
    return 200;
  } else {
    return (500 );
  }
}

function $status_full(_s_0, _count_0) {
  if (_s_0.$ === "Rejected") {
    return false;
  } else if (_s_0.$ === "Approved") {
    return $full(false, _count_0, $$status_cap({$: "Approved"}));
  } else {
    return $full(false, _count_0, $$status_cap({$: "Pending"}));
  }
}

function $prune_rejected(_count_0) {
  return $overflow(_count_0, $$status_cap({$: "Rejected"}));
}

function $human(_approve_0) {
  return $Bool_pick(_approve_0, {$: "Approved"}, {$: "Rejected"});
}

function $delay(_failures_0) {
  return TAB_0[Math.min(_failures_0, 5)];
}

function $trip(_failures_0) {
  return $Nat_is_ge(_failures_0, 5);
}

function $circuit_open(_now_0, _until_0) {
  return (_now_0 < _until_0);
}

function $translation_attempts(_pinned_0) {
  return $Bool_pick(_pinned_0, 1, 2);
}

function $enough_groups(_clustered_0, _groups_0) {
  return $Bool_and($$Nat_is_ge(_clustered_0, 4), $$Nat_is_ge(_groups_0, 2));
}

function $can_synthesize(_clustered_0, _groups_0, _statements_0) {
  return $Bool_and($$enough_groups(_clustered_0, _groups_0), $$Nat_is_ge(_statements_0, 3));
}

function $blocks(_claim_0, _cooldown_0) {
  if (_claim_0.$ === "Absent") {
    return false;
  } else if (_claim_0.$ === "Malformed") {
    return true;
  } else {
    const _age_0 = _claim_0["age"];
    const _future_0 = _claim_0["future"];
    const _x_0 = (_age_0 < _cooldown_0);
    return (_future_0 || _x_0);
  }
}

function $math_interval(_votes_0) {
  const _x_0 = (13000 );
  const _x_1 = (2000 );
  const _x_2 = (_votes_0 < _x_0 ? _votes_0 : _x_0);
  return nat_chk(_x_1 + _x_2);
}

function $adaptive_delay(_votes_0) {
  const _x_0 = (10000 );
  const _steps_0 = $$Nat_div((_votes_0 < _x_0 ? _votes_0 : _x_0), (500 ));
  const _x_1 = (1000 );
  const _x_2 = (10000 );
  const _x_3 = nat_chk(_steps_0 * _x_1);
  return $Bool_pick((_votes_0 < 200), (2000 ), nat_chk(_x_2 + _x_3));
}

function $moved(_a_0, _b_0) {
  const _x_0 = $$Nat_is_ge((_a_0 < _b_0 ? 0 : _a_0 - _b_0), 3);
  const _x_1 = $$Nat_is_ge((_b_0 < _a_0 ? 0 : _b_0 - _a_0), 3);
  return (_x_0 || _x_1);
}

function $max_defer() {
  return (60000 );
}

function $refresh(_before_0, _after_0, _age_0) {
  const _v_0 = _before_0["votes"];
  const _p_0 = _before_0["participants"];
  const _s_0 = _before_0["statements"];
  const _w_0 = _after_0["votes"];
  const _q_0 = _after_0["participants"];
  const _t_0 = _after_0["statements"];
  const _threshold_0 = $$Bool_and((_p_0 < 3), $$Nat_is_ge(_q_0, 3));
  const _x_0 = $$moved(_v_0, _w_0);
  const _x_1 = $$moved(_p_0, _q_0);
  const _changed_0 = (_x_0 || _x_1);
  const _x_2 = $$Nat_is_ge(_age_0, $$max_defer());
  const _x_3 = (_changed_0 || _x_2);
  const _x_4 = (_t_0 < _s_0);
  const _x_5 = (_threshold_0 || _x_3);
  return (_x_4 || _x_5);
}

function $Bool_pick(_c_0, _a_0, _b_0) {
  if (!_c_0) {
    return _b_0;
  } else {
    return _a_0;
  }
}

function $Nat_is_gt(_a_0, _b_0) {
  return $Cmp_is_gt(cmp_new(_a_0, _b_0));
}

function $Nat_is_ge(_a_0, _b_0) {
  return $Cmp_is_ge(cmp_new(_a_0, _b_0));
}

function $Bool_not(_b_0) {
  if (!_b_0) {
    return true;
  } else {
    return false;
  }
}

function $Nat_is_eq(_a_0, _b_0) {
  return $Cmp_is_eq(cmp_new(_a_0, _b_0));
}

function $Bool_and(_a_0, _b_0) {
  if (!_a_0) {
    return false;
  } else {
    return _b_0;
  }
}

function $Nat_div(_a_0, _b_0) {
  return $Nat_div_go(nat_divmod(_a_0, _b_0));
}

function $Cmp_is_gt(_c_0) {
  if (_c_0.$ === "GT") {
    return true;
  } else {
    return false;
  }
}

function $Cmp_is_ge(_c_0) {
  if (_c_0.$ === "LT") {
    return false;
  } else {
    return true;
  }
}

function $Cmp_is_eq(_c_0) {
  if (_c_0.$ === "EQ") {
    return true;
  } else {
    return false;
  }
}

function $Nat_div_go(_p_0) {
  const _q_0 = _p_0["fst"];
  return _q_0;
}

const $$Nat_is_gt = $Nat_is_gt;
const $$Bool_pick = $Bool_pick;
const $$Bool_not = $Bool_not;
const $$Nat_is_eq = $Nat_is_eq;
const $$Nat_is_ge = $Nat_is_ge;
const $$full = $full;
const $$charge = $charge;
const $$ceiling = $ceiling;
const $$status_cap = $status_cap;
const $$enough_groups = $enough_groups;
const $$Nat_div = $Nat_div;
const $$Bool_and = $Bool_and;
const $$moved = $moved;
const $$max_defer = $max_defer;
const TAB_0 = [0, 5, 10, 20, 40, 600];export default {
  "vote": run_lib((a0,a1,a2) => run_loop($vote(a0,nat_in(a1),nat_in(a2))), 3),
  "install": run_lib((a0,a1) => run_loop($install(nat_in(a0),nat_in(a1))), 2),
  "revoked": run_lib((a0,a1,a2,a3) => run_loop($revoked(a0,a1,nat_in(a2),nat_in(a3))), 4),
  "full": run_lib((a0,a1,a2) => run_loop($full(a0,nat_in(a1),nat_in(a2))), 3),
  "overflow": run_lib((a0,a1) => run_loop($overflow(nat_in(a0),nat_in(a1))), 2),
  "scope": run_lib((a0,a1) => run_loop($scope(a0,a1)), 2),
  "creation_full": run_lib((a0,a1) => run_loop($creation_full(nat_in(a0),nat_in(a1))), 2),
  "admission_cap": run_lib((a0,a1) => run_loop($admission_cap(nat_in(a0),a1)), 2),
  "charge": run_lib((a0,a1,a2) => run_loop($charge(a0,nat_in(a1),nat_in(a2))), 3),
  "window": run_lib((a0,a1,a2,a3) => run_loop($window(nat_in(a0),nat_in(a1),nat_in(a2),nat_in(a3))), 4),
  "reserve": run_lib((a0,a1,a2) => run_loop($reserve(a0,nat_in(a1),nat_in(a2))), 3),
  "author_full": run_lib((a0) => run_loop($author_full(nat_in(a0))), 1),
  "rotate": run_lib((a0,a1) => run_loop($rotate(nat_in(a0),nat_in(a1))), 2),
  "round_up": run_lib((a0) => run_loop($round_up(a0)), 1),
  "ceiling": run_lib((a0,a1) => run_loop($ceiling(nat_in(a0),nat_in(a1))), 2),
  "rate": run_lib((a0,a1,a2) => run_loop($rate(a0,nat_in(a1),nat_in(a2))), 3),
  "weighted": run_lib((a0,a1,a2) => run_loop($weighted(a0,nat_in(a1),nat_in(a2))), 3),
  "expected": run_lib((a0) => run_loop($expected(a0)), 1),
  "target": run_lib((a0,a1,a2) => run_loop($target(a0,a1,a2)), 3),
  "status_cap": run_lib((a0) => run_loop($status_cap(a0)), 1),
  "status_full": run_lib((a0,a1) => run_loop($status_full(a0,nat_in(a1))), 2),
  "prune_rejected": run_lib((a0) => run_loop($prune_rejected(nat_in(a0))), 1),
  "human": run_lib((a0) => run_loop($human(a0)), 1),
  "delay": run_lib((a0) => run_loop($delay(nat_in(a0))), 1),
  "trip": run_lib((a0) => run_loop($trip(nat_in(a0))), 1),
  "circuit_open": run_lib((a0,a1) => run_loop($circuit_open(nat_in(a0),nat_in(a1))), 2),
  "translation_attempts": run_lib((a0) => run_loop($translation_attempts(a0)), 1),
  "enough_groups": run_lib((a0,a1) => run_loop($enough_groups(nat_in(a0),nat_in(a1))), 2),
  "can_synthesize": run_lib((a0,a1,a2) => run_loop($can_synthesize(nat_in(a0),nat_in(a1),nat_in(a2))), 3),
  "blocks": run_lib((a0,a1) => run_loop($blocks(a0,nat_in(a1))), 2),
  "math_interval": run_lib((a0) => run_loop($math_interval(nat_in(a0))), 1),
  "adaptive_delay": run_lib((a0) => run_loop($adaptive_delay(nat_in(a0))), 1),
  "moved": run_lib((a0,a1) => run_loop($moved(nat_in(a0),nat_in(a1))), 2),
  "max_defer": run_lib(() => run_loop($max_defer()), 0),
  "refresh": run_lib((a0,a1,a2) => run_loop($refresh(a0,a1,nat_in(a2))), 3),
};
