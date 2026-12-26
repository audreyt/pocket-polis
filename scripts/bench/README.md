# Portable 4-Way Verified Math Benchmark (`scripts/bench`)

Compares four implementations of the Polis math pipeline on equal footing, reporting per-stage median timings (after warmups), JS↔Wasm wire boundary overhead, and full output equivalence (`ARI`, PCA component diffs, point diffs, silhouette, consensus/ties, representative statements, bridging, diverse tensions, and official `compdemocracy/openData` agreement):

1. **Plain TypeScript** — reconstructed full-pipeline TS baseline (`ts-baseline.ts`, includes `chance`) plus optional actual pre-proof `git archive cdce690` `src/math` (`--original-dir`).
2. **Bend-JS** — the repo's verified Bend-emitted JS (`src/core/*.generated.mjs`).
3. **`b2r` Wasm** — the same 6 math kernels (`axes`, `map`, `chance`, `diverse`, `privacy`, `random`) compiled via `b2r --structural --wasm`, measured both as emitted (`default`) and with `-C opt-level=3 -C lto=fat -C codegen-units=1` plus a zero-reflection wire codec (`optimized`).
4. **`b2r` Native Rust** — the same 6 `b2r`-emitted `wasm/kernel.rs` modules compiled natively via `rustc -O3 -C target-cpu=native` (`native-rust/main.rs`).

## Prerequisites

- `bun` (tested with `bun 1.4.4`)
- `b2r` (`bend2rattle 0.3.0+`) on `PATH`
- `rustc` with the `wasm32-unknown-unknown` target installed (`rustup target add wasm32-unknown-unknown`)

## Exact Commands

### 1. Official `compdemocracy/openData` (`3be5785c`) Benchmark

Download or point to the three pinned `compdemocracy/openData` export directories (each containing `participants-votes.csv` and `comments.csv`; verified against the exact SHA-256 hashes in `scripts/validate-opendata.ts`):

```bash
# Validate official openData exports first
bun scripts/validate-opendata.ts \
  /path/to/opendata/brexit-consensus \
  /path/to/opendata/vtaiwan.uberx \
  /path/to/opendata/american-assembly.bowling-green

# Run the full 4-way benchmark on the official exports
bun scripts/bench/run-bench.ts \
  --runs 7 --warmups 1 \
  --opendata-dir /path/to/opendata/brexit-consensus \
  --opendata-dir /path/to/opendata/vtaiwan.uberx \
  --opendata-dir /path/to/opendata/american-assembly.bowling-green \
  --out .night/bench-opendata-results.json
```

If any `--opendata-dir` does not exist or lacks `participants-votes.csv` / `comments.csv`, the script **fails immediately with a non-zero exit code** and never silently falls back to synthetic data.

### 2. Including Actual Pre-Proof `cdce690` (`--original-dir`)

Extract the historical pre-proof `src/math` tree once from git and pass `--original-dir`:

```bash
mkdir -p /tmp/polis-cdce690
git archive cdce690 src/math | tar -x -C /tmp/polis-cdce690

bun scripts/bench/run-bench.ts \
  --runs 7 --warmups 1 \
  --opendata-dir /path/to/opendata/brexit-consensus \
  --opendata-dir /path/to/opendata/vtaiwan.uberx \
  --opendata-dir /path/to/opendata/american-assembly.bowling-green \
  --original-dir /tmp/polis-cdce690/src/math \
  --out .night/bench-opendata-results.json
```

### 3. Offline Non-Public Demo + Synthetic Suite

Omitting `--opendata-dir` runs the 2 committed repo demo datasets (`data/demo/3ovoxq5c6o`, `data/demo/qx7fc5m3ql`) plus 3 deterministic scale-matched synthetic fixtures (`5,303`, `49,348`, `225,040` votes). These are **non-public** fixtures and must never be reported as public `compdemocracy/openData` results:

```bash
bun scripts/bench/run-bench.ts --runs 7 --warmups 1 --out .night/bench-results.json
```

### 4. Cache, Build Directory, and Environment Overrides

- **Stale-artifact protection:** Every `b2r` Wasm emit, `-O3 LTO` Wasm build, and Native Rust binary is fingerprinted by SHA-256 of its Bend/Rust sources and compiler versions (`b2r --version`, `rustc --version`). Whenever a kernel or toolchain changes, previous outputs are deleted and rebuilt automatically. Pass `--rebuild` (or `--no-cache`) to force a full clean rebuild.
- **Working directory:** `--work-dir <dir>` or `POLIS_BENCH_WORK_DIR` selects the parent (default `.night/tmp/bench-work`). Only the tool-owned `polis-math-cache-v1` child is used for builds and binary fixtures. Use a different parent for concurrent runs. Older unmarked caches are left alone.
- **Environment:** Subprocesses inherit the caller's environment (`PATH`, `HOME`, `TMPDIR`, `RUSTUP_HOME`, `CARGO_HOME`, `XDG_CACHE_HOME`). In restricted environments where `os.tmpdir()` or `~/.bend` is not writable, pass `--isolate-home` (or `POLIS_BENCH_ISOLATE_HOME=1`) and/or `POLIS_BENCH_TMPDIR=<dir>`; the script also detects non-writable `TMPDIR`/`~/.bend` automatically without hard-coding user paths.

## Limitations & Equal-Footing Disclosures

1. **`cdce690` omits the `chance` permutation stage:** Actual `cdce690` predates `chance`, so comparing its raw total against full-pipeline numbers conflates algorithmic scope with runtime cost. Always compare `cdce690` against each backend's `withoutChanceMs` (and note `originalCdce690PlusTsChanceEstMs` for full-pipeline estimates).
2. **Native Rust replaces the 6 verified math kernels only:** `native-rust/main.rs` executes `axes`, `map`, `chance`, `diverse`, `privacy`, and `random`. The report explicitly adds `retainedTsMatrixBridgingPrivacyMs` (`matrix` + `bridging` + `privacy` checks) to form `combinedWithRetainedTsMs` and `combinedWithoutChanceMs`.
3. **Float precision differences:** Plain TS and `cdce690` compute in 64-bit IEEE `number`, whereas Bend-JS, `b2r` Wasm, and `b2r` Native Rust execute Bend's 32-bit `F32` arithmetic. `b2r` Wasm matches Bend-JS bit-for-bit (`maxPointDiff = 0`); 64-bit Plain TS can drift slightly at k-means/silhouette tie boundaries.
4. **No external downloads inside the script:** The benchmark never fetches from the network; supply local `--opendata-dir` paths explicitly.
