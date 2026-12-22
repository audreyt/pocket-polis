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

function $write(_origin_0, _site_0, _embed_0) {
  if (_origin_0.$ === "Local") {
    return true;
  } else if (_origin_0.$ === "Embed") {
    return _embed_0;
  } else if (_origin_0.$ === "Other") {
    return false;
  } else {
    if (_site_0.$ === "Outside") {
      return false;
    } else {
      return true;
    }
  }
}

function $live(_poll_0, _person_0, _expires_0, _now_0) {
  return $Bool_and($$Bool_and(_poll_0, _person_0), (_now_0 < _expires_0));
}

function $admit(_valid_0, _signed_0) {
  return $Bool_and(_valid_0, _signed_0);
}

function $digit(_unit_0) {
  const _x_0 = (_unit_0 < 48 ? 0 : _unit_0 - 48);
  return (9 < _x_0 ? 9 : _x_0);
}

function $decimal(_xs_0, _room_0, _acc_0) {
  if (_xs_0.$ === "Nil") {
    return {$: "Some", "value": _acc_0};
  } else {
    const _u_0 = _xs_0["head"];
    const _rest_0 = _xs_0["tail"];
    if (_room_0 == 0) {
      return {$: "None"};
    } else {
      const _r_0 = (_room_0 - 1);
      const _x_0 = nat_chk(10 * _acc_0);
      const _x_1 = $$digit(_u_0);
      return $Bool_pick($$Bool_and($$Nat_is_ge(_u_0, 48), $$Nat_is_le(_u_0, 57)), $$decimal(_rest_0, _r_0, nat_chk(_x_0 + _x_1)), {$: "None"});
    }
  }
}

function $value(_n_0, _fallback_0) {
  if (_n_0.$ === "None") {
    return _fallback_0;
  } else {
    const _x_0 = _n_0["value"];
    return _x_0;
  }
}

function $positive(_xs_0, _extra_0) {
  if (_xs_0.$ === "Nil") {
    return 0;
  } else {
    const _u_0 = _xs_0["head"];
    const _rest_0 = _xs_0["tail"];
    return $Bool_pick($$Bool_and($$Nat_is_gt(_u_0, 48), $$Nat_is_le(_u_0, 57)), $$value($$decimal(_rest_0, _extra_0, $$digit(_u_0)), 0), 0);
  }
}

function $strict(_xs_0) {
  return $positive(_xs_0, 9);
}

function $value_or(_n_0, _fallback_0) {
  if (_n_0 == 0) {
    return _fallback_0;
  } else {
    return _n_0;
  }
}

function $env(_xs_0, _fallback_0) {
  return $value_or($$strict(_xs_0), _fallback_0);
}

function $expiry(_xs_0) {
  return $positive(_xs_0, 11);
}

function $revision(_xs_0) {
  return $positive(_xs_0, 12);
}

function $lookup(_personal_0, _get_0, _auth_0) {
  return $Bool_and($$Bool_and($$Bool_not(_personal_0), _get_0), $$Bool_not(_auth_0));
}

function $store(_ok_0, _restricted_0, _cookie_0, _vary_all_0) {
  const _x_0 = (_restricted_0 || _cookie_0);
  return $Bool_and(_ok_0, $$Bool_not((_x_0 || _vary_all_0)));
}

function $results(_personal_0) {
  return $Bool_pick(_personal_0, {$: "Private"}, {$: "Public", "browser": 0, "shared": 15});
}

function $synthesis(_phase_0) {
  if (_phase_0.$ === "Published") {
    const _refresh_0 = _phase_0["refresh"];
    return {$: "Public", "browser": 0, "shared": $$Bool_pick(_refresh_0, 3, 30)};
  } else if (_phase_0.$ === "Pending") {
    return {$: "Public", "browser": 0, "shared": 3};
  } else if (_phase_0.$ === "Insufficient") {
    return {$: "Public", "browser": 0, "shared": 60};
  } else {
    return {$: "Private"};
  }
}

