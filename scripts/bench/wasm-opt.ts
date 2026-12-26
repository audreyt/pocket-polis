/**
 * Loads `b2r 0.3.0 --structural --wasm` kernels in TWO configurations:
 *
 *   1. `loadB2rWasmBundle(probeDir, "default")`:
 *      Uses the EXACT `wasm/index.wasm` emitted by `b2r 0.3.0 --structural --wasm`
 *      and wraps `wasm/host.js`'s wire protocol with timing instrumentation so we
 *      measure the EXACT JS↔Wasm boundary/encoding overhead vs Wasm compute time.
 *
 *   2. `loadB2rWasmBundle(probeDir, "optimized")`:
 *      Measured improvement WITHOUT changing any Bend source, laws, proofs, or wire
 *      semantics:
 *        (a) Recompiles `wasm/lib.rs` + `wasm/kernel.rs` with
 *            `rustc --target wasm32-unknown-unknown --crate-type cdylib -C opt-level=3 -C lto=fat -C codegen-units=1`
 *        (b) Uses a pre-compiled zero-reflection wire codec (tag Map lookup + direct
 *            field loops + pre-sized Int32/Uint32 staging buffer instead of per-node
 *            `findIndex`, `fields.slice`, `Object.fromEntries`, and JS Array.push).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { KernelBundle } from "./pipelines";

const MATH_KERNELS = ["axes", "map", "chance", "diverse", "privacy", "random"] as const;

/** Extract `types` and `functions` metadata from b2r's generated `wasm/index.js`. */
function parseIndexMeta(indexJsPath: string): { types: any[]; functions: Record<string, any> } {
  const src = readFileSync(indexJsPath, "utf8");
  const typesMatch = src.match(/connect\(await load\([^\n]+?\),\s*(\[[\s\S]*?\n\])\);/);
  const fnsMatch = src.match(/const functions = (\{[\s\S]*?\n\});/);
  if (!typesMatch || !fnsMatch) throw new Error(`Failed to parse metadata from ${indexJsPath}`);
  const types = new Function(`return (${typesMatch[1]});`)();
  const functions = new Function(`return (${fnsMatch[1]});`)();
  return { types, functions };
}

/**
 * Instrumented drop-in clone of b2r's `host.js` (exact same algorithm & wire format)
 * that records exact encode+decode boundary time in `boundaryAcc.ms`.
 */
