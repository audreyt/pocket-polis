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

function $base(_lang_0) {
  if (_lang_0.$ === "En") {
    return "en";
  } else if (_lang_0.$ === "Ja") {
    return "ja";
  } else if (_lang_0.$ === "Ko") {
    return "ko";
  } else if (_lang_0.$ === "Vi") {
    return "vi";
  } else if (_lang_0.$ === "Th") {
    return "th";
  } else if (_lang_0.$ === "Id") {
    return "id";
  } else if (_lang_0.$ === "Ms") {
    return "ms";
  } else if (_lang_0.$ === "Tl") {
    return "tl";
  } else if (_lang_0.$ === "Hi") {
    return "hi";
  } else if (_lang_0.$ === "Bn") {
    return "bn";
  } else if (_lang_0.$ === "Ta") {
    return "ta";
  } else if (_lang_0.$ === "Es") {
    return "es";
  } else if (_lang_0.$ === "Pt") {
    return "pt";
  } else if (_lang_0.$ === "Fr") {
    return "fr";
  } else if (_lang_0.$ === "De") {
    return "de";
  } else if (_lang_0.$ === "It") {
    return "it";
  } else if (_lang_0.$ === "Nl") {
    return "nl";
  } else if (_lang_0.$ === "Pl") {
    return "pl";
  } else if (_lang_0.$ === "Uk") {
    return "uk";
  } else if (_lang_0.$ === "Ru") {
    return "ru";
  } else if (_lang_0.$ === "Sr") {
    return "sr";
  } else if (_lang_0.$ === "Tr") {
    return "tr";
  } else if (_lang_0.$ === "Sv") {
    return "sv";
  } else if (_lang_0.$ === "Sw") {
    return "sw";
  } else if (_lang_0.$ === "Am") {
    return "am";
  } else if (_lang_0.$ === "Ar") {
    return "ar";
  } else if (_lang_0.$ === "Fa") {
    return "fa";
  } else if (_lang_0.$ === "He") {
    return "he";
  } else {
    return "ur";
  }
}

function $code(_loc_0) {
  if (_loc_0.$ === "Unknown") {
    return "";
  } else if (_loc_0.$ === "Taiwan") {
    return "zh-TW";
  } else if (_loc_0.$ === "Mainland") {
    return "zh-CN";
  } else {
    const _t_0 = _loc_0["lang"];
    if (_t_0.$ === "Pt") {
      return "pt-BR";
    } else {
      return $base(_t_0);
    }
  }
}

function $left() {
  return {$: "Con", "head": {$: "Local", "lang": {$: "En"}}, "tail": {$: "Con", "head": {$: "Taiwan"}, "tail": {$: "Con", "head": {$: "Mainland"}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Ja"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Ko"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Vi"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Th"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Id"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Ms"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Tl"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Hi"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Bn"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Ta"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Es"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Pt"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Fr"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "De"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "It"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Nl"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Pl"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Uk"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Ru"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Sr"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Tr"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Sv"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Sw"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Am"}}, "tail": {$: "Nil"}}}}}}}}}}}}}}}}}}}}}}}}}}}};
}