function $translation(_negative_0, _fallback_0) {
  const _ttl_0 = $$Bool_pick(_negative_0, 30, $$Bool_pick(_fallback_0, 60, (300 )));
  return {$: "Public", "browser": _ttl_0, "shared": _ttl_0};
}

function $translated(_pinned_0, _rev_0, _current_0, _fallback_0) {
  if (!_pinned_0) {
    return {$: "Public", "browser": 0, "shared": $$Bool_pick(_fallback_0, 15, 30)};
  } else {
    return $Bool_pick($$Bool_and($$Nat_is_gt(_rev_0, 0), $$Nat_is_eq(_rev_0, _current_0)), $$translation(false, _fallback_0), {$: "Stale"});
  }
}

function $cap(_field_0) {
  if (_field_0.$ === "ShortText") {
    return (500 );
  } else if (_field_0.$ === "Description") {
    return (4000 );
  } else if (_field_0.$ === "Locales") {
    return 60;
  } else if (_field_0.$ === "Seeds") {
    return 50;
  } else if (_field_0.$ === "Items") {
    return (2000 );
  } else if (_field_0.$ === "Actions") {
    return (500 );
  } else if (_field_0.$ === "Batch") {
    return 10;
  } else if (_field_0.$ === "Token") {
    return (4096 );
  } else {
    return (2000 );
  }
}

function $fits(_field_0, _size_0) {
  return $Nat_is_le(_size_0, $$cap(_field_0));
}

function $nonempty(_field_0, _size_0) {
  return $Bool_and($$Nat_is_gt(_size_0, 0), $$fits(_field_0, _size_0));
}

function $defaults() {
  return {$: "Size", "elements": (2000 ), "depth": 6, "chars": (262144 )};
}

function $exceeds(_count_0, _first_0) {
  return $Nat_is_ge(_count_0, _first_0);
}

function $visit(_depth_0, _elements_0, _bounds_0) {
  const _nodes_0 = _bounds_0["elements"];
  const _levels_0 = _bounds_0["depth"];
  return $Bool_pick($$exceeds(_depth_0, _levels_0), {$: "TooDeep"}, $$Bool_pick($$exceeds(nat_chk(_elements_0 + 1), _nodes_0), {$: "TooMany"}, {$: "Proceed"}));
}

function $over(_used_0, _units_0, _first_0) {
  return $exceeds(nat_chk(_used_0 + _units_0), _first_0);
}

function $admin(_configured_0, _supplied_0, _first_0, _second_0) {
  return $Bool_and($$Bool_and(_configured_0, _supplied_0), (_first_0 || _second_0));
}

function $listing(_admin_0, _all_0) {
  const _x_0 = $$Bool_not(_all_0);
  return {$: "Access", "allowed": (_admin_0 || _x_0), "private_polls": $$Bool_and(_admin_0, _all_0), "delisted": _admin_0, "full": _admin_0};
}

function $redactions() {
  return {$: "Hide", "status": "delisted", "reason": "delistedReason", "approval": "autoApprove"};
}

function $personal_point(_admin_0, _supplied_0) {
  return $Bool_and(_admin_0, _supplied_0);
}

function $admission(_supplied_0, _challenge_0) {
  return $Bool_pick(_supplied_0, {$: "Verify"}, $$Bool_pick(_challenge_0, {$: "RequireWeb"}, {$: "Mint"}));
}

function $moderation_budget(_parsed_0, _global_0) {
  if (_parsed_0 == 0) {
    const _x_0 = $$Nat_div(_global_0, 5);
    return (1 > _x_0 ? 1 : _x_0);
  } else {
    return (_parsed_0 < _global_0 ? _parsed_0 : _global_0);
  }
}

function $charge(_reset_votes_0, _reset_pids_0, _votes_0, _pids_0, _known_0) {
  const _used_0 = $$Bool_pick(_reset_votes_0, 0, _votes_0);
  const _full_0 = $$Nat_is_ge(_used_0, 60);
  const _blocked_0 = $$Bool_and($$Bool_not((_reset_pids_0 || _known_0)), $$Nat_is_ge(_pids_0, 12));
  return {$: "Charge", "reset_votes": _reset_votes_0, "reset_pids": _reset_pids_0, "votes": $$Bool_pick((_blocked_0 || _full_0), _used_0, nat_chk(_used_0 + 1)), "result": $$Bool_pick(_blocked_0, {$: "PidLimit"}, $$Bool_pick(_full_0, {$: "VoteLimit"}, {$: "Allowed"}))};
}

