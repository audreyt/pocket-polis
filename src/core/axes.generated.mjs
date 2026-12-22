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

function $lean(_code_0, _l_0, _p_0, _raise_0) {
  if (_code_0 == 0) {
    const _v_0 = _l_0["value"];
    const _m_0 = _l_0["share"];
    const _a_0 = _p_0["up"];
    const _b_0 = _p_0["down"];
    const _x_0 = nat_chk(_raise_0 + _raise_0);
    const _x_1 = nat_chk(_v_0 + _m_0);
    return {$: "Pull", "up": nat_chk(_a_0 + _x_0), "down": nat_chk(_b_0 + _x_1)};
  } else if (_code_0 == 1) {
    const _m_1 = _l_0["share"];
    const _a_1 = _p_0["up"];
    const _b_1 = _p_0["down"];
    return {$: "Pull", "up": nat_chk(_a_1 + _raise_0), "down": nat_chk(_b_1 + _m_1)};
  } else {
    const _v_2 = _l_0["value"];
    const _m_2 = _l_0["share"];
    const _a_2 = _p_0["up"];
    const _b_2 = _p_0["down"];
    const _x_2 = nat_chk(_v_2 + _raise_0);
    const _x_3 = nat_chk(_m_2 + _raise_0);
    return {$: "Pull", "up": nat_chk(_a_2 + _x_2), "down": nat_chk(_b_2 + _x_3)};
  }
}

function $weigh(_r_0, _code_0, _p_0, _raise_0) {
  const _t_0 = _r_0["fst"];
  const _l_0 = _r_0["snd"];
  return {$: "Reading", "levels": _t_0, "pull": $$lean(_code_0, _l_0, _p_0, _raise_0)};
}

function $read($0, $1, $2) {
  for (;;) {
    {
      const _row_0 = $0;
      const _raise_0 = $1;
      const _s_0 = $2;
      if (_row_0.$ === "Nil") {
        return _s_0;
      } else {
        const _t_0 = _row_0["head"];
        const _j_0 = _t_0["col"];
        const _code_0 = _t_0["code"];
        const _rest_0 = _row_0["tail"];
        const _t_1 = _s_0["levels"];
        const _p_0 = _s_0["pull"];
        $0 = _rest_0;
        $1 = _raise_0;
        $2 = $$weigh(tup_new(_t_1, _t_1[_j_0 & _t_1.length - 1]), _code_0, _p_0, _raise_0);
        continue;
      }
    }
  }
}

function $cancel(_p_0) {
  const _a_0 = _p_0["up"];
  const _b_0 = _p_0["down"];
  return {$: "Pull", "up": (_a_0 < _b_0 ? 0 : _a_0 - _b_0), "down": (_b_0 < _a_0 ? 0 : _b_0 - _a_0)};
}

function $add(_code_0, _s_0, _p_0) {
  if (_code_0 == 0) {
    const _a_0 = _s_0["up"];
    const _b_0 = _s_0["down"];
    const _c_0 = _s_0["seen_up"];
    const _d_0 = _s_0["seen_down"];
    const _u_0 = _p_0["up"];
    const _w_0 = _p_0["down"];
    return {$: "Sums", "up": nat_chk(_a_0 + _w_0), "down": nat_chk(_b_0 + _u_0), "seen_up": nat_chk(_c_0 + _u_0), "seen_down": nat_chk(_d_0 + _w_0)};
  } else if (_code_0 == 1) {
    const _a_1 = _s_0["up"];
    const _b_1 = _s_0["down"];
    const _c_1 = _s_0["seen_up"];
    const _d_1 = _s_0["seen_down"];
    const _u_1 = _p_0["up"];
    const _w_1 = _p_0["down"];
    return {$: "Sums", "up": _a_1, "down": _b_1, "seen_up": nat_chk(_c_1 + _u_1), "seen_down": nat_chk(_d_1 + _w_1)};
  } else {
    const _a_2 = _s_0["up"];
    const _b_2 = _s_0["down"];
    const _c_2 = _s_0["seen_up"];
    const _d_2 = _s_0["seen_down"];
    const _u_2 = _p_0["up"];
    const _w_2 = _p_0["down"];
    return {$: "Sums", "up": nat_chk(_a_2 + _u_2), "down": nat_chk(_b_2 + _w_2), "seen_up": nat_chk(_c_2 + _u_2), "seen_down": nat_chk(_d_2 + _w_2)};
  }
}

function $credit(_r_0, _at_0, _code_0, _p_0) {
  const _t_0 = _r_0["fst"];
  const _s_0 = _r_0["snd"];
  const _x_0 = $$add(_code_0, _s_0, _p_0);
  return (_t_0[_at_0 & _t_0.length - 1] = _x_0, _t_0);
}

