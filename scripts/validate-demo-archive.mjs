#!/usr/bin/env node
// Validate archived public demo snapshots under data/demo/.
// Ensures downloaded CSV/JSON snapshots are non-empty, carry expected headers,
// and contain zero unapproved (pending/rejected) statements or comments.
//
//   node scripts/validate-demo-archive.mjs [data/demo]
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const STATEMENTS_HEADER = "statement_id,text,status,is_seed,agrees,disagrees,passes,created_at";
export const COMMENTS_HEADER = "timestamp,datetime,comment-id,author-id,agrees,disagrees,moderated,comment-body";
export const VOTES_HEADER = "participant,statement_id,vote,updated_at";

const MAX_FILE_BYTES = 20 * 1024 * 1024; // 20 MiB per snapshot file

/** RFC-4180 CSV parser supporting quoted fields, embedded commas/newlines, and "" escapes. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (field.length !== 0) {
        throw new Error("Unexpected quote inside unquoted CSV field");
      }
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (inQuotes) throw new Error("Unterminated quoted CSV field");
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function validateStatementsCsv(text, label = "statements.csv") {
  const errors = [];
  if (!text || !text.trim()) return [`${label}: file is empty`];
  if (text.charCodeAt(0) === 0xfeff) errors.push(`${label}: unexpected UTF-8 BOM`);

  let rows;
  try {
    rows = parseCsv(text);
  } catch (err) {
    return [`${label}: CSV parse error: ${err.message}`];
  }
  if (rows.length < 2) return [`${label}: must contain header plus at least one approved statement`];

  const header = rows[0].join(",");
  if (header !== STATEMENTS_HEADER) {
    errors.push(`${label}: unexpected header "${header}"`);
    return errors;
  }

  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i];
    if (cols.length !== 8) {
      errors.push(`${label}: line ${i + 1} expected 8 columns, got ${cols.length}`);
      continue;
    }
    const [sid, , status] = cols;
    if (!/^[1-9]\d*$/.test(sid)) {
      errors.push(`${label}: line ${i + 1} invalid statement_id "${sid}"`);
    }
    if (status !== "approved") {
      errors.push(`${label}: line ${i + 1} (statement ${sid}) has non-approved status "${status}"`);
    }
  }
  return errors;
}

export function validateCommentsCsv(text, label = "comments.csv") {
  const errors = [];
  if (!text || !text.trim()) return [`${label}: file is empty`];
  if (text.charCodeAt(0) === 0xfeff) errors.push(`${label}: unexpected UTF-8 BOM`);

  let rows;
  try {
    rows = parseCsv(text);
  } catch (err) {
    return [`${label}: CSV parse error: ${err.message}`];
  }
  if (rows.length < 2) return [`${label}: must contain header plus at least one approved comment`];

  const header = rows[0].join(",");
  if (header !== COMMENTS_HEADER) {
    errors.push(`${label}: unexpected header "${header}"`);
    return errors;
  }

  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i];
    if (cols.length !== 8) {
      errors.push(`${label}: line ${i + 1} expected 8 columns, got ${cols.length}`);
      continue;
    }
    const commentId = cols[2];
    const moderated = cols[6];
    if (moderated !== "1") {
      errors.push(`${label}: line ${i + 1} (comment ${commentId}) has non-approved moderated="${moderated}"`);
    }
  }
  return errors;
}

export function validateVotesCsv(text, label = "votes.csv") {
  const errors = [];
  if (!text || !text.trim()) return [`${label}: file is empty`];
  if (text.charCodeAt(0) === 0xfeff) errors.push(`${label}: unexpected UTF-8 BOM`);

  let rows;
  try {
    rows = parseCsv(text);
  } catch (err) {
    return [`${label}: CSV parse error: ${err.message}`];
  }
  if (rows.length < 2) return [`${label}: must contain header plus at least one vote`];

  const header = rows[0].join(",");
  if (header !== VOTES_HEADER) {
    errors.push(`${label}: unexpected header "${header}"`);
    return errors;
  }

  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i];
    if (cols.length !== 4) {
      errors.push(`${label}: line ${i + 1} expected 4 columns, got ${cols.length}`);
      continue;
    }
    const [participant, sid, vote] = cols;
    if (!participant) errors.push(`${label}: line ${i + 1} missing participant`);
    if (!/^[1-9]\d*$/.test(sid)) errors.push(`${label}: line ${i + 1} invalid statement_id "${sid}"`);
    if (vote !== "-1" && vote !== "0" && vote !== "1") {
      errors.push(`${label}: line ${i + 1} invalid vote "${vote}"`);
    }
  }
  return errors;
}

export function validateResultsJson(text, label = "results.json") {
  if (!text || !text.trim()) return [`${label}: file is empty`];
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return [`${label}: invalid JSON: ${err.message}`];
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return [`${label}: root value must be a JSON object`];
  }
  const errors = [];
  for (const key of ["nParticipantsTotal", "nVotes", "nStatements"]) {
    if (typeof parsed[key] !== "number" || !Number.isFinite(parsed[key]) || parsed[key] < 0) {
      errors.push(`${label}: invalid numeric field "${key}"`);
    }
  }
  if (!Array.isArray(parsed.groups)) errors.push(`${label}: "groups" must be an array`);
  if (!Array.isArray(parsed.statementStats)) errors.push(`${label}: "statementStats" must be an array`);
  return errors;
}

export function validateDemoDir(dirPath, convName = dirPath) {
  const errors = [];
  const checkFile = (filename, validator, required = true) => {
    const fullPath = join(dirPath, filename);
    if (!existsSync(fullPath)) {
      if (required) errors.push(`${convName}/${filename}: missing required file`);
      return;
    }
    const st = statSync(fullPath);
    if (st.size > MAX_FILE_BYTES) {
      errors.push(`${convName}/${filename}: exceeds ${MAX_FILE_BYTES} bytes (${st.size})`);
      return;
    }
    const content = readFileSync(fullPath, "utf8");
    errors.push(...validator(content, `${convName}/${filename}`));
  };

  checkFile("statements.csv", validateStatementsCsv, true);
  checkFile("votes.csv", validateVotesCsv, true);
  checkFile("results.json", validateResultsJson, true);
  checkFile("comments.csv", validateCommentsCsv, false);
  return errors;
}

export function validateDemoArchive(archiveRoot) {
  const errors = [];
  if (!existsSync(archiveRoot)) {
    return { ok: false, dirs: [], errors: [`Demo archive directory not found: ${archiveRoot}`] };
  }
  const entries = readdirSync(archiveRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  if (entries.length === 0) {
    return { ok: false, dirs: [], errors: [`No conversation directories found under ${archiveRoot}`] };
  }
  for (const name of entries) {
    if (!/^[a-z0-9]{10}$/.test(name)) {
      errors.push(`Unexpected demo directory name "${name}" (expected 10-char lowercase alphanumeric ID)`);
      continue;
    }
    errors.push(...validateDemoDir(join(archiveRoot, name), name));
  }
  return { ok: errors.length === 0, dirs: entries, errors };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const target = resolve(process.argv[2] ?? join(fileURLToPath(new URL("..", import.meta.url)), "data", "demo"));
  const result = validateDemoArchive(target);
  if (!result.ok) {
    console.error("Demo archive validation failed:");
    for (const err of result.errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  console.log(`Demo archive validation passed (${result.dirs.length} directories: ${result.dirs.join(", ")})`);
}
