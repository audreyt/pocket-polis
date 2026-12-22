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

function $observe(_a_0, _b_0, _t_0) {
  const _n_0 = _t_0["seen"];
  const _x_0 = _t_0["left"];
  const _y_0 = _t_0["right"];
  const _xy_0 = _t_0["product"];
  const _x_1 = nat_chk(_a_0 * _b_0);
  return {$: "Counts", "seen": nat_chk(_n_0 + 1), "left": nat_chk(_a_0 + _x_0), "right": nat_chk(_b_0 + _y_0), "product": nat_chk(_x_1 + _xy_0)};
}

function $strips(_row_0) {
  if (_row_0.$ === "Nil") {
    return {$: "Nil"};
  } else {
    const _v_0 = _row_0["head"];
    const _tail_0 = _row_0["tail"];
    return {$: "Con", "head": {$: "Strip", "first": _v_0, "partners": {$: "Con", "head": _v_0, "tail": _tail_0}}, "tail": $$strips(_tail_0)};
  }
}

function $record(_r_0, _at_0, _a_0, _b_0) {
  const _table_0 = _r_0["fst"];
  const _t_0 = _r_0["snd"];
  const _x_0 = $$observe(_a_0, _b_0, _t_0);
  return (_table_0[_at_0 & _table_0.length - 1] = _x_0, _table_0);
}

function $pairs($0, $1, $2, $3) {
  for (;;) {
    {
      const _row_0 = $0;
      const _base_0 = $1;
      const _a_0 = $2;
      const _table_0 = $3;
      if (_row_0.$ === "Nil") {
        return _table_0;
      } else {
        const _t_0 = _row_0["head"];
        const _j_0 = _t_0["col"];
        const _b_0 = _t_0["code"];
        const _tail_0 = _row_0["tail"];
        const _at_0 = ((_base_0 + _j_0) >>> 0);
        $0 = _tail_0;
        $1 = _base_0;
        $2 = _a_0;
        $3 = $$record(tup_new(_table_0, _table_0[_at_0 & _table_0.length - 1]), _at_0, _a_0, _b_0);
        continue;
      }
    }
  }
}

function $together($0, $1, $2) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _width_0 = $1;
      const _table_0 = $2;
      if (_xs_0.$ === "Nil") {
        return _table_0;
      } else {
        const _t_0 = _xs_0["head"];
        const _t_1 = _t_0["first"];
        const _i_0 = _t_1["col"];
        const _a_0 = _t_1["code"];
        const _row_0 = _t_0["partners"];
        const _rest_0 = _xs_0["tail"];
        $0 = _rest_0;
        $1 = _width_0;
        $2 = $$pairs(_row_0, (Math.imul(_i_0, _width_0) >>> 0), _a_0, _table_0);
        continue;
      }
    }
  }
}

function $everyone($0, $1, $2) {
  for (;;) {
    {
      const _rows_0 = $0;
      const _width_0 = $1;
      const _table_0 = $2;
      if (_rows_0.$ === "Nil") {
        return _table_0;
      } else {
        const _row_0 = _rows_0["head"];
        const _rest_0 = _rows_0["tail"];
        $0 = _rest_0;
        $1 = _width_0;
        $2 = $$together($$strips(_row_0), _width_0, _table_0);
        continue;
      }
    }
  }
}

function $signed(_a_0, _b_0) {
  const _x_0 = (_a_0 < _b_0 ? 0 : _a_0 - _b_0);
  const _x_1 = (_b_0 < _a_0 ? 0 : _b_0 - _a_0);
  const _x_2 = Math.fround(_x_0 );
  const _x_3 = Math.fround(_x_1 );
  return Math.fround(_x_2 - _x_3);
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

function $covariance(_t_0, _a_0, _b_0) {
  const _n_0 = _t_0["seen"];
  const _x_0 = _t_0["left"];
  const _y_0 = _t_0["right"];
  const _z_0 = _t_0["product"];
  const _xy_0 = $$signed(nat_chk(_z_0 + _n_0), nat_chk(_x_0 + _y_0));
  const _left_0 = $$minus({$: "Term", "value": _xy_0, "error": 0}, $$times(_a_0, {$: "Term", "value": $$signed(_y_0, _n_0), "error": 0}));
  const _right_0 = $$minus({$: "Term", "value": $$signed(_x_0, _n_0), "error": 0}, $$times(_a_0, {$: "Term", "value": Math.fround(_n_0 ), "error": 0}));
  return $minus(_left_0, $$times(_b_0, _right_0));
}

function $prepend(_r_0, _a_0, _b_0, _xs_0) {
  const _t_0 = _r_0["fst"];
  const _c_0 = _r_0["snd"];
  return {$: "Line", "table": _t_0, "values": {$: "Con", "head": $$covariance(_c_0, _a_0, _b_0), "tail": _xs_0}};
}

function $line($0, $1, $2, $3, $4, $5) {
  for (;;) {
    {
      const _means_0 = $0;
      const _i_0 = $1;
      const _j_0 = $2;
      const _width_0 = $3;
      const _a_0 = $4;
      const _state_0 = $5;
      if (_means_0.$ === "Nil") {
        return _state_0;
      } else {
        const _b_0 = _means_0["head"];
        const _rest_0 = _means_0["tail"];
        const _t_0 = _state_0["table"];
        const _xs_0 = _state_0["values"];
        const _upper_0 = (_i_0 <= _j_0);
        const _x_0 = (Math.imul(_i_0, _width_0) >>> 0);
        const _x_1 = (Math.imul(_j_0, _width_0) >>> 0);
        const _at_0 = $$Bool_pick(_upper_0, ((_x_0 + _j_0) >>> 0), ((_x_1 + _i_0) >>> 0));
        $0 = _rest_0;
        $1 = _i_0;
        $2 = ((_j_0 - 1) >>> 0);
        $3 = _width_0;
        $4 = _a_0;
        $5 = $$prepend(tup_new(_t_0, _t_0[_at_0 & _t_0.length - 1]), $$Bool_pick(_upper_0, _a_0, _b_0), $$Bool_pick(_upper_0, _b_0, _a_0), _xs_0);
        continue;
      }
    }
  }
}

function $insert_line(_state_0, _xs_0) {
  const _t_0 = _state_0["table"];
  const _row_0 = _state_0["values"];
  return {$: "Square", "table": _t_0, "rows": {$: "Con", "head": _row_0, "tail": _xs_0}};
}

function $gram($0, $1, $2, $3, $4) {
  for (;;) {
    {
      const _ms_0 = $0;
      const _all_0 = $1;
      const _i_0 = $2;
      const _width_0 = $3;
      const _state_0 = $4;
      if (_ms_0.$ === "Nil") {
        const _rows_0 = _state_0["rows"];
        return _rows_0;
      } else {
        const _a_0 = _ms_0["head"];
        const _rest_0 = _ms_0["tail"];
        const _t_1 = _state_0["table"];
        const _rows_1 = _state_0["rows"];
        $0 = _rest_0;
        $1 = _all_0;
        $2 = ((_i_0 - 1) >>> 0);
        $3 = _width_0;
        $4 = $$insert_line($$line(_all_0, _i_0, ((_width_0 - 1) >>> 0), _width_0, _a_0, {$: "Line", "table": _t_1, "values": {$: "Nil"}}), _rows_1);
        continue;
      }
    }
  }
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

function $multiply($0, $1, $2) {
  for (;;) {
    {
      const _rows_0 = $0;
      const _v_0 = $1;
      const _acc_0 = $2;
      if (_rows_0.$ === "Nil") {
        return $List_reverse(_acc_0);
      } else {
        const _row_0 = _rows_0["head"];
        const _rest_0 = _rows_0["tail"];
        $0 = _rest_0;
        $1 = _v_0;
        $2 = {$: "Con", "head": $$dot(_row_0, _v_0, {$: "Term", "value": 0, "error": 0}), "tail": _acc_0};
        continue;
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

function $normalized(_tiny_0, _v_0, _square_0, _length_0) {
  if (_tiny_0) {
    return $List_replicate($$List_length(_v_0), {$: "Term", "value": 0, "error": 0});
  } else {
    const _inv_0 = Math.fround(1 / _length_0);
    const _r_0 = {$: "Term", "value": _inv_0, "error": 0};
    const _err_0 = $$leading($$minus({$: "Term", "value": 1, "error": 0}, $$times(_square_0, $$times(_r_0, _r_0))));
    const _x_0 = Math.fround(0.5 * _inv_0);
    return $unit(_v_0, $$corrected(_inv_0, Math.fround(_x_0 * _err_0)));
  }
}

function $normalize(_v_0, _axis_0) {
  const _u_0 = $$deflate(_v_0, _axis_0);
  const _square_0 = $$dot(_u_0, _u_0, {$: "Term", "value": 0, "error": 0});
  const _x_0 = $$leading(_square_0);
  const _length_0 = Math.fround(Math.sqrt(_x_0));
  return $normalized((_length_0 < 9.999999960041972e-13), _u_0, _square_0, _length_0);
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

function $power($0, $1, $2, $3, $4) {
  for (;;) {
    {
      const _fuel_0 = $0;
      const _done_0 = $1;
      const _rows_0 = $2;
      const _axis_0 = $3;
      const _v_0 = $4;
      if (_fuel_0 == 0) {
        const _x_0 = $$strongest(_v_0, 0);
        return $unit(_v_0, {$: "Term", "value": $$Bool_pick((_x_0 < 0), (-1), 1), "error": 0});
      } else {
        const _p_0 = (_fuel_0 - 1);
        if (!_done_0) {
          const _next_0 = $$normalize($$multiply(_rows_0, _v_0, {$: "Nil"}), _axis_0);
          const _x_1 = $$change(_next_0, _v_0, 0);
          $0 = _p_0;
          $1 = (_x_1 < 9.999999717180685e-10);
          $2 = _rows_0;
          $3 = _axis_0;
          $4 = _next_0;
          continue;
        } else {
          const _x_2 = $$strongest(_v_0, 0);
          return $unit(_v_0, {$: "Term", "value": $$Bool_pick((_x_2 < 0), (-1), 1), "error": 0});
        }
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

function $values(_v_0) {
  if (_v_0.$ === "Nil") {
    return {$: "Nil"};
  } else {
    const _x_0 = _v_0["head"];
    const _rest_0 = _v_0["tail"];
    return {$: "Con", "head": $$leading(_x_0), "tail": $$values(_rest_0)};
  }
}

function $blank(_depth_0) {
  return array_new(_depth_0, {$: "Counts", "seen": 0, "left": 0, "right": 0, "product": 0}, 2);
}

function $axes(_table_0, _means_0, _width_0, _x_0, _y_0) {
  const _ms_0 = $$List_reverse(_means_0);
  const _g_0 = $$gram(_ms_0, _ms_0, ((_width_0 - 1) >>> 0), _width_0, {$: "Square", "table": _table_0, "rows": {$: "Nil"}});
  const _a_0 = $$power((300 ), false, _g_0, {$: "Nil"}, $$normalize($$initial(_x_0), {$: "Nil"}));
  return {$: "Axes", "x": $$values(_a_0), "y": $$values($$power((300 ), false, _g_0, _a_0, $$normalize($$initial(_y_0), _a_0)))};
}

function $origin() {
  return {$: "Point", "x": 0, "y": 0};
}

function $distance(_p_0, _q_0) {
  const _x_0 = _p_0["x"];
  const _y_0 = _p_0["y"];
  const _u_0 = _q_0["x"];
  const _v_0 = _q_0["y"];
  const _dx_0 = Math.fround(_x_0 - _u_0);
  const _dy_0 = Math.fround(_y_0 - _v_0);
  const _x_1 = Math.fround(_dx_0 * _dx_0);
  const _x_2 = Math.fround(_dy_0 * _dy_0);
  return Math.fround(_x_1 + _x_2);
}

function $add_scaled(_p_0, _q_0, _w_0) {
  const _x_0 = _p_0["x"];
  const _y_0 = _p_0["y"];
  const _u_0 = _q_0["x"];
  const _v_0 = _q_0["y"];
  const _x_1 = Math.fround(_u_0 * _w_0);
  const _x_2 = Math.fround(_v_0 * _w_0);
  return {$: "Point", "x": Math.fround(_x_0 + _x_1), "y": Math.fround(_y_0 + _x_2)};
}

function $divide(_p_0, _w_0) {
  const _x_0 = _p_0["x"];
  const _y_0 = _p_0["y"];
  return {$: "Point", "x": Math.fround(_x_0 / _w_0), "y": Math.fround(_y_0 / _w_0)};
}

function $contribute(_r_0, _code_0, _acc_0) {
  const _model_0 = _r_0["fst"];
  const _t_0 = _r_0["snd"];
  const _mean_0 = _t_0["mean"];
  const _axis_0 = _t_0["axis"];
  const _x_0 = Math.fround(_code_0 );
  const _x_1 = Math.fround(_x_0 - 1);
  return {$: "Projection", "model": _model_0, "value": $$add_scaled(_acc_0, _axis_0, Math.fround(_x_1 - _mean_0))};
}

function $project($0, $1, $2, $3) {
  for (;;) {
    {
      const _row_0 = $0;
      const _n_0 = $1;
      const _columns_0 = $2;
      const _state_0 = $3;
      if (_row_0.$ === "Nil") {
        const _model_0 = _state_0["model"];
        const _acc_0 = _state_0["value"];
        const _x_0 = (_n_0 > 1 ? _n_0 : 1);
        const _x_1 = Math.fround(_x_0 );
        const _x_2 = Math.fround(_columns_0 / _x_1);
        const _scale_0 = Math.fround(Math.sqrt(_x_2));
        return {$: "Projection", "model": _model_0, "value": $$add_scaled($$origin(), _acc_0, _scale_0)};
      } else {
        const _t_0 = _row_0["head"];
        const _j_0 = _t_0["col"];
        const _code_0 = _t_0["code"];
        const _tail_0 = _row_0["tail"];
        const _model_1 = _state_0["model"];
        const _acc_1 = _state_0["value"];
        $0 = _tail_0;
        $1 = nat_chk(_n_0 + 1);
        $2 = _columns_0;
        $3 = $$contribute(tup_new(_model_1, _model_1[_j_0 & _model_1.length - 1]), _code_0, _acc_1);
        continue;
      }
    }
  }
}

function $projections($0, $1, $2) {
  for (;;) {
    {
      const _rows_0 = $0;
      const _columns_0 = $1;
      const _state_0 = $2;
      if (_rows_0.$ === "Nil") {
        const _t_0 = _state_0["last"];
        const _p_0 = _t_0["value"];
        const _acc_0 = _state_0["points"];
        return $List_reverse({$: "Con", "head": _p_0, "tail": _acc_0});
      } else {
        const _row_0 = _rows_0["head"];
        const _rest_0 = _rows_0["tail"];
        const _t_1 = _state_0["last"];
        const _model_1 = _t_1["model"];
        const _p_1 = _t_1["value"];
        const _acc_1 = _state_0["points"];
        $0 = _rest_0;
        $1 = _columns_0;
        $2 = {$: "Projected", "last": $$project(_row_0, 0, _columns_0, {$: "Projection", "model": _model_1, "value": $$origin()}), "points": {$: "Con", "head": _p_1, "tail": _acc_1}};
        continue;
      }
    }
  }
}

function $participants(_rows_0, _columns_0, _model_0) {
  if (_rows_0.$ === "Nil") {
    return {$: "Nil"};
  } else {
    const _row_0 = _rows_0["head"];
    const _rest_0 = _rows_0["tail"];
    return $projections(_rest_0, _columns_0, {$: "Projected", "last": $$project(_row_0, 0, _columns_0, {$: "Projection", "model": _model_0, "value": $$origin()}), "points": {$: "Nil"}});
  }
}

function $eligible(_votes_0, _threshold_0) {
  return $Nat_is_ge(_votes_0, (1 > _threshold_0 ? 1 : _threshold_0));
}

function $closest($0, $1, $2, $3, $4) {
  for (;;) {
    {
      const _cs_0 = $0;
      const _p_0 = $1;
      const _i_0 = $2;
      const _best_0 = $3;
      const _d_0 = $4;
      if (_cs_0.$ === "Nil") {
        return _best_0;
      } else {
        const _c_0 = _cs_0["head"];
        const _rest_0 = _cs_0["tail"];
        const _gap_0 = $$distance(_p_0, _c_0);
        const _nearer_0 = (_gap_0 < _d_0);
        $0 = _rest_0;
        $1 = _p_0;
        $2 = nat_chk(_i_0 + 1);
        $3 = $$Bool_pick(_nearer_0, _i_0, _best_0);
        $4 = $$Bool_pick(_nearer_0, _gap_0, _d_0);
        continue;
      }
    }
  }
}

function $nearest(_cs_0, _p_0) {
  return $closest(_cs_0, _p_0, 0, 0, 3.4028234663852886e+38);
}

function $count($0, $1) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _n_0 = $1;
      if (_xs_0.$ === "Nil") {
        return _n_0;
      } else {
        const _rest_0 = _xs_0["tail"];
        $0 = _rest_0;
        $1 = nat_chk(_n_0 + 1);
        continue;
      }
    }
  }
}

function $point_at($0, $1) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _i_0 = $1;
      if (_xs_0.$ === "Nil") {
        return $origin();
      } else {
        const _p_0 = _xs_0["head"];
        const _rest_0 = _xs_0["tail"];
        if (_i_0 == 0) {
          return _p_0;
        } else {
          const _j_0 = (_i_0 - 1);
          $0 = _rest_0;
          $1 = _j_0;
          continue;
        }
      }
    }
  }
}

function $index_at($0, $1) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _i_0 = $1;
      if (_xs_0.$ === "Nil") {
        return 0;
      } else {
        const _g_0 = _xs_0["head"];
        const _rest_0 = _xs_0["tail"];
        if (_i_0 == 0) {
          return _g_0;
        } else {
          const _j_0 = (_i_0 - 1);
          $0 = _rest_0;
          $1 = _j_0;
          continue;
        }
      }
    }
  }
}

function $pool($0, $1, $2, $3) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _acc_0 = $1;
      const _total_0 = $2;
      const _size_0 = $3;
      if (_xs_0.$ === "Nil") {
        return {$: "Pool", "tickets": $$List_reverse(_acc_0), "total": _total_0, "size": _size_0};
      } else {
        const _t_0 = _xs_0["head"];
        const _p_0 = _t_0["p"];
        const _w_0 = _t_0["w"];
        const _rest_0 = _xs_0["tail"];
        $0 = _rest_0;
        $1 = {$: "Con", "head": {$: "Ticket", "sample": {$: "Sample", "p": _p_0, "w": _w_0}, "gap": 3.4028234663852886e+38, "mass": _w_0}, "tail": _acc_0};
        $2 = Math.fround(_total_0 + _w_0);
        $3 = nat_chk(_size_0 + 1);
        continue;
      }
    }
  }
}