function $write($0, $1, $2) {
  for (;;) {
    {
      const _row_0 = $0;
      const _p_0 = $1;
      const _t_0 = $2;
      if (_row_0.$ === "Nil") {
        return _t_0;
      } else {
        const _t_1 = _row_0["head"];
        const _j_0 = _t_1["col"];
        const _code_0 = _t_1["code"];
        const _rest_0 = _row_0["tail"];
        $0 = _rest_0;
        $1 = _p_0;
        $2 = $$credit(tup_new(_t_0, _t_0[_j_0 & _t_0.length - 1]), _j_0, _code_0, _p_0);
        continue;
      }
    }
  }
}

function $person(_row_0, _s_0, _t_0) {
  const _levels_0 = _s_0["levels"];
  const _p_0 = _s_0["pull"];
  return {$: "Pass", "levels": _levels_0, "sums": $$write(_row_0, $$cancel(_p_0), _t_0)};
}

function $everybody($0, $1, $2) {
  for (;;) {
    {
      const _people_0 = $0;
      const _raise_0 = $1;
      const _s_0 = $2;
      if (_people_0.$ === "Nil") {
        return _s_0;
      } else {
        const _row_0 = _people_0["head"];
        const _rest_0 = _people_0["tail"];
        const _levels_0 = _s_0["levels"];
        const _sums_0 = _s_0["sums"];
        $0 = _rest_0;
        $1 = _raise_0;
        $2 = $$person(_row_0, $$read(_row_0, _raise_0, {$: "Reading", "levels": _levels_0, "pull": {$: "Pull", "up": 0, "down": 0}}), _sums_0);
        continue;
      }
    }
  }
}

function $corrected(_x_0, _e_0) {
  const _v_0 = Math.fround(_x_0 + _e_0);
  const _x_1 = Math.fround(_v_0 - _x_0);
  return {$: "Term", "value": _v_0, "error": Math.fround(_e_0 - _x_1)};
}

function $plus(_a_0, _b_0) {
  const _x_0 = _a_0["value"];
  const _ex_0 = _a_0["error"];
  const _y_0 = _b_0["value"];
  const _ey_0 = _b_0["error"];
  const _s_0 = Math.fround(_x_0 + _y_0);
  const _z_0 = Math.fround(_s_0 - _x_0);
  const _x_1 = Math.fround(_s_0 - _z_0);
  const _x_2 = Math.fround(_x_0 - _x_1);
  const _x_3 = Math.fround(_y_0 - _z_0);
  const _x_4 = Math.fround(_x_2 + _x_3);
  const _x_5 = Math.fround(_ex_0 + _ey_0);
  return $corrected(_s_0, Math.fround(_x_4 + _x_5));
}

function $minus(_a_0, _b_0) {
  const _y_0 = _b_0["value"];
  const _ey_0 = _b_0["error"];
  return $plus(_a_0, {$: "Term", "value": (-_y_0), "error": (-_ey_0)});
}

function $high(_x_0) {
  const _s_0 = Math.fround(_x_0 * 4097);
  const _x_1 = Math.fround(_s_0 - _x_0);
  return Math.fround(_s_0 - _x_1);
}

function $times(_a_0, _b_0) {
  const _x_0 = _a_0["value"];
  const _ex_0 = _a_0["error"];
  const _y_0 = _b_0["value"];
  const _ey_0 = _b_0["error"];
  const _p_0 = Math.fround(_x_0 * _y_0);
  const _u_0 = $$high(_x_0);
  const _v_0 = $$high(_y_0);
  const _dx_0 = Math.fround(_x_0 - _u_0);
  const _dy_0 = Math.fround(_y_0 - _v_0);
  const _x_1 = Math.fround(_u_0 * _v_0);
  const _x_2 = Math.fround(_x_1 - _p_0);
  const _x_3 = Math.fround(_u_0 * _dy_0);
  const _x_4 = Math.fround(_x_2 + _x_3);
  const _x_5 = Math.fround(_dx_0 * _v_0);
  const _x_6 = Math.fround(_x_4 + _x_5);
  const _x_7 = Math.fround(_dx_0 * _dy_0);
  const _error_0 = Math.fround(_x_6 + _x_7);
  const _x_8 = Math.fround(_x_0 * _ey_0);
  const _x_9 = Math.fround(_error_0 + _x_8);
  const _x_10 = Math.fround(_y_0 * _ex_0);
  return $corrected(_p_0, Math.fround(_x_9 + _x_10));
}

function $leading(_t_0) {
  const _x_0 = _t_0["value"];
  return _x_0;
}