function $rate(_vote_age_0, _pid_age_0, _votes_0, _pids_0, _known_0) {
  return $charge($$Nat_is_ge(_vote_age_0, (60000 )), $$Nat_is_ge(_pid_age_0, (600000 )), _votes_0, _pids_0, _known_0);
}

function $evict(_buckets_0) {
  return $Nat_is_ge(_buckets_0, (2000 ));
}

function $rows() {
  return (5000 );
}

function $bytes() {
  return (524288 );
}

function $csv(_sent_0, _total_0) {
  const _x_0 = $$rows();
  return $Bool_and((_sent_0 < _x_0), $$Nat_is_le(_total_0, $$bytes()));
}

function $batch(_sent_0) {
  const _x_0 = $$rows();
  const _x_1 = (1000 );
  const _x_2 = nat_chk((_x_0 < _sent_0 ? 0 : _x_0 - _sent_0) + 1);
  return (_x_1 < _x_2 ? _x_1 : _x_2);
}

function $page_max() {
  return 50;
}

function $mcp_limit(_n_0) {
  const _x_0 = $$value(_n_0, 25);
  const _x_1 = $$page_max();
  const _x_2 = (1 > _x_0 ? 1 : _x_0);
  return (_x_1 < _x_2 ? _x_1 : _x_2);
}

function $page(_n_0) {
  const _x_0 = $$page_max();
  const _x_1 = $$value_or(_n_0, 24);
  return (_x_0 < _x_1 ? _x_0 : _x_1);
}

function $query_size(_n_0) {
  return (120 < _n_0 ? 120 : _n_0);
}

function $status(_raw_0) {
  if (_raw_0 !== "") {
    const _t_0 = _raw_0.slice(0, char_len(_raw_0));
    const _t_1 = char_code(_t_0);
    if (_t_1 == 111) {
      const _t_2 = _raw_0.slice(char_len(_raw_0));
      if (_t_2 !== "") {
        const _t_3 = _t_2.slice(0, char_len(_t_2));
        const _t_4 = char_code(_t_3);
        if (_t_4 == 112) {
          const _t_5 = _t_2.slice(char_len(_t_2));
          if (_t_5 !== "") {
            const _t_6 = _t_5.slice(0, char_len(_t_5));
            const _t_7 = char_code(_t_6);
            if (_t_7 == 101) {
              const _t_8 = _t_5.slice(char_len(_t_5));
              if (_t_8 !== "") {
                const _t_9 = _t_8.slice(0, char_len(_t_8));
                const _t_10 = char_code(_t_9);
                if (_t_10 == 110) {
                  const _t_11 = _t_8.slice(char_len(_t_8));
                  if (_t_11 === "") {
                    return "open";
                  } else {
                    return "all";
                  }
                } else {
                  return "all";
                }
              } else {
                return "all";
              }
            } else {
              return "all";
            }
          } else {
            return "all";
          }
        } else {
          return "all";
        }
      } else {
        return "all";
      }
    } else if (_t_1 == 99) {
      const _t_12 = _raw_0.slice(char_len(_raw_0));
      if (_t_12 !== "") {
        const _t_13 = _t_12.slice(0, char_len(_t_12));
        const _t_14 = char_code(_t_13);
        if (_t_14 == 108) {
          const _t_15 = _t_12.slice(char_len(_t_12));
          if (_t_15 !== "") {
            const _t_16 = _t_15.slice(0, char_len(_t_15));
            const _t_17 = char_code(_t_16);
            if (_t_17 == 111) {
              const _t_18 = _t_15.slice(char_len(_t_15));
              if (_t_18 !== "") {
                const _t_19 = _t_18.slice(0, char_len(_t_18));
                const _t_20 = char_code(_t_19);
                if (_t_20 == 115) {
                  const _t_21 = _t_18.slice(char_len(_t_18));
                  if (_t_21 !== "") {
                    const _t_22 = _t_21.slice(0, char_len(_t_21));
                    const _t_23 = char_code(_t_22);
                    if (_t_23 == 101) {
                      const _t_24 = _t_21.slice(char_len(_t_21));
                      if (_t_24 !== "") {
                        const _t_25 = _t_24.slice(0, char_len(_t_24));
                        const _t_26 = char_code(_t_25);
                        if (_t_26 == 100) {
                          const _t_27 = _t_24.slice(char_len(_t_24));
                          if (_t_27 === "") {
                            return "closed";
                          } else {
                            return "all";
                          }
                        } else {
                          return "all";
                        }
                      } else {
                        return "all";
                      }
                    } else {
                      return "all";
                    }
                  } else {
                    return "all";
                  }
                } else {
                  return "all";
                }
              } else {
                return "all";
              }
            } else {
              return "all";
            }
          } else {
            return "all";
          }
        } else {
          return "all";
        }
      } else {
        return "all";
      }
    } else {
      return "all";
    }
  } else {
    return "all";
  }
}

