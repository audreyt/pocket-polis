#!/usr/bin/env bun
/**
 * Track A: Reproducible 4-way apples-to-apples benchmark & output equivalence auditor:
 *   1. Plain TypeScript baseline (unverified algorithmic equivalent of pre-proof TS)
 *   2. Actual Bend-emitted JS (`src/core/*.generated.mjs`)
 *   3. Same Bend -> b2r 0.3.0 Wasm (both default `host.js`/`index.wasm` AND measured
 *      `-C opt-level=3 -C lto=fat` + zero-reflection codec optimization)
 *   4. Same Bend -> b2r 0.3.0 Native Rust (`wasm/kernel.rs` compiled with `rustc -O3 -C target-cpu=native`)
 *
 * Usage:
 *   bun scripts/bench/run-bench.ts [--runs 7] [--warmups 1] [--opendata-dir DIR ...]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import axesJs from "../../src/core/axes.generated.mjs";
import chanceJs from "../../src/core/chance.generated.mjs";
import diverseJs from "../../src/core/diverse.generated.mjs";
import mapJs from "../../src/core/map.generated.mjs";
import privacyJs from "../../src/core/privacy.generated.mjs";
import randomJs from "../../src/core/random.generated.mjs";
import { buildMatrix, inclusionThreshold } from "../../src/math/matrix";
import type { MathResult, OpinionPoint } from "../../src/math/types";
import { loadDefaultDatasets, type BenchDataset } from "./datasets";
import { benchWorkspace } from "./workspace";
import { computeMathWithBundle, type KernelBundle } from "./pipelines";
import { computeMathPlainTS, type StageTimings } from "./ts-baseline";
import { compileOptimizedWasms, loadB2rWasmBundle } from "./wasm-opt";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MATH_KERNELS = ["axes", "map", "chance", "diverse", "privacy", "random"] as const;

const PINNED_OPENDATA_SHA256: Record<string, readonly [string, string]> = {
  "vtaiwan.uberx": [
    "09b4e493145b9158efdff4953ee7d438aa1b4a42aae308a0d09cc36ffae956f0",
    "719de1220b72e1e2e323109a528f2685ce6e2eea006f7d5fa02c607eccbfa2d8",
  ],
  "brexit-consensus": [
    "6b0c991962566a450735362208be1e1459485b57f5e13ba36501f3c8eabea349",
    "f9a341a6acadd8277458ed1ec1280508450dcc53f23cfdad9baf92a538bbd74c",
  ],
  "american-assembly.bowling-green": [
    "63c6e30c36d9f5338516f3a0c77b08e3518c20b707b321e26c54cd6218a2ab4d",
    "b5d72fbb1b15d66c624da51849aef3d5691358b6ec646035b9ca41c6b9f936f0",
  ],
};

function officialAgreement(
  officialGroup: Map<string, number> | undefined,
  pidPoints: Record<string, OpinionPoint>,
) {
  if (!officialGroup || officialGroup.size === 0) return null;
  const ours: number[] = [];
  const theirs: number[] = [];
  for (const [pid, pt] of Object.entries(pidPoints)) {
    const off = officialGroup.get(pid);
    if (off === undefined) continue;
    ours.push(pt.group);
    theirs.push(off);
  }
  const ari = adjustedRandIndex(ours, theirs);
  const cont = new Map<number, Map<number, number>>();
  for (let i = 0; i < ours.length; i++) {
    const row = cont.get(ours[i]!) ?? new Map<number, number>();
    row.set(theirs[i]!, (row.get(theirs[i]!) ?? 0) + 1);
    cont.set(ours[i]!, row);
  }
  const purity =
    [...cont.values()].reduce((s, row) => s + Math.max(...row.values()), 0) / Math.max(ours.length, 1);
  return {
    officialK: new Set(theirs).size,
    nMatched: ours.length,
    ari: Number(ari.toFixed(6)),
    purity: Number(purity.toFixed(6)),
  };
}

function hashDirFiles(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of readdirSync(dir).sort()) {
    const p = join(dir, f);
    if (f.endsWith(".ts") || f.endsWith(".csv")) {
      out[f] = createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  }
  return out;
}

function parseArgs() {
  const args = process.argv.slice(2);
  let runs = 7;
  let warmups = 1;
  let outFile = join(REPO_ROOT, ".night/bench-results.json");
  let workDir = process.env.POLIS_BENCH_WORK_DIR
    ? resolve(process.env.POLIS_BENCH_WORK_DIR)
    : join(REPO_ROOT, ".night/tmp/bench-work");
  let originalDir: string | null = null;
  let originalDirExplicit = false;
  let forceRebuild = false;
  let isolateHome = process.env.POLIS_BENCH_ISOLATE_HOME === "1";
  const openDataDirs: string[] = [];

  const requireValue = (flag: string, idx: number): string => {
    const val = args[idx + 1];
    if (!val || val.startsWith("--")) {
      throw new Error(`Missing value for ${flag}`);
    }
    return val;
  };

  for (let i = 0; i < args.length; i++) {
    const flag = args[i]!;
    if (flag === "--runs") {
      runs = Number(requireValue(flag, i++));
      if (!Number.isInteger(runs) || runs < 1) throw new Error(`Invalid --runs value: ${runs}`);
    } else if (flag === "--warmups") {
      warmups = Number(requireValue(flag, i++));
      if (!Number.isInteger(warmups) || warmups < 0) throw new Error(`Invalid --warmups value: ${warmups}`);
    } else if (flag === "--out") {
      outFile = resolve(requireValue(flag, i++));
    } else if (flag === "--work-dir") {
      workDir = resolve(requireValue(flag, i++));
    } else if (flag === "--original-dir") {
      originalDir = resolve(requireValue(flag, i++));
      originalDirExplicit = true;
    } else if (flag === "--opendata-dir") {
      openDataDirs.push(resolve(requireValue(flag, i++)));
    } else if (flag === "--rebuild" || flag === "--no-cache") {
      forceRebuild = true;
    } else if (flag === "--isolate-home") {
      isolateHome = true;
    } else {
      throw new Error(
        `Unknown argument: ${flag}\nUsage: bun scripts/bench/run-bench.ts [--runs N] [--warmups N] [--out FILE] [--work-dir DIR] [--opendata-dir DIR ...] [--original-dir DIR] [--rebuild] [--isolate-home]`,
      );
    }
  }

  if (!originalDirExplicit) {
    const defaultOriginal = join(REPO_ROOT, ".night/original/src/math");
    if (existsSync(join(defaultOriginal, "pipeline.ts"))) {
      originalDir = defaultOriginal;
    }
  }

  return { runs, warmups, outFile, workDir, originalDir, originalDirExplicit, forceRebuild, isolateHome, openDataDirs };
}

function isDirWritable(dir: string): boolean {
  const probe = join(dir, `.polis-bench-probe-${process.pid}-${Date.now()}`);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(probe, "", { flag: "wx" });
    rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Build a portable subprocess environment from the caller's actual environment
 * without hard-coding machine-specific user or mount paths.
 */