function $dot($0, $1, $2) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _ys_0 = $1;
      const _s_0 = $2;
      if (_xs_0.$ === "Con") {
        const _x_0 = _xs_0["head"];
        const _xt_0 = _xs_0["tail"];
        if (_ys_0.$ === "Con") {
          const _y_0 = _ys_0["head"];
          const _yt_0 = _ys_0["tail"];
          $0 = _xt_0;
          $1 = _yt_0;
          $2 = $$plus(_s_0, $$times(_x_0, _y_0));
          continue;
        } else {
          return _s_0;
        }
      } else {
        return _s_0;
      }
    }
  }
}

function $subtract(_xs_0, _ys_0, _scale_0) {
  if (_xs_0.$ === "Con") {
    const _x_0 = _xs_0["head"];
    const _xt_0 = _xs_0["tail"];
    if (_ys_0.$ === "Con") {
      const _y_0 = _ys_0["head"];
      const _yt_0 = _ys_0["tail"];
      return {$: "Con", "head": $$minus(_x_0, $$times(_scale_0, _y_0)), "tail": $$subtract(_xt_0, _yt_0, _scale_0)};
    } else {
      return {$: "Con", "head": _x_0, "tail": _xt_0};
    }
  } else {
    return _xs_0;
  }
}

function $deflate(_v_0, _axis_0) {
  return $subtract(_v_0, _axis_0, $$dot(_v_0, _axis_0, {$: "Term", "value": 0, "error": 0}));
}

function $unit(_xs_0, _norm_0) {
  if (_xs_0.$ === "Nil") {
    return {$: "Nil"};
  } else {
    const _x_0 = _xs_0["head"];
    const _rest_0 = _xs_0["tail"];
    return {$: "Con", "head": $$times(_x_0, _norm_0), "tail": $$unit(_rest_0, _norm_0)};
  }
}

function $change($0, $1, $2) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _ys_0 = $1;
      const _acc_0 = $2;
      if (_xs_0.$ === "Con") {
        const _x_0 = _xs_0["head"];
        const _xt_0 = _xs_0["tail"];
        if (_ys_0.$ === "Con") {
          const _y_0 = _ys_0["head"];
          const _yt_0 = _ys_0["tail"];
          const _x_1 = $$leading($$minus(_x_0, _y_0));
          const _x_2 = Math.fround(Math.abs(_x_1));
          $0 = _xt_0;
          $1 = _yt_0;
          $2 = Math.fround(_acc_0 + _x_2);
          continue;
        } else {
          return _acc_0;
        }
      } else {
        return _acc_0;
      }
    }
  }
}

function $strongest($0, $1) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _best_0 = $1;
      if (_xs_0.$ === "Nil") {
        return _best_0;
      } else {
        const _t_0 = _xs_0["head"];
        const _x_0 = _t_0["value"];
        const _rest_0 = _xs_0["tail"];
        const _x_1 = Math.fround(Math.abs(_x_0));
        const _x_2 = Math.fround(Math.abs(_best_0));
        $0 = _rest_0;
        $1 = $$Bool_pick((_x_1 > _x_2), _x_0, _best_0);
        continue;
      }
    }
  }
}

function $initial(_draws_0) {
  if (_draws_0.$ === "Nil") {
    return {$: "Nil"};
  } else {
    const _x_0 = _draws_0["head"];
    const _rest_0 = _draws_0["tail"];
    return {$: "Con", "head": $$minus(_x_0, {$: "Term", "value": 0.5, "error": 0}), "tail": $$initial(_rest_0)};
  }
}

function $nothing() {
  return {$: "Term", "value": 0, "error": 0};
}

function $signed(_a_0, _b_0) {
  const _x_0 = (_a_0 < _b_0 ? 0 : _a_0 - _b_0);
  const _x_1 = (_b_0 < _a_0 ? 0 : _b_0 - _a_0);
  const _x_2 = Math.fround(_x_0 );
  const _x_3 = Math.fround(_x_1 );
  return Math.fround(_x_2 - _x_3);
}

function $count_of(_x_0) {
  const _x_1 = Math.fround(_x_0 / 65536);
  const _high_half_0 = Math.fround(Math.floor(_x_1));
  const _x_2 = (_high_half_0 >= 1 && _high_half_0 < 4294967296 ? Math.floor(_high_half_0) : 0);
  const _x_3 = (_x_2 );
  const _x_4 = (65536 );
  const _x_5 = Math.fround(_high_half_0 * 65536);
  const _x_6 = Math.fround(_x_0 - _x_5);
  const _x_7 = (_x_6 >= 1 && _x_6 < 4294967296 ? Math.floor(_x_6) : 0);
  const _x_8 = nat_chk(_x_3 * _x_4);
  const _x_9 = (_x_7 );
  return nat_chk(_x_8 + _x_9);
}

function $exact(_n_0) {
  const _x_0 = Math.fround(_n_0 );
  return {$: "Term", "value": _x_0, "error": $$signed(_n_0, $$count_of(_x_0))};
}

