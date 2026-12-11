#!/usr/bin/env node
// 大規模壓力測試（預設 5000 人）：公開頁驚群、投票風暴、投稿與濫用探針、
// /results + /synthesis 突發、負載下的管理操作與 CSV 匯出。
//
//   node scripts/stress-test-10k.mjs <base-url> [users] [votes] [concurrency] [flags]
//
// ⚠️ 只能對自己控制的部署執行。未帶 --cid 時會建立一場標題含「壓力測試」的新討論，
// 結束時自動關閉（--keep-open 可保留）。金鑰印在終端。
// 任一「重大」檢查失敗時 exit 1。

import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const REQUEST_TIMEOUT_MS = 120_000;
const RESULTS_MAX_BYTES = 102_400;
const BACKGROUND_WORKERS = 20;
const SYNTHESIS_STATUSES = new Set(["ready", "pending", "insufficient", "unavailable"]);
const VOTES_CSV_HEADER = "participant,statement_id,vote,updated_at";
const COMMENTS_CSV_HEADER = "timestamp,datetime,comment-id,author-id,agrees,disagrees,moderated,comment-body";

const LOCALES = [
  { loc: "en", tag: "", title: "AI Governance & Civic Deliberation - Load Test", desc: "Conversation created by an automated load test; closed when the test ends." },
  { loc: "zh-TW", tag: "[繁體中文] ", title: "AI 治理與公民審議 — 壓力測試", desc: "自動化壓力測試建立的討論，測試結束即關閉。" },
  { loc: "ar", tag: "[العربية] ", title: "حوكمة الذكاء الاصطناعي والتداول المدني — اختبار تحميل", desc: "منطقة نقاش أنشأها اختبار تحميل آلي، تُغلق بعد انتهاء الاختبار." },
  { loc: "es", tag: "[Español] ", title: "Gobernanza de la IA y deliberación cívica — prueba de carga", desc: "Conversación creada por una prueba de carga automatizada; se cierra al terminar." },
  { loc: "hi", tag: "[हिन्दी] ", title: "एआई शासन और नागरिक विचार-विमर्श — लोड परीक्षण", desc: "स्वचालित लोड परीक्षण के लिए बनाई गई चर्चा, परीक्षण के बाद बंद कर दी जाती है।" },
  { loc: "ja", tag: "[日本語] ", title: "AIガバナンスと市民的審議 — 負荷テスト", desc: "自動負荷テスト用に作成された会話です。テスト終了後に閉じられます。" },
  { loc: "fr", tag: "[Français] ", title: "Gouvernance de l'IA et délibération civique — test de charge", desc: "Conversation créée par un test de charge automatisé ; fermée à la fin du test." },
  { loc: "sw", tag: "[Kiswahili] ", title: "Utawala wa AI na Mashauriano ya Raia — Jaribio la Mzigo", desc: "Mazungumzo yaliyoundwa na jaribio la mzigo otomatiki; hufungwa baada ya jaribio." },
  { loc: "ur", tag: "[اردو] ", title: "اے آئی گورننس اور شہری مشاورت — لوڈ ٹیسٹ", desc: "خودکار لوڈ ٹیسٹ کے لیے بنائی گئی گفتگو، ٹیسٹ کے بعد بند کر دی جاتی ہے۔" },
  { loc: "pt-BR", tag: "[Português] ", title: "Governança de IA e deliberação cívica — teste de carga", desc: "Conversa criada por um teste de carga automatizado; será fechada ao final." },
  { loc: "he", tag: "[עברית] ", title: "ממשל ובינה מלאכותית ודיון אזרחי — בדיקת עומס", desc: "שיחה שנוצרה על ידי בדיקת עומס אוטומטית; תיסגר בסיום הבדיקה." },
  { loc: "de", tag: "[Deutsch] ", title: "KI-Governance und zivilgesellschaftliche Deliberation — Lasttest", desc: "Von einem automatisierten Lasttest angelegte Konversation; wird nach dem Test geschlossen." },
];

const SEED_STATEMENTS = [
  "AI systems that affect public decisions should be audited by an independent body before deployment.",
  "Citizens should be able to appeal decisions made about them by automated systems.",
  "Training data for public-sector AI must be disclosed in full.",
  "Companies should be liable for harms caused by their AI products.",
  "Algorithmic feeds should let users control how content is ranked.",
  "Governments should require labels on AI-generated content.",
  "Open-source AI models should receive public funding.",
  "AI should be used to summarise public consultations for lawmakers.",
  "Facial recognition should be banned in public spaces.",
  "Workers displaced by automation deserve government-funded retraining.",
  "Deepfakes of political candidates should be illegal during elections.",
  "Public deliberation should shape how AI regulations are written.",
  "AI chatbots should always disclose that they are not human.",
  "Copyright holders should be compensated when their work trains AI models.",
  "AI used in courts should never determine a sentence on its own.",
  "Smaller nations deserve a voice in global AI governance.",
  "AI models should be tested for bias before release.",
  "Schools should teach how to recognise AI-generated misinformation.",
  "Data centres' energy and water use should be publicly reported.",
  "Online civic discussions should be moderated by AI to reduce abuse.",
];

const SUBMISSION_TEMPLATES = [
  "Local communities should help design the public AI tools they will use.",
  "Public AI procurement should prioritise energy-efficient models.",
  "A public register of government AI systems should be maintained.",
  "AI translators should be free for all recognised national languages.",
  "Deliberation platforms should publish their recommendation algorithms.",
  "People should be told when an AI has influenced a decision about them.",
  "AI literacy should be part of every school curriculum.",
  "Independent researchers need legal access to audit commercial AI systems.",
  "Public consultation comments should be answered by humans, not only by AI.",
  "AI-generated political advertising should carry a visible watermark.",
];

// ---------------------------------------------------------------- CLI 與安全護欄