function $right() {
  return {$: "Con", "head": {$: "Local", "lang": {$: "Ar"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Fa"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "He"}}, "tail": {$: "Con", "head": {$: "Local", "lang": {$: "Ur"}}, "tail": {$: "Nil"}}}}};
}

function $regional(_tag_0, _stem_0) {
  const _x_0 = (_tag_0 === _stem_0);
  const _x_1 = $$String_starts_with(_tag_0, (_stem_0 + "-"));
  return (_x_0 || _x_1);
}

function $key(_loc_0) {
  return $String_to_lower($$code(_loc_0));
}

function $accepts(_loc_0, _tag_0) {
  if (_loc_0.$ === "Unknown") {
    return false;
  } else if (_loc_0.$ === "Taiwan") {
    const _x_0 = $$key({$: "Taiwan"});
    const _x_1 = (_tag_0 === "zh");
    const _x_2 = (_tag_0 === _x_0);
    const _x_3 = (_x_1 || _x_2);
    const _x_4 = (_tag_0 === "zh-hk");
    const _x_5 = (_x_3 || _x_4);
    const _x_6 = (_tag_0 === "zh-mo");
    const _x_7 = (_x_5 || _x_6);
    const _x_8 = $$String_starts_with(_tag_0, "zh-hant");
    return (_x_7 || _x_8);
  } else if (_loc_0.$ === "Mainland") {
    const _x_9 = $$key({$: "Mainland"});
    const _x_10 = (_tag_0 === _x_9);
    const _x_11 = (_tag_0 === "zh-sg");
    const _x_12 = (_x_10 || _x_11);
    const _x_13 = $$String_starts_with(_tag_0, "zh-hans");
    return (_x_12 || _x_13);
  } else {
    const _t_0 = _loc_0["lang"];
    if (_t_0.$ === "Tl") {
      const _x_14 = $$regional(_tag_0, $$base({$: "Tl"}));
      const _x_15 = $$regional(_tag_0, "fil");
      return (_x_14 || _x_15);
    } else {
      return $regional(_tag_0, $$base(_t_0));
    }
  }
}

function $lookup(_options_0, _tag_0) {
  if (_options_0.$ === "Nil") {
    return {$: "Unknown"};
  } else {
    const _loc_0 = _options_0["head"];
    const _rest_0 = _options_0["tail"];
    return $Bool_pick($$accepts(_loc_0, _tag_0), _loc_0, $$lookup(_rest_0, _tag_0));
  }
}

function $choose(_tag_0) {
  return $lookup($$List_append($$left(), $$right()), _tag_0);
}

function $known(_loc_0) {
  if (_loc_0.$ === "Unknown") {
    return false;
  } else {
    return true;
  }
}

function $rtl(_loc_0) {
  return $known($$lookup($$right(), $$code(_loc_0)));
}

function $policy(_cache_0) {
  if (_cache_0.$ === "Hot") {
    return {$: "Limits", "ttl": (1500 ), "cap": (500 ), "touch_read": false, "touch_write": false};
  } else if (_cache_0.$ === "Approved") {
    return {$: "Limits", "ttl": (2000 ), "cap": (500 ), "touch_read": false, "touch_write": false};
  } else if (_cache_0.$ === "Directory") {
    return {$: "Limits", "ttl": (15000 ), "cap": 200, "touch_read": true, "touch_write": true};
  } else if (_cache_0.$ === "Negative") {
    return {$: "Limits", "ttl": (30000 ), "cap": (1000 ), "touch_read": false, "touch_write": true};
  } else {
    return {$: "Limits", "ttl": 0, "cap": (500 ), "touch_read": false, "touch_write": true};
  }
}

function $read_hit(_fresh_0, _rule_0) {
  if (!_fresh_0) {
    return {$: "Forget"};
  } else {
    const _touch_0 = _rule_0["touch_read"];
    return $Bool_pick(_touch_0, {$: "Touch"}, {$: "Keep"});
  }
}

function $write_slot(_full_0, _rule_0) {
  if (_full_0) {
    return {$: "Evict"};
  } else {
    const _touch_0 = _rule_0["touch_write"];
    return $Bool_pick(_touch_0, {$: "Touch"}, {$: "Keep"});
  }
}

function $digits($0, $1) {
  for (;;) {
    {
      const _s_0 = $0;
      const _ok_0 = $1;
      if (_s_0 === "") {
        if (!_ok_0) {
          return false;
        } else {
          return true;
        }
      } else {
        const _h_0 = _s_0.slice(0, char_len(_s_0));
        const _t_0 = _s_0.slice(char_len(_s_0));
        if (!_ok_0) {
          return false;
        } else {
          $0 = _t_0;
          $1 = $$Char_is_digit(_h_0);
          continue;
        }
      }
    }
  }
}

function $valid_rev(_s_0) {
  if (_s_0 === "") {
    return false;
  } else {
    const _h_0 = _s_0.slice(0, char_len(_s_0));
    const _t_0 = _s_0.slice(char_len(_s_0));
    return $digits(_t_0, $$Char_is_digit(_h_0));
  }
}

function $older(_history_0, _rev_0) {
  if (_history_0.$ === "Nil") {
    return {$: "Nil"};
  } else {
    const _h_0 = _history_0["head"];
    const _t_0 = _history_0["tail"];
    return $List_filter_put(_h_0, $$older(_t_0, _rev_0), $$Bool_not((_h_0 === _rev_0)));
  }
}

function $remember(_rev_0, _history_0) {
  return {$: "Con", "head": _rev_0, "tail": $$List_take($$older(_history_0, _rev_0), 3)};
}

function $between(_x_0, _lo_0, _hi_0) {
  return $Bool_and((_x_0 >= _lo_0), (_x_0 <= _hi_0));
}

function $cut(_size_0, _limit_0, _last_0) {
  return $Bool_pick($$Bool_and($$Nat_is_gt(_size_0, _limit_0), $$between(_last_0, 55296, 56319)), (_limit_0 < 1 ? 0 : _limit_0 - 1), (_size_0 < _limit_0 ? _size_0 : _limit_0));
}

function $hidden(_x_0) {
  const _x_1 = (_x_0 < 32);
  const _x_2 = $$between(_x_0, 127, 159);
  const _x_3 = (_x_1 || _x_2);
  const _x_4 = (_x_0 === 1564);
  const _x_5 = (_x_3 || _x_4);
  const _x_6 = (_x_0 === 6158);
  const _x_7 = (_x_5 || _x_6);
  const _x_8 = $$between(_x_0, 8203, 8207);
  const _x_9 = (_x_7 || _x_8);
  const _x_10 = $$between(_x_0, 8234, 8238);
  const _x_11 = (_x_9 || _x_10);
  const _x_12 = $$between(_x_0, 8288, 8303);
  const _x_13 = (_x_11 || _x_12);
  const _x_14 = (_x_0 === 65279);
  const _x_15 = (_x_13 || _x_14);
  const _x_16 = $$between(_x_0, 917504, 917631);
  const _x_17 = (_x_15 || _x_16);
  const _x_18 = $$between(_x_0, 917760, 917999);
  return (_x_17 || _x_18);
}

function $space(_x_0) {
  const _x_1 = (_x_0 === 32);
  const _x_2 = (_x_0 === 160);
  const _x_3 = (_x_1 || _x_2);
  const _x_4 = (_x_0 === 5760);
  const _x_5 = (_x_3 || _x_4);
  const _x_6 = $$between(_x_0, 8192, 8202);
  const _x_7 = (_x_5 || _x_6);
  const _x_8 = $$between(_x_0, 8232, 8233);
  const _x_9 = (_x_7 || _x_8);
  const _x_10 = (_x_0 === 8239);
  const _x_11 = (_x_9 || _x_10);
  const _x_12 = (_x_0 === 8287);
  const _x_13 = (_x_11 || _x_12);
  const _x_14 = (_x_0 === 12288);
  return (_x_13 || _x_14);
}

function $visible(_x_0, _lines_0, _cr_0) {
  const _x_1 = (_x_0 === 13);
  const _x_2 = (_x_0 === 10);
  const _newline_0 = (_x_1 || _x_2);
  return $Bool_pick(_newline_0, $$Bool_pick(_lines_0, $$Bool_pick($$Bool_and(_cr_0, (_x_0 === 10)), 0, 10), 32), $$Bool_pick($$Bool_and($$Bool_not(_lines_0), (_x_0 === 9)), 32, $$Bool_pick($$hidden(_x_0), 0, $$Bool_pick($$space(_x_0), 32, _x_0))));
}

function $emit(_out_0, _gap_0, _cr_0, _x_0) {
  const _blank_0 = (_x_0 === 32);
  const _x_1 = (_x_0 === 0);
  const _x_2 = $$Bool_and(_blank_0, _gap_0);
  const _skip_0 = (_x_1 || _x_2);
  const _piece_0 = $$Bool_pick(_skip_0, "", (char_new(_x_0) + ""));
  const _x_3 = $$Bool_and(_skip_0, _gap_0);
  return {$: "Written", "out": (_out_0 + _piece_0), "gap": (_blank_0 || _x_3), "cr": _cr_0};
}

function $clean($0, $1, $2) {
  for (;;) {
    {
      const _s_0 = $0;
      const _lines_0 = $1;
      const _state_0 = $2;
      if (_s_0 === "") {
        const _out_0 = _state_0["out"];
        return _out_0;
      } else {
        const _t_0 = _s_0.slice(0, char_len(_s_0));
        const _x_0 = char_code(_t_0);
        const _tail_0 = _s_0.slice(char_len(_s_0));
        const _out_1 = _state_0["out"];
        const _gap_0 = _state_0["gap"];
        const _cr_0 = _state_0["cr"];
        $0 = _tail_0;
        $1 = _lines_0;
        $2 = $$emit(_out_1, _gap_0, (_x_0 === 13), $$visible(_x_0, _lines_0, _cr_0));
        continue;
      }
    }
  }
}

function $sanitize(_text_0, _lines_0) {
  return $clean(_text_0, _lines_0, {$: "Written", "out": "", "gap": false, "cr": false});
}

function $String_starts_with(_s_0, _p_0) {
  return $String_starts_with_go(_p_0, _s_0);
}

function $String_to_lower(_s_0) {
  if (_s_0 === "") {
    return "";
  } else {
    const _h_0 = _s_0.slice(0, char_len(_s_0));
    const _t_0 = _s_0.slice(char_len(_s_0));
    return ($$Char_to_lower(_h_0) + $$String_to_lower(_t_0));
  }
}

function $Bool_pick(_c_0, _a_0, _b_0) {
  if (!_c_0) {
    return _b_0;
  } else {
    return _a_0;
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

function $Char_is_digit(_c_0) {
  const _x_0 = char_code(_c_0);
  return $Bool_and((_x_0 >= 48), (_x_0 <= 57));
}

function $List_filter_put(_h_0, _r_0, _keep_0) {
  if (!_keep_0) {
    return _r_0;
  } else {
    return {$: "Con", "head": _h_0, "tail": _r_0};
  }
}

function $Bool_not(_b_0) {
  if (!_b_0) {
    return true;
  } else {
    return false;
  }
}

function $List_take(_xs_0, _n_0) {
  if (_xs_0.$ === "Nil") {
    return {$: "Nil"};
  } else {
    const _h_0 = _xs_0["head"];
    const _t_0 = _xs_0["tail"];
    if (_n_0 == 0) {
      return {$: "Nil"};
    } else {
      const _p_0 = (_n_0 - 1);
      return {$: "Con", "head": _h_0, "tail": $$List_take(_t_0, _p_0)};
    }
  }
}

function $Bool_and(_a_0, _b_0) {
  if (!_a_0) {
    return false;
  } else {
    return _b_0;
  }
}

function $Nat_is_gt(_a_0, _b_0) {
  return $Cmp_is_gt(cmp_new(_a_0, _b_0));
}

function $String_starts_with_go($0, $1, $2) {
  let $pc = 0;
  for (;;) switch ($pc) {
    case 0: {
      const _p_0 = $0;
      const _s_0 = $1;
      if (_p_0 === "") {
        return true;
      } else {
        const _y_0 = _p_0.slice(0, char_len(_p_0));
        const _yt_0 = _p_0.slice(char_len(_p_0));
        if (_s_0 === "") {
          return false;
        } else {
          const _x_0 = _s_0.slice(0, char_len(_s_0));
          const _xt_0 = _s_0.slice(char_len(_s_0));
          $0 = _yt_0;
          $1 = _xt_0;
          $2 = $$Char_is_eq(_x_0, _y_0);
          $pc = 1; continue;
        }
      }
    }
    case 1: {
      const _pt_0 = $0;
      const _t_0 = $1;
      const _same_0 = $2;
      if (!_same_0) {
        return false;
      } else {
        $0 = _pt_0;
        $1 = _t_0;
        $pc = 0; continue;
      }
    }
  }
}

function $Char_to_lower(_c_0) {
  const _x_0 = char_code(_c_0);
  const _x_1 = $$Bool_to_u32($$Char_is_upper(_c_0));
  const _x_2 = (Math.imul(_x_1, 32) >>> 0);
  return char_new(((_x_0 + _x_2) >>> 0));
}

function $Cmp_is_gt(_c_0) {
  if (_c_0.$ === "GT") {
    return true;
  } else {
    return false;
  }
}

function $String_starts_with_go_if($0, $1, $2) {
  let $pc = 1;
  for (;;) switch ($pc) {
    case 0: {
      const _p_0 = $0;
      const _s_0 = $1;
      if (_p_0 === "") {
        return true;
      } else {
        const _y_0 = _p_0.slice(0, char_len(_p_0));
        const _yt_0 = _p_0.slice(char_len(_p_0));
        if (_s_0 === "") {
          return false;
        } else {
          const _x_0 = _s_0.slice(0, char_len(_s_0));
          const _xt_0 = _s_0.slice(char_len(_s_0));
          $0 = _yt_0;
          $1 = _xt_0;
          $2 = $$Char_is_eq(_x_0, _y_0);
          $pc = 1; continue;
        }
      }
    }
    case 1: {
      const _pt_0 = $0;
      const _t_0 = $1;
      const _same_0 = $2;
      if (!_same_0) {
        return false;
      } else {
        $0 = _pt_0;
        $1 = _t_0;
        $pc = 0; continue;
      }
    }
  }
}

function $Char_is_eq(_a_0, _b_0) {
  const _x_0 = char_code(_a_0);
  const _y_0 = char_code(_b_0);
  return (_x_0 === _y_0);
}

function $Bool_to_u32(_b_0) {
  if (!_b_0) {
    return 0;
  } else {
    return 1;
  }
}

function $Char_is_upper(_c_0) {
  const _x_0 = char_code(_c_0);
  return $Bool_and((_x_0 >= 65), (_x_0 <= 90));
}

const $$String_starts_with = $String_starts_with;
const $$code = $code;
const $$key = $key;
const $$base = $base;
const $$regional = $regional;
const $$accepts = $accepts;
const $$lookup = $lookup;
const $$left = $left;
const $$right = $right;
const $$List_append = $List_append;
const $$Char_is_digit = $Char_is_digit;
const $$older = $older;
const $$Bool_not = $Bool_not;
const $$List_take = $List_take;
const $$Nat_is_gt = $Nat_is_gt;
const $$between = $between;
const $$Bool_and = $Bool_and;
const $$Bool_pick = $Bool_pick;
const $$hidden = $hidden;
const $$space = $space;
const $$visible = $visible;
const $$emit = $emit;
const $$Char_to_lower = $Char_to_lower;
const $$String_to_lower = $String_to_lower;
const $$Char_is_eq = $Char_is_eq;
const $$Char_is_upper = $Char_is_upper;
const $$Bool_to_u32 = $Bool_to_u32;export default {
  "base": run_lib((a0) => str_out(run_loop($base(a0))), 1),
  "code": run_lib((a0) => str_out(run_loop($code(a0))), 1),
  "left": run_lib(() => run_loop($left()), 0),
  "right": run_lib(() => run_loop($right()), 0),
  "regional": run_lib((a0,a1) => run_loop($regional(str_in(a0),str_in(a1))), 2),
  "key": run_lib((a0) => str_out(run_loop($key(a0))), 1),
  "accepts": run_lib((a0,a1) => run_loop($accepts(a0,str_in(a1))), 2),
  "lookup": run_lib((a0,a1) => run_loop($lookup(a0,str_in(a1))), 2),
  "choose": run_lib((a0) => run_loop($choose(str_in(a0))), 1),
  "known": run_lib((a0) => run_loop($known(a0)), 1),
  "rtl": run_lib((a0) => run_loop($rtl(a0)), 1),
  "policy": run_lib((a0) => run_loop($policy(a0)), 1),
  "read_hit": run_lib((a0,a1) => run_loop($read_hit(a0,a1)), 2),
  "write_slot": run_lib((a0,a1) => run_loop($write_slot(a0,a1)), 2),
  "digits": run_lib((a0,a1) => run_loop($digits(str_in(a0),a1)), 2),
  "valid_rev": run_lib((a0) => run_loop($valid_rev(str_in(a0))), 1),
  "older": run_lib((a0,a1) => run_loop($older(a0,str_in(a1))), 2),
  "remember": run_lib((a0,a1) => run_loop($remember(str_in(a0),a1)), 2),
  "between": run_lib((a0,a1,a2) => run_loop($between(a0 >>> 0,a1 >>> 0,a2 >>> 0)), 3),
  "cut": run_lib((a0,a1,a2) => run_loop($cut(nat_in(a0),nat_in(a1),a2 >>> 0)), 3),
  "hidden": run_lib((a0) => run_loop($hidden(a0 >>> 0)), 1),
  "space": run_lib((a0) => run_loop($space(a0 >>> 0)), 1),
  "visible": run_lib((a0,a1,a2) => run_loop($visible(a0 >>> 0,a1,a2)), 3),
  "emit": run_lib((a0,a1,a2,a3) => run_loop($emit(str_in(a0),a1,a2,a3 >>> 0)), 4),
  "clean": run_lib((a0,a1,a2) => str_out(run_loop($clean(str_in(a0),a1,a2))), 3),
  "sanitize": run_lib((a0,a1) => str_out(run_loop($sanitize(str_in(a0),a1))), 2),
};