function $balance(_up_0, _down_0) {
  return $minus($$exact((_up_0 < _down_0 ? 0 : _up_0 - _down_0)), $$exact((_down_0 < _up_0 ? 0 : _down_0 - _up_0)));
}

function $moved_by(_n_0, _y_0) {
  const _x_0 = $$count_of($$F32_max(_y_0, 0));
  const _x_1 = nat_chk(_n_0 + _x_0);
  const _x_2 = $$count_of($$F32_max((-_y_0), 0));
  return (_x_1 < _x_2 ? 0 : _x_1 - _x_2);
}

function $fixed(_t_0, _fine_0, _raise_0) {
  const _x_0 = _t_0["value"];
  const _e_0 = _t_0["error"];
  const _y_0 = Math.fround(_x_0 * _fine_0);
  const _whole_0 = Math.fround(Math.floor(_y_0));
  const _x_1 = Math.fround(_y_0 - _whole_0);
  const _x_2 = Math.fround(_e_0 * _fine_0);
  return $moved_by($$moved_by(_raise_0, _whole_0), $$F32_round(Math.fround(_x_1 + _x_2)));
}

function $lift($0, $1, $2, $3, $4, $5) {
  for (;;) {
    {
      const _q_0 = $0;
      const _ms_0 = $1;
      const _i_0 = $2;
      const _fine_0 = $3;
      const _raise_0 = $4;
      const _t_0 = $5;
      if (_q_0.$ === "Con") {
        const _v_0 = _q_0["head"];
        const _vt_0 = _q_0["tail"];
        if (_ms_0.$ === "Con") {
          const _m_0 = _ms_0["head"];
          const _mt_0 = _ms_0["tail"];
          const _x_0 = {$: "Level", "value": $$fixed(_v_0, _fine_0, _raise_0), "share": $$fixed($$times(_m_0, _v_0), _fine_0, _raise_0)};
          $0 = _vt_0;
          $1 = _mt_0;
          $2 = ((_i_0 + 1) >>> 0);
          $3 = _fine_0;
          $4 = _raise_0;
          $5 = (_t_0[_i_0 & _t_0.length - 1] = _x_0, _t_0);
          continue;
        } else {
          return _t_0;
        }
      } else {
        return _t_0;
      }
    }
  }
}

function $shrink(_t_0, _by_0) {
  const _x_0 = _t_0["value"];
  const _e_0 = _t_0["error"];
  return {$: "Term", "value": Math.fround(_x_0 * _by_0), "error": Math.fround(_e_0 * _by_0)};
}

function $column(_s_0, _mean_0, _by_0) {
  const _a_0 = _s_0["up"];
  const _b_0 = _s_0["down"];
  const _c_0 = _s_0["seen_up"];
  const _d_0 = _s_0["seen_down"];
  return $shrink($$minus($$balance(_a_0, _b_0), $$times(_mean_0, $$balance(_c_0, _d_0))), _by_0);
}

function $prepend(_r_0, _mean_0, _by_0, _xs_0) {
  const _t_0 = _r_0["fst"];
  const _s_0 = _r_0["snd"];
  return {$: "Columns", "sums": _t_0, "values": {$: "Con", "head": $$column(_s_0, _mean_0, _by_0), "tail": _xs_0}};
}

function $collect($0, $1, $2, $3) {
  for (;;) {
    {
      const _back_0 = $0;
      const _i_0 = $1;
      const _by_0 = $2;
      const _state_0 = $3;
      if (_back_0.$ === "Nil") {
        return _state_0;
      } else {
        const _m_0 = _back_0["head"];
        const _rest_0 = _back_0["tail"];
        const _t_0 = _state_0["sums"];
        const _xs_0 = _state_0["values"];
        $0 = _rest_0;
        $1 = ((_i_0 - 1) >>> 0);
        $2 = _by_0;
        $3 = $$prepend(tup_new(_t_0, _t_0[_i_0 & _t_0.length - 1]), _m_0, _by_0, _xs_0);
        continue;
      }
    }
  }
}

function $sums_of(_p_0) {
  const _sums_0 = _p_0["sums"];
  return {$: "Columns", "sums": _sums_0, "values": {$: "Nil"}};
}

function $values_of(_c_0) {
  const _xs_0 = _c_0["values"];
  return _xs_0;
}