function $update($0, $1, $2, $3, $4) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _c_0 = $1;
      const _acc_0 = $2;
      const _total_0 = $3;
      const _n_0 = $4;
      if (_xs_0.$ === "Nil") {
        return {$: "Pool", "tickets": $$List_reverse(_acc_0), "total": _total_0, "size": _n_0};
      } else {
        const _t_0 = _xs_0["head"];
        const _t_1 = _t_0["sample"];
        const _p_0 = _t_1["p"];
        const _w_0 = _t_1["w"];
        const _gap_0 = _t_0["gap"];
        const _rest_0 = _xs_0["tail"];
        const _d_0 = $$F32_min(_gap_0, $$distance(_p_0, _c_0));
        const _mass_0 = Math.fround(_d_0 * _w_0);
        $0 = _rest_0;
        $1 = _c_0;
        $2 = {$: "Con", "head": {$: "Ticket", "sample": {$: "Sample", "p": _p_0, "w": _w_0}, "gap": _d_0, "mass": _mass_0}, "tail": _acc_0};
        $3 = Math.fround(_total_0 + _mass_0);
        $4 = _n_0;
        continue;
      }
    }
  }
}

function $draw($0, $1, $2, $3, $4) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _t_0 = $1;
      const _uniform_0 = $2;
      const _last_0 = $3;
      const _done_0 = $4;
      if (_xs_0.$ === "Con") {
        const _t_1 = _xs_0["head"];
        const _t_2 = _t_1["sample"];
        const _p_0 = _t_2["p"];
        const _mass_0 = _t_1["mass"];
        const _rest_0 = _xs_0["tail"];
        if (!_done_0) {
          const _x_0 = $$Bool_pick(_uniform_0, 1, _mass_0);
          const _left_0 = Math.fround(_t_0 - _x_0);
          $0 = _rest_0;
          $1 = _left_0;
          $2 = _uniform_0;
          $3 = _p_0;
          $4 = (_left_0 <= 0);
          continue;
        } else {
          return _last_0;
        }
      } else {
        return _last_0;
      }
    }
  }
}

function $seed($0, $1, $2, $3) {
  for (;;) {
    {
      const _draws_0 = $0;
      const _bag_0 = $1;
      const _first_0 = $2;
      const _acc_0 = $3;
      if (_draws_0.$ === "Nil") {
        return $List_reverse(_acc_0);
      } else {
        const _r_0 = _draws_0["head"];
        const _rest_0 = _draws_0["tail"];
        const _xs_0 = _bag_0["tickets"];
        const _total_0 = _bag_0["total"];
        const _n_0 = _bag_0["size"];
        const _flat_0 = $$Bool_pick(_first_0, (_total_0 <= 0), (_total_0 < 9.999999960041972e-13));
        const _x_0 = Math.fround(_n_0 );
        const _x_1 = Math.fround(_r_0 * _x_0);
        const _x_2 = Math.fround(Math.floor(_x_1));
        const _t_0 = $$Bool_pick(_flat_0, Math.fround(_x_2 + 1), Math.fround(_r_0 * _total_0));
        const _c_0 = $$draw(_xs_0, _t_0, _flat_0, $$origin(), false);
        $0 = _rest_0;
        $1 = $$update(_xs_0, _c_0, {$: "Nil"}, 0, _n_0);
        $2 = false;
        $3 = {$: "Con", "head": _c_0, "tail": _acc_0};
        continue;
      }
    }
  }
}

function $assignments($0, $1, $2) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _cs_0 = $1;
      const _acc_0 = $2;
      if (_xs_0.$ === "Nil") {
        return $List_reverse(_acc_0);
      } else {
        const _t_0 = _xs_0["head"];
        const _p_0 = _t_0["p"];
        const _rest_0 = _xs_0["tail"];
        $0 = _rest_0;
        $1 = _cs_0;
        $2 = {$: "Con", "head": $$nearest(_cs_0, _p_0), "tail": _acc_0};
        continue;
      }
    }
  }
}

function $same($0, $1, $2) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _ys_0 = $1;
      const _ok_0 = $2;
      if (_xs_0.$ === "Nil") {
        if (_ys_0.$ === "Nil") {
          if (_ok_0) {
            return true;
          } else {
            return false;
          }
        } else {
          return false;
        }
      } else {
        const _x_0 = _xs_0["head"];
        const _xt_0 = _xs_0["tail"];
        if (_ys_0.$ === "Con") {
          const _y_0 = _ys_0["head"];
          const _yt_0 = _ys_0["tail"];
          if (_ok_0) {
            $0 = _xt_0;
            $1 = _yt_0;
            $2 = $$Nat_is_eq(_x_0, _y_0);
            continue;
          } else {
            return false;
          }
        } else {
          return false;
        }
      }
    }
  }
}

function $add_if(_t_0, _s_0, _include_0) {
  const _p_0 = _t_0["p"];
  const _w_0 = _t_0["w"];
  const _q_0 = _s_0["p"];
  const _v_0 = _s_0["w"];
  if (_include_0) {
    return {$: "Sample", "p": $$add_scaled(_p_0, _q_0, _v_0), "w": Math.fround(_w_0 + _v_0)};
  } else {
    return {$: "Sample", "p": _p_0, "w": _w_0};
  }
}