const HELP = `用法：node scripts/stress-test-10k.mjs <base-url> [users] [votes] [concurrency] [選項]

選項：
  --url <base-url>        部署網址（等同第一個位置參數）
  --users <N>             虛擬參與者人數（預設 5000）
  --votes <V>             每人投票數，上限為已核准句數（預設 18）
  --concurrency <C>       投票／突發階段並發數（預設 300）
  --herd-concurrency <H>  第一階段開頁並發數（預設 min(max(C, 300), 1000)）
  --cid <id>              沿用既有討論，不建立新討論
  --token-stdin           從 stdin 讀取搭配 --cid 的管理金鑰（或使用環境變數 POLIS_ADMIN_TOKEN）
  --token <adminToken>    （不建議，會出現在 ps）搭配 --cid 的管理金鑰；建議改用 POLIS_ADMIN_TOKEN 或 --token-stdin
  --allow-prod            允許對網址含 polis.tw 的部署執行
  --keep-open             測試結束後不關閉自建的討論
  --json-out <path>       把摘要寫成 JSON（絕不寫入 adminToken）
  --help                  顯示本說明

重大檢查（任何 5xx、SQLITE_TOOBIG、result 超過 100KB、濫用探針與金絲雀、CSV 格式）失敗時 exit 1。`;

function parseArgs(argv) {
  const opts = {
    url: null, users: 5000, votes: 18, concurrency: 300, herdConcurrency: null,
    cid: null, token: null, tokenStdin: false, allowProd: false, keepOpen: false, jsonOut: null, help: false,
  };
  const numbers = { "--users": "users", "--votes": "votes", "--concurrency": "concurrency", "--herd-concurrency": "herdConcurrency" };
  const strings = { "--url": "url", "--cid": "cid", "--token": "token", "--json-out": "jsonOut" };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help") opts.help = true;
    else if (arg === "--allow-prod") opts.allowProd = true;
    else if (arg === "--keep-open") opts.keepOpen = true;
    else if (arg === "--token-stdin") opts.tokenStdin = true;
    else if (numbers[arg]) opts[numbers[arg]] = Number(argv[++i]);
    else if (strings[arg]) opts[strings[arg]] = argv[++i];
    else if (arg.startsWith("--")) throw new Error(`未知選項：${arg}`);
    else positional.push(arg);
  }
  const [url, users, votes, concurrency] = positional;
  if (url !== undefined) opts.url ??= url;
  if (users !== undefined) opts.users = Number(users);
  if (votes !== undefined) opts.votes = Number(votes);
  if (concurrency !== undefined) opts.concurrency = Number(concurrency);
  return opts;
}

function resolveAdminToken(opts) {
  if (opts.token) {
    console.error("警告：透過 --token 傳入管理金鑰會暴露於行程清單（ps）；建議改用 POLIS_ADMIN_TOKEN 環境變數或 --token-stdin。");
    return opts.token.trim() || null;
  }
  if (opts.tokenStdin) {
    const fromStdin = readFileSync(0, "utf8").trim().split(/\r?\n/)[0]?.trim() ?? "";
    if (!fromStdin) throw new Error("--token-stdin 未讀到任何金鑰");
    return fromStdin;
  }
  return process.env.POLIS_ADMIN_TOKEN?.trim() || process.env.ADMIN_TOKEN?.trim() || null;
}

function finalizeOpts(opts) {
  if (opts.help) {
    console.log(HELP);
    process.exit(0);
  }
  if (!opts.url) {
    console.error(HELP);
    process.exit(1);
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(opts.url);
  } catch {
    throw new Error(`無效的目標網址：${opts.url}`);
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error(`不支援的協定：${parsedUrl.protocol}`);
  }
  for (const [flag, key] of [["--users", "users"], ["--votes", "votes"], ["--concurrency", "concurrency"], ["--herd-concurrency", "herdConcurrency"]]) {
    if (opts[key] !== null && (!Number.isInteger(opts[key]) || opts[key] < 1)) throw new Error(`${flag} 必須是正整數`);
  }
  // 安全護欄：在任何 HTTP 請求之前檢查
  const host = parsedUrl.hostname.toLowerCase().replace(/\.+$/, "");
  if ((host === "polis.tw" || host.endsWith(".polis.tw") || opts.url.toLowerCase().includes("polis.tw")) && !opts.allowProd) {
    console.error("拒絕執行：網址含 polis.tw。正式站不得壓測；確定要執行請加 --allow-prod。");
    process.exit(1);
  }
  opts.token = resolveAdminToken(opts);
  opts.url = opts.url.replace(/\/+$/, "");
  if (opts.herdConcurrency === null) {
    const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(opts.url);
    opts.herdConcurrency = isLoopback ? Math.min(opts.concurrency, 120) : Math.min(Math.max(opts.concurrency, 300), 1000);
  }
  return opts;
}

// ---------------------------------------------------------------- 量測工具

const round = (value, digits = 0) => (Number.isNaN(value) ? null : Number(value.toFixed(digits)));
const fmt = (value) => (value === null || value === undefined ? "-" : String(value));
const countsOf = (statuses) => statuses.reduce((acc, s) => ((acc[s] = (acc[s] ?? 0) + 1), acc), {});
const fmtCounts = (counts) => Object.entries(counts).map(([k, v]) => `${k}×${v}`).join(" ");