function buildSubprocessEnv(workDir: string, isolateHome: boolean): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const callerHome = process.env.HOME || homedir();

  // Only redirect TMPDIR if caller requested it via POLIS_BENCH_TMPDIR or the system tmpdir is not writable.
  if (process.env.POLIS_BENCH_TMPDIR) {
    const customTmp = resolve(process.env.POLIS_BENCH_TMPDIR);
    mkdirSync(customTmp, { recursive: true });
    env.TMPDIR = customTmp;
  } else if (!isDirWritable(tmpdir())) {
    const localTmp = join(workDir, "tmp");
    mkdirSync(localTmp, { recursive: true });
    env.TMPDIR = localTmp;
  }

  // Isolate HOME only when explicitly requested or when ~/.bend cannot be written (e.g. restricted sandboxes),
  // while preserving caller's Rust/cache paths via environment or os.homedir().
  const needsIsolatedHome = isolateHome || !isDirWritable(join(callerHome, ".bend"));
  if (needsIsolatedHome) {
    const localHome = join(workDir, "home");
    mkdirSync(localHome, { recursive: true });
    env.HOME = localHome;
    env.RUSTUP_HOME = process.env.RUSTUP_HOME || join(callerHome, ".rustup");
    env.CARGO_HOME = process.env.CARGO_HOME || join(callerHome, ".cargo");
    env.XDG_CACHE_HOME = process.env.XDG_CACHE_HOME || join(callerHome, ".cache");
  }

  return env;
}

function median(xs: number[]): number {
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

function summarizeTimings(list: StageTimings[]) {
  const keys: (keyof StageTimings)[] = [
    "totalMs",
    "matrixMs",
    "tallyMs",
    "axesMs",
    "projectMs",
    "chanceMs",
    "kmeansMs",
    "repnessMs",
    "bridgingMs",
    "diverseMs",
    "privacyMs",
  ];
  const med: Record<string, number> = {};
  for (const k of keys) med[k] = Number(median(list.map((t) => t[k] ?? 0)).toFixed(3));
  const totals = list.map((t) => t.totalMs).sort((a, b) => a - b);
  med.minTotalMs = Number(totals[0]!.toFixed(3));
  med.maxTotalMs = Number(totals[totals.length - 1]!.toFixed(3));
  if (list[0]?.boundaryMs !== undefined) {
    med.boundaryMs = Number(median(list.map((t) => t.boundaryMs ?? 0)).toFixed(3));
  }
  return med;
}

function adjustedRandIndex(a: number[], b: number[]): number {
  const n = a.length;
  if (n < 2) return 1;
  const labelsA = [...new Set(a)];
  const labelsB = [...new Set(b)];
  const table = labelsA.map(() => labelsB.map(() => 0));
  for (let i = 0; i < n; i++) table[labelsA.indexOf(a[i]!)]![labelsB.indexOf(b[i]!)]!++;
  const comb2 = (x: number) => (x * (x - 1)) / 2;
  const sumRows = table.map((r) => r.reduce((s, v) => s + v, 0));
  const sumCols = labelsB.map((_, j) => table.reduce((s, r) => s + r[j]!, 0));
  const sumComb = table.flat().reduce((s, v) => s + comb2(v), 0);
  const sumCombRows = sumRows.reduce((s, v) => s + comb2(v), 0);
  const sumCombCols = sumCols.reduce((s, v) => s + comb2(v), 0);
  const expected = (sumCombRows * sumCombCols) / comb2(n);
  const max = (sumCombRows + sumCombCols) / 2;
  return max === expected ? 1 : (sumComb - expected) / (max - expected);
}

function maxVecDiff(a: readonly number[], b: readonly number[]): number {
  let m = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d > m) m = d;
  }
  return m;
}