function buildDefaultHostModule(
  compiled: WebAssembly.Module,
  types: any[],
  functions: Record<string, any>,
  boundaryAcc: { ms: number },
) {
  const WORD = 2 ** 32;
  const NAT_HIGH_LIMIT = 0x1fffff;
  const float = new DataView(new ArrayBuffer(4));
  const imports = { b2r: { wants: () => 0, unfit: () => {}, bang: () => -1 } };
  const instance = new WebAssembly.Instance(compiled, imports);
  const { memory, b2r_room, b2r_answer } = instance.exports as any;

  class Span {
    constructor(public items: any[], public from: number, public to: number) {}
  }

  function open(type: any, value: any): [number, any[]] {
    if (type.view === "proof") return [0, []];
    if (type.view === "array") {
      if (Array.isArray(value)) return open(type, new Span(value, 0, value.length));
      const { items, from, to } = value as Span;
      const half = (from + to) / 2;
      return to - from === 1 ? [0, [items[from]]] : [1, [new Span(items, from, half), new Span(items, half, to)]];
    }
    const tag = typeof value === "object" && value !== null ? type.ctors.findIndex((c: any) => c.tag === value.$) : -1;
    if (tag < 0) throw new TypeError(`expected ${type.name}, got ${String(value?.$ ?? value)}`);
    return [tag, type.ctors[tag].fields.map(([name]: [string]) => value[name])];
  }

  function close(type: any, tag: number, fields: any[]): any {
    if (type.view === "proof") return null;
    if (type.view === "array") return tag === 0 ? fields : fields[0].concat(fields[1]);
    const ctor = type.ctors[tag];
    return { $: ctor.tag, ...Object.fromEntries(ctor.fields.map(([name]: [string], i: number) => [name, fields[i]])) };
  }

  function put(type: any, value: any, out: number[]) {
    switch (type) {
      case "Bool":
        out.push(value ? 1 : 0);
        return;
      case "Nat":
        out.push(value % WORD, Math.floor(value / WORD));
        return;
      case "U32":
        out.push(value >>> 0);
        return;
      case "F32":
        float.setFloat32(0, value);
        out.push(value === value ? float.getUint32(0) : 0x7fc00000);
        return;
    }
    const adt = types[type];
    const write = (tag: number, fields: any[]) => {
      if (adt.ctors.length > 1) out.push(tag);
      fields.forEach((field, i) => put(adt.ctors[tag].fields[i][1], field, out));
    };
    const links: [number, any[]][] = [];
    let [tag, fields] = open(adt, value);
    while (adt.ctors[tag].link) {
      links.push([tag, fields.slice(0, -1)]);
      [tag, fields] = open(adt, fields.at(-1));
    }
    if (adt.chain) out.push(links.length);
    write(tag, fields);
    for (const [lt, lf] of links.reverse()) write(lt, lf);
  }

  function get(type: any, words: Uint32Array, cur: { i: number }): any {
    switch (type) {
      case "Bool":
        return words[cur.i++] === 1;
      case "Nat": {
        const low = words[cur.i++]!;
        const high = words[cur.i++]!;
        if (high > NAT_HIGH_LIMIT) throw new RangeError("Nat > 2^53-1");
        return low + high * WORD;
      }
      case "U32":
        return words[cur.i++]!;
      case "F32":
        float.setUint32(0, words[cur.i++]!);
        return float.getFloat32(0);
    }
    const adt = types[type];
    const links: [number, any[]][] = [];
    for (;;) {
      const tag = adt.ctors.length > 1 ? words[cur.i++]! : 0;
      const { fields, link } = adt.ctors[tag];
      const values = (link ? fields.slice(0, -1) : fields).map(([, field]: [string, any]) => get(field, words, cur));
      if (link) {
        links.push([tag, values]);
        continue;
      }
      return links.reduceRight((rest, [linkTag, linkValues]) => close(adt, linkTag, [...linkValues, rest]), close(adt, tag, values));
    }
  }

  const mod: Record<string, any> = {};
  for (const [name, fn] of Object.entries(functions)) {
    const wasmFn = (instance.exports as any)[`b2r_call${fn.call}`];
    mod[name] = (...args: any[]) => {
      const tEnc0 = performance.now();
      const out: number[] = [];
      for (let i = 0; i < fn.params.length; i++) if (fn.params[i] !== null) put(fn.params[i], args[i], out);
      const ptr = b2r_room(out.length) >>> 0;
      new Uint32Array(memory.buffer, ptr, out.length).set(out);
      boundaryAcc.ms += performance.now() - tEnc0;

      const ansLen = wasmFn() >>> 0;

      const tDec0 = performance.now();
      const ansPtr = b2r_answer() >>> 0;
      const words = new Uint32Array(memory.buffer, ansPtr, ansLen);
      const res = get(fn.answer, words, { i: 0 });
      boundaryAcc.ms += performance.now() - tDec0;
      return res;
    };
  }
  return mod;
}

/**
 * Optimized zero-reflection wire codec (measured improvement — exact same wire format
 * and exact same Wasm ABI, zero changes to Bend sources or proofs).
 */