class Bucket {
  constructor(name) {
    this.name = name;
    this.lat = [];
    this.statuses = {};
    this.netErrors = {};
    this.cacheControl = {};
    this.cfCacheStatus = {};
  }
  add(status, ms, headers, netError) {
    this.lat.push(ms);
    this.statuses[status] = (this.statuses[status] ?? 0) + 1;
    if (netError) this.netErrors[netError] = (this.netErrors[netError] ?? 0) + 1;
    if (headers) {
      const cc = headers.get("cache-control");
      if (cc) this.cacheControl[cc] = (this.cacheControl[cc] ?? 0) + 1;
      const cf = headers.get("cf-cache-status") ?? "(none)";
      this.cfCacheStatus[cf] = (this.cfCacheStatus[cf] ?? 0) + 1;
    }
  }
  get n() {
    return this.lat.length;
  }
  percentile(p) {
    if (this.lat.length === 0) return NaN;
    const sorted = [...this.lat].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
  }
  summary(seconds) {
    const sorted = this.lat.length > 0 ? [...this.lat].sort((a, b) => a - b) : [];
    const pct = (p) => (sorted.length === 0 ? NaN : sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]);
    const maxVal = sorted.length > 0 ? sorted[sorted.length - 1] : NaN;
    return {
      n: this.n,
      p50ms: round(pct(50)),
      p95ms: round(pct(95)),
      p99ms: round(pct(99)),
      maxMs: round(maxVal),
      rps: seconds > 0 ? round(this.n / seconds, 1) : 0,
      statuses: this.statuses,
      cacheControl: this.cacheControl,
      cfCacheStatus: this.cfCacheStatus,
    };
  }
  print(seconds) {
    const s = this.summary(seconds);
    console.log(
      `  ${this.name.padEnd(26)} n=${String(s.n).padStart(6)} p50=${fmt(s.p50ms)}ms p95=${fmt(s.p95ms)}ms ` +
        `p99=${fmt(s.p99ms)}ms max=${fmt(s.maxMs)}ms rps=${s.rps}`,
    );
    console.log(`    狀態：${JSON.stringify(s.statuses)}${Object.keys(this.netErrors).length ? ` · 網路錯誤：${JSON.stringify(this.netErrors)}` : ""} · Cache-Control：${JSON.stringify(s.cacheControl)} · CF-Cache-Status：${JSON.stringify(s.cfCacheStatus)}`);
  }
}

const B = {
  all: new Bucket("ALL"),
  herdPage: new Bucket("P1 GET /c/:id"),
  herdMeta: new Bucket("P1 GET conversation"),
  herdPublic: new Bucket("P1 statements-public"),
  admit: new Bucket("P2 POST /admit"),
  vote: new Bucket("P2 POST /votes"),
  submit: new Bucket("P2 POST /statements"),
  probe: new Bucket("P2 abuse probes"),
  results: new Bucket("P3 GET /results"),
  synthesis: new Bucket("P3 GET /synthesis"),
  resultsPid: new Bucket("P3 GET /results?pid"),
  background: new Bucket("P4 background traffic"),
  admin: new Bucket("P4 admin API"),
  csv: new Bucket("P4 export CSV"),
};

const assertions = [];
function check(name, pass, { critical = false, detail = "" } = {}) {
  assertions.push({ name, pass: Boolean(pass), critical, detail });
}

let BASE = "";
const admissionTokens = new Map();

async function call(method, path, bucket, { body, token, admissionToken } = {}) {
  const started = performance.now();
  let status = 0;
  let headers = null;
  let text = "";
  let netError = null;
  try {
    const response = await fetch(BASE + path, {
      method,
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(admissionToken ? { "X-Polis-Admission": admissionToken } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    status = response.status;
    headers = response.headers;
    text = await response.text();
  } catch (err) {
    status = 0; // 網路錯誤或逾時
    text = "";
    netError = err?.cause?.code || err?.name || err?.message || "network_error";
  }
  const ms = performance.now() - started;
  for (const b of bucket ? [bucket, B.all] : [B.all]) b.add(status, ms, headers, netError);
  let json = null;
  if (text.trimStart().startsWith("{")) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { status, headers, text, json, ms, ok: status >= 200 && status < 300 };
}

// 以並發 concurrency 逐領 index 0..count-1
async function pool(count, concurrency, worker) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, count) }, async () => {
      while (next < count) await worker(next++);
    }),
  );
}

const no5xx = (bucket) => Object.keys(bucket.statuses).every((s) => Number(s) < 500);

async function ensureAdmitted(cid, pid, bucket = B.admit) {
  const existing = admissionTokens.get(pid);
  if (existing) return existing;
  const res = await call("POST", `/api/conversations/${cid}/admit`, bucket, { body: { pid } });
  const tok = res.ok && typeof res.json?.admissionToken === "string" ? res.json.admissionToken : null;
  if (tok) admissionTokens.set(pid, tok);
  return tok;
}

// ---------------------------------------------------------------- 種子內容

function buildSeedPayload() {
  const titleTranslations = {};
  const descriptionTranslations = {};
  const seedTranslations = {};
  for (const { loc, tag, title, desc } of LOCALES) {
    titleTranslations[loc] = title;
    descriptionTranslations[loc] = desc;
    // 未逐句翻譯的語系以語言標籤 + 英文原文呈現，確保 12 個語系都有內容
    seedTranslations[loc] = SEED_STATEMENTS.map((s) => `${tag}${s}`);
  }
  return {
    title: `【壓力測試】AI Governance & Civic Deliberation ${new Date().toISOString()}`,
    description: "stress-test-10k.mjs 自動建立，測試結束即關閉。",
    seedStatements: SEED_STATEMENTS,
    autoApprove: false,
    allowSubmissions: true,
    openData: true,
    titleTranslations,
    descriptionTranslations,
    seedTranslations,
  };
}

// autoApprove: false 時種子句待審；先全部核准，投票階段才有公開句可用
async function approveSeeds(cid, token) {
  const seedSet = new Set(SEED_STATEMENTS);
  const admin = await call("GET", `/api/conversations/${cid}/admin`, B.admin, { token });
  if (admin.status !== 200) throw new Error(`GET /admin 失敗：${admin.status} ${admin.text.slice(0, 200)}`);
  const actions = (admin.json?.statements ?? [])
    .filter((s) => s.status === "pending" && seedSet.has(s.text))
    .map((s) => ({ sid: s.sid, action: "approve" }));
  if (actions.length === 0) return 0;
  const bulk = await call("POST", `/api/conversations/${cid}/admin/statements/bulk`, B.admin, { token, body: { actions } });
  if (bulk.status !== 200) throw new Error(`核准種子句失敗：${bulk.status} ${bulk.text.slice(0, 200)}`);
  return actions.length;
}