function $product(_votes_0, _q_0) {
  const _people_0 = _votes_0["people"];
  const _means_0 = _votes_0["means"];
  const _back_0 = _votes_0["back"];
  const _depth_0 = _votes_0["depth"];
  const _last_0 = _votes_0["last"];
  const _fine_0 = _votes_0["fine"];
  const _raise_0 = nat_chk(_fine_0 + _fine_0);
  const _one_0 = Math.fround(_fine_0 );
  const _levels_0 = $$lift(_q_0, _means_0, 0, _one_0, _raise_0, array_new(_depth_0, {$: "Level", "value": 0, "share": 0}, 1));
  const _sums_0 = array_new(_depth_0, {$: "Sums", "up": 0, "down": 0, "seen_up": 0, "seen_down": 0}, 2);
  return $values_of($$collect(_back_0, _last_0, Math.fround(1 / _one_0), $$sums_of($$everybody(_people_0, _raise_0, {$: "Pass", "levels": _levels_0, "sums": _sums_0}))));
}

function $scaled(_tiny_0, _v_0, _square_0, _length_0) {
  if (_tiny_0) {
    return {$: "Direction", "vector": {$: "Nil"}, "length": $$nothing()};
  } else {
    const _inv_0 = Math.fround(1 / _length_0);
    const _r_0 = {$: "Term", "value": _inv_0, "error": 0};
    const _err_0 = $$leading($$minus({$: "Term", "value": 1, "error": 0}, $$times(_square_0, $$times(_r_0, _r_0))));
    const _x_0 = Math.fround(0.5 * _inv_0);
    const _s_0 = $$corrected(_inv_0, Math.fround(_x_0 * _err_0));
    return {$: "Direction", "vector": $$unit(_v_0, _s_0), "length": $$times(_square_0, _s_0)};
  }
}

function $normal(_v_0) {
  const _square_0 = $$dot(_v_0, _v_0, $$nothing());
  const _x_0 = $$leading(_square_0);
  const _length_0 = Math.fround(Math.sqrt(_x_0));
  return $scaled((_length_0 < 9.999999960041972e-13), _v_0, _square_0, _length_0);
}

function $vector(_u_0) {
  const _v_0 = _u_0["vector"];
  return _v_0;
}

function $sweep($0, $1) {
  for (;;) {
    {
      const _basis_0 = $0;
      const _v_0 = $1;
      if (_basis_0.$ === "Nil") {
        return _v_0;
      } else {
        const _q_0 = _basis_0["head"];
        const _rest_0 = _basis_0["tail"];
        $0 = _rest_0;
        $1 = $$deflate(_v_0, _q_0);
        continue;
      }
    }
  }
}

function $small(_own_0, _links_0, _ys_0, _carry_0) {
  if (_own_0.$ === "Con") {
    const _a_0 = _own_0["head"];
    const _at_0 = _own_0["tail"];
    if (_links_0.$ === "Con") {
      const _b_0 = _links_0["head"];
      const _bt_0 = _links_0["tail"];
      if (_ys_0.$ === "Con") {
        const _y_0 = _ys_0["head"];
        const _t_0 = _ys_0["tail"];
        if (_t_0.$ === "Con") {
          const _z_0 = _t_0["head"];
          const _yt_0 = _t_0["tail"];
          return {$: "Con", "head": $$plus($$plus($$times(_a_0, _y_0), _carry_0), $$times(_b_0, _z_0)), "tail": $$small(_at_0, _bt_0, {$: "Con", "head": _z_0, "tail": _yt_0}, $$times(_b_0, _y_0))};
        } else {
          return {$: "Con", "head": $$plus($$times(_a_0, _y_0), _carry_0), "tail": {$: "Nil"}};
        }
      } else {
        return {$: "Nil"};
      }
    } else {
      if (_ys_0.$ === "Con") {
        const _y_1 = _ys_0["head"];
        return {$: "Con", "head": $$plus($$times(_a_0, _y_1), _carry_0), "tail": {$: "Nil"}};
      } else {
        return {$: "Nil"};
      }
    }
  } else {
    return {$: "Nil"};
  }
}

function $start(_own_0) {
  if (_own_0.$ === "Nil") {
    return {$: "Nil"};
  } else {
    const _t_0 = _own_0["tail"];
    if (_t_0.$ === "Nil") {
      return {$: "Con", "head": {$: "Term", "value": 1, "error": 0}, "tail": {$: "Nil"}};
    } else {
      const _b_0 = _t_0["head"];
      const _rest_0 = _t_0["tail"];
      return {$: "Con", "head": $$nothing(), "tail": $$start({$: "Con", "head": _b_0, "tail": _rest_0})};
    }
  }
}

function $steps($0, $1, $2, $3, $4) {
  for (;;) {
    {
      const _fuel_0 = $0;
      const _done_0 = $1;
      const _own_0 = $2;
      const _links_0 = $3;
      const _y_0 = $4;
      if (_fuel_0 == 0) {
        return _y_0;
      } else {
        const _p_0 = (_fuel_0 - 1);
        if (!_done_0) {
          const _next_0 = $$vector($$normal($$small(_own_0, _links_0, _y_0, $$nothing())));
          const _x_0 = $$change(_next_0, _y_0, 0);
          $0 = _p_0;
          $1 = (_x_0 < 1.000000013351432e-10);
          $2 = _own_0;
          $3 = _links_0;
          $4 = _next_0;
          continue;
        } else {
          return _y_0;
        }
      }
    }
  }
}