function $present(_n_0) {
  if (_n_0.$ === "Some") {
    return true;
  } else {
    return false;
  }
}

function $cursor(_xs_0) {
  if (_xs_0.$ === "Nil") {
    return false;
  } else {
    const _h_0 = _xs_0["head"];
    const _t_0 = _xs_0["tail"];
    return $present($$decimal({$: "Con", "head": _h_0, "tail": _t_0}, 9, 0));
  }
}

function $setting(_raw_0, _fallback_0) {
  if (_raw_0.$ === "Some") {
    const _b_0 = _raw_0["value"];
    return _b_0;
  } else {
    return _fallback_0;
  }
}

function $moderation(_raw_0) {
  if (_raw_0 !== "") {
    const _t_0 = _raw_0.slice(0, char_len(_raw_0));
    const _t_1 = char_code(_t_0);
    if (_t_1 == 97) {
      const _t_2 = _raw_0.slice(char_len(_raw_0));
      if (_t_2 !== "") {
        const _t_3 = _t_2.slice(0, char_len(_t_2));
        const _t_4 = char_code(_t_3);
        if (_t_4 == 115) {
          const _t_5 = _t_2.slice(char_len(_t_2));
          if (_t_5 !== "") {
            const _t_6 = _t_5.slice(0, char_len(_t_5));
            const _t_7 = char_code(_t_6);
            if (_t_7 == 115) {
              const _t_8 = _t_5.slice(char_len(_t_5));
              if (_t_8 !== "") {
                const _t_9 = _t_8.slice(0, char_len(_t_8));
                const _t_10 = char_code(_t_9);
                if (_t_10 == 105) {
                  const _t_11 = _t_8.slice(char_len(_t_8));
                  if (_t_11 !== "") {
                    const _t_12 = _t_11.slice(0, char_len(_t_11));
                    const _t_13 = char_code(_t_12);
                    if (_t_13 == 115) {
                      const _t_14 = _t_11.slice(char_len(_t_11));
                      if (_t_14 !== "") {
                        const _t_15 = _t_14.slice(0, char_len(_t_14));
                        const _t_16 = char_code(_t_15);
                        if (_t_16 == 116) {
                          const _t_17 = _t_14.slice(char_len(_t_14));
                          if (_t_17 === "") {
                            return "assist";
                          } else {
                            return "off";
                          }
                        } else {
                          return "off";
                        }
                      } else {
                        return "off";
                      }
                    } else {
                      return "off";
                    }
                  } else {
                    return "off";
                  }
                } else {
                  return "off";
                }
              } else {
                return "off";
              }
            } else {
              return "off";
            }
          } else {
            return "off";
          }
        } else if (_t_4 == 117) {
          const _t_18 = _t_2.slice(char_len(_t_2));
          if (_t_18 !== "") {
            const _t_19 = _t_18.slice(0, char_len(_t_18));
            const _t_20 = char_code(_t_19);
            if (_t_20 == 116) {
              const _t_21 = _t_18.slice(char_len(_t_18));
              if (_t_21 !== "") {
                const _t_22 = _t_21.slice(0, char_len(_t_21));
                const _t_23 = char_code(_t_22);
                if (_t_23 == 111) {
                  const _t_24 = _t_21.slice(char_len(_t_21));
                  if (_t_24 === "") {
                    return "auto";
                  } else {
                    return "off";
                  }
                } else {
                  return "off";
                }
              } else {
                return "off";
              }
            } else {
              return "off";
            }
          } else {
            return "off";
          }
        } else {
          return "off";
        }
      } else {
        return "off";
      }
    } else {
      return "off";
    }
  } else {
    return "off";
  }
}

