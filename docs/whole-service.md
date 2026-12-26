# Proving the whole service

[正體中文](whole-service.zh-TW.md)

Pocket Polis counts votes, draws a map of opinions and lets an AI model write a report. People who take part should be able to rely on the result, whoever runs the service and whoever wrote the code.

Today the decisions of the service are proved. This page says what the rest would take, and how anybody can tell when the work is done.

## Who does what

People set the rules. A rule starts as one sentence that every participant can read, such as "Nobody gains weight by voting early or late." Agents write the code and the proofs. Two independent proof checkers, [Bend](https://github.com/bendlang/bend) and [Rattle](https://github.com/anthropics/rattle), verify the result.

A person who wants to know what the service promises reads the rules. The proofs are for the checkers.

## Where it stands

The table below records the December 24 baseline. The [recount
kernel](../core/recount/LAWS.bend) adds 49 Bend laws and three fault
checks. They cover histories of ballot changes and summary deliveries
through a successful synchronization and subsequent delayed messages.
The [release guide](recount-release.md) lists the assumptions that remain
outside the model. CI checks translation by read-back, not by running Rattle.

| | December 24, 2026 |
|---|---|
| Decisions, in [14 small programs](../core/README.md) | 536 rules, each proved for every input, by both checkers |
| Everything around them | about 18,000 lines of TypeScript, tested and not proved |
| Faults planted in the programs | 28 of 28 caught by the rule that names them |
| Largest public Polis dataset, 225,040 votes | takes two to three times as long as the same work without proofs |

## What is still outside

| Layer | Today | The first rule to prove |
|---|---|---|
| **Storage** | SQLite, in one object per conversation and 16 vote shards ([`vote-shard.ts`](../src/vote-shard.ts), [`conversation.ts`](../src/conversation.ts)) | The published count always equals a recount of the stored ballots, also after a crash or a retry. |
| **Messages** | Shards send their totals on a timer, and a queue may deliver twice | A message that arrives late, twice or out of order never changes a count. |
| **The door** | HTTP parsing and signed tickets ([`index.ts`](../src/index.ts)) | Without a valid ticket for this poll and this person, no ballot is written. |
| **Statistics** | 32-bit floating point in Bend. The bridging score stays in TypeScript, as the version in Bend needs a second for a million votes | Rounding never moves anybody to another group. |
| **The AI report** | Prompts, model calls and parsing ([`sensemaking.ts`](../src/sensemaking.ts)) | Whatever the model returns, the page shows only what the rules of [`evidence`](../core/evidence/LAWS.bend) and [`privacy`](../core/privacy/LAWS.bend) allow. |
| **The running program** | Bend emits JavaScript, which is compared with the code it replaced | The program that runs does what the proved program says. |
| **The page** | Plain JavaScript in the browser ([`public/js`](../public/js)) | The button that says "agree" sends an agree. |

Separate teams have proved layers like these before: a file system that survives crashes ([FSCQ](https://pdos.csail.mit.edu/papers/fscq:sosp15.pdf)), distributed systems ([IronFleet](https://www.microsoft.com/en-us/research/wp-content/uploads/2015/10/ironfleet.pdf)), cryptography ([HACL*](https://hacl-star.github.io/)) and the compilation of floating point ([CompCert](https://xavierleroy.org/publi/fp-compcert-arith13.pdf)). Each used tools of its own.

The hard part is to have all of them in one architecture that stays sound while the service changes, and that stays fast. Work of this kind used to be out of reach for a civic project. The [seL4 kernel](https://trustworthy.systems/projects/OLD/l4.verified/numbers) took about 25 person-years for 8,700 lines of C.

## Order of work

1. **Storage.** The stored ballots are the truth and every total is a copy of it. The model now covers arbitrary finite histories. The remaining step is to connect the SQLite implementation and platform delivery guarantees to that model.
2. **Messages** between the shards and the conversation. These need the storage rules on both sides.
3. **The door**, so that the ballots in storage are the ones that people cast.
4. **Statistics**, with a proved bound on rounding, at full speed.
5. **The report**, so that nothing a model writes gets around the rules.
6. **The running program**, down to x86-64 machine code for those who host it themselves.

After each step the service still runs, passes its tests and gives the same results on the public data.

## Done means

- **Both checkers accept every rule**, without axioms. `npm run core:check` and the roundtrip in [core/README.md](../core/README.md) cover the whole service.
- **Every planted fault is caught by a named rule.** `npm run core:faults` has faults in every layer, some of them planted by people who did not write the code.
- **The proved service is as fast as the unproved one**, measured on the 225,040 votes of the Bowling Green dataset against the same work in plain TypeScript: commit `cdce690`, the last one before the proofs, and the comparison with luck that was added since.
- **The results stay the same.** `npm run validate:opendata` compares four public conversations with the official groups.

## What people would still have to trust

- That the rules are the right ones. This is why they have to be readable.
- The two proof checkers.
- The machine and its operating system. On Cloudflare also Cloudflare's own software.

No rule says that a model understands people well. The rules limit what a model can do with what it writes.

## Propose a rule

[Open an issue](https://github.com/audreyt/pocket-polis/issues) with one sentence that should always be true, and one example in which it would be broken. Proofs are welcome and not required.