function $moved(_next_0, _old_0) {
  if (_next_0.$ === "Nil") {
    return 0;
  } else {
    const _x_0 = _next_0["head"];
    const _rest_0 = _next_0["tail"];
    const _x_1 = $$leading(_x_0);
    return $change(_rest_0, _old_0, Math.fround(Math.abs(_x_1)));
  }
}

function $extend(_u_0, _basis_0, _own_0, _links_0, _y_0) {
  const _v_0 = _u_0["vector"];
  const _l_0 = _u_0["length"];
  return {$: "Space", "basis": {$: "Con", "head": _v_0, "tail": _basis_0}, "own": _own_0, "links": {$: "Con", "head": _l_0, "tail": _links_0}, "y": _y_0};
}

function $ended(_u_0) {
  const _v_0 = _u_0["vector"];
  return $List_is_empty(_v_0);
}

function $grow($0, $1, $2, $3, $4) {
  for (;;) {
    {
      const _fuel_0 = $0;
      const _done_0 = $1;
      const _votes_0 = $2;
      const _other_0 = $3;
      const _s_0 = $4;
      if (_fuel_0 == 0) {
        return _s_0;
      } else {
        const _p_0 = (_fuel_0 - 1);
        if (!_done_0) {
          const _t_0 = _s_0["basis"];
          if (_t_0.$ === "Con") {
            const _q_0 = _t_0["head"];
            const _rest_0 = _t_0["tail"];
            const _own_0 = _s_0["own"];
            const _links_0 = _s_0["links"];
            const _y_0 = _s_0["y"];
            const _basis_0 = {$: "Con", "head": _q_0, "tail": _rest_0};
            const _w_0 = $$deflate($$product(_votes_0, _q_0), _other_0);
            const _mine_0 = {$: "Con", "head": $$dot(_w_0, _q_0, $$nothing()), "tail": _own_0};
            const _u_0 = $$normal($$sweep(_basis_0, $$sweep(_basis_0, _w_0)));
            const _next_0 = $$steps((300 ), false, _mine_0, _links_0, $$start(_mine_0));
            const _x_0 = $$moved(_next_0, _y_0);
            const _x_1 = $$ended(_u_0);
            const _x_2 = (_x_0 < 9.99999993922529e-9);
            $0 = _p_0;
            $1 = (_x_1 || _x_2);
            $2 = _votes_0;
            $3 = _other_0;
            $4 = $$extend(_u_0, _basis_0, _mine_0, _links_0, _next_0);
            continue;
          } else {
            const _own_1 = _s_0["own"];
            const _links_1 = _s_0["links"];
            const _y_1 = _s_0["y"];
            return {$: "Space", "basis": _t_0, "own": _own_1, "links": _links_1, "y": _y_1};
          }
        } else {
          return _s_0;
        }
      }
    }
  }
}

function $sum(_xs_0, _ys_0) {
  if (_xs_0.$ === "Con") {
    const _x_0 = _xs_0["head"];
    const _xt_0 = _xs_0["tail"];
    if (_ys_0.$ === "Con") {
      const _y_0 = _ys_0["head"];
      const _yt_0 = _ys_0["tail"];
      return {$: "Con", "head": $$plus(_x_0, _y_0), "tail": $$sum(_xt_0, _yt_0)};
    } else {
      return {$: "Con", "head": _x_0, "tail": _xt_0};
    }
  } else {
    if (_ys_0.$ === "Nil") {
      return {$: "Nil"};
    } else {
      return _ys_0;
    }
  }
}

function $combine($0, $1, $2) {
  for (;;) {
    {
      const _basis_0 = $0;
      const _ys_0 = $1;
      const _acc_0 = $2;
      if (_basis_0.$ === "Con") {
        const _q_0 = _basis_0["head"];
        const _qt_0 = _basis_0["tail"];
        if (_ys_0.$ === "Con") {
          const _y_0 = _ys_0["head"];
          const _yt_0 = _ys_0["tail"];
          $0 = _qt_0;
          $1 = _yt_0;
          $2 = $$sum(_acc_0, $$unit(_q_0, _y_0));
          continue;
        } else {
          return _acc_0;
        }
      } else {
        return _acc_0;
      }
    }
  }
}

function $answer(_s_0) {
  const _t_0 = _s_0["basis"];
  if (_t_0.$ === "Con") {
    const _basis_0 = _t_0["tail"];
    const _y_0 = _s_0["y"];
    return $combine(_basis_0, _y_0, {$: "Nil"});
  } else {
    return {$: "Nil"};
  }
}