// ---------------------------------------------------------------- 階段 1：驚群

async function phaseHerd(cid, opts) {
  console.log(`\n【階段 1】${opts.users} 人同時開頁（並發 ${opts.herdConcurrency}，12 語系隨機）`);
  const payloads = new Array(opts.users);
  const started = performance.now();
  await pool(opts.users, opts.herdConcurrency, async (i) => {
    const loc = LOCALES[Math.floor(Math.random() * LOCALES.length)].loc;
    if ((await call("GET", `/c/${cid}`, B.herdPage)).status !== 200) return;
    if ((await call("GET", `/api/conversations/${cid}?lang=${loc}`, B.herdMeta)).status !== 200) return;
    const pub = await call("GET", `/api/conversations/${cid}/statements-public?lang=${loc}`, B.herdPublic);
    if (pub.status === 200) payloads[i] = pub.json;
  });
  const seconds = (performance.now() - started) / 1000;
  const total = B.herdPage.n + B.herdMeta.n + B.herdPublic.n;

  B.herdPage.print(seconds);
  B.herdMeta.print(seconds);
  B.herdPublic.print(seconds);
  console.log(`  合計 ${total} 個請求 / ${seconds.toFixed(1)}s → ${round(total / seconds)} 請求/秒`);

  const first = payloads.find(Boolean);
  const sids = (first?.statements ?? []).filter((s) => s.status === undefined || s.status === "approved").map((s) => s.sid);
  const statementCounts = [...new Set(payloads.filter(Boolean).map((p) => p.statements.length))].sort((a, b) => a - b);
  console.log(`  語言：${first?.lang} · 可用語系 ${(first?.availableLanguages ?? []).length} 個 · 公開句 ${sids.length} 句`);

  check("階段 1：所有 GET /c/:id 皆為 200", B.herdPage.statuses[200] === opts.users, { critical: true, detail: fmtCounts(B.herdPage.statuses) });
  check("階段 1：所有 conversation / statements-public 皆為 200", B.herdMeta.statuses[200] === opts.users && B.herdPublic.statuses[200] === opts.users, {
    critical: true,
    detail: `conversation ${fmtCounts(B.herdMeta.statuses)} · statements-public ${fmtCounts(B.herdPublic.statuses)}`,
  });
  check("階段 1：各語系回傳相同句數", statementCounts.length === 1, { detail: `句數：${statementCounts.join(", ")}` });
  check("階段 1：取得已核准種子句", sids.length > 0, { critical: true, detail: `${sids.length} 句` });
  return { sids, seconds, total, statementCounts };
}

// ---------------------------------------------------------------- 階段 2：投票風暴、投稿與濫用探針

// 三種立場原型：前 18 句分三段各自代表三個正交立場（後 2 句為跨群共識），
// 3% 跳過、1% 翻轉作為真實雜訊，讓 15–18 票抽樣都能在 PCA + k-means 穩定分出 k=3 群。
function voteValue(archetype, sidIndex) {
  const r = Math.random();
  if (r < 0.03) return 0;
  let base;
  if (sidIndex >= 18) {
    base = 1;
  } else {
    const block = Math.floor(sidIndex / 6) % 3;
    base = block === archetype ? 1 : -1;
  }
  return r > 0.99 ? -base : base;
}

async function runSubmitters(cid, count) {
  await pool(count, Math.min(count, 20), async (i) => {
    const pid = randomUUID();
    const admissionToken = await ensureAdmitted(cid, pid);
    await call("POST", `/api/conversations/${cid}/statements`, B.submit, {
      body: { pid, text: `${SUBMISSION_TEMPLATES[i % SUBMISSION_TEMPLATES.length]} (${randomUUID()})` },
      admissionToken: admissionToken ?? undefined,
    });
  });
}

async function runDuplicateProbe(cid, seedText) {
  console.log("  濫用探針：");
  const codeOf = (r) => r.json?.code ?? "";
  const submit = async (pid, text) => call("POST", `/api/conversations/${cid}/statements`, B.probe, {
    body: { pid, text },
    admissionToken: (await ensureAdmitted(cid, pid)) ?? undefined,
  });
  // 重複探針：先於大量投稿／洪水探針執行，避免同 IP 速率限制先攔截而測不到重複檢查

  // 重複探針：先於大量投稿／洪水探針執行，避免同 IP 速率限制先攔截而測不到重複檢查
  const duplicate = await submit(randomUUID(), `  ${seedText.toUpperCase().replace(/\s+/g, "  ")}  `);
  console.log(`    重複：${duplicate.status} code=${codeOf(duplicate)}`);
  check("重複探針：回 409 duplicate_statement 或 400", duplicate.status === 409 || duplicate.status === 400, {
    critical: true,
    detail: `狀態 ${duplicate.status} code=${codeOf(duplicate)}`,
  });
  check("重複探針：零 5xx", duplicate.status < 500, { critical: true, detail: `狀態 ${duplicate.status}` });
  return { duplicateStatus: duplicate.status, duplicateCode: codeOf(duplicate) };
}