function $create(_approval_0, _submissions_0, _publish_0, _mode_0) {
  return {$: "Settings", "approval": $$setting(_approval_0, true), "submissions": $$setting(_submissions_0, true), "public_data": $$setting(_publish_0, false), "status": "open", "mode": $$moderation(_mode_0)};
}

function $seed_length() {
  return (280 );
}

function $weight(_votes_0) {
  return nat_chk($$Nat_div((4294967295 ), nat_chk(_votes_0 + 1)) + 1);
}

function $answered($0) {
  for (;;) {
    {
      const _xs_0 = $0;
      if (_xs_0.$ === "Nil") {
        return 0;
      } else {
        const _t_0 = _xs_0["head"];
        if (_t_0.$ === "Answered") {
          const _rest_0 = _xs_0["tail"];
          return nat_chk($$answered(_rest_0) + 1);
        } else {
          const _rest_1 = _xs_0["tail"];
          $0 = _rest_1;
          continue;
        }
      }
    }
  }
}

function $remaining($0) {
  for (;;) {
    {
      const _xs_0 = $0;
      if (_xs_0.$ === "Nil") {
        return {$: "Nil"};
      } else {
        const _t_0 = _xs_0["head"];
        if (_t_0.$ === "Answered") {
          const _rest_0 = _xs_0["tail"];
          $0 = _rest_0;
          continue;
        } else {
          const _i_0 = _t_0["index"];
          const _v_0 = _t_0["votes"];
          const _rest_1 = _xs_0["tail"];
          return {$: "Con", "head": {$: "Ticket", "index": _i_0, "width": $$weight(_v_0)}, "tail": $$remaining(_rest_1)};
        }
      }
    }
  }
}

function $tickets($0, $1) {
  for (;;) {
    {
      const _xs_0 = $0;
      const _sum_0 = $1;
      if (_xs_0.$ === "Nil") {
        return _sum_0;
      } else {
        const _t_0 = _xs_0["head"];
        const _w_0 = _t_0["width"];
        const _rest_0 = _xs_0["tail"];
        $0 = _rest_0;
        $1 = nat_chk(_sum_0 + _w_0);
        continue;
      }
    }
  }
}

function $pool(_xs_0) {
  const _entries_0 = $$remaining(_xs_0);
  return {$: "Pool", "total": $$List_length(_xs_0), "voted": $$answered(_xs_0), "entries": _entries_0, "width": $$tickets(_entries_0, 0)};
}

function $choose(_xs_0, _head_0, _n_0) {
  if (_xs_0.$ === "Nil") {
    const _i_0 = _head_0["index"];
    return _i_0;
  } else {
    const _next_0 = _xs_0["head"];
    const _rest_0 = _xs_0["tail"];
    const _i_1 = _head_0["index"];
    const _w_1 = _head_0["width"];
    const _slot_0 = _n_0;
    return $Bool_pick((_slot_0 < _w_1), _i_1, $$choose(_rest_0, _next_0, (_slot_0 < _w_1 ? 0 : _slot_0 - _w_1)));
  }
}

function $draw(_xs_0, _n_0) {
  if (_xs_0.$ === "Nil") {
    return {$: "None"};
  } else {
    const _head_0 = _xs_0["head"];
    const _rest_0 = _xs_0["tail"];
    return {$: "Some", "value": $$choose(_rest_0, _head_0, _n_0)};
  }
}