function $upright(_v_0) {
  const _x_0 = $$strongest(_v_0, 0);
  return $unit(_v_0, {$: "Term", "value": $$Bool_pick((_x_0 < 0), (-1), 1), "error": 0});
}

function $axis(_votes_0, _limit_0, _draws_0, _other_0) {
  const _first_0 = $$vector($$normal($$deflate($$initial(_draws_0), _other_0)));
  return $upright($$vector($$normal($$deflate($$answer($$grow(_limit_0, false, _votes_0, _other_0, {$: "Space", "basis": {$: "Con", "head": _first_0, "tail": {$: "Nil"}}, "own": {$: "Nil"}, "links": {$: "Nil"}, "y": {$: "Nil"}})), _other_0))));
}

function $axes(_votes_0, _limit_0, _x_0, _y_0) {
  const _a_0 = $$axis(_votes_0, _limit_0, _x_0, {$: "Nil"});
  return {$: "Axes", "x": _a_0, "y": $$axis(_votes_0, _limit_0, _y_0, _a_0)};
}

function $Bool_pick(_c_0, _a_0, _b_0) {
  if (!_c_0) {
    return _b_0;
  } else {
    return _a_0;
  }
}

function $F32_max(_a_0, _b_0) {
  return $Bool_pick((_a_0 < _b_0), _b_0, _a_0);
}

function $F32_round(_a_0) {
  const _f_0 = Math.fround(Math.floor(_a_0));
  const _x_0 = Math.fround(_a_0 - _f_0);
  const _x_1 = $$Bool_pick((_x_0 >= 0.5), 1, 0);
  const _r_0 = Math.fround(_f_0 + _x_1);
  return $F32_round_zero(_a_0, _r_0, (_r_0 === 0));
}

function $List_is_empty(_xs_0) {
  if (_xs_0.$ === "Nil") {
    return true;
  } else {
    return false;
  }
}

function $F32_round_zero(_a_0, _r_0, _zero_0) {
  if (_zero_0) {
    return Math.fround(_a_0 * 0);
  } else {
    return _r_0;
  }
}