function compareOutputs(
  refLabel: string,
  ref: { publicResult: MathResult; pidPoints: Record<string, OpinionPoint> },
  candLabel: string,
  cand: { publicResult: MathResult; pidPoints: Record<string, OpinionPoint> },
) {
  const r = ref.publicResult;
  const c = cand.publicResult;
  const pids = Object.keys(ref.pidPoints);
  const refGroups = pids.map((p) => ref.pidPoints[p]!.group);
  const candGroups = pids.map((p) => cand.pidPoints[p]!.group);
  const ari = adjustedRandIndex(refGroups, candGroups);

  let maxPtDiff = 0;
  let exactAssignMatches = 0;
  for (const p of pids) {
    const rp = ref.pidPoints[p]!;
    const cp = cand.pidPoints[p]!;
    maxPtDiff = Math.max(maxPtDiff, Math.abs(rp.x - cp.x), Math.abs(rp.y - cp.y));
    if (rp.group === cp.group) exactAssignMatches++;
  }

  const maxComp1Diff = maxVecDiff(r.pcaModel?.comp1 ?? [], c.pcaModel?.comp1 ?? []);
  const maxComp2Diff = maxVecDiff(r.pcaModel?.comp2 ?? [], c.pcaModel?.comp2 ?? []);
  const silDiff =
    r.silhouette !== null && c.silhouette !== null ? Math.abs(r.silhouette - c.silhouette) : null;

  const stmtStatsExact =
    JSON.stringify(r.statementStats) === JSON.stringify(c.statementStats);
  const consensusAgreeExact =
    JSON.stringify(r.consensus.agree.map((x) => x.sid)) === JSON.stringify(c.consensus.agree.map((x) => x.sid));
  const consensusDisagreeExact =
    JSON.stringify(r.consensus.disagree.map((x) => x.sid)) === JSON.stringify(c.consensus.disagree.map((x) => x.sid));
  const consensusTiedExact =
    JSON.stringify(r.consensus.tied?.agree.map((x) => x.sid) ?? []) ===
      JSON.stringify(c.consensus.tied?.agree.map((x) => x.sid) ?? []) &&
    JSON.stringify(r.consensus.tied?.disagree.map((x) => x.sid) ?? []) ===
      JSON.stringify(c.consensus.tied?.disagree.map((x) => x.sid) ?? []);
  const repExact =
    JSON.stringify(r.groups.map((g) => ({ rep: g.representative.map((x) => x.sid), tied: (g.representativeTied ?? []).map((x) => x.sid) }))) ===
    JSON.stringify(c.groups.map((g) => ({ rep: g.representative.map((x) => x.sid), tied: (g.representativeTied ?? []).map((x) => x.sid) })));
  const bridgingExact = JSON.stringify(r.bridging) === JSON.stringify(c.bridging);
  const diverseSidsExact =
    JSON.stringify(r.diverseTensions?.stances.map((s) => `${s.sid}:${s.direction}`) ?? []) ===
    JSON.stringify(c.diverseTensions?.stances.map((s) => `${s.sid}:${s.direction}`) ?? []);

  return {
    pair: `${candLabel} vs ${refLabel}`,
    kRef: r.k,
    kCand: c.k,
    groupSizesRef: r.groups.map((g) => g.size),
    groupSizesCand: c.groups.map((g) => g.size),
    ari: Number(ari.toFixed(6)),
    exactAssignRatio: Number((exactAssignMatches / Math.max(1, pids.length)).toFixed(6)),
    maxComp1Diff: Number(maxComp1Diff.toExponential(3)),
    maxComp2Diff: Number(maxComp2Diff.toExponential(3)),
    maxPointDiff: Number(maxPtDiff.toExponential(3)),
    silhouetteDiff: silDiff === null ? null : Number(silDiff.toExponential(3)),
    stmtStatsExact,
    consensusAgreeExact,
    consensusDisagreeExact,
    consensusTiedExact,
    repExact,
    bridgingExact,
    diverseSidsExact,
    diverseCoveredRef: r.diverseTensions?.coveredCount ?? 0,
    diverseCoveredCand: c.diverseTensions?.coveredCount ?? 0,
  };
}