function buildFastHostModule(
  compiled: WebAssembly.Module,
  types: any[],
  functions: Record<string, any>,
  boundaryAcc: { ms: number },
) {
  const WORD = 2 ** 32;
  const f32Arr = new Float32Array(1);
  const u32View = new Uint32Array(f32Arr.buffer);
  const imports = { b2r: { wants: () => 0, unfit: () => {}, bang: () => -1 } };
  const instance = new WebAssembly.Instance(compiled, imports);
  const { memory, b2r_room, b2r_answer } = instance.exports as any;

  // Precompute tag maps, field-name arrays, and fast-path flags once at load time
  const adtMeta = types.map((t) => {
    const tagMap = new Map<string, number>();
    t.ctors.forEach((c: any, idx: number) => tagMap.set(c.tag, idx));
    const singleCtor = t.ctors.length === 1;
    const isArray = t.view === "array";
    const isProof = t.view === "proof";
    const isListLike =
      t.chain &&
      !isArray &&
      t.ctors.length === 2 &&
      t.ctors[0].fields.length === 0 &&
      t.ctors[1].link === true &&
      t.ctors[1].fields.length === 2;
    return {
      ...t,
      tagMap,
      singleCtor,
      isArray,
      isProof,
      isListLike,
      headName: isListLike ? t.ctors[1].fields[0][0] : "",
      headType: isListLike ? t.ctors[1].fields[0][1] : null,
      tailName: isListLike ? t.ctors[1].fields[1][0] : "",
      nilTag: isListLike ? t.ctors[0].tag : "",
      conTag: isListLike ? t.ctors[1].tag : "",
    };
  });

  // Reusable growable Uint32Array staging buffer (eliminates JS Array boxing & resizing!)
  let buf = new Uint32Array(65536);
  let len = 0;
  const ensure = (extra: number) => {
    if (len + extra <= buf.length) return;
    let nextCap = buf.length * 2;
    while (nextCap < len + extra) nextCap *= 2;
    const next = new Uint32Array(nextCap);
    next.set(buf.subarray(0, len));
    buf = next;
  };
  const push = (w: number) => {
    if (len >= buf.length) ensure(1);
    buf[len++] = w >>> 0;
  };

  function putArraySpan(elemType: any, items: any[], from: number, to: number) {
    // Array is a chain on its right child (ANode has link:true on ys):
    // emit right-spine length, then rightmost leaf, then left halves in reverse!
    const lefts: [number, number][] = [];
    let lo = from;
    while (to - lo > 1) {
      const half = (lo + to) >>> 1;
      lefts.push([lo, half]);
      lo = half;
    }
    push(lefts.length);
    push(0); // ALeaf tag
    put(elemType, items[lo]);
    for (let i = lefts.length - 1; i >= 0; i--) {
      push(1); // ANode tag
      putArraySpan(elemType, items, lefts[i]![0], lefts[i]![1]);
    }
  }

  function put(type: any, value: any) {
    if (typeof type === "string") {
      if (type === "Nat") {
        if (len + 2 > buf.length) ensure(2);
        buf[len++] = value >>> 0;
        buf[len++] = Math.floor(value / WORD) >>> 0;
        return;
      }
      if (type === "F32") {
        f32Arr[0] = value;
        push(value === value ? u32View[0]! : 0x7fc00000);
        return;
      }
      if (type === "U32") {
        push(value >>> 0);
        return;
      }
      if (type === "Bool") {
        push(value ? 1 : 0);
        return;
      }
    }
    const adt = adtMeta[type]!;
    if (adt.isProof) {
      return;
    }
    if (adt.isArray) {
      putArraySpan(adt.ctors[0].fields[0][1], value, 0, value.length);
      return;
    }
    if (adt.isListLike) {
      // Fast iterative list encoder (no open/slice/reverse allocations!)
      const heads: any[] = [];
      let cur = value;
      const nilTag = adt.nilTag;
      const hName = adt.headName;
      const tName = adt.tailName;
      while (cur.$ !== nilTag) {
        heads.push(cur[hName]);
        cur = cur[tName];
      }
      push(heads.length);
      push(0); // Nil tag
      const hType = adt.headType;
      for (let i = heads.length - 1; i >= 0; i--) {
        push(1); // Con tag
        put(hType, heads[i]);
      }
      return;
    }
    if (!adt.chain) {
      const tag = adt.singleCtor ? 0 : adt.tagMap.get(value.$)!;
      if (!adt.singleCtor) push(tag);
      const fields = adt.ctors[tag].fields;
      for (let i = 0; i < fields.length; i++) {
        put(fields[i][1], value[fields[i][0]]);
      }
      return;
    }
    // Generic chain fallback
    const links: [number, any][] = [];
    let cur = value;
    let tag = adt.singleCtor ? 0 : adt.tagMap.get(cur.$)!;
    while (adt.ctors[tag].link) {
      links.push([tag, cur]);
      const fs = adt.ctors[tag].fields;
      cur = cur[fs[fs.length - 1][0]];
      tag = adt.singleCtor ? 0 : adt.tagMap.get(cur.$)!;
    }
    push(links.length);
    if (!adt.singleCtor) push(tag);
    const endFs = adt.ctors[tag].fields;
    for (let i = 0; i < endFs.length; i++) put(endFs[i][1], cur[endFs[i][0]]);
    for (let k = links.length - 1; k >= 0; k--) {
      const [lt, obj] = links[k]!;
      if (!adt.singleCtor) push(lt);
      const fs = adt.ctors[lt].fields;
      for (let i = 0; i < fs.length - 1; i++) put(fs[i][1], obj[fs[i][0]]);
    }
  }

  let rWords: Uint32Array = new Uint32Array(0);
  let rPos = 0;

  function get(type: any): any {
    if (typeof type === "string") {
      if (type === "Nat") {
        const lo = rWords[rPos++]!;
        const hi = rWords[rPos++]!;
        return lo + hi * WORD;
      }
      if (type === "F32") {
        u32View[0] = rWords[rPos++]!;
        return f32Arr[0]!;
      }
      if (type === "U32") return rWords[rPos++]!;
      if (type === "Bool") return rWords[rPos++]! === 1;
    }
    const adt = adtMeta[type]!;
    if (adt.isProof) return null;
    if (adt.isArray) {
      const tag = rWords[rPos++]!;
      if (tag === 0) return [get(adt.ctors[0].fields[0][1])];
      const left = get(type);
      const right = get(type);
      return left.concat(right);
    }
    if (adt.isListLike) {
      const heads: any[] = [];
      const hType = adt.headType;
      while (rWords[rPos++] === 1) {
        heads.push(get(hType));
      }
      let acc: any = { $: adt.nilTag };
      const conTag = adt.conTag;
      const hName = adt.headName;
      const tName = adt.tailName;
      for (let i = heads.length - 1; i >= 0; i--) {
        acc = { $: conTag, [hName]: heads[i], [tName]: acc };
      }
      return acc;
    }
    const links: [number, any[]][] = [];
    for (;;) {
      const tag = adt.singleCtor ? 0 : rWords[rPos++]!;
      const ctor = adt.ctors[tag];
      const fs = ctor.fields;
      if (ctor.link) {
        const vals = new Array(fs.length - 1);
        for (let i = 0; i < fs.length - 1; i++) vals[i] = get(fs[i][1]);
        links.push([tag, vals]);
        continue;
      }
      let acc: any = { $: ctor.tag };
      for (let i = 0; i < fs.length; i++) acc[fs[i][0]] = get(fs[i][1]);
      for (let k = links.length - 1; k >= 0; k--) {
        const [lt, vals] = links[k]!;
        const lc = adt.ctors[lt];
        const lfs = lc.fields;
        const obj: any = { $: lc.tag };
        for (let i = 0; i < vals.length; i++) obj[lfs[i][0]] = vals[i];
        obj[lfs[lfs.length - 1][0]] = acc;
        acc = obj;
      }
      return acc;
    }
  }

  const mod: Record<string, any> = {};
  for (const [name, fn] of Object.entries(functions)) {
    const wasmFn = (instance.exports as any)[`b2r_call${fn.call}`];
    const params = fn.params;
    const answer = fn.answer;
    mod[name] = (...args: any[]) => {
      const tEnc0 = performance.now();
      len = 0;
      for (let i = 0; i < params.length; i++) if (params[i] !== null) put(params[i], args[i]);
      const ptr = b2r_room(len) >>> 0;
      new Uint32Array(memory.buffer, ptr, len).set(buf.subarray(0, len));
      boundaryAcc.ms += performance.now() - tEnc0;

      const ansLen = wasmFn() >>> 0;

      const tDec0 = performance.now();
      const ansPtr = b2r_answer() >>> 0;
      rWords = new Uint32Array(memory.buffer, ansPtr, ansLen);
      rPos = 0;
      const res = get(answer);
      boundaryAcc.ms += performance.now() - tDec0;
      return res;
    };
  }
  return mod;
}

