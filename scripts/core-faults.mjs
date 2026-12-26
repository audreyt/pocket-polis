#!/usr/bin/env node
// Plants one fault at a time in the verified core and asks whether the named law notices.
//
//   node scripts/core-faults.mjs [LANE ...]
//
// Each fault comes with an example. For that example
//   1. the law holds on the real kernel,
//   2. what the law assumes still holds on the broken kernel,
//   3. what the law promises is false on the broken kernel,
//   4. and Bend refuses the kernel's proofs.
// Step 3 is what keeps this honest: a proof can break for reasons of its own, but here
// the promise itself no longer holds. Needs the Bend version in core.lock.json.
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

/** lane, what goes wrong, the law that has to notice, the example, and the edit */
const FAULTS = [
  ["ballot", "a changed vote no longer takes the old answer back", "counters_match_a_recount",
    { before: "K.Pass{}", now: "K.Agree{}", rest: "[]" },
    "    case Some{b}:\n      one(b)", "    case Some{b}:\n      Count{0n, 0n, 0n}"],
  ["ballot", "the same pass, sent twice, is written twice", "the_same_answer_changes_nothing",
    { b: "K.Pass{}" },
    "    case Pass{} Pass{}:\n      True{}", "    case Pass{} Pass{}:\n      False{}"],
  ["random", "a hash depends on where the text was cut", "a_hash_can_be_read_in_parts",
    { a: "[]", b: "[]", h: "0" },
    "    case Nil{}:\n      h\n", "    case Nil{}:\n      U32.xor(h, 1)\n"],
  ["random", "the generator takes another step", "the_state_is_a_counter",
    { s: "0" },
    "U32.add(state, 1831565813)", "U32.add(state, 1831565815)"],
  ["gate", "a closed poll takes a ballot that knows it is closed", "closed_means_closed",
    { sent: "5n", gap: "0n" },
    "Bool.pick(VoteGate, closed, Closed{},", "Bool.pick(VoteGate, Bool.and(closed, Nat.is_lt(sent, stored)), Closed{},"],
  ["gate", "a late notice brings an older policy back", "generations_never_regress",
    { old: "3n", gap: "0n" },
    "  Nat.is_ge(incoming, stored)", "  True{}"],
  ["ledger", "yesterday's spending counts against today", "a_new_day_starts_from_zero",
    { day: "1n", later: "0n", reserved: "5n", ceiling: "9n", ask: "5n" },
    "      reserved\n    case False{}:\n      0n", "      reserved\n    case False{}:\n      reserved"],
  ["ledger", "one request may spend past the ceiling", "a_grant_never_passes_the_ceiling",
    { held: "5n", ceiling: "9n", ask: "5n" },
    "Nat.is_le(ask, Nat.sub(ceiling, held))", "Nat.is_le(ask, ceiling)"],
  ["door", "a ticket still works in the second it expires", "expired",
    { end: "10n", late: "0n" },
    "Nat.is_lt(now, expires)", "Nat.is_le(now, expires)"],
  ["door", "somebody else's identifier is enough to vote", "wrong_person",
    { end: "10n", now: "5n" },
    "  poll && person && ", "  poll && "],
  ["screen", "the AI publishes a statement that a host should decide on", "assist_never_approves",
    { code: "K.Passed{}" },
    "    case Passed{}:\n      auto", "    case Passed{}:\n      True{}"],
  ["screen", "a contact detail slips through when one of two checks breaks", "flag_survives",
    {},
    "    case Flag{} Broken{}:\n      Spans{False{}, True{}}", "    case Flag{} Broken{}:\n      Spans{False{}, False{}}"],
  ["privacy", "a group of two publishes its votes", "a_small_group_reports_nothing",
    { k: "3n", size: "2n", listed: "True{}", seen: "5n" },
    "Bool.and(listed, reaches(k, size))", "listed"],
  ["privacy", "subtraction gives one person's vote away", "subtraction_leaves_the_rest",
    { k: "3n", part: "4n", rest: "1n" },
    "Bool.not(isolates(k, Nat.sub(whole, part)))", "True{}"],
  ["evidence", "the report calls it agreement although a group's votes are withheld", "hidden_is_not_support",
    { rest: "[]", agree: "True{}" },
    "      Nat.is_ge(floor, 60n)", "      True{}"],
  ["evidence", "the report cites a contrast that nobody observed", "suppression_beats_old_evidence",
    { stale: "True{}", divided: "True{}" },
    "(both && (stale || divided))", "(stale || divided)"],
  ["diverse", "a statement that may not be shown becomes a line of tension", "a_statement_that_is_not_allowed_is_not_contested",
    { r: "K.Rule{10n, K.Share{15n, 100n}, 32n, 3n}", col: "0n", sid: "1n", agrees: "5n", disagrees: "5n", seen: "10n" },
    "Bool.and(allowed, Nat.is_ge(n, floor(crowd)))", "Nat.is_ge(n, floor(crowd))"],
  ["diverse", "overlap depends on which stance is named first", "overlap_does_not_depend_on_the_order",
    { shared: "2n", mine: "3n", yours: "10n", share: "K.Share{1n, 2n}" },
    "Nat.sub(Nat.add(sa, sb), inter)", "sa"],
  ["axes", "whatever pulls to the left is lost", "cancelling_keeps_the_difference",
    { a: "3n", b: "5n" },
    "Pull{Nat.sub(a, b), Nat.sub(b, a)}", "Pull{Nat.sub(a, b), 0n}"],
  ["axes", "whoever disagrees is left out of the average", "every_answer_counts_for_the_average",
    { c: "0n", s: "K.Sums{0n, 0n, 0n, 0n}", p: "K.Pull{1n, 0n}" },
    "Sums{Nat.add(a, w), Nat.add(b, u), Nat.add(c, u), Nat.add(d, w)}", "Sums{Nat.add(a, w), Nat.add(b, u), c, d}"],
  ["map", "somebody who never voted stands on the map", "no_votes_no_point",
    { threshold: "0n" },
    "Nat.max(1n, threshold)", "threshold"],
  ["map", "a group of one is drawn", "a_small_group_is_noticed",
    { k: "2n", g: "1n", ids: "[0n, 0n, 1n]" },
    "Nat.is_ge(size(ids, p, 0n), 2n)", "Nat.is_ge(size(ids, p, 0n), 1n)"],
  ["chance", "a vote is dealt and stays in the box", "a_deal_moves_one_vote",
    { b: "K.Box{1n, 1n, 0n}", number: "0n" },
    "Box{less(a), d, p}", "Box{a, d, p}"],
  ["chance", "groups appear although luck does as well as the real votes", "one_match_keeps_everybody_together",
    { n: "99n", f: "0n", s: "0n", groups: "0n" },
    "      9n\n    case False{}:\n      0n", "      9n\n    case False{}:\n      9n"],
  ["text", "a quotation mark ends the cell early", "a_quoted_text_reads_back",
    { s: "\"a\\\"b\"" },
    "written(h, is_quote(h))", "written(h, False{})"],
  ["text", "an exported cell may start a spreadsheet formula with @", "the_signs_open_a_formula",
    {},
    "[61, 43, 45, 64, 9,", "[61, 43, 45, 9,"],
  ["locale", "an expired page is served again", "expired_is_forgotten",
    { cache: "K.Approved{}" },
    "    case False{} _: Forget{}", "    case False{} _: Keep{}"],
  ["locale", "Macao no longer reads Traditional Mandarin", "traditional_regions",
    {},
    "String.eq(tag, \"zh-mo\") || ", ""],
  ["recount", "a late stale shard summary overwrites newer published counts", "stale_never_overwrites_slot",
    { v: "1n", gap: "0n", cur: "K.Count{2n, 0n, 0n}", old: "K.Count{1n, 0n, 0n}" },
    "    case Stale{}:\n      slot", "    case Stale{}:\n      SlotState{incoming_ver, incoming_tally}"],
  ["recount", "a flush clears dirty even after a newer revote landed mid-flight", "flush_keeps_dirty_after_newer_write",
    { v: "1n", gap: "0n" },
    "  Bool.pick(FlushEffect, Nat.is_eq(current, acked), ClearDirty{}, KeepDirty{})", "  ClearDirty{}"],
  ["recount", "a changed ballot fails to advance the durable write version", "version_bumps_on_change",
    { v: "1n" },
    "  Bool.pick(Nat, changed, 1n+stored, stored)", "  stored"],
];

