#!/usr/bin/env node
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { STRINGS, LOCALES, SUPPORTED_LOCALES, isRtl } from "../public/js/i18n.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

export const EXPECTED_LOCALES = [
  "en", "zh-TW", "zh-CN", "ja", "ko", "vi", "th", "id", "ms", "tl",
  "hi", "bn", "ta", "ur", "ar", "fa", "he", "es", "pt-BR", "fr",
  "de", "it", "nl", "pl", "uk", "ru", "sr", "tr", "sv", "sw", "am",
];

export const EXPECTED_RTL = new Set(["ar", "fa", "he", "ur"]);

// Valid single-word cognates that are legitimately spelled identically in a target language and English.
const COGNATE_ALLOWLIST = {
  de: new Set(["x.filterLabel", "h.demo"]),
  fr: new Set(["app.sourceLink", "r.participants", "a.statsParticipants", "r.votes", "a.statsVotes", "x.total", "h.check3"]),
  sv: new Set(["a.statsShards", "x.filterLabel", "h.demo"]),
  id: new Set(["r.aiModelTag", "x.filterLabel", "h.demo"]),
  ms: new Set(["r.aiModelTag", "x.filterLabel", "h.demo"]),
  nl: new Set([
    "r.aiModelTag",
    "r.exportComments",
    "r.exportTttc",
    "r.exportStatements",
    "r.exportVotes",
    "a.exportStatements",
    "x.filterLabel",
    "x.filterOpen",
    "x.statusOpen",
    "h.demo",
    "h.check3",
  ]),
  pl: new Set(["r.aiModelTag", "x.filterLabel", "h.demo"]),
  "pt-BR": new Set(["x.filterLabel"]),
  tr: new Set(["r.aiModelTag"]),
  it: new Set(["h.demo", "h.check3"]),
  tl: new Set(["h.demo", "h.check3"]),
};

const PROPER_NOUN_KEYS = new Set(["r.exportTttcLink"]);

const NON_LATIN_LOCALES = new Set([
  "zh-CN", "ja", "ko", "th", "hi", "bn", "ta", "ur", "ar", "fa", "he", "uk", "ru", "sr", "am",
]);

function extractPlaceholders(str) {
  const matches = str.match(/\{[a-zA-Z0-9_]+\}/g) || [];
  return [...new Set(matches)].sort();
}

function stripProperNouns(str) {
  return str
    .replace(/Pocket Polis/g, "")
    .replace(/vTaiwan Sensemaker/g, "")
    .replace(/Gemma 4 26B/g, "")
    .replace(/DiverseBJR/g, "")
    .replace(/arXiv(?::[0-9.]+)?/g, "")
    .replace(/pol\.is/gi, "")
    .replace(/red-dwarf/gi, "")
    .replace(/sessionStorage/g, "")
    .replace(/comments\.csv|statements\.csv|votes\.csv|CSV/g, "")
    .replace(/\{[a-zA-Z0-9_]+\}/g, "")
    .replace(/\bAI\b/g, "");
}