function $Bool_and(_a_0, _b_0) {
  if (!_a_0) {
    return false;
  } else {
    return _b_0;
  }
}

function $Bool_pick(_c_0, _a_0, _b_0) {
  if (!_c_0) {
    return _b_0;
  } else {
    return _a_0;
  }
}

function $Nat_is_ge(_a_0, _b_0) {
  return $Cmp_is_ge(cmp_new(_a_0, _b_0));
}

function $Nat_is_le(_a_0, _b_0) {
  return $Cmp_is_le(cmp_new(_a_0, _b_0));
}

function $Nat_is_gt(_a_0, _b_0) {
  return $Cmp_is_gt(cmp_new(_a_0, _b_0));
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

function $Nat_div(_a_0, _b_0) {
  return $Nat_div_go(nat_divmod(_a_0, _b_0));
}

function $List_length(_xs_0) {
  if (_xs_0.$ === "Nil") {
    return 0;
  } else {
    const _t_0 = _xs_0["tail"];
    return nat_chk($$List_length(_t_0) + 1);
  }
}

function $Cmp_is_ge(_c_0) {
  if (_c_0.$ === "LT") {
    return false;
  } else {
    return true;
  }
}

function $Cmp_is_le(_c_0) {
  if (_c_0.$ === "GT") {
    return false;
  } else {
    return true;
  }
}

function $Cmp_is_gt(_c_0) {
  if (_c_0.$ === "GT") {
    return true;
  } else {
    return false;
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

const $$Bool_and = $Bool_and;
const $$Nat_is_ge = $Nat_is_ge;
const $$Nat_is_le = $Nat_is_le;
const $$digit = $digit;
const $$decimal = $decimal;
const $$Nat_is_gt = $Nat_is_gt;
const $$value = $value;
const $$strict = $strict;
const $$Bool_not = $Bool_not;
const $$Bool_pick = $Bool_pick;
const $$Nat_is_eq = $Nat_is_eq;
const $$translation = $translation;
const $$cap = $cap;
const $$fits = $fits;
const $$exceeds = $exceeds;
const $$Nat_div = $Nat_div;
const $$rows = $rows;
const $$bytes = $bytes;
const $$page_max = $page_max;
const $$value_or = $value_or;
const $$setting = $setting;
const $$moderation = $moderation;
const $$answered = $answered;
const $$weight = $weight;
const $$remaining = $remaining;
const $$List_length = $List_length;
const $$tickets = $tickets;
const $$choose = $choose;export default {
  "write": run_lib((a0,a1,a2) => run_loop($write(a0,a1,a2)), 3),
  "live": run_lib((a0,a1,a2,a3) => run_loop($live(a0,a1,nat_in(a2),nat_in(a3))), 4),
  "admit": run_lib((a0,a1) => run_loop($admit(a0,a1)), 2),
  "digit": run_lib((a0) => run_loop($digit(nat_in(a0))), 1),
  "decimal": run_lib((a0,a1,a2) => run_loop($decimal(a0,nat_in(a1),nat_in(a2))), 3),
  "value": run_lib((a0,a1) => run_loop($value(a0,nat_in(a1))), 2),
  "positive": run_lib((a0,a1) => run_loop($positive(a0,nat_in(a1))), 2),
  "strict": run_lib((a0) => run_loop($strict(a0)), 1),
  "value_or": run_lib((a0,a1) => run_loop($value_or(nat_in(a0),nat_in(a1))), 2),
  "env": run_lib((a0,a1) => run_loop($env(a0,nat_in(a1))), 2),
  "expiry": run_lib((a0) => run_loop($expiry(a0)), 1),
  "revision": run_lib((a0) => run_loop($revision(a0)), 1),
  "lookup": run_lib((a0,a1,a2) => run_loop($lookup(a0,a1,a2)), 3),
  "store": run_lib((a0,a1,a2,a3) => run_loop($store(a0,a1,a2,a3)), 4),
  "results": run_lib((a0) => run_loop($results(a0)), 1),
  "synthesis": run_lib((a0) => run_loop($synthesis(a0)), 1),
  "translation": run_lib((a0,a1) => run_loop($translation(a0,a1)), 2),
  "translated": run_lib((a0,a1,a2,a3) => run_loop($translated(a0,nat_in(a1),nat_in(a2),a3)), 4),
  "cap": run_lib((a0) => run_loop($cap(a0)), 1),
  "fits": run_lib((a0,a1) => run_loop($fits(a0,nat_in(a1))), 2),
  "nonempty": run_lib((a0,a1) => run_loop($nonempty(a0,nat_in(a1))), 2),
  "defaults": run_lib(() => run_loop($defaults()), 0),
  "exceeds": run_lib((a0,a1) => run_loop($exceeds(nat_in(a0),nat_in(a1))), 2),
  "visit": run_lib((a0,a1,a2) => run_loop($visit(nat_in(a0),nat_in(a1),a2)), 3),
  "over": run_lib((a0,a1,a2) => run_loop($over(nat_in(a0),nat_in(a1),nat_in(a2))), 3),
  "admin": run_lib((a0,a1,a2,a3) => run_loop($admin(a0,a1,a2,a3)), 4),
  "listing": run_lib((a0,a1) => run_loop($listing(a0,a1)), 2),
  "redactions": run_lib(() => run_loop($redactions()), 0),
  "personal_point": run_lib((a0,a1) => run_loop($personal_point(a0,a1)), 2),
  "admission": run_lib((a0,a1) => run_loop($admission(a0,a1)), 2),
  "moderation_budget": run_lib((a0,a1) => run_loop($moderation_budget(nat_in(a0),nat_in(a1))), 2),
  "charge": run_lib((a0,a1,a2,a3,a4) => run_loop($charge(a0,a1,nat_in(a2),nat_in(a3),a4)), 5),
  "rate": run_lib((a0,a1,a2,a3,a4) => run_loop($rate(nat_in(a0),nat_in(a1),nat_in(a2),nat_in(a3),a4)), 5),
  "evict": run_lib((a0) => run_loop($evict(nat_in(a0))), 1),
  "rows": run_lib(() => run_loop($rows()), 0),
  "bytes": run_lib(() => run_loop($bytes()), 0),
  "csv": run_lib((a0,a1) => run_loop($csv(nat_in(a0),nat_in(a1))), 2),
  "batch": run_lib((a0) => run_loop($batch(nat_in(a0))), 1),
  "page_max": run_lib(() => run_loop($page_max()), 0),
  "mcp_limit": run_lib((a0) => run_loop($mcp_limit(a0)), 1),
  "page": run_lib((a0) => run_loop($page(nat_in(a0))), 1),
  "query_size": run_lib((a0) => run_loop($query_size(nat_in(a0))), 1),
  "status": run_lib((a0) => str_out(run_loop($status(str_in(a0)))), 1),
  "present": run_lib((a0) => run_loop($present(a0)), 1),
  "cursor": run_lib((a0) => run_loop($cursor(a0)), 1),
  "setting": run_lib((a0,a1) => run_loop($setting(a0,a1)), 2),
  "moderation": run_lib((a0) => str_out(run_loop($moderation(str_in(a0)))), 1),
  "create": run_lib((a0,a1,a2,a3) => run_loop($create(a0,a1,a2,str_in(a3))), 4),
  "seed_length": run_lib(() => run_loop($seed_length()), 0),
  "weight": run_lib((a0) => run_loop($weight(nat_in(a0))), 1),
  "answered": run_lib((a0) => run_loop($answered(a0)), 1),
  "remaining": run_lib((a0) => run_loop($remaining(a0)), 1),
  "tickets": run_lib((a0,a1) => run_loop($tickets(a0,nat_in(a1))), 2),
  "pool": run_lib((a0) => run_loop($pool(a0)), 1),
  "choose": run_lib((a0,a1,a2) => run_loop($choose(a0,a1,nat_in(a2))), 3),
  "draw": run_lib((a0,a1) => run_loop($draw(a0,nat_in(a1))), 2),
};
