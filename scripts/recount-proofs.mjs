// Fill five proof bodies in a fresh CI roundtrip. Refuse a different
// translator layout or specification instead of patching it by line number.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
if (!root) throw new Error("usage: node scripts/recount-proofs.mjs OUT/recount");
const file = join(root, "proofs/Lib.antt");
const original = readFileSync(file, "utf8");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
assert.equal(hash(readFileSync(join(root, "specs/Lib.antt"))),
  "4a4cc583186185bf0c33aab0bde11dd7cb203bf3cedf2ca09b07e3de1f50a58f", "unexpected recount specs");
assert.equal(hash(original),
  "a112724f26178b80dbbd3e169587efad1533c7e323923004209100ca3a1755b7", "expected a fresh CI translation");

const fragments = readFileSync(new URL("./recount-proofs.antt.in", import.meta.url), "utf8");
const parts = new Map(fragments.trimEnd().split(/^@@ /m).filter(Boolean).map((block) => {
  const [name, ...lines] = block.trimEnd().split("\n");
  return [name, lines.join("\n")];
}));
const signatures = (text) => text.match(/^law-\w+ : .+$/gm);
const before = signatures(original);
assert.equal(before.length, 49);
let result = original;
for (const name of ["upsert_revote_matches_recount", "run_cluster_preserves_sound",
  "run_cluster_drain_preserves_sound", "run_cluster_drain_preserves_clean", "step_local_preserves"]) {
  const signature = before.find((line) => line.startsWith(`law-${name} : `));
  assert.ok(signature && parts.has(name));
  const start = result.indexOf(signature) + signature.length + 1;
  const end = result.indexOf("\n\n", start);
  assert.ok(end > start && result.slice(start, end).includes(`law-${name} `));
  result = result.slice(0, start) + parts.get(name) + result.slice(end);
}
assert.ok(parts.has("imports") && parts.has("helpers"));
result = result.replace("\n\npub kernel-", `\n${parts.get("imports")}\n\npub kernel-`)
  .replace("\nlaw-step_local_preserves :", `\n${parts.get("helpers")}\n\nlaw-step_local_preserves :`);
assert.deepEqual(signatures(result), before);
writeFileSync(file, result);
console.log(`Recount: 49 unchanged law signatures, five supplied proofs. SHA-256: ${hash(result)}`);
