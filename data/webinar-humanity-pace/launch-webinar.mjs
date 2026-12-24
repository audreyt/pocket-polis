#!/usr/bin/env node
/**
 * Launch & validation script for the "Let Humanity Set the Pace of AI" webinar deliberation.
 *
 * Usage:
 *   node data/webinar-humanity-pace/launch-webinar.mjs
 *     Dry-run by default: validates seed-pack.json (the 14 canonical webinar
 *     statements, all 31 canonical locales, and character limits <= 100/120 title,
 *     <= 180 EN seed, <= 280 all locales).
 *
 *   node data/webinar-humanity-pace/launch-webinar.mjs --execute --base http://127.0.0.1:8787
 *     Creates the conversation on the target Pocket Polis deployment, ensures all 31
 *     translations are persisted, verifies ?lang=ar and ?lang=zh-TW responses, and
 *     prints the one-time admin URL ONLY to stderr.
 *
 *   Flags:
 *     --execute             Actually call POST /api/conversations on --base <url>
 *     --base <url>          Target Pocket Polis origin (required with --execute)
 *     --allow-prod          Required if --base targets polis.tw (safety guard)
 *     --pack balanced18     Use the 18-statement balanced backup pack (or pass a path)
 *     --lightning           When using balanced18, select only the 12 lightning seeds
 *     --help, -h            Show this help
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const CANONICAL_LOCALES = [
  "en",
  "zh-TW",
  "zh-CN",
  "ja",
  "ko",
  "vi",
  "th",
  "id",
  "ms",
  "tl",
  "hi",
  "bn",
  "ta",
  "ur",
  "ar",
  "fa",
  "he",
  "es",
  "pt-BR",
  "fr",
  "de",
  "it",
  "nl",
  "pl",
  "uk",
  "ru",
  "sr",
  "tr",
  "sv",
  "sw",
  "am",
];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PACK_PATH = path.join(__dirname, "seed-pack.json");
const BALANCED18_PACK_PATH = path.join(__dirname, "seed-pack-18-balanced.json");

function parseArgs(argv) {
  const opts = {
    execute: false,
    base: null,
    allowProd: false,
    lightning: false,
    packName: "default",
    packPath: DEFAULT_PACK_PATH,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--execute") opts.execute = true;
    else if (arg === "--allow-prod") opts.allowProd = true;
    else if (arg === "--lightning") opts.lightning = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--base") {
      opts.base = argv[++i] ?? null;
    } else if (arg.startsWith("--base=")) {
      opts.base = arg.slice("--base=".length);
    } else if (arg === "--pack") {
      const val = argv[++i] ?? "";
      opts.packName = val;
      opts.packPath = val === "balanced18" ? BALANCED18_PACK_PATH : path.resolve(val);
    } else if (arg.startsWith("--pack=")) {
      const val = arg.slice("--pack=".length);
      opts.packName = val;
      opts.packPath = val === "balanced18" ? BALANCED18_PACK_PATH : path.resolve(val);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

export function validateSeedPack(pack, { requireAll30Locales = true } = {}) {
  const errors = [];
  if (!pack || typeof pack !== "object" || Array.isArray(pack)) {
    return { ok: false, errors: ["seed pack must be a JSON object"], stats: null };
  }

  if (!Array.isArray(pack.locales) || pack.locales.length !== CANONICAL_LOCALES.length) {
    errors.push(`locales must contain exactly ${CANONICAL_LOCALES.length} entries`);
  } else {
    for (const loc of CANONICAL_LOCALES) {
      if (!pack.locales.includes(loc)) {
        errors.push(`locales missing canonical locale "${loc}"`);
      }
    }
  }

  if (!pack.settings || pack.settings.autoApprove !== false || pack.settings.allowSubmissions !== true || pack.settings.openData !== true) {
    errors.push("settings must be { autoApprove: false, allowSubmissions: true, openData: true }");
  }
  if (
    pack.settings?.aiModeration !== undefined &&
    !["off", "assist", "auto"].includes(pack.settings.aiModeration)
  ) {
    errors.push(`settings.aiModeration must be off, assist, or auto (got ${pack.settings.aiModeration})`);
  }

  if (typeof pack.title !== "string" || !pack.title.trim()) {
    errors.push("canonical title must be a non-empty string");
  } else if (pack.title.trim().length > 100) {
    errors.push(`canonical EN title exceeds 100 chars (${pack.title.trim().length})`);
  }

  if (typeof pack.description !== "string" || !pack.description.trim()) {
    errors.push("canonical description must be a non-empty string");
  } else if (pack.description.trim().length > 2000) {
    errors.push(`canonical EN description exceeds 2000 chars (${pack.description.trim().length})`);
  }

  const requiredLocales = requireAll30Locales ? CANONICAL_LOCALES : ["en"];

  if (!pack.titleTranslations || typeof pack.titleTranslations !== "object") {
    errors.push("titleTranslations object is required");
  } else {
    for (const loc of requiredLocales) {
      const val = pack.titleTranslations[loc];
      if (typeof val !== "string" || !val.trim()) {
        errors.push(`titleTranslations.${loc} is missing or empty`);
      } else if (val.trim().length > 120) {
        errors.push(`titleTranslations.${loc} exceeds 120 chars (${val.trim().length})`);
      }
    }
  }

  if (!pack.descriptionTranslations || typeof pack.descriptionTranslations !== "object") {
    errors.push("descriptionTranslations object is required");
  } else {
    for (const loc of requiredLocales) {
      const val = pack.descriptionTranslations[loc];
      if (typeof val !== "string" || !val.trim()) {
        errors.push(`descriptionTranslations.${loc} is missing or empty`);
      } else if (val.trim().length > 2000) {
        errors.push(`descriptionTranslations.${loc} exceeds 2000 chars (${val.trim().length})`);
      }
    }
  }

  if (!Array.isArray(pack.statements) || pack.statements.length === 0) {
    errors.push("statements must be a non-empty array");
  } else if (requireAll30Locales && ![10, 14, 18].includes(pack.statements.length)) {
    errors.push(`statements must contain 14 (primary), 10 (archive), or 18 (balanced) entries, found ${pack.statements.length}`);
  }

  let maxEnStmtLen = 0;
  let maxAnyStmtLen = 0;
  let lightningCount = 0;
  const translatedLocaleSet = new Set(["en"]);

  if (Array.isArray(pack.statements)) {
    for (const stmt of pack.statements) {
      const id = stmt?.id ?? "(unknown)";
      if (typeof stmt?.text !== "string" || !stmt.text.trim()) {
        errors.push(`${id}.text is missing or empty`);
      } else {
        const len = stmt.text.trim().length;
        if (len > maxEnStmtLen) maxEnStmtLen = len;
        if (len > 180) {
          errors.push(`${id}.text exceeds 180 EN chars (${len})`);
        }
      }

      if (stmt?.lightning === true) lightningCount++;

      if (!stmt?.translations || typeof stmt.translations !== "object") {
        errors.push(`${id}.translations is missing`);
        continue;
      }

      if (stmt.translations.en !== stmt.text) {
        errors.push(`${id}.translations.en does not match ${id}.text`);
      }

      for (const loc of requiredLocales) {
        const val = stmt.translations[loc];
        if (typeof val !== "string" || !val.trim()) {
          errors.push(`${id}.translations.${loc} is missing or empty`);
        } else {
          translatedLocaleSet.add(loc);
          const len = val.trim().length;
          if (len > maxAnyStmtLen) maxAnyStmtLen = len;
          if (len > 280) {
            errors.push(`${id}.translations.${loc} exceeds 280 chars (${len})`);
          }
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    stats: {
      localeCount: translatedLocaleSet.size,
      statementCount: Array.isArray(pack.statements) ? pack.statements.length : 0,
      lightningCount,
      maxEnStmtLen,
      maxAnyStmtLen,
      titleEnLen: typeof pack.title === "string" ? pack.title.trim().length : 0,
      descEnLen: typeof pack.description === "string" ? pack.description.trim().length : 0,
    },
  };
}

export function buildCreatePayload(pack, { lightning = false } = {}) {
  const hasLightning = pack.statements.some((s) => s.lightning === true);
  const selected = lightning && hasLightning ? pack.statements.filter((s) => s.lightning === true) : pack.statements;
  const seedStatements = selected.map((s) => s.text.trim());
  const seedTranslations = {};
  for (const loc of CANONICAL_LOCALES) {
    if (selected.every((s) => typeof s.translations?.[loc] === "string" && s.translations[loc].trim())) {
      seedTranslations[loc] = selected.map((s) => s.translations[loc].trim());
    }
  }
  return {
    title: pack.title.trim(),
    description: pack.description.trim(),
    originalLang: pack.defaultLang || "en",
    seedStatements,
    autoApprove: pack.settings.autoApprove,
    allowSubmissions: pack.settings.allowSubmissions,
    openData: pack.settings.openData,
    aiModeration: pack.settings.aiModeration || "off",
    titleTranslations: { ...pack.titleTranslations },
    descriptionTranslations: { ...pack.descriptionTranslations },
    seedTranslations,
  };
}

async function fetchJson(url, options) {
  const res = await fetch(url, { ...options, redirect: "error" });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${options?.method || "GET"} ${url}: ${JSON.stringify(data)}`);
  }
  return data;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        "Usage: node data/webinar-humanity-pace/launch-webinar.mjs [--execute --base <url>] [--allow-prod] [--pack balanced18] [--lightning]",
        "",
        "Dry-run by default: validates seed-pack.json (the 14 canonical webinar seeds, 31 locales, char limits) and prints payload summary.",
      ].join("\n"),
    );
    return;
  }

  const raw = fs.readFileSync(opts.packPath, "utf8");
  const pack = JSON.parse(raw);
  const isBackup18 = opts.packName === "balanced18" || opts.packPath.endsWith("seed-pack-18-balanced.json");
  const validation = validateSeedPack(pack, { requireAll30Locales: !isBackup18 });

  if (!validation.ok) {
    console.error("Validation FAILED:");
    for (const err of validation.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const payload = buildCreatePayload(pack, { lightning: opts.lightning });
  console.log("Validation PASSED (dry-run summary):");
  console.log(`  Pack:         ${path.relative(process.cwd(), opts.packPath)}`);
  console.log(`  Mode:         ${opts.lightning && isBackup18 ? "balanced18 lightning (12 seeds)" : `${payload.seedStatements.length} seeds`}`);
  console.log(`  Locales:      ${Object.keys(payload.seedTranslations).length}/${CANONICAL_LOCALES.length} canonical locales`);
  console.log(`  Title (EN):   "${payload.title}" (${validation.stats.titleEnLen} chars <= 100)`);
  console.log(`  Desc (EN):    ${validation.stats.descEnLen} chars (<= 2000)`);
  console.log(`  Seeds:        ${payload.seedStatements.length} statements (max EN ${validation.stats.maxEnStmtLen} <= 180; max any locale ${validation.stats.maxAnyStmtLen} <= 280)`);
  console.log(`  Settings:     autoApprove=${payload.autoApprove}, aiModeration=${payload.aiModeration}, allowSubmissions=${payload.allowSubmissions}, openData=${payload.openData}`);

  if (!opts.execute) {
    console.log("\nDry-run complete. Pass --execute --base <url> to create the conversation.");
    return;
  }

  if (!opts.base) {
    throw new Error("--base <url> is required when --execute is set");
  }

  const baseUrl = new URL(opts.base);
  if (baseUrl.hostname.toLowerCase().replace(/\.+$/, "").includes("polis.tw") && !opts.allowProd) {
    throw new Error("Refusing to execute against polis.tw without explicit --allow-prod flag");
  }
  const base = baseUrl.origin;

  console.log(`\nCreating conversation on ${base}...`);
  const created = await fetchJson(`${base}/api/conversations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const cid = created.conversationId;
  const adminToken = created.adminToken;
  if (!cid || !adminToken) {
    throw new Error("Unexpected response from POST /api/conversations");
  }

  // Ensure all available translations are persisted via /admin/translations if needed
  const expectedLocs = Object.keys(payload.seedTranslations).length;
  const initialCheck = await fetchJson(`${base}/api/conversations/${cid}/statements-public?lang=zh-TW`);
  const availableCount = Array.isArray(initialCheck.availableLanguages) ? initialCheck.availableLanguages.length : 0;
  if (availableCount < expectedLocs) {
    await fetchJson(`${base}/api/conversations/${cid}/admin/translations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        titleTranslations: payload.titleTranslations,
        descriptionTranslations: payload.descriptionTranslations,
        seedTranslations: payload.seedTranslations,
      }),
    });
  }

  // Verify ?lang=ar and ?lang=zh-TW when present
  if (payload.seedTranslations.ar && payload.seedTranslations["zh-TW"]) {
    const verifyAr = await fetchJson(`${base}/api/conversations/${cid}/statements-public?lang=ar`);
    const verifyZh = await fetchJson(`${base}/api/conversations/${cid}/statements-public?lang=zh-TW`);

    if (verifyAr.lang !== "ar" || verifyAr.statements.length !== payload.seedStatements.length || !verifyAr.statements[0]?.translated) {
      throw new Error(`Arabic verification failed: lang=${verifyAr.lang}, count=${verifyAr.statements?.length}`);
    }
    if (verifyZh.lang !== "zh-TW" || verifyZh.statements.length !== payload.seedStatements.length || !verifyZh.statements[0]?.translated) {
      throw new Error(`zh-TW verification failed: lang=${verifyZh.lang}, count=${verifyZh.statements?.length}`);
    }
    console.log(`  Verified locales:  ar (${verifyAr.statements.length} stmts), zh-TW (${verifyZh.statements.length} stmts), total available=${verifyZh.availableLanguages?.length ?? "?"}`);
  }

  console.log("Conversation created & verified:");
  console.log(`  ID:                ${cid}`);
  console.log(`  Participate URL:   ${base}${created.urls.participate}`);
  console.log(`  Report URL:        ${base}${created.urls.report}`);
  console.log(`  Present mode URL:  ${base}${created.urls.report}?present=1`);
  console.log(`  Open-data votes:   ${base}/api/conversations/${cid}/export/votes.csv`);
  console.log(`  Open-data comments:${base}/api/conversations/${cid}/export/comments.csv`);

  // SECURITY: Never write adminToken to stdout or docs/; stderr only for operator capture.
  process.stderr.write(`\n[ONE-TIME ADMIN URL — DO NOT COMMIT OR SHARE PUBLICLY]\n${base}${created.urls.admin}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error("Error:", err.message || err);
    process.exit(1);
  });
}
