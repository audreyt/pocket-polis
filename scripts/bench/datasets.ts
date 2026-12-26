import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { VoteRow, VoteValue } from "../../src/math/types";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));

export interface BenchDataset {
  name: string;
  source: "repo-demo" | "opendata-csv" | "synthetic-scale-matched";
  sha256: string;
  statementIds: number[];
  votes: VoteRow[];
  officialGroup?: Map<string, number>;
  notes: string;
}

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

/** Load a committed repo demo export (`data/demo/<id>/{statements,votes}.csv`). */
export function loadDemoDataset(dir: string): BenchDataset {
  const name = `demo/${basename(dir)}`;
  const stRaw = readFileSync(join(dir, "statements.csv"));
  const vtRaw = readFileSync(join(dir, "votes.csv"));
  const sha256 = createHash("sha256").update(stRaw).update(vtRaw).digest("hex");

  const stRows = parseCsv(stRaw.toString("utf8"));
  const stHead = stRows[0]!;
  const sidCol = stHead.indexOf("statement_id");
  const statusCol = stHead.indexOf("status");
  const statementIds: number[] = [];
  for (const r of stRows.slice(1)) {
    if (statusCol >= 0 && r[statusCol] !== "approved") continue;
    statementIds.push(Number(r[sidCol]));
  }
  statementIds.sort((a, b) => a - b);
  const approvedSet = new Set(statementIds);

  const vtRows = parseCsv(vtRaw.toString("utf8"));
  const vtHead = vtRows[0]!;
  const pidCol = vtHead.indexOf("participant");
  const vSidCol = vtHead.indexOf("statement_id");
  const vValCol = vtHead.indexOf("vote");
  const votes: VoteRow[] = [];
  for (const r of vtRows.slice(1)) {
    const sid = Number(r[vSidCol]);
    if (!approvedSet.has(sid)) continue;
    const v = Number(r[vValCol]);
    if (v !== 1 && v !== -1 && v !== 0) continue;
    votes.push({ pid: String(r[pidCol]), sid, value: v as VoteValue });
  }
  return {
    name,
    source: "repo-demo",
    sha256,
    statementIds,
    votes,
    notes: `Committed repo demo dataset (${votes.length} votes, ${statementIds.length} statements)`,
  };
}

/** Load an official compdemocracy/openData directory (`participants-votes.csv` + `comments.csv`). */
export function loadOpenDataDataset(dir: string): BenchDataset {
  const absDir = resolve(dir);
  if (!existsSync(absDir)) {
    throw new Error(`--opendata-dir does not exist: ${dir}`);
  }
  const pvPath = join(absDir, "participants-votes.csv");
  const cmPath = join(absDir, "comments.csv");
  const missing: string[] = [];
  if (!existsSync(pvPath)) missing.push("participants-votes.csv");
  if (!existsSync(cmPath)) missing.push("comments.csv");
  if (missing.length > 0) {
    throw new Error(`--opendata-dir ${dir} is missing required file(s): ${missing.join(", ")}`);
  }
  const name = basename(absDir);
  const pvRaw = readFileSync(pvPath);
  const cmRaw = readFileSync(cmPath);
  const pvHash = createHash("sha256").update(pvRaw).digest("hex");
  const cmHash = createHash("sha256").update(cmRaw).digest("hex");
  const sha256 = `pv:${pvHash},cm:${cmHash}`;

  const pv = parseCsv(pvRaw.toString("utf8"));
  const cm = parseCsv(cmRaw.toString("utf8"));
  const cmHeader = cm[0]!;
  const cIdx = (col: string) => cmHeader.indexOf(col);
  const moderated = new Map<number, number>();
  for (const row of cm.slice(1)) {
    moderated.set(Number(row[cIdx("comment-id")]), Number(row[cIdx("moderated")]));
  }
  const header = pv[0]!;
  const firstVoteCol = header.findIndex((h) => /^\d+$/.test(h));
  const commentIds = header.slice(firstVoteCol).map(Number);
  const statementIds = commentIds.filter((cid) => (moderated.get(cid) ?? 0) >= 0);
  const includedSet = new Set(statementIds);

  const votes: VoteRow[] = [];
  const officialGroup = new Map<string, number>();
  for (const row of pv.slice(1)) {
    const pid = `p${row[0]}`;
    if (row[1] !== "" && row[1] !== undefined) officialGroup.set(pid, Number(row[1]));
    for (let j = 0; j < commentIds.length; j++) {
      const sid = commentIds[j]!;
      if (!includedSet.has(sid)) continue;
      const raw = row[firstVoteCol + j];
      if (raw === "" || raw === undefined) continue;
      const v = Number(raw);
      if (v !== 1 && v !== -1 && v !== 0) continue;
      votes.push({ pid, sid, value: v as VoteValue });
    }
  }
  return {
    name,
    source: "opendata-csv",
    sha256,
    statementIds,
    votes,
    officialGroup,
    notes: `Official compdemocracy/openData export (${votes.length} votes, ${statementIds.length} statements)`,
  };
}

/**
 * Deterministic scale-matched synthetic Polis conversation matching the exact vote counts
 * and structural sparsity of the 3 benchmark datasets when offline:
 *   - brexit-consensus scale: 5,303 votes, 40 statements, ~250 participants
 *   - vtaiwan.uberx scale: 49,348 votes, 120 statements, ~1,400 participants
 *   - american-assembly.bowling-green scale: 225,040 votes, 240 statements, ~2,800 participants
 */