const $$lean = $lean;
const $$weigh = $weigh;
const $$add = $add;
const $$credit = $credit;
const $$cancel = $cancel;
const $$write = $write;
const $$read = $read;
const $$person = $person;
const $$high = $high;
const $$times = $times;
const $$plus = $plus;
const $$minus = $minus;
const $$subtract = $subtract;
const $$dot = $dot;
const $$unit = $unit;
const $$leading = $leading;
const $$Bool_pick = $Bool_pick;
const $$initial = $initial;
const $$count_of = $count_of;
const $$signed = $signed;
const $$exact = $exact;
const $$F32_max = $F32_max;
const $$moved_by = $moved_by;
const $$F32_round = $F32_round;
const $$fixed = $fixed;
const $$balance = $balance;
const $$column = $column;
const $$prepend = $prepend;
const $$lift = $lift;
const $$everybody = $everybody;
const $$sums_of = $sums_of;
const $$collect = $collect;
const $$nothing = $nothing;
const $$corrected = $corrected;
const $$deflate = $deflate;
const $$small = $small;
const $$start = $start;
const $$normal = $normal;
const $$vector = $vector;
const $$change = $change;
const $$product = $product;
const $$sweep = $sweep;
const $$steps = $steps;
const $$ended = $ended;
const $$moved = $moved;
const $$extend = $extend;
const $$sum = $sum;
const $$strongest = $strongest;
const $$grow = $grow;
const $$answer = $answer;
const $$axis = $axis;export default {
  "lean": run_lib((a0,a1,a2,a3) => run_loop($lean(nat_in(a0),a1,a2,nat_in(a3))), 4),
  "weigh": run_lib((a0,a1,a2,a3) => run_loop($weigh(a0,nat_in(a1),a2,nat_in(a3))), 4),
  "read": run_lib((a0,a1,a2) => run_loop($read(a0,nat_in(a1),a2)), 3),
  "cancel": run_lib((a0) => run_loop($cancel(a0)), 1),
  "add": run_lib((a0,a1,a2) => run_loop($add(nat_in(a0),a1,a2)), 3),
  "credit": run_lib((a0,a1,a2,a3) => run_loop($credit(a0,a1 >>> 0,nat_in(a2),a3)), 4),
  "write": run_lib((a0,a1,a2) => run_loop($write(a0,a1,a2)), 3),
  "person": run_lib((a0,a1,a2) => run_loop($person(a0,a1,a2)), 3),
  "everybody": run_lib((a0,a1,a2) => run_loop($everybody(a0,nat_in(a1),a2)), 3),
  "corrected": run_lib((a0,a1) => run_loop($corrected(Math.fround(a0),Math.fround(a1))), 2),
  "plus": run_lib((a0,a1) => run_loop($plus(a0,a1)), 2),
  "minus": run_lib((a0,a1) => run_loop($minus(a0,a1)), 2),
  "high": run_lib((a0) => run_loop($high(Math.fround(a0))), 1),
  "times": run_lib((a0,a1) => run_loop($times(a0,a1)), 2),
  "leading": run_lib((a0) => run_loop($leading(a0)), 1),
  "dot": run_lib((a0,a1,a2) => run_loop($dot(a0,a1,a2)), 3),
  "subtract": run_lib((a0,a1,a2) => run_loop($subtract(a0,a1,a2)), 3),
  "deflate": run_lib((a0,a1) => run_loop($deflate(a0,a1)), 2),
  "unit": run_lib((a0,a1) => run_loop($unit(a0,a1)), 2),
  "change": run_lib((a0,a1,a2) => run_loop($change(a0,a1,Math.fround(a2))), 3),
  "strongest": run_lib((a0,a1) => run_loop($strongest(a0,Math.fround(a1))), 2),
  "initial": run_lib((a0) => run_loop($initial(a0)), 1),
  "nothing": run_lib(() => run_loop($nothing()), 0),
  "signed": run_lib((a0,a1) => run_loop($signed(nat_in(a0),nat_in(a1))), 2),
  "count_of": run_lib((a0) => run_loop($count_of(Math.fround(a0))), 1),
  "exact": run_lib((a0) => run_loop($exact(nat_in(a0))), 1),
  "balance": run_lib((a0,a1) => run_loop($balance(nat_in(a0),nat_in(a1))), 2),
  "moved_by": run_lib((a0,a1) => run_loop($moved_by(nat_in(a0),Math.fround(a1))), 2),
  "fixed": run_lib((a0,a1,a2) => run_loop($fixed(a0,Math.fround(a1),nat_in(a2))), 3),
  "lift": run_lib((a0,a1,a2,a3,a4,a5) => run_loop($lift(a0,a1,a2 >>> 0,Math.fround(a3),nat_in(a4),a5)), 6),
  "shrink": run_lib((a0,a1) => run_loop($shrink(a0,Math.fround(a1))), 2),
  "column": run_lib((a0,a1,a2) => run_loop($column(a0,a1,Math.fround(a2))), 3),
  "prepend": run_lib((a0,a1,a2,a3) => run_loop($prepend(a0,a1,Math.fround(a2),a3)), 4),
  "collect": run_lib((a0,a1,a2,a3) => run_loop($collect(a0,a1 >>> 0,Math.fround(a2),a3)), 4),
  "sums_of": run_lib((a0) => run_loop($sums_of(a0)), 1),
  "values_of": run_lib((a0) => run_loop($values_of(a0)), 1),
  "product": run_lib((a0,a1) => run_loop($product(a0,a1)), 2),
  "scaled": run_lib((a0,a1,a2,a3) => run_loop($scaled(a0,a1,a2,Math.fround(a3))), 4),
  "normal": run_lib((a0) => run_loop($normal(a0)), 1),
  "vector": run_lib((a0) => run_loop($vector(a0)), 1),
  "sweep": run_lib((a0,a1) => run_loop($sweep(a0,a1)), 2),
  "small": run_lib((a0,a1,a2,a3) => run_loop($small(a0,a1,a2,a3)), 4),
  "start": run_lib((a0) => run_loop($start(a0)), 1),
  "steps": run_lib((a0,a1,a2,a3,a4) => run_loop($steps(nat_in(a0),a1,a2,a3,a4)), 5),
  "moved": run_lib((a0,a1) => run_loop($moved(a0,a1)), 2),
  "extend": run_lib((a0,a1,a2,a3,a4) => run_loop($extend(a0,a1,a2,a3,a4)), 5),
  "ended": run_lib((a0) => run_loop($ended(a0)), 1),
  "grow": run_lib((a0,a1,a2,a3,a4) => run_loop($grow(nat_in(a0),a1,a2,a3,a4)), 5),
  "sum": run_lib((a0,a1) => run_loop($sum(a0,a1)), 2),
  "combine": run_lib((a0,a1,a2) => run_loop($combine(a0,a1,a2)), 3),
  "answer": run_lib((a0) => run_loop($answer(a0)), 1),
  "upright": run_lib((a0) => run_loop($upright(a0)), 1),
  "axis": run_lib((a0,a1,a2,a3) => run_loop($axis(a0,nat_in(a1),a2,a3)), 4),
  "axes": run_lib((a0,a1,a2,a3) => run_loop($axes(a0,nat_in(a1),a2,a3)), 4),
};