/**
 * Recompile all 6 Wasm crates with rustc -C opt-level=3 -C lto=fat -C codegen-units=1.
 * Fingerprints lib.rs, kernel.rs, rustc version, and flags so stale Wasm from a
 * previous kernel or compiler version is never reused.
 */
export function compileOptimizedWasms(
  probeDir: string,
  env: NodeJS.ProcessEnv,
  options: { forceRebuild?: boolean } = {},
) {
  const rustcVersion = execFileSync("rustc", ["--version"], { env, encoding: "utf8" }).trim();
  const sizes: Record<string, { defaultBytes: number; optBytes: number }> = {};
  for (const k of MATH_KERNELS) {
    const wasmDir = join(probeDir, k, "wasm");
    const defPath = join(wasmDir, "index.wasm");
    const optPath = join(wasmDir, "index.opt3.wasm");
    const hashPath = join(wasmDir, ".opt3-build-hash");
    const libRsPath = join(wasmDir, "lib.rs");
    const kernelRsPath = join(wasmDir, "kernel.rs");
    const expectedHash = createHash("sha256")
      .update("opt-level=3;lto=fat;codegen-units=1\n")
      .update(rustcVersion + "\n")
      .update(readFileSync(libRsPath))
      .update(readFileSync(kernelRsPath))
      .digest("hex");
    const cachedHash = existsSync(hashPath) ? readFileSync(hashPath, "utf8").trim() : null;
    if (options.forceRebuild || !existsSync(optPath) || cachedHash !== expectedHash) {
      rmSync(optPath, { force: true });
      rmSync(hashPath, { force: true });
      execFileSync(
        "rustc",
        [
          "--edition",
          "2021",
          "--target",
          "wasm32-unknown-unknown",
          "--crate-type",
          "cdylib",
          "-C",
          "opt-level=3",
          "-C",
          "lto=fat",
          "-C",
          "codegen-units=1",
          "-o",
          optPath,
          libRsPath,
        ],
        { env, stdio: "pipe" },
      );
      writeFileSync(hashPath, expectedHash + "\n");
    }
    sizes[k] = {
      defaultBytes: readFileSync(defPath).length,
      optBytes: readFileSync(optPath).length,
    };
  }
  return sizes;
}

export function loadB2rWasmBundle(probeDir: string, mode: "default" | "optimized"): KernelBundle {
  const boundaryAcc = { ms: 0 };
  const loaded: Record<string, any> = {};
  for (const k of MATH_KERNELS) {
    const wasmDir = join(probeDir, k, "wasm");
    const wasmPath = join(wasmDir, mode === "optimized" ? "index.opt3.wasm" : "index.wasm");
    const { types, functions } = parseIndexMeta(join(wasmDir, "index.js"));
    const compiled = new WebAssembly.Module(readFileSync(wasmPath));
    loaded[k] =
      mode === "optimized"
        ? buildFastHostModule(compiled, types, functions, boundaryAcc)
        : buildDefaultHostModule(compiled, types, functions, boundaryAcc);
  }
  return {
    name: mode === "optimized" ? "b2r-wasm-opt" : "b2r-wasm",
    axes: loaded.axes,
    map: loaded.map,
    chance: loaded.chance,
    diverse: loaded.diverse,
    privacy: loaded.privacy,
    random: loaded.random,
    resetBoundaryMs: () => {
      boundaryAcc.ms = 0;
    },
    getBoundaryMs: () => boundaryAcc.ms,
  };
}