async function runFloodAndCanaryProbes(cid, sids) {
  const codeOf = (r) => r.json?.code ?? "";
  const submit = async (pid, text) => call("POST", `/api/conversations/${cid}/statements`, B.probe, {
    body: { pid, text },
    admissionToken: (await ensureAdmitted(cid, pid)) ?? undefined,
  });

  // 洪水探針：同一 pid 連拍 8 篇投稿，速率限制應回乾淨的 429（或 4xx）
  const floodPid = randomUUID();
  await ensureAdmitted(cid, floodPid);
  const flood = await Promise.all(Array.from({ length: 8 }, (_, i) => submit(floodPid, `Flood probe ${i} ${randomUUID()}: automated rate-limit check.`)));
  const floodStatuses = flood.map((r) => r.status);
  const floodCodes = [...new Set(flood.map(codeOf))];
  console.log(`    洪水：${fmtCounts(countsOf(floodStatuses))} · codes=${JSON.stringify(floodCodes)}`);
  check("洪水探針：零 5xx", flood.every((r) => r.status < 500), { critical: true, detail: `狀態 ${floodStatuses.join(",")}` });
  check("洪水探針：速率限制回 429", floodStatuses.includes(429), { detail: `狀態 ${floodStatuses.join(",")}` });
  check("洪水探針：4xx 皆帶 rate_limited 代碼", flood.filter((r) => r.status >= 400 && r.status < 500).every((r) => codeOf(r) === "rate_limited"), {
    detail: `codes=${JSON.stringify(floodCodes)}`,
  });

  // 金絲雀：探針之後，全新正常參與者的投票必須成功；投稿在單機壓測時可能共用到同 IP 速率上限（非 5xx 即正常）
  const canaryPid = randomUUID();
  const canaryAdmission = await ensureAdmitted(cid, canaryPid, B.probe);
  const canaryVote = await call("POST", `/api/conversations/${cid}/votes`, B.probe, {
    body: { pid: canaryPid, sid: sids[0], value: 1, skipNext: true },
    admissionToken: canaryAdmission ?? undefined,
  });
  const canarySubmit = await submit(canaryPid, `Canary probe ${randomUUID()}: ordinary participants must still be heard after abuse probes.`);
  console.log(`    金絲雀：投票 ${canaryVote.status} · 投稿 ${canarySubmit.status}`);
  check("金絲雀：探針後的正常投票回 200", canaryVote.status === 200, { critical: true, detail: `狀態 ${canaryVote.status}` });
  check("金絲雀：探針後的正常投稿無 5xx", canarySubmit.status > 0 && canarySubmit.status < 500, { critical: true, detail: `狀態 ${canarySubmit.status}` });

  return {
    floodStatuses,
    floodCodes,
    canaryVoteStatus: canaryVote.status,
    canarySubmitStatus: canarySubmit.status,
  };
}

async function phaseVoting(cid, opts, sids, pids) {
  const votesPerUser = Math.min(opts.votes, sids.length);
  const totalVotes = opts.users * votesPerUser;
  const submitterCount = Math.min(80, Math.max(10, Math.floor(opts.users / 100)));
  console.log(`\n【階段 2】${opts.users} 人 × ${votesPerUser} 票 = ${totalVotes} 票（並發 ${opts.concurrency}）＋ ${submitterCount} 位參與者投稿`);
  const dup = await runDuplicateProbe(cid, SEED_STATEMENTS[0]);
  await pool(opts.users, opts.concurrency, async (user) => {
    await ensureAdmitted(cid, pids[user], B.admit);
  });
  const voteRequestsBefore = B.vote.n;
  const started = performance.now();
  await Promise.all([
    pool(totalVotes, opts.concurrency, async (i) => {
      const user = Math.floor(i / votesPerUser);
      const sidIndex = (user + (i % votesPerUser)) % sids.length;
      const pid = pids[user];
      await call("POST", `/api/conversations/${cid}/votes`, B.vote, {
        body: { pid, sid: sids[sidIndex], value: voteValue(user % 3, sidIndex), skipNext: true },
        admissionToken: admissionTokens.get(pid),
      });
    }),
    runSubmitters(cid, submitterCount),
  ]);
  const seconds = (performance.now() - started) / 1000;
  const votesCast = B.vote.n - voteRequestsBefore;
  B.admit.print(seconds);
  B.vote.print(seconds);
  B.submit.print(seconds);
  console.log(`  吞吐 ${round(votesCast / seconds)} 票/秒 · 含投稿 ${round((votesCast + B.submit.n) / seconds)} 請求/秒`);

  const voteOk = (B.vote.statuses[200] ?? 0) / votesCast;
  const accepted = (B.submit.statuses[200] ?? 0) + (B.submit.statuses[201] ?? 0);
  check("階段 2：投票零 5xx", no5xx(B.vote), { critical: true, detail: fmtCounts(B.vote.statuses) });
  check("階段 2：投票零網路錯誤（undici keep-alive 偶發重試由前端 api() 處理）", B.vote.statuses[0] === undefined, { critical: false, detail: fmtCounts(B.vote.statuses) });
  check("階段 2：投票成功率 >= 99%", voteOk >= 0.99, { critical: true, detail: `${round(voteOk * 100, 2)}% · ${fmtCounts(B.vote.statuses)}` });
  check("階段 2：投稿零 5xx", no5xx(B.submit), { critical: true, detail: fmtCounts(B.submit.statuses) });
  check("階段 2：至少一篇投稿被接受", accepted > 0, { detail: `${accepted}/${B.submit.n} · ${fmtCounts(B.submit.statuses)}` });

  const probes = await runFloodAndCanaryProbes(cid, sids);
  check("濫用探針：零 5xx", no5xx(B.probe), { critical: true, detail: fmtCounts(B.probe.statuses) });
  return { votesPerUser, totalVotes, votesCast, submitterCount, seconds, probes: { ...dup, ...probes } };
}

// ---------------------------------------------------------------- 階段 3：/results 與 /synthesis 突發