function $sum_group($0, $1, $2, $3) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _ids_0 = $1;
      const _g_0 = $2;
      const _acc_0 = $3;
      if (_xs_0.$ === "Con") {
        const _x_0 = _xs_0["head"];
        const _xt_0 = _xs_0["tail"];
        if (_ids_0.$ === "Con") {
          const _i_0 = _ids_0["head"];
          const _it_0 = _ids_0["tail"];
          $0 = _xt_0;
          $1 = _it_0;
          $2 = _g_0;
          $3 = $$add_if(_acc_0, _x_0, $$Nat_is_eq(_i_0, _g_0));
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

function $totals(_cs_0, _xs_0, _ids_0, _g_0) {
  if (_cs_0.$ === "Nil") {
    return {$: "Nil"};
  } else {
    const _rest_0 = _cs_0["tail"];
    return {$: "Con", "head": $$sum_group(_xs_0, _ids_0, _g_0, {$: "Sample", "p": $$origin(), "w": 0}), "tail": $$totals(_rest_0, _xs_0, _ids_0, nat_chk(_g_0 + 1))};
  }
}

function $sample_at($0, $1) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _i_0 = $1;
      if (_xs_0.$ === "Nil") {
        return {$: "Sample", "p": $$origin(), "w": 0};
      } else {
        const _x_0 = _xs_0["head"];
        const _rest_0 = _xs_0["tail"];
        if (_i_0 == 0) {
          return _x_0;
        } else {
          const _j_0 = (_i_0 - 1);
          $0 = _rest_0;
          $1 = _j_0;
          continue;
        }
      }
    }
  }
}

function $weight(_s_0) {
  const _w_0 = _s_0["w"];
  return _w_0;
}

function $farther(_best_0, _i_0, _g_0, _x_0, _d_0, _valid_0) {
  const _j_0 = _best_0["at"];
  const _h_0 = _best_0["old"];
  const _y_0 = _best_0["sample"];
  const _gap_0 = _best_0["gap"];
  return $Bool_pick($$Bool_and(_valid_0, (_d_0 > _gap_0)), {$: "Transfer", "at": _i_0, "old": _g_0, "sample": _x_0, "gap": _d_0}, {$: "Transfer", "at": _j_0, "old": _h_0, "sample": _y_0, "gap": _gap_0});
}

function $farthest($0, $1, $2, $3, $4, $5) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _ids_0 = $1;
      const _cs_0 = $2;
      const _sums_0 = $3;
      const _i_0 = $4;
      const _best_0 = $5;
      if (_xs_0.$ === "Con") {
        const _t_0 = _xs_0["head"];
        const _p_0 = _t_0["p"];
        const _w_0 = _t_0["w"];
        const _xt_0 = _xs_0["tail"];
        if (_ids_0.$ === "Con") {
          const _g_0 = _ids_0["head"];
          const _it_0 = _ids_0["tail"];
          const _x_0 = $$weight($$sample_at(_sums_0, _g_0));
          const _valid_0 = $$Bool_and((_w_0 > 0), (_x_0 > _w_0));
          $0 = _xt_0;
          $1 = _it_0;
          $2 = _cs_0;
          $3 = _sums_0;
          $4 = nat_chk(_i_0 + 1);
          $5 = $$farther(_best_0, _i_0, _g_0, {$: "Sample", "p": _p_0, "w": _w_0}, $$distance(_p_0, $$point_at(_cs_0, _g_0)), _valid_0);
          continue;
        } else {
          return _best_0;
        }
      } else {
        return _best_0;
      }
    }
  }
}

function $remove_weight(_t_0, _w_0) {
  const _p_0 = _t_0["p"];
  const _total_0 = _t_0["w"];
  return {$: "Sample", "p": _p_0, "w": Math.fround(_total_0 - _w_0)};
}

function $repair(_m_0, _g_0, _fit_0) {
  const _i_0 = _m_0["at"];
  const _old_0 = _m_0["old"];
  const _t_0 = _m_0["sample"];
  const _p_0 = _t_0["p"];
  const _w_0 = _t_0["w"];
  const _d_0 = _m_0["gap"];
  const _ids_0 = _fit_0["ids"];
  const _cs_0 = _fit_0["centers"];
  const _ss_0 = _fit_0["sums"];
  const _changed_0 = _fit_0["moved"];
  const _donor_0 = $$remove_weight($$sample_at(_ss_0, _old_0), _w_0);
  const _sums_0 = $$List_set($$List_set(_ss_0, _old_0, _donor_0), _g_0, {$: "Sample", "p": _p_0, "w": _w_0});
  return $Bool_pick((_d_0 > 0), {$: "Fit", "ids": $$List_set(_ids_0, _i_0, _g_0), "centers": $$List_set(_cs_0, _g_0, _p_0), "sums": _sums_0, "moved": true}, {$: "Fit", "ids": _ids_0, "centers": _cs_0, "sums": _ss_0, "moved": _changed_0});
}

function $relocate(_filled_0, _t_0, _xs_0, _g_0, _fit_0) {
  if (_filled_0) {
    const _p_0 = _t_0["p"];
    const _w_0 = _t_0["w"];
    const _ids_0 = _fit_0["ids"];
    const _cs_0 = _fit_0["centers"];
    const _ss_0 = _fit_0["sums"];
    const _changed_0 = _fit_0["moved"];
    return {$: "Fit", "ids": _ids_0, "centers": $$List_set(_cs_0, _g_0, $$divide(_p_0, _w_0)), "sums": _ss_0, "moved": _changed_0};
  } else {
    const _ids_1 = _fit_0["ids"];
    const _cs_1 = _fit_0["centers"];
    const _ss_1 = _fit_0["sums"];
    const _changed_1 = _fit_0["moved"];
    return $repair($$farthest(_xs_0, _ids_1, _cs_1, _ss_1, 0, {$: "Transfer", "at": 0, "old": 0, "sample": {$: "Sample", "p": $$origin(), "w": 0}, "gap": 0}), _g_0, {$: "Fit", "ids": _ids_1, "centers": _cs_1, "sums": _ss_1, "moved": _changed_1});
  }
}

function $centers($0, $1, $2, $3) {
  for (;;) {
    {
      const _left_0 = $0;
      const _g_0 = $1;
      const _xs_0 = $2;
      const _fit_0 = $3;
      if (_left_0 == 0) {
        return _fit_0;
      } else {
        const _n_0 = (_left_0 - 1);
        const _ids_0 = _fit_0["ids"];
        const _cs_0 = _fit_0["centers"];
        const _ss_0 = _fit_0["sums"];
        const _changed_0 = _fit_0["moved"];
        const _t_0 = $$sample_at(_ss_0, _g_0);
        const _x_0 = $$weight(_t_0);
        $0 = _n_0;
        $1 = nat_chk(_g_0 + 1);
        $2 = _xs_0;
        $3 = $$relocate((_x_0 > 0), _t_0, _xs_0, _g_0, {$: "Fit", "ids": _ids_0, "centers": _cs_0, "sums": _ss_0, "moved": _changed_0});
        continue;
      }
    }
  }
}

function $lloyd($0, $1, $2, $3) {
  for (;;) {
    {
      const _fuel_0 = $0;
      const _xs_0 = $1;
      const _k_0 = $2;
      const _fit_0 = $3;
      if (_fuel_0 == 0) {
        return _fit_0;
      } else {
        const _n_0 = (_fuel_0 - 1);
        const _old_0 = _fit_0["ids"];
        const _cs_0 = _fit_0["centers"];
        const _sums_0 = _fit_0["sums"];
        const _t_0 = _fit_0["moved"];
        if (_t_0) {
          const _ids_0 = $$assignments(_xs_0, _cs_0, {$: "Nil"});
          const _ss_0 = $$totals(_cs_0, _xs_0, _ids_0, 0);
          const _changed_0 = $$Bool_not($$same(_old_0, _ids_0, true));
          $0 = _n_0;
          $1 = _xs_0;
          $2 = _k_0;
          $3 = $$centers(_k_0, 0, _xs_0, {$: "Fit", "ids": _ids_0, "centers": _cs_0, "sums": _ss_0, "moved": _changed_0});
          continue;
        } else {
          return {$: "Fit", "ids": _old_0, "centers": _cs_0, "sums": _sums_0, "moved": _t_0};
        }
      }
    }
  }
}

function $inertia($0, $1, $2, $3) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _ids_0 = $1;
      const _cs_0 = $2;
      const _acc_0 = $3;
      if (_xs_0.$ === "Con") {
        const _t_0 = _xs_0["head"];
        const _p_0 = _t_0["p"];
        const _w_0 = _t_0["w"];
        const _xt_0 = _xs_0["tail"];
        if (_ids_0.$ === "Con") {
          const _g_0 = _ids_0["head"];
          const _it_0 = _ids_0["tail"];
          const _x_0 = $$distance(_p_0, $$point_at(_cs_0, _g_0));
          const _x_1 = Math.fround(_w_0 * _x_0);
          $0 = _xt_0;
          $1 = _it_0;
          $2 = _cs_0;
          $3 = Math.fround(_acc_0 + _x_1);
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

function $compete(_best_0, _fit_0, _xs_0) {
  const _t_0 = _best_0["fit"];
  const _old_0 = _t_0["ids"];
  const _t_1 = _t_0["centers"];
  if (_t_1.$ === "Nil") {
    const _ids_0 = _fit_0["ids"];
    const _cs_0 = _fit_0["centers"];
    const _ss_0 = _fit_0["sums"];
    const _moved_0 = _fit_0["moved"];
    return {$: "Run", "fit": {$: "Fit", "ids": _ids_0, "centers": _cs_0, "sums": _ss_0, "moved": _moved_0}, "loss": $$inertia(_xs_0, _ids_0, _cs_0, 0)};
  } else {
    const _sums_1 = _t_0["sums"];
    const _changed_1 = _t_0["moved"];
    const _loss_1 = _best_0["loss"];
    const _ids_1 = _fit_0["ids"];
    const _cs_1 = _fit_0["centers"];
    const _ss_1 = _fit_0["sums"];
    const _changed_2 = _fit_0["moved"];
    const _cost_0 = $$inertia(_xs_0, _ids_1, _cs_1, 0);
    return $Bool_pick((_cost_0 < _loss_1), {$: "Run", "fit": {$: "Fit", "ids": _ids_1, "centers": _cs_1, "sums": _ss_1, "moved": _changed_2}, "loss": _cost_0}, {$: "Run", "fit": {$: "Fit", "ids": _old_0, "centers": _t_1, "sums": _sums_1, "moved": _changed_1}, "loss": _loss_1});
  }
}

function $restarts($0, $1, $2, $3) {
  for (;;) {
    {
      const _rounds_0 = $0;
      const _xs_0 = $1;
      const _bag_0 = $2;
      const _best_0 = $3;
      if (_rounds_0.$ === "Nil") {
        return _best_0;
      } else {
        const _draws_0 = _rounds_0["head"];
        const _rest_0 = _rounds_0["tail"];
        const _initial_fit_0 = {$: "Fit", "ids": {$: "Nil"}, "centers": $$seed(_draws_0, _bag_0, true, {$: "Nil"}), "sums": {$: "Nil"}, "moved": true};
        const _result_0 = $$lloyd(100, _xs_0, $$List_length(_draws_0), _initial_fit_0);
        $0 = _rest_0;
        $1 = _xs_0;
        $2 = _bag_0;
        $3 = $$compete(_best_0, _result_0, _xs_0);
        continue;
      }
    }
  }
}

function $kmeans(_xs_0, _rounds_0) {
  return $restarts(_rounds_0, _xs_0, $$pool(_xs_0, {$: "Nil"}, 0, 0), {$: "Run", "fit": {$: "Fit", "ids": {$: "Nil"}, "centers": {$: "Nil"}, "sums": {$: "Nil"}, "moved": false}, "loss": 3.4028234663852886e+38});
}

function $extend(_box_0, _p_0) {
  const _t_0 = _box_0["low"];
  const _a_0 = _t_0["x"];
  const _b_0 = _t_0["y"];
  const _t_1 = _box_0["high"];
  const _u_0 = _t_1["x"];
  const _v_0 = _t_1["y"];
  const _total_0 = _box_0["sum"];
  const _n_0 = _box_0["size"];
  const _x_0 = _p_0["x"];
  const _y_0 = _p_0["y"];
  return {$: "Box", "low": {$: "Point", "x": $$F32_min(_a_0, _x_0), "y": $$F32_min(_b_0, _y_0)}, "high": {$: "Point", "x": $$F32_max(_u_0, _x_0), "y": $$F32_max(_v_0, _y_0)}, "sum": $$add_scaled(_total_0, {$: "Point", "x": _x_0, "y": _y_0}, 1), "size": nat_chk(_n_0 + 1)};
}

function $measure($0, $1) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _box_0 = $1;
      if (_xs_0.$ === "Nil") {
        return _box_0;
      } else {
        const _t_0 = _xs_0["head"];
        const _p_0 = _t_0["p"];
        const _rest_0 = _xs_0["tail"];
        $0 = _rest_0;
        $1 = $$extend(_box_0, _p_0);
        continue;
      }
    }
  }
}