/** Write binary fixture consumed by the native Rust `b2r` harness. */
function writeRustFixture(path: string, ds: BenchDataset, allowedDiverseSids: ReadonlySet<number>) {
  const threshold = inclusionThreshold(ds.statementIds.length);
  const matrix = buildMatrix(ds.votes, ds.statementIds, threshold);
  const colIndex = new Map(ds.statementIds.map((sid, i) => [sid, i]));
  const rawCols: number[] = [];
  const rawVals: number[] = [];
  for (const v of ds.votes) {
    const c = colIndex.get(v.sid);
    if (c === undefined) continue;
    rawCols.push(c);
    rawVals.push(v.value);
  }
  const convBytes = Buffer.from(ds.name, "utf8");
  const totalBytes =
    4 + convBytes.length +
    4 * 3 +
    4 * matrix.sids.length +
    4 + 4 * rawCols.length + rawVals.length +
    4 * (matrix.pids.length + 1) +
    4 + 4 * matrix.colIdx.length + matrix.vals.length +
    8 * matrix.colMeans.length +
    matrix.sids.length;
  const buf = Buffer.alloc(totalBytes);
  let pos = 0;
  const wU32 = (v: number) => { buf.writeUInt32LE(v >>> 0, pos); pos += 4; };
  const wI8 = (v: number) => { buf.writeInt8(v, pos); pos += 1; };
  const wF64 = (v: number) => { buf.writeDoubleLE(v, pos); pos += 8; };

  wU32(convBytes.length);
  convBytes.copy(buf, pos); pos += convBytes.length;
  wU32(ds.votes.length);
  wU32(matrix.sids.length);
  wU32(matrix.pids.length);
  for (const sid of matrix.sids) wU32(sid);
  wU32(rawCols.length);
  for (const c of rawCols) wU32(c);
  for (const v of rawVals) wI8(v);
  for (let i = 0; i < matrix.rowPtr.length; i++) wU32(matrix.rowPtr[i]!);
  wU32(matrix.colIdx.length);
  for (let i = 0; i < matrix.colIdx.length; i++) wU32(matrix.colIdx[i]!);
  for (let i = 0; i < matrix.vals.length; i++) wI8(matrix.vals[i]!);
  for (let i = 0; i < matrix.colMeans.length; i++) wF64(matrix.colMeans[i]!);
  for (const sid of matrix.sids) wI8(allowedDiverseSids.has(sid) ? 1 : 0);

  writeFileSync(path, buf);
  return matrix;
}

function buildNativeRustBinary(
  probeDir: string,
  outDir: string,
  env: NodeJS.ProcessEnv,
  forceRebuild: boolean,
): string {
  mkdirSync(outDir, { recursive: true });
  const rustcVersion = execFileSync("rustc", ["--version"], { env, encoding: "utf8" }).trim();
  const mainSrcPath = join(REPO_ROOT, "scripts/bench/native-rust/main.rs");
  const hasher = createHash("sha256").update(rustcVersion + "\n").update(readFileSync(mainSrcPath));
  for (const k of MATH_KERNELS) {
    hasher.update(k + "\n").update(readFileSync(join(probeDir, k, "wasm", "kernel.rs")));
  }
  const expectedHash = hasher.digest("hex");
  const binPath = join(outDir, "bench_native_rust");
  const hashPath = join(outDir, ".native-build-hash");
  const cachedHash = existsSync(hashPath) ? readFileSync(hashPath, "utf8").trim() : null;

  if (forceRebuild || !existsSync(binPath) || cachedHash !== expectedHash) {
    rmSync(binPath, { force: true });
    rmSync(hashPath, { force: true });
    for (const k of MATH_KERNELS) {
      copyFileSync(join(probeDir, k, "wasm", "kernel.rs"), join(outDir, `k_${k}.rs`));
    }
    copyFileSync(mainSrcPath, join(outDir, "main.rs"));
    execFileSync(
      "rustc",
      [
        "--edition",
        "2021",
        "-C",
        "opt-level=3",
        "-C",
        "target-cpu=native",
        "-o",
        binPath,
        join(outDir, "main.rs"),
      ],
      { env, stdio: "inherit" },
    );
    writeFileSync(hashPath, expectedHash + "\n");
  }
  return binPath;
}