async function phaseResults(cid, opts, pids) {
  const burstCount = Math.min(opts.users, 1000);
  console.log(`\n【階段 3】等待 3500ms 讓分片同步與結果重算，接著 ${burstCount} 個請求（一半 /results、一半 /synthesis，並發 ${opts.concurrency}）`);
  await new Promise((resolve) => setTimeout(resolve, 3500));

  const seen = { results: [], synthesisStatuses: {}, tooBig: 0 };
  const started = performance.now();
  await pool(burstCount, opts.concurrency, async (i) => {
    if (i % 2 === 0) {
      const res = await call("GET", `/api/conversations/${cid}/results`, B.results);
      if (res.text.includes("SQLITE_TOOBIG")) seen.tooBig++;
      const result = res.json?.result;
      seen.results.push({
        status: res.status,
        size: JSON.stringify(res.json?.result ?? res.json ?? res.text).length,
        k: result?.k,
        pointsTotal: result?.pointsTotal,
        pointsLength: Array.isArray(result?.points) ? result.points.length : undefined,
        pointsDownsampled: result?.pointsDownsampled,
      });
    } else {
      const res = await call("GET", `/api/conversations/${cid}/synthesis`, B.synthesis);
      if (res.text.includes("SQLITE_TOOBIG")) seen.tooBig++;
      const status = res.json?.status ?? "(missing)";
      seen.synthesisStatuses[status] = (seen.synthesisStatuses[status] ?? 0) + 1;
    }
  });
  const seconds = (performance.now() - started) / 1000;
  B.results.print(seconds);
  B.synthesis.print(seconds);
  console.log(`  合計 ${round((B.results.n + B.synthesis.n) / seconds, 1)} 請求/秒`);

  for (const pid of pids.slice(0, 3)) await call("GET", `/api/conversations/${cid}/results?pid=${pid}`, B.resultsPid);
  B.resultsPid.print(0);

  const okResults = seen.results.filter((r) => r.status === 200);
  const first = okResults[0];
  let maxBytes = 0;
  for (const r of seen.results) {
    if (r.size > maxBytes) maxBytes = r.size;
  }
  console.log(`  result：k=${first?.k} · pointsTotal=${first?.pointsTotal} · points.length=${first?.pointsLength} · pointsDownsampled=${first?.pointsDownsampled} · JSON 最大 ${maxBytes} bytes`);
  console.log(`  synthesis 狀態：${JSON.stringify(seen.synthesisStatuses)}`);

  check("階段 3：零 SQLITE_TOOBIG", seen.tooBig === 0, { critical: true, detail: `${seen.tooBig} 筆` });
  check("階段 3：/results 與 /synthesis 零 5xx", no5xx(B.results) && no5xx(B.synthesis), {
    critical: true,
    detail: `results ${fmtCounts(B.results.statuses)} · synthesis ${fmtCounts(B.synthesis.statuses)}`,
  });
  check("階段 3：所有 /results 回 200", seen.results.length > 0 && okResults.length === seen.results.length, { critical: true, detail: fmtCounts(B.results.statuses) });
  check("階段 3：result JSON < 100 KB", seen.results.length > 0 && maxBytes < RESULTS_MAX_BYTES, { critical: true, detail: `最大 ${maxBytes} bytes` });
  check(
    "階段 3：result 含數值 k、pointsTotal 與 points 陣列",
    first !== undefined && Number.isFinite(first.k) && Number.isFinite(first.pointsTotal) && Number.isInteger(first.pointsLength),
    { detail: `k=${first?.k} pointsTotal=${first?.pointsTotal} points.length=${first?.pointsLength}` },
  );
  const synthesisKeys = Object.keys(seen.synthesisStatuses);
  check("階段 3：synthesis 狀態合法", synthesisKeys.length > 0 && synthesisKeys.every((s) => SYNTHESIS_STATUSES.has(s)), { detail: JSON.stringify(seen.synthesisStatuses) });
  check("階段 3：3 個 /results?pid= 探測皆回 200", B.resultsPid.statuses[200] === 3, { detail: fmtCounts(B.resultsPid.statuses) });

  return {
    burstCount,
    seconds,
    rps: round((B.results.n + B.synthesis.n) / seconds, 1),
    result: first ?? null,
    maxResultBytes: maxBytes,
    synthesisStatuses: seen.synthesisStatuses,
    sqliteTooBig: seen.tooBig,
  };
}

// ---------------------------------------------------------------- 階段 4：負載下的管理操作