function $bounds(_xs_0) {
  if (_xs_0.$ === "Nil") {
    return {$: "Box", "low": $$origin(), "high": $$origin(), "sum": $$origin(), "size": 0};
  } else {
    const _t_0 = _xs_0["head"];
    const _p_0 = _t_0["p"];
    const _rest_0 = _xs_0["tail"];
    return $measure(_rest_0, {$: "Box", "low": _p_0, "high": _p_0, "sum": _p_0, "size": 1});
  }
}

function $coordinate(_p_0, _xaxis_0) {
  const _x_0 = _p_0["x"];
  const _y_0 = _p_0["y"];
  return $Bool_pick(_xaxis_0, _x_0, _y_0);
}

function $lower(_c_0, _s_0) {
  const _axis_0 = _c_0["xaxis"];
  const _pivot_0 = _c_0["pivot"];
  const _p_0 = _s_0["p"];
  const _x_0 = $$coordinate(_p_0, _axis_0);
  return (_x_0 <= _pivot_0);
}

function $put(_left_0, _x_0, _bins_0) {
  if (_left_0) {
    const _lo_0 = _bins_0["low"];
    const _hi_0 = _bins_0["high"];
    return {$: "Sides", "low": {$: "Con", "head": _x_0, "tail": _lo_0}, "high": _hi_0};
  } else {
    const _lo_1 = _bins_0["low"];
    const _hi_1 = _bins_0["high"];
    return {$: "Sides", "low": _lo_1, "high": {$: "Con", "head": _x_0, "tail": _hi_1}};
  }
}

function $split($0, $1, $2) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _cut_0 = $1;
      const _bins_0 = $2;
      if (_xs_0.$ === "Nil") {
        return _bins_0;
      } else {
        const _x_0 = _xs_0["head"];
        const _rest_0 = _xs_0["tail"];
        $0 = _rest_0;
        $1 = _cut_0;
        $2 = $$put($$lower(_cut_0, _x_0), _x_0, _bins_0);
        continue;
      }
    }
  }
}

function $cells(_t_0) {
  if (_t_0.$ === "Cell") {
    return 1;
  } else {
    const _lo_0 = _t_0["low"];
    const _hi_0 = _t_0["high"];
    const _x_0 = $$cells(_lo_0);
    const _x_1 = $$cells(_hi_0);
    return nat_chk(_x_0 + _x_1);
  }
}

function $side(_b_0, _left_0) {
  const _lo_0 = _b_0["low"];
  const _hi_0 = _b_0["high"];
  return $Bool_pick(_left_0, _lo_0, _hi_0);
}

function $midpoint(_a_0, _b_0, _mean_0) {
  const _x_0 = Math.fround(_a_0 + _b_0);
  const _mid_0 = Math.fround(_x_0 * 0.5);
  return $Bool_pick($$Bool_and((_mean_0 >= _a_0), (_mean_0 < _b_0)), _mean_0, $$Bool_pick((_mid_0 < _b_0), _mid_0, _a_0));
}

function $pivot(_box_0) {
  const _t_0 = _box_0["low"];
  const _a_0 = _t_0["x"];
  const _b_0 = _t_0["y"];
  const _t_1 = _box_0["high"];
  const _u_0 = _t_1["x"];
  const _v_0 = _t_1["y"];
  const _total_0 = _box_0["sum"];
  const _n_0 = _box_0["size"];
  const _x_0 = Math.fround(_u_0 - _a_0);
  const _x_1 = Math.fround(_v_0 - _b_0);
  const _axis_0 = (_x_0 >= _x_1);
  const _mean_0 = $$coordinate($$divide(_total_0, Math.fround(_n_0 )), _axis_0);
  return {$: "Cut", "xaxis": _axis_0, "pivot": $$midpoint($$Bool_pick(_axis_0, _a_0, _b_0), $$Bool_pick(_axis_0, _u_0, _v_0), _mean_0)};
}

function $leaf(_box_0, _size_0) {
  const _t_0 = _box_0["low"];
  const _a_0 = _t_0["x"];
  const _b_0 = _t_0["y"];
  const _t_1 = _box_0["high"];
  const _u_0 = _t_1["x"];
  const _v_0 = _t_1["y"];
  const _n_0 = _box_0["size"];
  const _x_0 = Math.fround(_u_0 - _a_0);
  const _x_1 = Math.fround(_v_0 - _b_0);
  const _x_2 = $$Nat_is_le(_n_0, _size_0);
  const _x_3 = $$Bool_and((_x_0 <= 9.999999717180685e-10), (_x_1 <= 9.999999717180685e-10));
  return (_x_2 || _x_3);
}

function $cell(_box_0) {
  const _total_0 = _box_0["sum"];
  const _n_0 = _box_0["size"];
  const _x_0 = (1 > _n_0 ? 1 : _n_0);
  return {$: "Cell", "center": $$divide(_total_0, Math.fround(_x_0 )), "size": _n_0};
}

function $tree(_depth_0, _stop_0, _size_0, _xs_0, _box_0) {
  if (_depth_0 == 0) {
    return $cell(_box_0);
  } else {
    const _d_0 = (_depth_0 - 1);
    if (!_stop_0) {
      const _cut_0 = $$pivot(_box_0);
      const _sides_0 = $$split(_xs_0, _cut_0, {$: "Sides", "low": {$: "Nil"}, "high": {$: "Nil"}});
      const _lo_0 = $$side(_sides_0, true);
      const _hi_0 = $$side(_sides_0, false);
      const _l_0 = $$bounds(_lo_0);
      const _h_0 = $$bounds(_hi_0);
      const _left_0 = $$tree(_d_0, $$leaf(_l_0, _size_0), _size_0, _lo_0, _l_0);
      return {$: "Branch", "cut": _cut_0, "low": _left_0, "high": $$tree(_d_0, $$leaf(_h_0, _size_0), _size_0, _hi_0, _h_0), "offset": $$cells(_left_0)};
    } else {
      return $cell(_box_0);
    }
  }
}

function $flatten($0, $1) {
  for (;;) {
    {
      const _t_0 = $0;
      const _acc_0 = $1;
      if (_t_0.$ === "Cell") {
        const _p_0 = _t_0["center"];
        const _n_0 = _t_0["size"];
        return {$: "Con", "head": {$: "Sample", "p": _p_0, "w": Math.fround(_n_0 )}, "tail": _acc_0};
      } else {
        const _lo_0 = _t_0["low"];
        const _hi_0 = _t_0["high"];
        $0 = _lo_0;
        $1 = $$flatten(_hi_0, _acc_0);
        continue;
      }
    }
  }
}

function $locate($0, $1, $2, $3) {
  for (;;) {
    {
      const _fuel_0 = $0;
      const _t_0 = $1;
      const _x_0 = $2;
      const _start_0 = $3;
      if (_fuel_0 == 0) {
        return _start_0;
      } else {
        const _d_0 = (_fuel_0 - 1);
        if (_t_0.$ === "Branch") {
          const _cut_0 = _t_0["cut"];
          const _lo_0 = _t_0["low"];
          const _hi_0 = _t_0["high"];
          const _offset_0 = _t_0["offset"];
          const _left_0 = $$lower(_cut_0, _x_0);
          $0 = _d_0;
          $1 = $$Bool_pick(_left_0, _lo_0, _hi_0);
          $2 = _x_0;
          $3 = $$Bool_pick(_left_0, _start_0, nat_chk(_start_0 + _offset_0));
          continue;
        } else {
          return _start_0;
        }
      }
    }
  }
}

function $lookups($0, $1, $2) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _t_0 = $1;
      const _acc_0 = $2;
      if (_xs_0.$ === "Nil") {
        return $List_reverse(_acc_0);
      } else {
        const _x_0 = _xs_0["head"];
        const _rest_0 = _xs_0["tail"];
        $0 = _rest_0;
        $1 = _t_0;
        $2 = {$: "Con", "head": $$locate(10, _t_0, _x_0, 0), "tail": _acc_0};
        continue;
      }
    }
  }
}

function $key(_x_0) {
  return $F32_round(Math.fround(_x_0 * 1000000000));
}

function $contains($0, $1, $2) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _p_0 = $1;
      const _found_0 = $2;
      if (_xs_0.$ === "Con") {
        const _t_0 = _xs_0["head"];
        const _x_0 = _t_0["x"];
        const _y_0 = _t_0["y"];
        const _rest_0 = _xs_0["tail"];
        const _a_0 = _p_0["x"];
        const _b_0 = _p_0["y"];
        if (!_found_0) {
          $0 = _rest_0;
          $1 = {$: "Point", "x": _a_0, "y": _b_0};
          $2 = $$Bool_and((_x_0 === _a_0), (_y_0 === _b_0));
          continue;
        } else {
          return _found_0;
        }
      } else {
        return _found_0;
      }
    }
  }
}

function $distinct($0, $1, $2, $3, $4) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _limit_0 = $1;
      const _seen_0 = $2;
      const _n_0 = $3;
      const _full_0 = $4;
      if (_xs_0.$ === "Con") {
        const _t_0 = _xs_0["head"];
        const _t_1 = _t_0["p"];
        const _x_0 = _t_1["x"];
        const _y_0 = _t_1["y"];
        const _rest_0 = _xs_0["tail"];
        if (!_full_0) {
          const _p_0 = {$: "Point", "x": $$key(_x_0), "y": $$key(_y_0)};
          const _known_0 = $$contains(_seen_0, _p_0, false);
          const _next_0 = $$Bool_pick(_known_0, _n_0, nat_chk(_n_0 + 1));
          $0 = _rest_0;
          $1 = _limit_0;
          $2 = $$Bool_pick(_known_0, _seen_0, {$: "Con", "head": _p_0, "tail": _seen_0});
          $3 = _next_0;
          $4 = $$Nat_is_ge(_next_0, _limit_0);
          continue;
        } else {
          return _n_0;
        }
      } else {
        return _n_0;
      }
    }
  }
}

function $plan_bins(_xs_0, _n_0, _limit_0) {
  const _x_0 = (511 );
  const _x_1 = $$Nat_div(nat_chk(_n_0 + _x_0), (512 ));
  const _size_0 = (4 > _x_1 ? 4 : _x_1);
  const _box_0 = $$bounds(_xs_0);
  const _bins_0 = $$tree(10, $$leaf(_box_0, _size_0), _size_0, _xs_0, _box_0);
  const _k_0 = $$Bool_pick($$Nat_is_gt($$cells(_bins_0), 100), 100, 0);
  return {$: "Plan", "base": {$: "BaseSet", "points": $$flatten(_bins_0, {$: "Nil"}), "links": $$lookups(_xs_0, _bins_0, {$: "Nil"})}, "k": _k_0, "limit": _limit_0};
}

