# Verified core

The Worker's decisions are written in [Bend](https://github.com/bendlang/bend) and proved there. The Worker runs the JavaScript that Bend emits. TypeScript keeps what touches the outside: SQL, HTTP, signatures, AI calls, MCP, prompts and regular expressions. It reads the facts, asks a kernel, and carries out the answer.

| Kernel | Decides | Laws |
|---|---|---:|
| `ballot` | what a new or changed vote does to the counters | 5 |
| `recount` | when to accept a shard summary, advance its version and clear a pending write | 49 |
| `random` | FNV-1a hashes, the shard of a participant, the seeded generator | 5 |
| `gate` | closed and reopened polls, rate windows, caps, alarm backoff, the status of a new statement | 46 |
| `ledger` | neuron prices, daily and per-poll ceilings, prompt sizes | 45 |
| `door` | cross-site writes, admission tokens, administrators, shared caches, request limits, the next statement to show | 49 |
| `screen` | AI moderation and translation: thresholds, the order of reasons, model tiers, text limits, timeouts | 74 |
| `privacy` | which counts may be published, vote tallies, consensus evidence, who makes a short list | 68 |
| `evidence` | what the written report may cite, name and rank | 33 |
| `diverse` | the lines of tension (DiverseBJR) | 54 |
| `axes` | the two directions in which the votes differ most | 12 |
| `map` | projection, k-means, silhouette, the number of groups | 46 |
| `chance` | how votes are dealt again at random, and how many groups the real votes support | 20 |
| `text` | CSV quoting, spreadsheet formulas, published times, the calendar | 53 |
| `locale` | the 31 languages, text cleaning, cache lifetimes | 26 |

## Files

```
core/<name>/kernel.bend              the functions the Worker calls, and only those
core/<name>/LAWS.bend                what holds for every input; start reading here
core/<name>/PROOF.bend               the proofs
core/core.lock.json                  hashes of all of the above and of the emitted code
src/core/<name>.generated.mjs        emitted by Bend, never edited
src/core/<name>.generated.d.mts      types of the functions the Worker calls, written by hand
src/core/<name>.ts                   turns numbers, lists and answers into the kernel's form
src/core/host.ts                     the conversions that all of them share
```

## Changing a kernel

```bash
npm run core:build     # prove every kernel, emit the JavaScript, write the lock
npm run core:check     # prove again and compare with the committed files
npm test               # a contract test refuses a stale module or a wrong declaration
```

Both need Bend 2.0.41 on the `PATH`, and the first run needs Lean 4.34.0, with which Bend builds its proof kernel. `npm run check` and a deployment need only the committed files. CI proves every kernel again on each push, and [its workflow](../.github/workflows/ci.yml) shows how to set up both.

## Are the laws worth something?

```bash
npm run core:faults    # break the kernels in 31 ways
```

Each fault is a mistake that somebody could make: a changed vote that no longer takes the old answer back, a group of two that publishes its votes, an AI that publishes what a host should decide on. For each one the script checks an example. The law holds on the real kernel, and on the broken one what it promises is false. Then Bend refuses the proofs. The first 14 kernels have two faults each. `recount` adds three: stale overwrite, clearing a newer write and failing to advance a version.

## A second checker

The same kernels can be proved a second time in [Rattle](https://github.com/anthropics/rattle), from a translation by [bend2rattle](https://github.com/audreyt/bend2rattle):

```bash
export BEND2RATTLE_ROOT=/path/to/bend2rattle      # CI revision 052285d
OUT=$(mktemp -d)/crates
node scripts/core.mjs roundtrip "$OUT"           # one Rattle crate per kernel, laws included
```

The roundtrip turns every crate back into Bend to check the translated functions and laws against their sources. CI stops there. Running Rattle on the crate to prove its code meets those specifications is a separate operation.

On December 24, 2026, Rattle proved all 14 kernels with their 536 laws, most of them in 4 to 8 seconds. It refused all 28 broken kernels, and each time the planted law was among those that it named. For the two broken versions of `map` only that law was translated.

### Rechecking the recount crate

The new `recount` crate also passed the independent x86-64 Rattle
theorem and typing checks. Five generated proof bodies need guidance.
Starting with the fresh `052285d` roundtrip above, run:

```sh
node scripts/recount-proofs.mjs "$OUT/recount"
b2r prove "$OUT/recount" --no-cache
```

Here `OUT` is the directory passed to `roundtrip`. The first command
checks the unmodified specification and proof module fingerprints and
keeps all 49 statements intact. The second checks the resulting AnTT
module (tested with b2r 0.3.0). To check the translated code as well,
build the `polis_recount` Rattle library from that directory and require
both a theorem and a typing artifact. This extra check is not part of CI.

## What the laws do not cover

- **Bend's JavaScript.** The laws hold for the kernel. That the emitted code does the same is tested against the TypeScript it replaced, not proved.
- **The adapters.** Reading a row, rounding a fraction and picking the right statement happen in TypeScript.
- **Floating point.** Laws about `axes` concern the sums over the votes, and laws about `map` counting, grouping and choosing. How exact a coordinate is was measured: at most 0.0001 away from the 64-bit code. How strongly people differ in a direction, which `chance` compares, is computed in `src/math/chance.ts`.
- **The bridging scores.** The alternating least squares in `src/math/bridging.ts` stay in TypeScript, because Bend needs a second for a million votes.

## What the proofs cost

The kernels replaced TypeScript that did the same work faster. Time for one full analysis, median of seven runs on an Apple M5 Max:

| Public dataset | Votes | Before, at `cdce690` | Proved |
|---|---:|---:|---:|
| `american-assembly.bowling-green` | 225,040 | 123 ms | 382 ms |
| `vtaiwan.uberx` | 49,348 | 61 ms | 132 ms |
| `brexit-consensus` | 5,303 | 17 ms | 38 ms |

The table was measured before `chance` existed. Comparing the votes with luck adds about a third of a second of processor time from 20,000 votes on, and less than a tenth for 5,000. That is two to three times as long as the same comparison in plain TypeScript. When luck explains the votes, it is over after about five deals.

[docs/whole-service.md](../docs/whole-service.md) says why this has to become as fast as before.

## Traps

- A `match` in the emitted code has no error branch. A constructor that the kernel does not know falls through to the last case, so a half-done rename changes an answer without a crash. The contract test on the declarations exists for this.
- Pass text that people wrote as an argument of its own, never inside a constructor. A lone surrogate inside a record cuts the text short.
- A function that only a law mentions belongs in `LAWS.bend`. The Worker ships the kernel.
- Rattle sees the laws, not the lemmas in `PROOF.bend`. A law that needs an induction over a helper needs that step as a law of its own.
- Bend cannot compare very large constants, and the roundtrip stops at one. Pass such a number in from the adapter.
- A compiled `Nat` stops at 2^48 - 1. `nat()` in `src/core/host.ts` keeps numbers inside.
