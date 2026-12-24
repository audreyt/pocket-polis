// Runs the math pipeline on real conversations that the Computational Democracy Project has
// published (compdemocracy/openData, CC BY 4.0), and compares the groups with the official ones.
//
//   npm run validate:opendata                         the four datasets below, with the expected result
//   npm run validate:opendata -- <dataset-dir> [...]  any other export, without an expectation
//
// The first form downloads the files once, at a fixed commit, and checks their hashes.
// A dataset-dir holds participants-votes.csv and comments.csv, as the official export writes them.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { computeMath } from "../src/math/pipeline";
import type { VoteRow, VoteValue } from "../src/math/types";

const COMMIT = "3be5785c3f5975d31f4578ee8bbf4426d45b7bf2";
const FILES = ["participants-votes.csv", "comments.csv"] as const;

interface Expected {
  name: string;
  /** SHA-256 of FILES, in the same order */
  sha256: readonly [string, string];
  /** groups found here */
  k: number;
  /** adjusted Rand index against the official groups, rounded down */
  ari: number;
}

const DATASETS: readonly Expected[] = [
  { name: "vtaiwan.uberx", sha256: ["09b4e493145b9158efdff4953ee7d438aa1b4a42aae308a0d09cc36ffae956f0", "719de1220b72e1e2e323109a528f2685ce6e2eea006f7d5fa02c607eccbfa2d8"], k: 2, ari: 0.75 },
  { name: "brexit-consensus", sha256: ["6b0c991962566a450735362208be1e1459485b57f5e13ba36501f3c8eabea349", "f9a341a6acadd8277458ed1ec1280508450dcc53f23cfdad9baf92a538bbd74c"], k: 2, ari: 0.87 },
  { name: "american-assembly.bowling-green", sha256: ["63c6e30c36d9f5338516f3a0c77b08e3518c20b707b321e26c54cd6218a2ab4d", "b5d72fbb1b15d66c624da51849aef3d5691358b6ec646035b9ca41c6b9f936f0"], k: 2, ari: 0.75 },
  // Known deviation: a sparse poll in which the batch run splits both official groups once more.
  { name: "football-concussions", sha256: ["45da638eabff37cd8b45c32fbb81eb02c69b273f4f0bfada7ce0c43e884df38f", "80e4e937e6a308263bdf57eb608b3f6c9c3d1a936819dd554d9d647f63ced291"], k: 4, ari: 0.16 },
];

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== "") rows.push(row);
  }
  return rows;
}