function $prepare(_xs_0, _n_0, _d_0, _large_0, _medium_0, _enough_0) {
  if (_large_0) {
    if (!_enough_0) {
      return {$: "Plan", "base": {$: "BaseSet", "points": _xs_0, "links": {$: "Nil"}}, "k": 0, "limit": 0};
    } else {
      return $plan_bins(_xs_0, _n_0, (_d_0 < 5 ? _d_0 : 5));
    }
  } else {
    if (_medium_0) {
      if (!_enough_0) {
        return {$: "Plan", "base": {$: "BaseSet", "points": _xs_0, "links": {$: "Nil"}}, "k": 0, "limit": 0};
      } else {
        return {$: "Plan", "base": {$: "BaseSet", "points": _xs_0, "links": {$: "Nil"}}, "k": _d_0, "limit": (_d_0 < 5 ? _d_0 : 5)};
      }
    } else {
      if (!_enough_0) {
        return {$: "Plan", "base": {$: "BaseSet", "points": _xs_0, "links": {$: "Nil"}}, "k": 0, "limit": 0};
      } else {
        const _x_0 = $$Nat_div(_n_0, 2);
        return {$: "Plan", "base": {$: "BaseSet", "points": _xs_0, "links": {$: "Nil"}}, "k": 0, "limit": (_d_0 < _x_0 ? _d_0 : _x_0)};
      }
    }
  }
}

function $plan(_xs_0) {
  const _n_0 = $$count(_xs_0, 0);
  const _large_0 = $$Nat_is_gt(_n_0, (2000 ));
  const _medium_0 = $$Nat_is_gt(_n_0, 100);
  const _d_0 = $$distinct(_xs_0, $$Bool_pick($$Bool_and(_medium_0, $$Bool_not(_large_0)), 100, 5), {$: "Nil"}, 0, false);
  return $prepare(_xs_0, _n_0, _d_0, _large_0, _medium_0, $$Bool_and($$Nat_is_ge(_n_0, 4), $$Nat_is_ge(_d_0, 2)));
}

function $remap($0, $1, $2) {
  for (;;) {
    {
      const _ids_0 = $0;
      const _keys_0 = $1;
      const _acc_0 = $2;
      if (_ids_0.$ === "Nil") {
        return $List_reverse(_acc_0);
      } else {
        const _i_0 = _ids_0["head"];
        const _rest_0 = _ids_0["tail"];
        $0 = _rest_0;
        $1 = _keys_0;
        $2 = {$: "Con", "head": $$index_at(_keys_0, _i_0), "tail": _acc_0};
        continue;
      }
    }
  }
}

function $expand(_links_0, _ids_0) {
  if (_links_0.$ === "Nil") {
    return _ids_0;
  } else {
    const _x_0 = _links_0["head"];
    const _rest_0 = _links_0["tail"];
    return $remap({$: "Con", "head": _x_0, "tail": _rest_0}, _ids_0, {$: "Nil"});
  }
}

function $compact($0, $1, $2, $3, $4, $5) {
  for (;;) {
    {
      const _cs_0 = $0;
      const _ss_0 = $1;
      const _i_0 = $2;
      const _acc_0 = $3;
      const _keys_0 = $4;
      const _ids_0 = $5;
      if (_cs_0.$ === "Con") {
        const _p_0 = _cs_0["head"];
        const _ct_0 = _cs_0["tail"];
        if (_ss_0.$ === "Con") {
          const _t_0 = _ss_0["head"];
          const _w_0 = _t_0["w"];
          const _st_0 = _ss_0["tail"];
          const _keep_0 = (_w_0 > 0);
          $0 = _ct_0;
          $1 = _st_0;
          $2 = $$Bool_pick(_keep_0, nat_chk(_i_0 + 1), _i_0);
          $3 = $$Bool_pick(_keep_0, {$: "Con", "head": {$: "Sample", "p": _p_0, "w": _w_0}, "tail": _acc_0}, _acc_0);
          $4 = {$: "Con", "head": _i_0, "tail": _keys_0};
          $5 = _ids_0;
          continue;
        } else {
          return {$: "BaseSet", "points": $$List_reverse(_acc_0), "links": $$remap(_ids_0, $$List_reverse(_keys_0), {$: "Nil"})};
        }
      } else {
        return {$: "BaseSet", "points": $$List_reverse(_acc_0), "links": $$remap(_ids_0, $$List_reverse(_keys_0), {$: "Nil"})};
      }
    }
  }
}

function $compress(_run_0, _links_0) {
  const _t_0 = _run_0["fit"];
  const _ids_0 = _t_0["ids"];
  const _cs_0 = _t_0["centers"];
  const _sums_0 = _t_0["sums"];
  return $compact(_cs_0, _sums_0, 0, {$: "Nil"}, {$: "Nil"}, $$expand(_links_0, _ids_0));
}

function $base(_plan_0, _rounds_0) {
  const _t_0 = _plan_0["base"];
  const _xs_0 = _t_0["points"];
  const _links_0 = _t_0["links"];
  const _t_1 = _plan_0["k"];
  if (_t_1 == 0) {
    return {$: "BaseSet", "points": _xs_0, "links": _links_0};
  } else {
    return $compress($$kmeans(_xs_0, _rounds_0), _links_0);
  }
}

function $distances($0, $1, $2, $3, $4) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _ids_0 = $1;
      const _g_0 = $2;
      const _p_0 = $3;
      const _acc_0 = $4;
      if (_xs_0.$ === "Con") {
        const _t_0 = _xs_0["head"];
        const _q_0 = _t_0["p"];
        const _w_0 = _t_0["w"];
        const _xt_0 = _xs_0["tail"];
        if (_ids_0.$ === "Con") {
          const _i_0 = _ids_0["head"];
          const _it_0 = _ids_0["tail"];
          const _x_0 = $$distance(_p_0, _q_0);
          const _x_1 = Math.fround(Math.sqrt(_x_0));
          const _term_0 = Math.fround(_w_0 * _x_1);
          const _x_2 = $$Bool_pick($$Nat_is_eq(_i_0, _g_0), _term_0, 0);
          $0 = _xt_0;
          $1 = _it_0;
          $2 = _g_0;
          $3 = _p_0;
          $4 = Math.fround(_acc_0 + _x_2);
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

function $compare_group(_own_0, _d_0, _w_0, _acc_0) {
  if (_own_0) {
    const _b_0 = _acc_0["other"];
    const _x_0 = Math.fround(_w_0 - 1);
    return {$: "Separation", "within": Math.fround(_d_0 / _x_0), "other": _b_0};
  } else {
    const _a_1 = _acc_0["within"];
    const _b_1 = _acc_0["other"];
    return {$: "Separation", "within": _a_1, "other": $$Bool_pick((_w_0 > 0), $$F32_min(_b_1, Math.fround(_d_0 / _w_0)), _b_1)};
  }
}

function $nearby($0, $1, $2, $3, $4, $5, $6) {
  for (;;) {
    {
      const _ss_0 = $0;
      const _xs_0 = $1;
      const _ids_0 = $2;
      const _own_0 = $3;
      const _p_0 = $4;
      const _i_0 = $5;
      const _acc_0 = $6;
      if (_ss_0.$ === "Nil") {
        return _acc_0;
      } else {
        const _t_0 = _ss_0["head"];
        const _w_0 = _t_0["w"];
        const _rest_0 = _ss_0["tail"];
        $0 = _rest_0;
        $1 = _xs_0;
        $2 = _ids_0;
        $3 = _own_0;
        $4 = _p_0;
        $5 = nat_chk(_i_0 + 1);
        $6 = $$compare_group($$Nat_is_eq(_i_0, _own_0), $$distances(_xs_0, _ids_0, _i_0, _p_0, 0), _w_0, _acc_0);
        continue;
      }
    }
  }
}

function $contribution(_s_0, _w_0, _acc_0, _multiple_0) {
  const _a_0 = _s_0["within"];
  const _b_0 = _s_0["other"];
  const _sum_0 = _acc_0["sum"];
  const _mass_0 = _acc_0["mass"];
  const _denom_0 = $$F32_max(_a_0, _b_0);
  const _x_0 = Math.fround(_b_0 - _a_0);
  const _value_0 = $$Bool_pick((_denom_0 > 0), Math.fround(_x_0 / _denom_0), 0);
  const _x_1 = Math.fround(_w_0 * _value_0);
  return $Bool_pick($$Bool_and(_multiple_0, (_b_0 < 3.4028234663852886e+38)), {$: "Average", "sum": Math.fround(_sum_0 + _x_1), "mass": Math.fround(_mass_0 + _w_0)}, {$: "Average", "sum": _sum_0, "mass": _mass_0});
}

function $average(_a_0) {
  const _sum_0 = _a_0["sum"];
  const _mass_0 = _a_0["mass"];
  return $Bool_pick((_mass_0 > 0), Math.fround(_sum_0 / _mass_0), 0);
}

function $silhouettes($0, $1, $2, $3, $4, $5) {
  for (;;) {
    {
      const _ps_0 = $0;
      const _gs_0 = $1;
      const _xs_0 = $2;
      const _ids_0 = $3;
      const _ss_0 = $4;
      const _acc_0 = $5;
      if (_ps_0.$ === "Con") {
        const _t_0 = _ps_0["head"];
        const _p_0 = _t_0["p"];
        const _w_0 = _t_0["w"];
        const _pt_0 = _ps_0["tail"];
        if (_gs_0.$ === "Con") {
          const _g_0 = _gs_0["head"];
          const _gt_0 = _gs_0["tail"];
          const _sep_0 = $$nearby(_ss_0, _xs_0, _ids_0, _g_0, _p_0, 0, {$: "Separation", "within": 0, "other": 3.4028234663852886e+38});
          const _x_0 = $$weight($$sample_at(_ss_0, _g_0));
          const _enough_0 = (_x_0 > 1);
          $0 = _pt_0;
          $1 = _gt_0;
          $2 = _xs_0;
          $3 = _ids_0;
          $4 = _ss_0;
          $5 = $$contribution(_sep_0, _w_0, _acc_0, _enough_0);
          continue;
        } else {
          return $average(_acc_0);
        }
      } else {
        return $average(_acc_0);
      }
    }
  }
}

function $silhouette(_xs_0, _ids_0, _k_0) {
  const _ss_0 = $$totals($$List_replicate(_k_0, $$origin()), _xs_0, _ids_0, 0);
  return $silhouettes(_xs_0, _ids_0, _xs_0, _ids_0, _ss_0, {$: "Average", "sum": 0, "mass": 0});
}

function $populated(_ss_0) {
  if (_ss_0.$ === "Nil") {
    return true;
  } else {
    const _t_0 = _ss_0["head"];
    const _w_0 = _t_0["w"];
    const _rest_0 = _ss_0["tail"];
    return $Bool_and((_w_0 >= 2), $$populated(_rest_0));
  }
}

function $means(_ss_0) {
  if (_ss_0.$ === "Nil") {
    return {$: "Nil"};
  } else {
    const _t_0 = _ss_0["head"];
    const _p_0 = _t_0["p"];
    const _w_0 = _t_0["w"];
    const _rest_0 = _ss_0["tail"];
    return {$: "Con", "head": $$divide(_p_0, _w_0), "tail": $$means(_rest_0)};
  }
}

function $refine($0, $1, $2) {
  for (;;) {
    {
      const _fuel_0 = $0;
      const _xs_0 = $1;
      const _fit_0 = $2;
      if (_fuel_0 == 0) {
        return _fit_0;
      } else {
        const _n_0 = (_fuel_0 - 1);
        const _old_0 = _fit_0["ids"];
        const _cs_0 = _fit_0["centers"];
        const _sums_0 = _fit_0["sums"];
        const _t_0 = _fit_0["moved"];
        if (_t_0) {
          const _ids_0 = $$assignments(_xs_0, _cs_0, {$: "Nil"});
          const _ss_0 = $$totals(_cs_0, _xs_0, _ids_0, 0);
          const _next_0 = {$: "Fit", "ids": _ids_0, "centers": $$means(_ss_0), "sums": _ss_0, "moved": $$Bool_not($$same(_old_0, _ids_0, true))};
          $0 = _n_0;
          $1 = _xs_0;
          $2 = $$Bool_pick($$populated(_ss_0), _next_0, {$: "Fit", "ids": _old_0, "centers": _cs_0, "sums": _sums_0, "moved": false});
          continue;
        } else {
          return {$: "Fit", "ids": _old_0, "centers": _cs_0, "sums": _sums_0, "moved": _t_0};
        }
      }
    }
  }
}

function $proposal(_k_0, _sil_0, _fit_0) {
  const _ids_0 = _fit_0["ids"];
  const _cs_0 = _fit_0["centers"];
  return {$: "Split", "k": _k_0, "sil": _sil_0, "ids": _ids_0, "centers": _cs_0};
}

function $align(_pass_0, _xs_0, _links_0, _k_0, _sil_0, _fit_0) {
  if (!_pass_0) {
    return {$: "United"};
  } else {
    if (_links_0.$ === "Nil") {
      return $proposal(_k_0, _sil_0, _fit_0);
    } else {
      const _i_0 = _links_0["head"];
      const _rest_0 = _links_0["tail"];
      const _ids_0 = _fit_0["ids"];
      const _cs_0 = _fit_0["centers"];
      const _ss_0 = _fit_0["sums"];
      const _initial_ids_0 = $$remap({$: "Con", "head": _i_0, "tail": _rest_0}, _ids_0, {$: "Nil"});
      return $proposal(_k_0, _sil_0, $$refine(4, _xs_0, {$: "Fit", "ids": _initial_ids_0, "centers": _cs_0, "sums": _ss_0, "moved": true}));
    }
  }
}

function $floor_met(_sil_0) {
  return (_sil_0 >= 0.25);
}

function $assess(_run_0, _xs_0, _b_0, _k_0) {
  const _t_0 = _run_0["fit"];
  const _ids_0 = _t_0["ids"];
  const _cs_0 = _t_0["centers"];
  const _ss_0 = _t_0["sums"];
  const _moved_0 = _t_0["moved"];
  const _ps_0 = _b_0["points"];
  const _links_0 = _b_0["links"];
  const _sil_0 = $$silhouettes(_ps_0, _ids_0, _ps_0, _ids_0, _ss_0, {$: "Average", "sum": 0, "mass": 0});
  return $align($$Bool_and($$floor_met(_sil_0), $$populated(_ss_0)), _xs_0, _links_0, _k_0, _sil_0, {$: "Fit", "ids": _ids_0, "centers": _cs_0, "sums": _ss_0, "moved": _moved_0});
}

function $candidate(_xs_0, _b_0, _k_0, _rounds_0) {
  const _ps_0 = _b_0["points"];
  const _links_0 = _b_0["links"];
  return $assess($$kmeans(_ps_0, _rounds_0), _xs_0, {$: "BaseSet", "points": _ps_0, "links": _links_0}, _k_0);
}

function $candidates(_limit_0, _b_0) {
  const _ps_0 = _b_0["points"];
  const _x_0 = $$count(_ps_0, 0);
  const _x_1 = (_limit_0 < _x_0 ? _limit_0 : _x_0);
  return $List_drop($$List_range(nat_chk((5 < _x_1 ? 5 : _x_1) + 1)), 2);
}

function $attempts(_base_run_0) {
  return $Bool_pick(_base_run_0, 2, 4);
}

function $better(_s_0, _best_0) {
  const _i_0 = _s_0["k"];
  const _a_0 = _s_0["sil"];
  const _j_0 = _best_0["k"];
  const _b_0 = _best_0["sil"];
  return $Bool_pick((_a_0 > _b_0), {$: "Score", "k": _i_0, "sil": _a_0}, {$: "Score", "k": _j_0, "sil": _b_0});
}

function $leader($0, $1) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _best_0 = $1;
      if (_xs_0.$ === "Nil") {
        return _best_0;
      } else {
        const _s_0 = _xs_0["head"];
        const _rest_0 = _xs_0["tail"];
        $0 = _rest_0;
        $1 = $$better(_s_0, _best_0);
        continue;
      }
    }
  }
}