export function buildSyntheticPolisDataset(
  name: string,
  targetVotes: number,
  nStatements: number,
  nParticipants: number,
  seed: number,
): BenchDataset {
  let state = seed >>> 0;
  const rand = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const statementIds = Array.from({ length: nStatements }, (_, i) => i + 1);
  // Assign each statement an archetype: 20% consensus-agree, 10% consensus-disagree, 70% polarizing along 2 axes
  const stAxis1 = new Float64Array(nStatements);
  const stAxis2 = new Float64Array(nStatements);
  const stBias = new Float64Array(nStatements);
  for (let j = 0; j < nStatements; j++) {
    if (j % 10 < 2) {
      stBias[j] = 1.6;
      stAxis1[j] = (rand() - 0.5) * 0.3;
      stAxis2[j] = (rand() - 0.5) * 0.3;
    } else if (j % 10 === 2) {
      stBias[j] = -1.5;
      stAxis1[j] = (rand() - 0.5) * 0.3;
      stAxis2[j] = (rand() - 0.5) * 0.3;
    } else {
      stBias[j] = (rand() - 0.5) * 0.4;
      stAxis1[j] = (rand() < 0.5 ? 1 : -1) * (0.8 + rand() * 0.9);
      stAxis2[j] = (rand() - 0.5) * 1.1;
    }
  }

  // Two clear opinion clusters (+ small 3rd sub-axis variation) matching real Polis rounds
  const pX = new Float64Array(nParticipants);
  const pY = new Float64Array(nParticipants);
  for (let i = 0; i < nParticipants; i++) {
    const cluster = i < Math.floor(nParticipants * 0.56) ? 0 : 1;
    pX[i] = (cluster === 0 ? 1.4 : -1.4) + (rand() - 0.5) * 0.9;
    pY[i] = (rand() - 0.5) * 1.4;
  }

  const votes: VoteRow[] = [];
  const avgPerPerson = targetVotes / nParticipants;
  const hash = createHash("sha256");

  // Sample unique (pid, sid) pairs deterministically until exact targetVotes is reached
  const chosen = new Uint8Array(nStatements);
  const countsPerPerson = new Uint32Array(nParticipants);
  let assigned = 0;
  for (let i = 0; i < nParticipants; i++) {
    // Power-law-like engagement with floor >= 8 so most participants cluster
    const desired = Math.max(
      4,
      Math.min(nStatements, Math.round(avgPerPerson * (0.45 + 1.1 * rand()))),
    );
    countsPerPerson[i] = desired;
    assigned += desired;
  }
  // Adjust counts deterministically to hit targetVotes exactly
  let cursor = 0;
  while (assigned < targetVotes) {
    if (countsPerPerson[cursor]! < nStatements) {
      countsPerPerson[cursor]!++;
      assigned++;
    }
    cursor = (cursor + 1) % nParticipants;
  }
  while (assigned > targetVotes) {
    if (countsPerPerson[cursor]! > 1) {
      countsPerPerson[cursor]!--;
      assigned--;
    }
    cursor = (cursor + 1) % nParticipants;
  }

  for (let i = 0; i < nParticipants; i++) {
    chosen.fill(0);
    const k = countsPerPerson[i]!;
    const pid = `p${i + 1}`;
    const px = pX[i]!;
    const py = pY[i]!;
    // Pick k distinct statements using stride + jitter
    let start = Math.floor(rand() * nStatements);
    for (let c = 0; c < k; c++) {
      let j = (start + Math.floor((c * nStatements) / k)) % nStatements;
      while (chosen[j]) j = (j + 1) % nStatements;
      chosen[j] = 1;
      const logit = stBias[j]! + px * stAxis1[j]! + py * stAxis2[j]! + (rand() - 0.5) * 0.9;
      let val: VoteValue;
      if (Math.abs(logit) < 0.25 && rand() < 0.45) val = 0;
      else val = logit >= 0 ? 1 : -1;
      votes.push({ pid, sid: statementIds[j]!, value: val });
      hash.update(`${i}:${j}:${val}\n`);
    }
  }

  return {
    name,
    source: "synthetic-scale-matched",
    sha256: hash.digest("hex"),
    statementIds,
    votes,
    notes: `Deterministic scale-matched Polis fixture (${votes.length} votes, ${nStatements} statements, ${nParticipants} participants; seed=0x${seed.toString(16)})`,
  };
}

export function loadDefaultDatasets(openDataDirs: string[]): BenchDataset[] {
  if (openDataDirs.length > 0) {
    // Explicit --opendata-dir arguments MUST resolve to valid exports; never silently fall back to synthetic data.
    return openDataDirs.map((dir) => loadOpenDataDataset(dir));
  }

  // Default non-public offline suite (only when no --opendata-dir is passed):
  // 2 committed repo demo datasets + 3 exact-scale synthetic Polis fixtures.
  return [
    loadDemoDataset(join(REPO_ROOT, "data/demo/3ovoxq5c6o")),
    loadDemoDataset(join(REPO_ROOT, "data/demo/qx7fc5m3ql")),
    buildSyntheticPolisDataset("synth-brexit-5303", 5303, 40, 220, 0xb1e41701),
    buildSyntheticPolisDataset("synth-uberx-49348", 49348, 120, 1200, 0x0be4a102),
    buildSyntheticPolisDataset("synth-bowling-green-225040", 225040, 240, 2600, 0x60116603),
  ];
}