/** Splits LAWS.bend into the laws and everything they are written with. */
function readLaws(source) {
  const laws = new Map();
  const words = source.replace(/^law (\w+):\n((?:[ \t]+.*\n?|\n(?=[ \t]))+)/gm, (_, name, body) => {
    laws.set(name, body);
    return "";
  });
  return { laws, words };
}

/** The assumptions and the promise of a law, with every variable filled in from the example. */
function atExample(body, example) {
  const start = body.search(/^ {2}\{(?=[^\n]*)/m);
  const binders = [...body.slice(0, start).matchAll(/^ {2}for \+?(\w+): (.+)$/gm)];
  const used = new Set();
  const fill = (text) =>
    binders.reduce((out, [, name, type]) => {
      if (type.startsWith("{")) return out;
      if (!Object.hasOwn(example, name)) throw new Error(`the example lacks ${name}`);
      used.add(name);
      const value = `(${example[name]} : ${type.replace(/^\+/, "")})`;
      return out.replace(new RegExp(`(?<![\\w.])${name}(?!\\w)`, "g"), () => value);
    }, text);
  const given = binders.filter(([, , type]) => type.startsWith("{")).map(([, , type]) => fill(type));
  const promise = fill(body.slice(start).trim());
  for (const name of Object.keys(example)) if (!used.has(name)) throw new Error(`the law has no ${name}`);
  return { given, promise };
}

const claims = (words, statements) =>
  `${words}\n${statements.map((text, i) => `law claim_${i}:\n  ${text}\ndef claim_${i}():\n  {==}\n`).join("\n")}`;

/** Bend can exit 0 with false laws, so the verdict line decides. */
function holds(dir, file) {
  return new Promise((done, fail) => {
    execFile("bend", [file, "--verdict"], { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      if (error?.code === "ENOENT") return fail(new Error("bend is not on the PATH"));
      done({ ok: stdout.trim() === "ALL PROOFS CHECK", stdout });
    });
  });
}

async function plant([lane, fault, law, example, from, to], scratch, index) {
  const source = (name) => readFileSync(join(root, "core", lane, name), "utf8");
  const kernel = source("kernel.bend");
  if (kernel.split(from).length !== 2) throw new Error(`${lane}/${law}: the text to break must occur once`);
  const { laws, words } = readLaws(source("LAWS.bend"));
  if (!laws.has(law)) throw new Error(`${lane}: no law ${law}`);
  const { given, promise } = atExample(laws.get(law), example);

  const real = join(scratch, `${index}-real`);
  const broken = join(scratch, `${index}-broken`);
  for (const dir of [real, broken]) {
    mkdirSync(dir);
    cpSync(join(root, "core", lane), dir, { recursive: true });
    writeFileSync(join(dir, "GIVEN.bend"), claims(words, given));
    writeFileSync(join(dir, "PROMISE.bend"), claims(words, [promise]));
  }
  writeFileSync(join(broken, "kernel.bend"), kernel.replace(from, () => to));

  const [realGiven, realPromise, brokenGiven, brokenPromise, proofs] = await Promise.all([
    holds(real, "GIVEN.bend"), holds(real, "PROMISE.bend"),
    holds(broken, "GIVEN.bend"), holds(broken, "PROMISE.bend"), holds(broken, "PROOF.bend"),
  ]);
  const wrong =
    (!realGiven.ok && ["the example does not meet what the law assumes", realGiven]) ||
    (!realPromise.ok && ["the law does not hold on the real kernel", realPromise]) ||
    (!brokenGiven.ok && ["the broken kernel does not check, or the assumption changed too", brokenGiven]) ||
    (brokenPromise.ok && ["the promise still holds on the broken kernel", brokenPromise]) ||
    (proofs.ok && ["the proofs accept the broken kernel", proofs]);
  if (wrong) throw new Error(`${lane}/${law}: ${wrong[0]}\n${wrong[1].stdout.trim()}`);
  return `CAUGHT ${lane.padEnd(8)} ${fault}\n                by ${law}`;
}

const only = process.argv.slice(2);
const todo = FAULTS.filter(([lane]) => only.length === 0 || only.includes(lane));
if (todo.length === 0) throw new Error(`no faults for ${only.join(", ")}`);
const scratch = mkdtempSync(join(tmpdir(), "polis-faults-"));
try {
  const results = new Array(todo.length);
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const i = next++;
      results[i] = await plant(todo[i], scratch, i).catch((error) => error);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, availableParallelism() >> 2) }, worker));
  const failures = results.filter((result) => result instanceof Error);
  for (const result of results) console.log(result instanceof Error ? `MISSED ${result.message}` : result);
  const lanes = new Set(todo.map(([lane]) => lane)).size;
  console.log(`${todo.length - failures.length} of ${todo.length} planted faults caught, in ${lanes} kernels`);
  if (failures.length > 0) process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