function $previous($0, $1, $2) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _k_0 = $1;
      const _found_0 = $2;
      if (_xs_0.$ === "Con") {
        const _t_0 = _xs_0["head"];
        const _i_0 = _t_0["k"];
        const _sil_0 = _t_0["sil"];
        const _rest_0 = _xs_0["tail"];
        if (_found_0.$ === "None") {
          $0 = _rest_0;
          $1 = _k_0;
          $2 = $$Bool_pick($$Nat_is_eq(_i_0, _k_0), {$: "Some", "value": {$: "Score", "k": _i_0, "sil": _sil_0}}, {$: "None"});
          continue;
        } else {
          return _found_0;
        }
      } else {
        return _found_0;
      }
    }
  }
}

function $buffer_hundredths() {
  return 2;
}

function $improves(_best_0, _prior_0) {
  const _x_0 = $$buffer_hundredths();
  const _x_1 = Math.fround(_x_0 );
  const _x_2 = Math.fround(_best_0 - _prior_0);
  const _x_3 = Math.fround(_x_1 / 100);
  return (_x_2 > _x_3);
}

function $smooth(_best_0, _prior_0) {
  const _k_0 = _best_0["k"];
  const _sil_0 = _best_0["sil"];
  if (_prior_0.$ === "None") {
    return _k_0;
  } else {
    const _t_0 = _prior_0["value"];
    const _p_0 = _t_0["k"];
    const _old_0 = _t_0["sil"];
    return $Bool_pick($$improves(_sil_0, _old_0), _k_0, _p_0);
  }
}

function $select(_scores_0, _prior_0) {
  if (_scores_0.$ === "Nil") {
    return 1;
  } else {
    const _s_0 = _scores_0["head"];
    const _rest_0 = _scores_0["tail"];
    if (_prior_0.$ === "None") {
      return $smooth($$leader(_rest_0, _s_0), {$: "None"});
    } else {
      const _k_0 = _prior_0["value"];
      return $smooth($$leader(_rest_0, _s_0), $$previous({$: "Con", "head": _s_0, "tail": _rest_0}, _k_0, {$: "None"}));
    }
  }
}

function $chosen($0, $1) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _k_0 = $1;
      if (_xs_0.$ === "Nil") {
        return {$: "United"};
      } else {
        const _t_0 = _xs_0["head"];
        if (_t_0.$ === "United") {
          const _rest_0 = _xs_0["tail"];
          $0 = _rest_0;
          $1 = _k_0;
          continue;
        } else {
          const _i_0 = _t_0["k"];
          const _sil_0 = _t_0["sil"];
          const _ids_0 = _t_0["ids"];
          const _cs_0 = _t_0["centers"];
          const _rest_1 = _xs_0["tail"];
          return $Bool_pick($$Nat_is_eq(_k_0, _i_0), {$: "Split", "k": _i_0, "sil": _sil_0, "ids": _ids_0, "centers": _cs_0}, $$chosen(_rest_1, _k_0));
        }
      }
    }
  }
}

function $size($0, $1, $2) {
  for (;;) {
    {
      const _ids_0 = $0;
      const _g_0 = $1;
      const _n_0 = $2;
      if (_ids_0.$ === "Nil") {
        return _n_0;
      } else {
        const _i_0 = _ids_0["head"];
        const _rest_0 = _ids_0["tail"];
        $0 = _rest_0;
        $1 = _g_0;
        $2 = $$Bool_pick($$Nat_is_eq(_i_0, _g_0), nat_chk(_n_0 + 1), _n_0);
        continue;
      }
    }
  }
}

function $sufficient(_k_0, _ids_0) {
  if (_k_0 == 0) {
    return true;
  } else {
    const _p_0 = (_k_0 - 1);
    return $Bool_and($$Nat_is_ge($$size(_ids_0, _p_0, 0), 2), $$sufficient(_p_0, _ids_0));
  }
}

function $covered($0, $1, $2, $3) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _ids_0 = $1;
      const _k_0 = $2;
      const _ok_0 = $3;
      if (_xs_0.$ === "Nil") {
        if (_ids_0.$ === "Nil") {
          if (_ok_0) {
            return true;
          } else {
            return false;
          }
        } else {
          return false;
        }
      } else {
        const _xt_0 = _xs_0["tail"];
        if (_ids_0.$ === "Con") {
          const _g_0 = _ids_0["head"];
          const _gt_0 = _ids_0["tail"];
          if (_ok_0) {
            $0 = _xt_0;
            $1 = _gt_0;
            $2 = _k_0;
            $3 = (_g_0 < _k_0);
            continue;
          } else {
            return false;
          }
        } else {
          return false;
        }
      }
    }
  }
}

function $allowed(_k_0, _reached_0, _enough_0) {
  return $Bool_and(_reached_0, $$Bool_and(_enough_0, $$Bool_and($$Nat_is_le(_k_0, 5), $$Nat_is_ge(_k_0, 2))));
}

function $valid(_xs_0, _k_0, _sil_0, _ids_0, _cs_0) {
  return $Bool_and($$allowed(_k_0, $$floor_met(_sil_0), $$sufficient(_k_0, _ids_0)), $$Bool_and($$covered(_xs_0, _ids_0, _k_0, true), $$Nat_is_eq(_k_0, $$List_length(_cs_0))));
}

function $zeros($0, $1) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _acc_0 = $1;
      if (_xs_0.$ === "Nil") {
        return _acc_0;
      } else {
        const _rest_0 = _xs_0["tail"];
        $0 = _rest_0;
        $1 = {$: "Con", "head": 0, "tail": _acc_0};
        continue;
      }
    }
  }
}

function $centroid(_b_0) {
  const _sum_0 = _b_0["sum"];
  const _n_0 = _b_0["size"];
  return $divide(_sum_0, Math.fround(_n_0 ));
}

function $united(_xs_0) {
  if (_xs_0.$ === "Nil") {
    return {$: "Grouping", "k": 0, "ids": {$: "Nil"}, "centers": {$: "Nil"}, "sil": {$: "None"}};
  } else {
    const _x_0 = _xs_0["head"];
    const _rest_0 = _xs_0["tail"];
    return {$: "Grouping", "k": 1, "ids": $$zeros({$: "Con", "head": _x_0, "tail": _rest_0}, {$: "Nil"}), "centers": {$: "Con", "head": $$centroid($$bounds({$: "Con", "head": _x_0, "tail": _rest_0})), "tail": {$: "Nil"}}, "sil": {$: "None"}};
  }
}

function $publish(_xs_0, _choice_0) {
  if (_choice_0.$ === "United") {
    return $united(_xs_0);
  } else {
    const _k_0 = _choice_0["k"];
    const _sil_0 = _choice_0["sil"];
    const _ids_0 = _choice_0["ids"];
    const _cs_0 = _choice_0["centers"];
    return $Bool_pick($$valid(_xs_0, _k_0, _sil_0, _ids_0, _cs_0), {$: "Grouping", "k": _k_0, "ids": _ids_0, "centers": _cs_0, "sil": {$: "Some", "value": _sil_0}}, $$united(_xs_0));
  }
}

function $note(_c_0, _rest_0) {
  if (_c_0.$ === "United") {
    const _cs_0 = _rest_0["splits"];
    const _ss_0 = _rest_0["scores"];
    return {$: "Listed", "splits": _cs_0, "scores": _ss_0};
  } else {
    const _k_0 = _c_0["k"];
    const _sil_0 = _c_0["sil"];
    const _ids_0 = _c_0["ids"];
    const _centers_0 = _c_0["centers"];
    const _cs_1 = _rest_0["splits"];
    const _ss_1 = _rest_0["scores"];
    return {$: "Listed", "splits": {$: "Con", "head": {$: "Split", "k": _k_0, "sil": _sil_0, "ids": _ids_0, "centers": _centers_0}, "tail": _cs_1}, "scores": {$: "Con", "head": {$: "Score", "k": _k_0, "sil": _sil_0}, "tail": _ss_1}};
  }
}