function ensureB2rProbes(probeDir: string, env: NodeJS.ProcessEnv, forceRebuild: boolean) {
  const b2rVersion = execFileSync("b2r", ["--version"], { env, encoding: "utf8" }).trim();
  const rustcVersion = execFileSync("rustc", ["--version"], { env, encoding: "utf8" }).trim();
  for (const k of MATH_KERNELS) {
    const kernelDir = join(REPO_ROOT, "core", k);
    const kernelBend = join(kernelDir, "kernel.bend");
    const lawsBend = join(kernelDir, "LAWS.bend");
    const proofBend = join(kernelDir, "PROOF.bend");
    const outDir = join(probeDir, k);
    const hashPath = join(outDir, ".b2r-build-hash");
    const requiredOutputs = [
      join(outDir, "wasm", "index.wasm"),
      join(outDir, "wasm", "index.js"),
      join(outDir, "wasm", "lib.rs"),
      join(outDir, "wasm", "kernel.rs"),
    ];

    const expectedHash = createHash("sha256")
      .update(b2rVersion + "\n")
      .update(rustcVersion + "\n")
      .update(readFileSync(kernelBend))
      .update(readFileSync(lawsBend))
      .update(readFileSync(proofBend))
      .digest("hex");
    const cachedHash = existsSync(hashPath) ? readFileSync(hashPath, "utf8").trim() : null;
    const allPresent = requiredOutputs.every((p) => existsSync(p));

    if (!forceRebuild && allPresent && cachedHash === expectedHash) continue;

    // Remove any previous kernel's outputs before regenerating so stale Wasm can never survive.
    rmSync(outDir, { recursive: true, force: true });
    execFileSync(
      "b2r",
      [
        "--structural",
        "--wasm",
        "--kernel",
        kernelBend,
        "--laws",
        lawsBend,
        "--proof",
        proofBend,
        "--crate-name",
        `polis_${k}`,
        "--out",
        outDir,
      ],
      { env, cwd: REPO_ROOT, stdio: "pipe" },
    );
    writeFileSync(hashPath, expectedHash + "\n");
  }
}