export function validateI18n() {
  const errors = [];
  const warnings = [];

  // 1. Check index.json exists and matches EXPECTED_LOCALES and LOCALES export
  const indexPath = resolve(ROOT, "public/locales/index.json");
  if (!existsSync(indexPath)) {
    errors.push("Missing public/locales/index.json");
    return { ok: false, errors, warnings };
  }

  let indexData;
  try {
    indexData = JSON.parse(readFileSync(indexPath, "utf8"));
  } catch (err) {
    errors.push(`Invalid JSON in public/locales/index.json: ${err.message}`);
    return { ok: false, errors, warnings };
  }

  if (!Array.isArray(indexData)) {
    errors.push("public/locales/index.json must be an array");
    return { ok: false, errors, warnings };
  }

  const indexCodes = indexData.map((item) => item?.code);
  for (const code of EXPECTED_LOCALES) {
    if (!indexCodes.includes(code)) {
      errors.push(`index.json missing canonical locale: ${code}`);
    }
    if (!SUPPORTED_LOCALES.includes(code)) {
      errors.push(`i18n.js SUPPORTED_LOCALES missing canonical locale: ${code}`);
    }
  }
  if (indexData.length !== EXPECTED_LOCALES.length) {
    errors.push(`index.json expected ${EXPECTED_LOCALES.length} entries, found ${indexData.length}`);
  }
  if (LOCALES.length !== EXPECTED_LOCALES.length) {
    errors.push(`i18n.js LOCALES expected ${EXPECTED_LOCALES.length} entries, found ${LOCALES.length}`);
  }

  for (const entry of indexData) {
    if (!entry || typeof entry.code !== "string" || typeof entry.name !== "string" || typeof entry.nativeName !== "string") {
      errors.push(`Invalid metadata entry in index.json: ${JSON.stringify(entry)}`);
      continue;
    }
    if (!entry.name.trim() || !entry.nativeName.trim()) {
      errors.push(`Empty name/nativeName in index.json for ${entry.code}`);
    }
    const expectedDir = EXPECTED_RTL.has(entry.code) ? "rtl" : "ltr";
    if (entry.dir !== expectedDir) {
      errors.push(`index.json dir for ${entry.code} must be "${expectedDir}", got "${entry.dir}"`);
    }
    if (isRtl(entry.code) !== EXPECTED_RTL.has(entry.code)) {
      errors.push(`isRtl("${entry.code}") returned ${isRtl(entry.code)}, expected ${EXPECTED_RTL.has(entry.code)}`);
    }
  }

  // 2. Check inline STRINGS [zh-TW, en] tuple parity
  const masterKeys = Object.keys(STRINGS);
  if (masterKeys.length === 0) {
    errors.push("STRINGS in public/js/i18n.js is empty");
    return { ok: false, errors, warnings };
  }

  for (const key of masterKeys) {
    const tuple = STRINGS[key];
    if (!Array.isArray(tuple) || tuple.length !== 2) {
      errors.push(`STRINGS["${key}"] must be a [zh-TW, en] tuple`);
      continue;
    }
    const [zh, en] = tuple;
    if (typeof zh !== "string" || typeof en !== "string") {
      errors.push(`STRINGS["${key}"] tuple values must be strings`);
      continue;
    }
    if (!zh.trim()) errors.push(`STRINGS["${key}"][0] (zh-TW) is empty`);
    if (key !== "nav.zhName" && !en.trim()) errors.push(`STRINGS["${key}"][1] (en) is empty`);

    const zhVars = extractPlaceholders(zh);
    const enVars = extractPlaceholders(en);
    if (JSON.stringify(zhVars) !== JSON.stringify(enVars)) {
      errors.push(`Placeholder mismatch in STRINGS["${key}"]: zh-TW=${JSON.stringify(zhVars)} vs en=${JSON.stringify(enVars)}`);
    }
  }

  // 3. Check mobile button length limits for inline zh-TW & en
  const BUTTON_LIMITS = {
    "p.agree": 32,
    "p.disagree": 32,
    "p.pass": 42,
    "p.submitButton": 32,
  };
  for (const [btnKey, maxLen] of Object.entries(BUTTON_LIMITS)) {
    const [zh, en] = STRINGS[btnKey] || ["", ""];
    if (zh.length > maxLen) errors.push(`zh-TW ${btnKey} exceeds ${maxLen} chars (${zh.length}): "${zh}"`);
    if (en.length > maxLen) errors.push(`en ${btnKey} exceeds ${maxLen} chars (${en.length}): "${en}"`);
  }

  // 4. Validate all 28 external locale JSON files
  const externalLocales = EXPECTED_LOCALES.filter((c) => c !== "zh-TW" && c !== "en");
  for (const code of externalLocales) {
    const filePath = resolve(ROOT, `public/locales/${code}.json`);
    if (!existsSync(filePath)) {
      errors.push(`Missing locale file: public/locales/${code}.json`);
      continue;
    }

    let data;
    try {
      data = JSON.parse(readFileSync(filePath, "utf8"));
    } catch (err) {
      errors.push(`Invalid JSON in public/locales/${code}.json: ${err.message}`);
      continue;
    }

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      errors.push(`public/locales/${code}.json must be a JSON object`);
      continue;
    }

    const keys = Object.keys(data);
    for (const key of masterKeys) {
      if (!(key in data)) {
        errors.push(`[${code}] Missing key: ${key}`);
      }
    }
    for (const key of keys) {
      if (!(key in STRINGS)) {
        errors.push(`[${code}] Extra unknown key: ${key}`);
      }
    }

    for (const key of masterKeys) {
      if (!(key in data)) continue;
      const val = data[key];
      const [, en] = STRINGS[key];

      if (typeof val !== "string") {
        errors.push(`[${code}] ${key} must be a string`);
        continue;
      }

      if (key === "nav.zhName") {
        if (code === "zh-CN" && !val.trim()) {
          errors.push(`[${code}] nav.zhName should not be empty in zh-CN`);
        }
        continue;
      }

      if (!val.trim()) {
        errors.push(`[${code}] Empty value for key: ${key}`);
        continue;
      }

      // Placeholder parity
      const enVars = extractPlaceholders(en);
      const valVars = extractPlaceholders(val);
      if (JSON.stringify(enVars) !== JSON.stringify(valVars)) {
        errors.push(`[${code}] Placeholder mismatch for ${key}: expected ${JSON.stringify(enVars)}, got ${JSON.stringify(valVars)}`);
      }

      // English leak detection
      const allowedCognate = COGNATE_ALLOWLIST[code]?.has(key) || PROPER_NOUN_KEYS.has(key);
      if (!allowedCognate && val.trim() === en.trim()) {
        errors.push(`[${code}] Untranslated English leak on ${key}: "${val}"`);
      }

      // In non-Latin scripts, flag strings that remain purely ASCII Latin words after stripping proper nouns/placeholders
      if (NON_LATIN_LOCALES.has(code)) {
        const stripped = stripProperNouns(val).trim();
        if (stripped.length > 0 && /[a-zA-Z]{3,}/.test(stripped) && !/[^\x00-\x7F]/.test(stripped)) {
          errors.push(`[${code}] Suspected untranslated ASCII/English text in non-Latin locale on ${key}: "${val}"`);
        }
      }

      // Mobile button length check
      if (key in BUTTON_LIMITS && val.length > BUTTON_LIMITS[key]) {
        errors.push(`[${code}] ${key} exceeds ${BUTTON_LIMITS[key]} chars (${val.length}): "${val}"`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    localeCount: EXPECTED_LOCALES.length,
    keyCount: masterKeys.length,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = validateI18n();
  if (result.warnings.length > 0) {
    for (const w of result.warnings) console.warn("WARN:", w);
  }
  if (!result.ok) {
    for (const e of result.errors) console.error("ERROR:", e);
    console.error(`\ni18n validation FAILED with ${result.errors.length} error(s).`);
    process.exit(1);
  }
  console.log(`i18n validation PASSED: ${result.localeCount} locales, ${result.keyCount} keys each, 0 errors.`);
}