function $listed(_xs_0) {
  if (_xs_0.$ === "Nil") {
    return {$: "Listed", "splits": {$: "Nil"}, "scores": {$: "Nil"}};
  } else {
    const _c_0 = _xs_0["head"];
    const _rest_0 = _xs_0["tail"];
    return $note(_c_0, $$listed(_rest_0));
  }
}

function $settle(_xs_0, _field_0, _prior_0) {
  const _cs_0 = _field_0["splits"];
  const _ss_0 = _field_0["scores"];
  return $publish(_xs_0, $$chosen(_cs_0, $$select(_ss_0, _prior_0)));
}

function $choose(_xs_0, _choices_0, _prior_0) {
  return $settle(_xs_0, $$listed(_choices_0), _prior_0);
}

function $Bool_pick(_c_0, _a_0, _b_0) {
  if (!_c_0) {
    return _b_0;
  } else {
    return _a_0;
  }
}

function $List_reverse(_xs_0) {
  return $List_reverse_go(_xs_0, {$: "Nil"});
}

function $List_replicate(_n_0, _x_0) {
  if (_n_0 == 0) {
    return {$: "Nil"};
  } else {
    const _p_0 = (_n_0 - 1);
    return {$: "Con", "head": _x_0, "tail": $$List_replicate(_p_0, _x_0)};
  }
}

function $List_length(_xs_0) {
  if (_xs_0.$ === "Nil") {
    return 0;
  } else {
    const _t_0 = _xs_0["tail"];
    return nat_chk($$List_length(_t_0) + 1);
  }
}

function $Nat_is_ge(_a_0, _b_0) {
  return $Cmp_is_ge(cmp_new(_a_0, _b_0));
}

function $F32_min(_a_0, _b_0) {
  return $Bool_pick((_a_0 < _b_0), _a_0, _b_0);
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

function $List_set(_xs_0, _n_0, _x_0) {
  if (_xs_0.$ === "Nil") {
    return {$: "Nil"};
  } else {
    const _h_0 = _xs_0["head"];
    const _t_0 = _xs_0["tail"];
    if (_n_0 == 0) {
      return {$: "Con", "head": _x_0, "tail": _t_0};
    } else {
      const _p_0 = (_n_0 - 1);
      return {$: "Con", "head": _h_0, "tail": $$List_set(_t_0, _p_0, _x_0)};
    }
  }
}

function $Bool_not(_b_0) {
  if (!_b_0) {
    return true;
  } else {
    return false;
  }
}

function $F32_max(_a_0, _b_0) {
  return $Bool_pick((_a_0 < _b_0), _b_0, _a_0);
}

function $Nat_is_le(_a_0, _b_0) {
  return $Cmp_is_le(cmp_new(_a_0, _b_0));
}

function $F32_round(_a_0) {
  const _f_0 = Math.fround(Math.floor(_a_0));
  const _x_0 = Math.fround(_a_0 - _f_0);
  const _x_1 = $$Bool_pick((_x_0 >= 0.5), 1, 0);
  const _r_0 = Math.fround(_f_0 + _x_1);
  return $F32_round_zero(_a_0, _r_0, (_r_0 === 0));
}

function $Nat_div(_a_0, _b_0) {
  return $Nat_div_go(nat_divmod(_a_0, _b_0));
}

function $Nat_is_gt(_a_0, _b_0) {
  return $Cmp_is_gt(cmp_new(_a_0, _b_0));
}

function $List_drop($0, $1) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _n_0 = $1;
      if (_xs_0.$ === "Nil") {
        return {$: "Nil"};
      } else {
        const _h_0 = _xs_0["head"];
        const _t_0 = _xs_0["tail"];
        if (_n_0 == 0) {
          return {$: "Con", "head": _h_0, "tail": _t_0};
        } else {
          const _p_0 = (_n_0 - 1);
          $0 = _t_0;
          $1 = _p_0;
          continue;
        }
      }
    }
  }
}

function $List_range(_n_0) {
  return $List_range_go(_n_0, {$: "Nil"});
}

function $List_reverse_go($0, $1) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _acc_0 = $1;
      if (_xs_0.$ === "Nil") {
        return _acc_0;
      } else {
        const _h_0 = _xs_0["head"];
        const _t_0 = _xs_0["tail"];
        $0 = _t_0;
        $1 = {$: "Con", "head": _h_0, "tail": _acc_0};
        continue;
      }
    }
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

function $Cmp_is_le(_c_0) {
  if (_c_0.$ === "GT") {
    return false;
  } else {
    return true;
  }
}

function $F32_round_zero(_a_0, _r_0, _zero_0) {
  if (_zero_0) {
    return Math.fround(_a_0 * 0);
  } else {
    return _r_0;
  }
}

function $Nat_div_go(_p_0) {
  const _q_0 = _p_0["fst"];
  return _q_0;
}

function $Cmp_is_gt(_c_0) {
  if (_c_0.$ === "GT") {
    return true;
  } else {
    return false;
  }
}

function $List_range_go($0, $1) {
  for (;;) {
    {
      const _n_0 = $0;
      const _acc_0 = $1;
      if (_n_0 == 0) {
        return _acc_0;
      } else {
        const _p_0 = (_n_0 - 1);
        $0 = _p_0;
        $1 = {$: "Con", "head": _p_0, "tail": _acc_0};
        continue;
      }
    }
  }
}