async function main() {
  const {
    runs,
    warmups,
    outFile,
    workDir: parent,
    originalDir,
    originalDirExplicit,
    forceRebuild,
    isolateHome,
    openDataDirs,
  } = parseArgs();

  // Validate datasets up front so an explicit missing --opendata-dir fails immediately before compiling.
  const datasets = loadDefaultDatasets(openDataDirs);
  if (openDataDirs.length === 0) {
    console.log("No --opendata-dir supplied: running non-public demo + synthetic scale-matched suite.");
  }

  const workDir = benchWorkspace(parent);
  const probeDir = join(workDir, "b2r-probe");
  const nativeDir = join(workDir, "native-rust-bin");
  const fixtureDir = join(workDir, "fixtures");
  mkdirSync(probeDir, { recursive: true });
  mkdirSync(fixtureDir, { recursive: true });

  const subEnv = buildSubprocessEnv(workDir, isolateHome);

  let originalComputeMath: ((input: any) => any) | null = null;
  let originalHashes: Record<string, string> | null = null;
  if (originalDir) {
    const origPipeline = join(originalDir, "pipeline.ts");
    if (!existsSync(origPipeline)) {
      if (originalDirExplicit) {
        throw new Error(`--original-dir ${originalDir} does not contain pipeline.ts`);
      }
    } else {
      const mod = await import(pathToFileURL(origPipeline).href);
      originalComputeMath = mod.computeMath;
      originalHashes = hashDirFiles(originalDir);
      console.log(`Loaded actual original cdce690 computeMath from ${originalDir}`);
    }
  }

  console.log("=== Preparing b2r Wasm (default + opt3/LTO) and Native Rust binaries ===");
  ensureB2rProbes(probeDir, subEnv, forceRebuild);
  const wasmSizes = compileOptimizedWasms(probeDir, subEnv, { forceRebuild });
  const nativeBin = buildNativeRustBinary(probeDir, nativeDir, subEnv, forceRebuild);

  const bendJsBundle: KernelBundle = {
    name: "bend-js",
    axes: axesJs,
    map: mapJs,
    chance: chanceJs,
    diverse: diverseJs,
    privacy: privacyJs,
    random: randomJs,
  };
  const wasmDefaultBundle = loadB2rWasmBundle(probeDir, "default");
  const wasmOptBundle = loadB2rWasmBundle(probeDir, "optimized");

  const report: any = {
    timestamp: new Date().toISOString(),
    config: { runs, warmups, runtime: `bun ${Bun.version}`, nodeVersion: process.version },
    originalCdce690Hashes: originalHashes,
    wasmSizes,
    datasets: [],
  };

  for (const ds of datasets) {
    // Verify pinned compdemocracy/openData hashes if applicable
    if (ds.source === "opendata-csv" && ds.name in PINNED_OPENDATA_SHA256) {
      const [expPv, expCm] = PINNED_OPENDATA_SHA256[ds.name]!;
      const expected = `pv:${expPv},cm:${expCm}`;
      if (ds.sha256 !== expected) {
        throw new Error(`Hash mismatch on ${ds.name}: got ${ds.sha256}, expected ${expected}`);
      }
    }

    console.log(`\n==================================================================`);
    console.log(`Dataset: ${ds.name} (${ds.votes.length} votes, ${ds.statementIds.length} statements, ${ds.source})`);
    console.log(`SHA-256: ${ds.sha256}`);

    const input = {
      conversationId: ds.name,
      votes: ds.votes,
      statementIds: ds.statementIds,
      computedAt: 1_700_000_000_000,
    };

    // 1a. Actual original cdce690 computeMath (note: pre-dates `chance`!)
    let origMed: { totalMs: number; minTotalMs: number; maxTotalMs: number; notes: string } | null = null;
    let origOut: any = null;
    if (originalComputeMath) {
      for (let w = 0; w < warmups; w++) originalComputeMath(input);
      const origTimes: number[] = [];
      for (let r = 0; r < runs; r++) {
        const t0 = performance.now();
        origOut = originalComputeMath(input);
        origTimes.push(performance.now() - t0);
      }
      origTimes.sort((a, b) => a - b);
      origMed = {
        totalMs: Number(median(origTimes).toFixed(3)),
        minTotalMs: Number(origTimes[0]!.toFixed(3)),
        maxTotalMs: Number(origTimes[origTimes.length - 1]!.toFixed(3)),
        notes: "Actual git archive cdce690 computeMath (no chance stage; pre-proof TS)",
      };
    }

    // 1b. Reconstructed Plain TS baseline (with chance stage on equal footing)
    for (let w = 0; w < warmups; w++) computeMathPlainTS(input);
    const tsRuns: StageTimings[] = [];
    let tsOut: ReturnType<typeof computeMathPlainTS>["output"] | null = null;
    for (let r = 0; r < runs; r++) {
      const res = computeMathPlainTS(input);
      tsRuns.push(res.timings);
      tsOut = res.output;
    }
    const tsMed = summarizeTimings(tsRuns);

    // 2. Bend-emitted JS (current repo)
    for (let w = 0; w < warmups; w++) computeMathWithBundle(bendJsBundle, input);
    const bendRuns: StageTimings[] = [];
    let bendOut: ReturnType<typeof computeMathWithBundle>["output"] | null = null;
    for (let r = 0; r < runs; r++) {
      const res = computeMathWithBundle(bendJsBundle, input);
      bendRuns.push(res.timings);
      bendOut = res.output;
    }
    const bendMed = summarizeTimings(bendRuns);

    // 3a. b2r Wasm default (exact b2r index.wasm + instrumented host.js)
    let wasmDefRunsCount = runs;
    const tProbe0 = performance.now();
    let wasmDefOut = computeMathWithBundle(wasmDefaultBundle, input).output;
    const probeMs = performance.now() - tProbe0;
    if (probeMs > 4000) wasmDefRunsCount = Math.min(runs, 3);
    const wasmDefRuns: StageTimings[] = [];
    for (let r = 0; r < wasmDefRunsCount; r++) {
      const res = computeMathWithBundle(wasmDefaultBundle, input);
      wasmDefRuns.push(res.timings);
      wasmDefOut = res.output;
    }
    const wasmDefMed = summarizeTimings(wasmDefRuns);

    // 3b. b2r Wasm optimized (-O3 LTO + fast zero-reflection host codec)
    for (let w = 0; w < warmups; w++) computeMathWithBundle(wasmOptBundle, input);
    const wasmOptRuns: StageTimings[] = [];
    let wasmOptOut: ReturnType<typeof computeMathWithBundle>["output"] | null = null;
    for (let r = 0; r < runs; r++) {
      const res = computeMathWithBundle(wasmOptBundle, input);
      wasmOptRuns.push(res.timings);
      wasmOptOut = res.output;
    }
    const wasmOptMed = summarizeTimings(wasmOptRuns);

    // 4. b2r Native Rust (`wasm/kernel.rs` compiled with rustc -O3 -C target-cpu=native)
    const allowedSet = new Set<number>(ds.statementIds);
    const totalsBySid = new Map(bendOut!.publicResult.statementStats.map((s) => [s.sid, s.seen]));
    for (const sid of ds.statementIds) {
      let cSeen = 0;
      for (const g of bendOut!.publicResult.groups) {
        const st = g.statementStats?.find((x) => x.sid === sid);
        if (st) cSeen += st.seen;
      }
      const rem = (totalsBySid.get(sid) ?? 0) - cSeen;
      if (rem > 0 && rem < 3) allowedSet.delete(sid);
    }
    const fxPath = join(fixtureDir, `fx-${ds.name.replace(/[^a-z0-9_-]/gi, "_")}.bin`);
    const matrix = writeRustFixture(fxPath, ds, allowedSet);
    const nativeStdout = execFileSync(nativeBin, [fxPath, String(warmups), String(runs)], {
      encoding: "utf8",
      env: subEnv,
      maxBuffer: 64 * 1024 * 1024,
    });
    const nativeRes = JSON.parse(nativeStdout);

    // Compare Native Rust outputs against Bend-JS outputs AND official groups!
    const bendPids = matrix.pids;
    const bendAssign = bendPids.map((p) => bendOut!.pidPoints[p]!.group);
    const nativeAri = adjustedRandIndex(bendAssign, nativeRes.assignments);
    const nativeComp1Diff = maxVecDiff(bendOut!.publicResult.pcaModel?.comp1 ?? [], nativeRes.comp1);
    const nativeComp2Diff = maxVecDiff(bendOut!.publicResult.pcaModel?.comp2 ?? [], nativeRes.comp2);
    const nativeDiverseExact =
      JSON.stringify(bendOut!.publicResult.diverseTensions?.stances.map((s) => s.sid) ?? []) ===
      JSON.stringify(nativeRes.diverseSids);
    const nativePidPoints: Record<string, OpinionPoint> = {};
    for (let i = 0; i < bendPids.length; i++) {
      nativePidPoints[bendPids[i]!] = { x: 0, y: 0, group: nativeRes.assignments[i]! };
    }

    // Equivalence checks across JS-hosted backends
    const eqWasmDefVsBend = compareOutputs("bend-js", bendOut!, "b2r-wasm", wasmDefOut!);
    const eqWasmOptVsBend = compareOutputs("bend-js", bendOut!, "b2r-wasm-opt", wasmOptOut!);
    const eqTsVsBend = compareOutputs("bend-js", bendOut!, "ts-baseline", tsOut!);
    const eqOrigVsBend = origOut ? compareOutputs("bend-js", bendOut!, "original-cdce690", origOut) : null;
    const eqTsVsOrig = origOut ? compareOutputs("original-cdce690", origOut, "ts-baseline", tsOut!) : null;

    const retainedTsMs = Number((bendMed.matrixMs! + bendMed.bridgingMs! + bendMed.privacyMs!).toFixed(3));

    const dsRecord = {
      name: ds.name,
      source: ds.source,
      sha256: ds.sha256,
      nVotes: ds.votes.length,
      nStatements: ds.statementIds.length,
      nParticipantsClustered: matrix.pids.length,
      notes: ds.notes,
      officialAgreement: {
        originalCdce690: origOut ? officialAgreement(ds.officialGroup, origOut.pidPoints) : null,
        tsBaseline: officialAgreement(ds.officialGroup, tsOut!.pidPoints),
        bendJs: officialAgreement(ds.officialGroup, bendOut!.pidPoints),
        b2rWasmDefault: officialAgreement(ds.officialGroup, wasmDefOut!.pidPoints),
        b2rWasmOpt: officialAgreement(ds.officialGroup, wasmOptOut!.pidPoints),
        b2rNativeRust: officialAgreement(ds.officialGroup, nativePidPoints),
      },
      timings: {
        originalCdce690NoChance: origMed,
        originalCdce690PlusTsChanceEstMs: origMed
          ? Number((origMed.totalMs + tsMed.chanceMs!).toFixed(3))
          : null,
        tsBaseline: { ...tsMed, withoutChanceMs: Number((tsMed.totalMs! - tsMed.chanceMs!).toFixed(3)) },
        bendJs: { ...bendMed, withoutChanceMs: Number((bendMed.totalMs! - bendMed.chanceMs!).toFixed(3)) },
        b2rWasmDefault: {
          ...wasmDefMed,
          withoutChanceMs: Number((wasmDefMed.totalMs! - wasmDefMed.chanceMs!).toFixed(3)),
          runsMeasured: wasmDefRunsCount,
        },
        b2rWasmOpt: {
          ...wasmOptMed,
          withoutChanceMs: Number((wasmOptMed.totalMs! - wasmOptMed.chanceMs!).toFixed(3)),
        },
        b2rNativeRust: {
          kernelStagesTotalMs: nativeRes.totalMs,
          kernelStagesWithoutChanceMs: Number((nativeRes.totalMs - nativeRes.chanceMs).toFixed(3)),
          retainedTsMatrixBridgingPrivacyMs: retainedTsMs,
          combinedWithRetainedTsMs: Number((nativeRes.totalMs + retainedTsMs).toFixed(3)),
          combinedWithoutChanceMs: Number((nativeRes.totalMs - nativeRes.chanceMs + retainedTsMs).toFixed(3)),
          tallyMs: nativeRes.tallyMs,
          axesAdtMs: nativeRes.axesAdtMs,
          axesKernelMs: nativeRes.axesKernelMs,
          axesMs: nativeRes.axesMs,
          projectAdtMs: nativeRes.projectAdtMs,
          projectKernelMs: nativeRes.projectKernelMs,
          projectMs: nativeRes.projectMs,
          chanceDealKernelMs: nativeRes.chanceDealKernelMs,
          chanceMs: nativeRes.chanceMs,
          kmeansAdtMs: nativeRes.kmeansAdtMs,
          kmeansKernelMs: nativeRes.kmeansKernelMs,
          kmeansMs: nativeRes.kmeansMs,
          groupTallyMs: nativeRes.groupTallyMs,
          diverseAdtMs: nativeRes.diverseAdtMs,
          diverseKernelMs: nativeRes.diverseKernelMs,
          diverseMs: nativeRes.diverseMs,
          adtTotalMs: nativeRes.adtTotalMs,
        },
      },
      equivalence: {
        originalCdce690VsBendJs: eqOrigVsBend,
        tsBaselineVsOriginalCdce690: eqTsVsOrig,
        wasmDefaultVsBendJs: eqWasmDefVsBend,
        wasmOptVsBendJs: eqWasmOptVsBend,
        tsBaselineVsBendJs: eqTsVsBend,
        nativeRustVsBendJs: {
          kBend: bendOut!.publicResult.k,
          kNative: nativeRes.k,
          ari: Number(nativeAri.toFixed(6)),
          maxComp1Diff: Number(nativeComp1Diff.toExponential(3)),
          maxComp2Diff: Number(nativeComp2Diff.toExponential(3)),
          silhouetteBend: bendOut!.publicResult.silhouette,
          silhouetteNative: nativeRes.silhouette === null ? null : Number(nativeRes.silhouette.toFixed(4)),
          diverseCoveredBend: bendOut!.publicResult.diverseTensions?.coveredCount ?? 0,
          diverseCoveredNative: nativeRes.diverseCovered,
          diverseSidsExact: nativeDiverseExact,
        },
      },
    };
    report.datasets.push(dsRecord);

    console.log(
      `  FULL (+chance) ms | orig-cdce690(no-chance)=${origMed?.totalMs ?? "n/a"} | PlainTS=${tsMed.totalMs} (no-chance=${dsRecord.timings.tsBaseline.withoutChanceMs}) | ` +
        `Bend-JS=${bendMed.totalMs} (no-chance=${dsRecord.timings.bendJs.withoutChanceMs}) | ` +
        `b2r-Wasm(def)=${wasmDefMed.totalMs} (bnd=${wasmDefMed.boundaryMs}) | ` +
        `b2r-Wasm(opt)=${wasmOptMed.totalMs} (bnd=${wasmOptMed.boundaryMs}) | ` +
        `b2r-Native=${nativeRes.totalMs} (+TS=${dsRecord.timings.b2rNativeRust.combinedWithRetainedTsMs}, no-chance+TS=${dsRecord.timings.b2rNativeRust.combinedWithoutChanceMs})`,
    );
    console.log(
      `  Stages (Bend-JS / Wasm-Opt / NativeRust): ` +
        `axes=${bendMed.axesMs}/${wasmOptMed.axesMs}/${nativeRes.axesMs}ms, ` +
        `proj=${bendMed.projectMs}/${wasmOptMed.projectMs}/${nativeRes.projectMs}ms, ` +
        `chance=${bendMed.chanceMs}/${wasmOptMed.chanceMs}/${nativeRes.chanceMs}ms, ` +
        `kmeans=${bendMed.kmeansMs}/${wasmOptMed.kmeansMs}/${nativeRes.kmeansMs}ms, ` +
        `diverse=${bendMed.diverseMs}/${wasmOptMed.diverseMs}/${nativeRes.diverseMs}ms, ` +
        `bridging(TS)=${bendMed.bridgingMs}ms`,
    );
    console.log(
      `  Official ARI | cdce690=${dsRecord.officialAgreement.originalCdce690?.ari} | Bend-JS=${dsRecord.officialAgreement.bendJs?.ari} | Wasm=${dsRecord.officialAgreement.b2rWasmDefault?.ari} | Native=${dsRecord.officialAgreement.b2rNativeRust?.ari} | PlainTS=${dsRecord.officialAgreement.tsBaseline?.ari}`,
    );
    console.log(
      `  Parity vs Bend-JS | WasmDef ARI=${eqWasmDefVsBend.ari} maxPt=${eqWasmDefVsBend.maxPointDiff} exactCons=${eqWasmDefVsBend.consensusAgreeExact && eqWasmDefVsBend.consensusTiedExact} | ` +
        `WasmOpt ARI=${eqWasmOptVsBend.ari} maxPt=${eqWasmOptVsBend.maxPointDiff} | ` +
        `Native ARI=${dsRecord.equivalence.nativeRustVsBendJs.ari} maxC1=${dsRecord.equivalence.nativeRustVsBendJs.maxComp1Diff} diverseExact=${nativeDiverseExact} | ` +
        `cdce690 ARI=${eqOrigVsBend?.ari} maxPt=${eqOrigVsBend?.maxPointDiff}`,
    );
  }

  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, JSON.stringify(report, null, 2) + "\n");
  console.log(`\nWrote ${outFile}`);
}

await main();