/** Agreement of two groupings: 1 is identical, about 0 is chance. */
function adjustedRandIndex(a: number[], b: number[]): number {
  const n = a.length;
  const labelsA = [...new Set(a)];
  const labelsB = [...new Set(b)];
  const table = labelsA.map(() => labelsB.map(() => 0));
  for (let i = 0; i < n; i++) {
    table[labelsA.indexOf(a[i]!)]![labelsB.indexOf(b[i]!)]!++;
  }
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

function validate(dir: string): { k: number; ari: number } {
  const name = basename(dir);
  const pv = parseCsv(readFileSync(join(dir, "participants-votes.csv"), "utf8"));
  const cm = parseCsv(readFileSync(join(dir, "comments.csv"), "utf8"));

  // comments.csv: timestamp,datetime,comment-id,author-id,agrees,disagrees,moderated,comment-body
  const cmHeader = cm[0]!;
  const cIdx = (col: string) => cmHeader.indexOf(col);
  const comments = new Map<number, { body: string; moderated: number; agrees: number }>();
  for (const row of cm.slice(1)) {
    comments.set(Number(row[cIdx("comment-id")]), {
      body: row[cIdx("comment-body")] ?? "",
      moderated: Number(row[cIdx("moderated")]),
      agrees: Number(row[cIdx("agrees")]),
    });
  }

  // participants-votes.csv: participant,group-id,n-comments,n-votes,n-agree,n-disagree,<cid...>
  const header = pv[0]!;
  const firstVoteCol = header.findIndex((h) => /^\d+$/.test(h));
  const commentIds = header.slice(firstVoteCol).map(Number);
  // The official default moderation leaves out only statements that were rejected (moderated = -1).
  const includedSids = commentIds.filter((cid) => (comments.get(cid)?.moderated ?? 0) >= 0);

  const votes: VoteRow[] = [];
  const officialGroup = new Map<string, number>();
  for (const row of pv.slice(1)) {
    const pid = `p${row[0]}`;
    if (row[1] !== "" && row[1] !== undefined) officialGroup.set(pid, Number(row[1]));
    for (let j = 0; j < commentIds.length; j++) {
      const raw = row[firstVoteCol + j];
      if (raw === "" || raw === undefined) continue;
      const v = Number(raw);
      if (v !== 1 && v !== -1 && v !== 0) continue;
      votes.push({ pid, sid: commentIds[j]!, value: v as VoteValue });
    }
  }

  // The +1 in the matrix has to mean "agree", as the agrees column of comments.csv counts it.
  const probe = commentIds
    .map((cid) => ({ cid, official: comments.get(cid)?.agrees ?? 0 }))
    .filter((x) => x.official > 5)
    .slice(0, 5);
  for (const { cid, official } of probe) {
    const plusOnes = votes.filter((v) => v.sid === cid && v.value === 1).length;
    const minusOnes = votes.filter((v) => v.sid === cid && v.value === -1).length;
    if (Math.abs(plusOnes - official) > Math.abs(minusOnes - official)) {
      throw new Error(`${name}: the votes and comments.csv disagree about which way "agree" points (cid ${cid})`);
    }
  }

  const filteredVotes = votes.filter((v) => includedSids.includes(v.sid));
  const t0 = performance.now();
  const { publicResult, pidPoints } = computeMath({
    conversationId: name,
    votes: filteredVotes,
    statementIds: includedSids,
    computedAt: Date.now(),
  });
  const elapsed = performance.now() - t0;

  // Compare the people that both sides put into a group.
  const ours: number[] = [];
  const theirs: number[] = [];
  for (const [pid, point] of Object.entries(pidPoints)) {
    const official = officialGroup.get(pid);
    if (official === undefined) continue;
    ours.push(point.group);
    theirs.push(official);
  }
  const officialK = new Set(theirs).size;
  const ari = adjustedRandIndex(ours, theirs);

  // Purity: the share of people whose group here lies in the same official group as its majority.
  // High purity with a low index means that official groups were split, not mixed.
  const contingency = new Map<number, Map<number, number>>();
  for (let i = 0; i < ours.length; i++) {
    const row = contingency.get(ours[i]!) ?? new Map<number, number>();
    row.set(theirs[i]!, (row.get(theirs[i]!) ?? 0) + 1);
    contingency.set(ours[i]!, row);
  }
  const purity =
    [...contingency.values()].reduce((s, row) => s + Math.max(...row.values()), 0) / Math.max(ours.length, 1);

  console.log(`=== ${name} ===`);
  console.log(
    `${publicResult.nParticipantsTotal} participants (${publicResult.nParticipantsClustered} grouped), ` +
      `${publicResult.nVotes} votes, ${includedSids.length} statements, ${elapsed.toFixed(0)} ms`,
  );
  console.log(
    `groups: ${publicResult.k} here [${publicResult.groups.map((g) => g.size).join(", ")}], ${officialK} official; ` +
      `adjusted Rand index ${ari.toFixed(3)}, purity ${purity.toFixed(3)}, over ${ours.length} people`,
  );
  const top = publicResult.consensus.agree[0];
  if (top) {
    console.log(`first point of agreement (${Math.round(top.prob * 100)}% agree): ${comments.get(top.sid)?.body.slice(0, 70)}`);
  }
  console.log("");
  return { k: publicResult.k, ari };
}

async function download({ name, sha256 }: Expected): Promise<string> {
  const dir = join(tmpdir(), `polis-opendata-${COMMIT.slice(0, 7)}`, name);
  mkdirSync(dir, { recursive: true });
  for (const [i, file] of FILES.entries()) {
    const path = join(dir, file);
    if (!existsSync(path)) {
      const response = await fetch(`https://raw.githubusercontent.com/compdemocracy/openData/${COMMIT}/${name}/${file}`);
      if (!response.ok) throw new Error(`${name}/${file}: HTTP ${response.status}`);
      writeFileSync(path, new Uint8Array(await response.arrayBuffer()));
    }
    const found = createHash("sha256").update(readFileSync(path)).digest("hex");
    if (found !== sha256[i]) throw new Error(`${path} has the hash ${found}, expected ${sha256[i]}`);
  }
  return dir;
}

const dirs = process.argv.slice(2);
for (const dir of dirs) validate(dir);
if (dirs.length === 0) {
  let drifted = 0;
  for (const dataset of DATASETS) {
    const { k, ari } = validate(await download(dataset));
    if (k === dataset.k && ari >= dataset.ari) continue;
    drifted++;
    console.error(`${dataset.name}: expected ${dataset.k} groups and an index of at least ${dataset.ari}\n`);
  }
  if (drifted > 0) process.exitCode = 1;
  else console.log("All four datasets give the expected groups.");
}