const $$strips = $strips;
const $$observe = $observe;
const $$record = $record;
const $$pairs = $pairs;
const $$together = $together;
const $$high = $high;
const $$signed = $signed;
const $$times = $times;
const $$minus = $minus;
const $$covariance = $covariance;
const $$Bool_pick = $Bool_pick;
const $$prepend = $prepend;
const $$line = $line;
const $$insert_line = $insert_line;
const $$plus = $plus;
const $$dot = $dot;
const $$subtract = $subtract;
const $$unit = $unit;
const $$List_length = $List_length;
const $$leading = $leading;
const $$corrected = $corrected;
const $$deflate = $deflate;
const $$strongest = $strongest;
const $$multiply = $multiply;
const $$normalize = $normalize;
const $$change = $change;
const $$initial = $initial;
const $$values = $values;
const $$List_reverse = $List_reverse;
const $$gram = $gram;
const $$power = $power;
const $$add_scaled = $add_scaled;
const $$origin = $origin;
const $$contribute = $contribute;
const $$project = $project;
const $$distance = $distance;
const $$F32_min = $F32_min;
const $$draw = $draw;
const $$update = $update;
const $$nearest = $nearest;
const $$Nat_is_eq = $Nat_is_eq;
const $$add_if = $add_if;
const $$sum_group = $sum_group;
const $$totals = $totals;
const $$Bool_and = $Bool_and;
const $$sample_at = $sample_at;
const $$weight = $weight;
const $$point_at = $point_at;
const $$farther = $farther;
const $$remove_weight = $remove_weight;
const $$List_set = $List_set;
const $$divide = $divide;
const $$farthest = $farthest;
const $$relocate = $relocate;
const $$assignments = $assignments;
const $$same = $same;
const $$Bool_not = $Bool_not;
const $$centers = $centers;
const $$inertia = $inertia;
const $$seed = $seed;
const $$lloyd = $lloyd;
const $$compete = $compete;
const $$pool = $pool;
const $$F32_max = $F32_max;
const $$extend = $extend;
const $$coordinate = $coordinate;
const $$lower = $lower;
const $$put = $put;
const $$cells = $cells;
const $$midpoint = $midpoint;
const $$Nat_is_le = $Nat_is_le;
const $$pivot = $pivot;
const $$split = $split;
const $$side = $side;
const $$bounds = $bounds;
const $$leaf = $leaf;
const $$tree = $tree;
const $$flatten = $flatten;
const $$locate = $locate;
const $$key = $key;
const $$contains = $contains;
const $$Nat_is_ge = $Nat_is_ge;
const $$Nat_div = $Nat_div;
const $$Nat_is_gt = $Nat_is_gt;
const $$lookups = $lookups;
const $$count = $count;
const $$distinct = $distinct;
const $$index_at = $index_at;
const $$remap = $remap;
const $$expand = $expand;
const $$kmeans = $kmeans;
const $$distances = $distances;
const $$compare_group = $compare_group;
const $$nearby = $nearby;
const $$contribution = $contribution;
const $$List_replicate = $List_replicate;
const $$populated = $populated;
const $$means = $means;
const $$refine = $refine;
const $$silhouettes = $silhouettes;
const $$floor_met = $floor_met;
const $$List_range = $List_range;
const $$better = $better;
const $$buffer_hundredths = $buffer_hundredths;
const $$improves = $improves;
const $$leader = $leader;
const $$previous = $previous;
const $$chosen = $chosen;
const $$size = $size;
const $$sufficient = $sufficient;
const $$allowed = $allowed;
const $$covered = $covered;
const $$zeros = $zeros;
const $$centroid = $centroid;
const $$valid = $valid;
const $$united = $united;
const $$listed = $listed;
const $$select = $select;export default {
  "observe": run_lib((a0,a1,a2) => run_loop($observe(nat_in(a0),nat_in(a1),a2)), 3),
  "strips": run_lib((a0) => run_loop($strips(a0)), 1),
  "record": run_lib((a0,a1,a2,a3) => run_loop($record(a0,a1 >>> 0,nat_in(a2),nat_in(a3))), 4),
  "pairs": run_lib((a0,a1,a2,a3) => run_loop($pairs(a0,a1 >>> 0,nat_in(a2),a3)), 4),
  "together": run_lib((a0,a1,a2) => run_loop($together(a0,a1 >>> 0,a2)), 3),
  "everyone": run_lib((a0,a1,a2) => run_loop($everyone(a0,a1 >>> 0,a2)), 3),
  "signed": run_lib((a0,a1) => run_loop($signed(nat_in(a0),nat_in(a1))), 2),
  "corrected": run_lib((a0,a1) => run_loop($corrected(Math.fround(a0),Math.fround(a1))), 2),
  "plus": run_lib((a0,a1) => run_loop($plus(a0,a1)), 2),
  "minus": run_lib((a0,a1) => run_loop($minus(a0,a1)), 2),
  "high": run_lib((a0) => run_loop($high(Math.fround(a0))), 1),
  "times": run_lib((a0,a1) => run_loop($times(a0,a1)), 2),
  "leading": run_lib((a0) => run_loop($leading(a0)), 1),
  "covariance": run_lib((a0,a1,a2) => run_loop($covariance(a0,a1,a2)), 3),
  "prepend": run_lib((a0,a1,a2,a3) => run_loop($prepend(a0,a1,a2,a3)), 4),
  "line": run_lib((a0,a1,a2,a3,a4,a5) => run_loop($line(a0,a1 >>> 0,a2 >>> 0,a3 >>> 0,a4,a5)), 6),
  "insert_line": run_lib((a0,a1) => run_loop($insert_line(a0,a1)), 2),
  "gram": run_lib((a0,a1,a2,a3,a4) => run_loop($gram(a0,a1,a2 >>> 0,a3 >>> 0,a4)), 5),
  "dot": run_lib((a0,a1,a2) => run_loop($dot(a0,a1,a2)), 3),
  "multiply": run_lib((a0,a1,a2) => run_loop($multiply(a0,a1,a2)), 3),
  "subtract": run_lib((a0,a1,a2) => run_loop($subtract(a0,a1,a2)), 3),
  "deflate": run_lib((a0,a1) => run_loop($deflate(a0,a1)), 2),
  "unit": run_lib((a0,a1) => run_loop($unit(a0,a1)), 2),
  "normalized": run_lib((a0,a1,a2,a3) => run_loop($normalized(a0,a1,a2,Math.fround(a3))), 4),
  "normalize": run_lib((a0,a1) => run_loop($normalize(a0,a1)), 2),
  "change": run_lib((a0,a1,a2) => run_loop($change(a0,a1,Math.fround(a2))), 3),
  "strongest": run_lib((a0,a1) => run_loop($strongest(a0,Math.fround(a1))), 2),
  "power": run_lib((a0,a1,a2,a3,a4) => run_loop($power(nat_in(a0),a1,a2,a3,a4)), 5),
  "initial": run_lib((a0) => run_loop($initial(a0)), 1),
  "values": run_lib((a0) => run_loop($values(a0)), 1),
  "blank": run_lib((a0) => run_loop($blank(nat_in(a0))), 1),
  "axes": run_lib((a0,a1,a2,a3,a4) => run_loop($axes(a0,a1,a2 >>> 0,a3,a4)), 5),
  "origin": run_lib(() => run_loop($origin()), 0),
  "distance": run_lib((a0,a1) => run_loop($distance(a0,a1)), 2),
  "add_scaled": run_lib((a0,a1,a2) => run_loop($add_scaled(a0,a1,Math.fround(a2))), 3),
  "divide": run_lib((a0,a1) => run_loop($divide(a0,Math.fround(a1))), 2),
  "contribute": run_lib((a0,a1,a2) => run_loop($contribute(a0,nat_in(a1),a2)), 3),
  "project": run_lib((a0,a1,a2,a3) => run_loop($project(a0,nat_in(a1),Math.fround(a2),a3)), 4),
  "projections": run_lib((a0,a1,a2) => run_loop($projections(a0,Math.fround(a1),a2)), 3),
  "participants": run_lib((a0,a1,a2) => run_loop($participants(a0,Math.fround(a1),a2)), 3),
  "eligible": run_lib((a0,a1) => run_loop($eligible(nat_in(a0),nat_in(a1))), 2),
  "closest": run_lib((a0,a1,a2,a3,a4) => run_loop($closest(a0,a1,nat_in(a2),nat_in(a3),Math.fround(a4))), 5),
  "nearest": run_lib((a0,a1) => run_loop($nearest(a0,a1)), 2),
  "count": run_lib((a0,a1) => run_loop($count(a0,nat_in(a1))), 2),
  "point_at": run_lib((a0,a1) => run_loop($point_at(a0,nat_in(a1))), 2),
  "index_at": run_lib((a0,a1) => run_loop($index_at(a0,nat_in(a1))), 2),
  "pool": run_lib((a0,a1,a2,a3) => run_loop($pool(a0,a1,Math.fround(a2),nat_in(a3))), 4),
  "update": run_lib((a0,a1,a2,a3,a4) => run_loop($update(a0,a1,a2,Math.fround(a3),nat_in(a4))), 5),
  "draw": run_lib((a0,a1,a2,a3,a4) => run_loop($draw(a0,Math.fround(a1),a2,a3,a4)), 5),
  "seed": run_lib((a0,a1,a2,a3) => run_loop($seed(a0,a1,a2,a3)), 4),
  "assignments": run_lib((a0,a1,a2) => run_loop($assignments(a0,a1,a2)), 3),
  "same": run_lib((a0,a1,a2) => run_loop($same(a0,a1,a2)), 3),
  "add_if": run_lib((a0,a1,a2) => run_loop($add_if(a0,a1,a2)), 3),
  "sum_group": run_lib((a0,a1,a2,a3) => run_loop($sum_group(a0,a1,nat_in(a2),a3)), 4),
  "totals": run_lib((a0,a1,a2,a3) => run_loop($totals(a0,a1,a2,nat_in(a3))), 4),
  "sample_at": run_lib((a0,a1) => run_loop($sample_at(a0,nat_in(a1))), 2),
  "weight": run_lib((a0) => run_loop($weight(a0)), 1),
  "farther": run_lib((a0,a1,a2,a3,a4,a5) => run_loop($farther(a0,nat_in(a1),nat_in(a2),a3,Math.fround(a4),a5)), 6),
  "farthest": run_lib((a0,a1,a2,a3,a4,a5) => run_loop($farthest(a0,a1,a2,a3,nat_in(a4),a5)), 6),
  "remove_weight": run_lib((a0,a1) => run_loop($remove_weight(a0,Math.fround(a1))), 2),
  "repair": run_lib((a0,a1,a2) => run_loop($repair(a0,nat_in(a1),a2)), 3),
  "relocate": run_lib((a0,a1,a2,a3,a4) => run_loop($relocate(a0,a1,a2,nat_in(a3),a4)), 5),
  "centers": run_lib((a0,a1,a2,a3) => run_loop($centers(nat_in(a0),nat_in(a1),a2,a3)), 4),
  "lloyd": run_lib((a0,a1,a2,a3) => run_loop($lloyd(nat_in(a0),a1,nat_in(a2),a3)), 4),
  "inertia": run_lib((a0,a1,a2,a3) => run_loop($inertia(a0,a1,a2,Math.fround(a3))), 4),
  "compete": run_lib((a0,a1,a2) => run_loop($compete(a0,a1,a2)), 3),
  "restarts": run_lib((a0,a1,a2,a3) => run_loop($restarts(a0,a1,a2,a3)), 4),
  "kmeans": run_lib((a0,a1) => run_loop($kmeans(a0,a1)), 2),
  "extend": run_lib((a0,a1) => run_loop($extend(a0,a1)), 2),
  "measure": run_lib((a0,a1) => run_loop($measure(a0,a1)), 2),
  "bounds": run_lib((a0) => run_loop($bounds(a0)), 1),
  "coordinate": run_lib((a0,a1) => run_loop($coordinate(a0,a1)), 2),
  "lower": run_lib((a0,a1) => run_loop($lower(a0,a1)), 2),
  "put": run_lib((a0,a1,a2) => run_loop($put(a0,a1,a2)), 3),
  "split": run_lib((a0,a1,a2) => run_loop($split(a0,a1,a2)), 3),
  "cells": run_lib((a0) => run_loop($cells(a0)), 1),
  "side": run_lib((a0,a1) => run_loop($side(a0,a1)), 2),
  "midpoint": run_lib((a0,a1,a2) => run_loop($midpoint(Math.fround(a0),Math.fround(a1),Math.fround(a2))), 3),
  "pivot": run_lib((a0) => run_loop($pivot(a0)), 1),
  "leaf": run_lib((a0,a1) => run_loop($leaf(a0,nat_in(a1))), 2),
  "cell": run_lib((a0) => run_loop($cell(a0)), 1),
  "tree": run_lib((a0,a1,a2,a3,a4) => run_loop($tree(nat_in(a0),a1,nat_in(a2),a3,a4)), 5),
  "flatten": run_lib((a0,a1) => run_loop($flatten(a0,a1)), 2),
  "locate": run_lib((a0,a1,a2,a3) => run_loop($locate(nat_in(a0),a1,a2,nat_in(a3))), 4),
  "lookups": run_lib((a0,a1,a2) => run_loop($lookups(a0,a1,a2)), 3),
  "key": run_lib((a0) => run_loop($key(Math.fround(a0))), 1),
  "contains": run_lib((a0,a1,a2) => run_loop($contains(a0,a1,a2)), 3),
  "distinct": run_lib((a0,a1,a2,a3,a4) => run_loop($distinct(a0,nat_in(a1),a2,nat_in(a3),a4)), 5),
  "plan_bins": run_lib((a0,a1,a2) => run_loop($plan_bins(a0,nat_in(a1),nat_in(a2))), 3),
  "prepare": run_lib((a0,a1,a2,a3,a4,a5) => run_loop($prepare(a0,nat_in(a1),nat_in(a2),a3,a4,a5)), 6),
  "plan": run_lib((a0) => run_loop($plan(a0)), 1),
  "remap": run_lib((a0,a1,a2) => run_loop($remap(a0,a1,a2)), 3),
  "expand": run_lib((a0,a1) => run_loop($expand(a0,a1)), 2),
  "compact": run_lib((a0,a1,a2,a3,a4,a5) => run_loop($compact(a0,a1,nat_in(a2),a3,a4,a5)), 6),
  "compress": run_lib((a0,a1) => run_loop($compress(a0,a1)), 2),
  "base": run_lib((a0,a1) => run_loop($base(a0,a1)), 2),
  "distances": run_lib((a0,a1,a2,a3,a4) => run_loop($distances(a0,a1,nat_in(a2),a3,Math.fround(a4))), 5),
  "compare_group": run_lib((a0,a1,a2,a3) => run_loop($compare_group(a0,Math.fround(a1),Math.fround(a2),a3)), 4),
  "nearby": run_lib((a0,a1,a2,a3,a4,a5,a6) => run_loop($nearby(a0,a1,a2,nat_in(a3),a4,nat_in(a5),a6)), 7),
  "contribution": run_lib((a0,a1,a2,a3) => run_loop($contribution(a0,Math.fround(a1),a2,a3)), 4),
  "average": run_lib((a0) => run_loop($average(a0)), 1),
  "silhouettes": run_lib((a0,a1,a2,a3,a4,a5) => run_loop($silhouettes(a0,a1,a2,a3,a4,a5)), 6),
  "silhouette": run_lib((a0,a1,a2) => run_loop($silhouette(a0,a1,nat_in(a2))), 3),
  "populated": run_lib((a0) => run_loop($populated(a0)), 1),
  "means": run_lib((a0) => run_loop($means(a0)), 1),
  "refine": run_lib((a0,a1,a2) => run_loop($refine(nat_in(a0),a1,a2)), 3),
  "proposal": run_lib((a0,a1,a2) => run_loop($proposal(nat_in(a0),Math.fround(a1),a2)), 3),
  "align": run_lib((a0,a1,a2,a3,a4,a5) => run_loop($align(a0,a1,a2,nat_in(a3),Math.fround(a4),a5)), 6),
  "floor_met": run_lib((a0) => run_loop($floor_met(Math.fround(a0))), 1),
  "assess": run_lib((a0,a1,a2,a3) => run_loop($assess(a0,a1,a2,nat_in(a3))), 4),
  "candidate": run_lib((a0,a1,a2,a3) => run_loop($candidate(a0,a1,nat_in(a2),a3)), 4),
  "candidates": run_lib((a0,a1) => run_loop($candidates(nat_in(a0),a1)), 2),
  "attempts": run_lib((a0) => run_loop($attempts(a0)), 1),
  "better": run_lib((a0,a1) => run_loop($better(a0,a1)), 2),
  "leader": run_lib((a0,a1) => run_loop($leader(a0,a1)), 2),
  "previous": run_lib((a0,a1,a2) => run_loop($previous(a0,nat_in(a1),a2)), 3),
  "buffer_hundredths": run_lib(() => run_loop($buffer_hundredths()), 0),
  "improves": run_lib((a0,a1) => run_loop($improves(Math.fround(a0),Math.fround(a1))), 2),
  "smooth": run_lib((a0,a1) => run_loop($smooth(a0,a1)), 2),
  "select": run_lib((a0,a1) => run_loop($select(a0,a1)), 2),
  "chosen": run_lib((a0,a1) => run_loop($chosen(a0,nat_in(a1))), 2),
  "size": run_lib((a0,a1,a2) => run_loop($size(a0,nat_in(a1),nat_in(a2))), 3),
  "sufficient": run_lib((a0,a1) => run_loop($sufficient(nat_in(a0),a1)), 2),
  "covered": run_lib((a0,a1,a2,a3) => run_loop($covered(a0,a1,nat_in(a2),a3)), 4),
  "allowed": run_lib((a0,a1,a2) => run_loop($allowed(nat_in(a0),a1,a2)), 3),
  "valid": run_lib((a0,a1,a2,a3,a4) => run_loop($valid(a0,nat_in(a1),Math.fround(a2),a3,a4)), 5),
  "zeros": run_lib((a0,a1) => run_loop($zeros(a0,a1)), 2),
  "centroid": run_lib((a0) => run_loop($centroid(a0)), 1),
  "united": run_lib((a0) => run_loop($united(a0)), 1),
  "publish": run_lib((a0,a1) => run_loop($publish(a0,a1)), 2),
  "note": run_lib((a0,a1) => run_loop($note(a0,a1)), 2),
  "listed": run_lib((a0) => run_loop($listed(a0)), 1),
  "settle": run_lib((a0,a1,a2) => run_loop($settle(a0,a1,a2)), 3),
  "choose": run_lib((a0,a1,a2) => run_loop($choose(a0,a1,a2)), 3),
};