// 逐行串流 CSV（不把整份檔案讀進記憶體）；onRow 收到去掉換行與 \r 的單行
async function streamCsv(path, token, onRow) {
  const started = performance.now();
  const response = await fetch(BASE + path, {
    redirect: "error",
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    const text = await response.text();
    recordCsv(response.status, started, text.length);
    return { status: response.status, error: text.slice(0, 200), header: null, rows: 0, bom: false, trailingNewline: false, bytes: text.length };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let bytes = 0;
  let firstChunk = true;
  let bom = false;
  let header = null;
  let rows = 0;
  const handleLine = (line) => {
    const clean = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (header === null) {
      header = bom ? clean.replace(/^\uFEFF/, "") : clean;
    } else if (clean.length > 0) {
      rows++;
      onRow(clean);
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (firstChunk) {
      bom = value[0] === 0xef && value[1] === 0xbb && value[2] === 0xbf;
      firstChunk = false;
    }
    buffer += decoder.decode(value, { stream: true });
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      handleLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
    }
  }
  buffer += decoder.decode();
  if (buffer.length > 0) handleLine(buffer); // 沒有結尾換行的最後一列
  recordCsv(response.status, started, bytes);
  return { status: response.status, header, rows, bom, trailingNewline: rows > 0 && buffer.length === 0, bytes };
}

function recordCsv(status, started, bytes) {
  const ms = performance.now() - started;
  B.all.add(status, ms, null);
  B.csv.add(status, ms, null);
  B.csv.statuses[`${status} (${bytes} bytes)`] = B.csv.statuses[status];
  delete B.csv.statuses[status];
}

const isVoteValue = (v) => v === -1 || v === 0 || v === 1;

async function phaseAdmin(cid, token, pids, sids) {
  console.log(`\n【階段 4】負載下的管理操作（背景 ${BACKGROUND_WORKERS} 位參與者持續讀取與投票）`);
  if (!token) {
    console.log("  未提供管理金鑰（自建討論會自動帶入；沿用 --cid 時請給 --token），略過管理操作與匯出");
    check("階段 4：管理操作已執行（需 --token）", false, { detail: "略過" });
    return { skipped: true };
  }

  // 背景流量：每位背景參與者輪流讀公開句、投一票，直到管理操作與匯出結束
  let running = true;
  const backgroundStarted = performance.now();
  const background = pool(BACKGROUND_WORKERS, BACKGROUND_WORKERS, async (i) => {
    while (running) {
      await call("GET", `/api/conversations/${cid}/statements-public`, B.background);
      if (!running) break;
      const bgPid = pids[(i * 37 + 11) % pids.length];
      const bgAdmission = await ensureAdmitted(cid, bgPid, B.background);
      await call("POST", `/api/conversations/${cid}/votes`, B.background, {
        body: { pid: bgPid, sid: sids[i % sids.length], value: (i % 3) - 1, skipNext: true },
        admissionToken: bgAdmission ?? undefined,
      });
    }
  });

  const admin = await call("GET", `/api/conversations/${cid}/admin`, B.admin, { token });
  const stats = admin.json?.stats ?? null;
  const pending = (admin.json?.statements ?? []).filter((s) => s.status === "pending").map((s) => s.sid);
  console.log(`  GET /admin → ${admin.status} · stats=${JSON.stringify(stats)}`);
  console.log(`  待審投稿 ${pending.length} 篇`);

  // 最多 20 篇待審投稿：前半核准、後半駁回
  const bulkTarget = pending.slice(0, 20);
  const half = Math.ceil(bulkTarget.length / 2);
  const bulk = await call("POST", `/api/conversations/${cid}/admin/statements/bulk`, B.admin, {
    token,
    body: { actions: [...bulkTarget.slice(0, half).map((sid) => ({ sid, action: "approve" })), ...bulkTarget.slice(half).map((sid) => ({ sid, action: "reject" }))] },
  });
  console.log(`  批次審核 ${bulkTarget.length} 篇（核准 ${Math.min(half, bulkTarget.length)}／駁回 ${bulkTarget.length - Math.min(half, bulkTarget.length)}）→ ${bulk.status} ${bulk.text.slice(0, 120)}`);

  const refresh = await call("POST", `/api/conversations/${cid}/admin/synthesis/refresh`, B.admin, { token });
  console.log(`  synthesis/refresh → ${refresh.status} ${refresh.text.slice(0, 120)}`);

  const votesOut = { badVoteRows: 0, sampleVotes: [] };
  const votesCsv = await streamCsv(`/api/conversations/${cid}/export/votes.csv`, token, (line) => {
    const vote = Number(line.split(",")[2]);
    if (!isVoteValue(vote)) votesOut.badVoteRows++;
    if (votesOut.sampleVotes.length < 3) votesOut.sampleVotes.push(vote);
  });
  const commentsOut = { badFlagRows: 0, sampleFlags: [] };
  const commentsCsv = await streamCsv(`/api/conversations/${cid}/export/comments.csv`, token, (line) => {
    const fields = line.split(",", 8); // 前 7 欄不含逗號，第 8 欄起為留言本文
    const agrees = Number(fields[4]);
    const disagrees = Number(fields[5]);
    const moderated = Number(fields[6]);
    const validCounts = Number.isInteger(agrees) && agrees >= 0 && Number.isInteger(disagrees) && disagrees >= 0;
    if (!validCounts || !isVoteValue(moderated)) commentsOut.badFlagRows++;
    if (commentsOut.sampleFlags.length < 3) commentsOut.sampleFlags.push([agrees, disagrees, moderated]);
  });

  running = false;
  await background;
  const backgroundSeconds = (performance.now() - backgroundStarted) / 1000;
  B.background.print(backgroundSeconds);
  B.csv.print(0);

  console.log(`  votes.csv：${votesCsv.status} · ${votesCsv.rows} 列 · header="${votesCsv.header}" · 抽樣 vote=${JSON.stringify(votesOut.sampleVotes)}`);
  console.log(`  comments.csv：${commentsCsv.status} · ${commentsCsv.rows} 列 · BOM=${commentsCsv.bom} · 抽樣旗標=${JSON.stringify(commentsOut.sampleFlags)}`);

  check("階段 4：GET /admin 回 200", admin.status === 200, { critical: true, detail: `狀態 ${admin.status}` });
  check("階段 4：stats 欄位齊全", stats !== null && ["participants", "votes", "approved", "pending", "rejected", "shardCount", "mathComputedAt", "synthesisStatus"].every((k) => k in stats), {
    detail: JSON.stringify(stats),
  });
  check("階段 4：有待審投稿可供批次審核", bulkTarget.length > 0, { detail: `${bulkTarget.length} 篇` });
  check("階段 4：批次審核回 200 且 updated > 0", bulk.status === 200 && (bulkTarget.length === 0 || bulk.json?.updated > 0), { critical: true, detail: `狀態 ${bulk.status} ${bulk.text.slice(0, 120)}` });
  check("階段 4：synthesis/refresh 回 200", refresh.status === 200, { critical: true, detail: `狀態 ${refresh.status}` });
  check("階段 4：背景流量零 5xx", no5xx(B.background), { critical: true, detail: fmtCounts(B.background.statuses) });
  check("階段 4：votes.csv 回 200", votesCsv.status === 200, { critical: true, detail: `狀態 ${votesCsv.status} ${votesCsv.error ?? ""}` });
  check("階段 4：votes.csv header 正確", votesCsv.header === VOTES_CSV_HEADER, { critical: true, detail: `header="${votesCsv.header}"` });
  check("階段 4：votes.csv 每列 vote 為 -1/0/1", votesCsv.rows > 0 && votesOut.badVoteRows === 0, { critical: true, detail: `${votesOut.badVoteRows} 列異常` });
  check("階段 4：votes.csv 列數不少於階段 2 成功票數", votesCsv.rows >= (B.vote.statuses[200] ?? 0), { detail: `${votesCsv.rows} 列` });
  check("階段 4：comments.csv header 正確", commentsCsv.header === COMMENTS_CSV_HEADER, { critical: true, detail: `header="${commentsCsv.header}"` });
  check("階段 4：comments.csv 無 UTF-8 BOM", commentsCsv.bom === false, { critical: true });
  check("階段 4：comments.csv 旗標為 -1/0/1", commentsOut.badFlagRows === 0, { critical: true, detail: `${commentsOut.badFlagRows} 列異常` });
  check("階段 4：CSV 以換行結尾", votesCsv.trailingNewline && commentsCsv.trailingNewline, { detail: `votes=${votesCsv.trailingNewline} comments=${commentsCsv.trailingNewline}` });

  return {
    skipped: false,
    adminStatus: admin.status,
    stats,
    pendingCount: pending.length,
    bulkStatus: bulk.status,
    bulkResponse: bulk.json,
    refreshStatus: refresh.status,
    backgroundRequests: B.background.n,
    backgroundSeconds: round(backgroundSeconds, 1),
    votesCsv: { ...votesCsv, sampleVotes: votesOut.sampleVotes, badVoteRows: votesOut.badVoteRows },
    commentsCsv: { ...commentsCsv, sampleFlags: commentsOut.sampleFlags, badFlagRows: commentsOut.badFlagRows },
  };
}

// ---------------------------------------------------------------- 主流程

async function main() {
  const opts = finalizeOpts(parseArgs(process.argv.slice(2)));
  BASE = opts.url;
  const startedAt = new Date().toISOString();
  const t0 = performance.now();
  console.log(`目標：${BASE} · ${opts.users} 人 · 每人至多 ${opts.votes} 票 · 並發 ${opts.concurrency} · 開頁並發 ${opts.herdConcurrency} · ${startedAt}`);

  let cid = opts.cid;
  let adminToken = opts.token;
  let ownConversation = false;
  const phases = {};
  try {
    if (cid) {
      console.log(`沿用既有討論 ${cid}`);
    } else {
      const created = await call("POST", "/api/conversations", B.admin, { body: buildSeedPayload() });
      if (created.status !== 201 || !created.json?.conversationId) throw new Error(`建立討論失敗：${created.status} ${created.text.slice(0, 200)}`);
      cid = created.json.conversationId;
      adminToken = created.json.adminToken;
      ownConversation = true;
      console.log(`已建立測試討論 ${cid}（${SEED_STATEMENTS.length} 句種子 × ${LOCALES.length} 語系）`);
      console.error(`管理金鑰（僅輸出至 stderr）：${adminToken}`);
      console.log(`已核准 ${await approveSeeds(cid, adminToken)} 句種子`);
    }

    const pids = Array.from({ length: opts.users }, () => randomUUID());
    const herd = await phaseHerd(cid, opts);
    if (herd.sids.length === 0) throw new Error("公開清單沒有已核准句子，無法進入投票階段");
    phases.herd = { seconds: round(herd.seconds, 1), requests: herd.total, rps: round(herd.total / herd.seconds), approvedSids: herd.sids.length, statementCounts: herd.statementCounts };
    phases.voting = await phaseVoting(cid, opts, herd.sids, pids);
    phases.results = await phaseResults(cid, opts, pids);
    phases.admin = await phaseAdmin(cid, adminToken, pids, herd.sids);
  } catch (error) {
    check("測試流程未中途中止", false, { critical: true, detail: error.message });
  }

  if (ownConversation && !opts.keepOpen) {
    const closed = await call("POST", `/api/conversations/${cid}/admin/settings`, null, { token: adminToken, body: { status: "closed" } });
    phases.cleanup = { closed: closed.status === 200, status: closed.status };
    check("清除：測試討論已關閉", closed.status === 200, { critical: true, detail: `狀態 ${closed.status}` });
  } else {
    phases.cleanup = { closed: false, keptOpen: true };
  }
  console.log(`\n測試討論：${BASE}/r/${cid}${phases.cleanup.closed ? "，已關閉" : "，保持開啟"}`);
  if (ownConversation) {
    console.error(`管理連結（僅輸出至 stderr，不寫入 JSON 報告）：${BASE}/a/${cid}#token=${adminToken}`);
  }

  const durationSeconds = (performance.now() - t0) / 1000;
  const failed = assertions.filter((a) => !a.pass);
  const criticalFailed = failed.filter((a) => a.critical).length;
  const pass = criticalFailed === 0;

  console.log("\n==== 總結 ====");
  console.log(`  全程 ${B.all.n} 個請求 / ${durationSeconds.toFixed(1)}s · 狀態：${fmtCounts(B.all.statuses)}`);
  for (const a of assertions) console.log(`  [${a.pass ? "PASS" : a.critical ? "FAIL" : "WARN"}] ${a.name}${a.detail ? ` — ${a.detail}` : ""}`);
  console.log(`\n結果：${pass ? "PASS" : "FAIL"}（重大失敗 ${criticalFailed}、警告 ${failed.length - criticalFailed}／共 ${assertions.length} 項檢查）`);

  const buckets = Object.fromEntries(Object.entries(B).filter(([, b]) => b.n > 0).map(([key, b]) => [key, b.summary(durationSeconds)]));
  const report = {
    pass,
    baseUrl: BASE,
    conversationId: cid,
    startedAt,
    durationSeconds: round(durationSeconds, 1),
    options: { users: opts.users, votesPerUser: phases.voting?.votesPerUser, concurrency: opts.concurrency, herdConcurrency: opts.herdConcurrency },
    totalRequests: B.all.n,
    buckets,
    phases,
    assertions,
  };
  if (opts.jsonOut) {
    writeFileSync(opts.jsonOut, JSON.stringify(report, null, 2));
    console.log(`摘要已寫入 ${opts.jsonOut}`);
  }
  process.exit(pass ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
