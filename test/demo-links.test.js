// Demo 連結迴歸測試：2026-09-03 polis.tw 示範連結全站 404 的教訓。
// demo 對話活在特定環境的 Durable Object 命名空間，
// 而站內連結是寫死的 ID —— 兩邊漂移就斷掉。這裡鎖住靜態面
// （repo 內引用 == 文件記載的正式 ID）；存活面由
// scripts/verify-demo-links.mjs + .github/workflows/demo-links.yml 每天檢查。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isNotFoundMessage } from "../public/js/common.js";
import { STRINGS } from "../public/js/i18n.js";
import {
  COMMENTS_HEADER,
  STATEMENTS_HEADER,
  validateCommentsCsv,
  validateDemoArchive,
  validateStatementsCsv,
} from "../scripts/validate-demo-archive.mjs";
import { parseArgs as parseBackfillArgs, validateBaseUrl } from "../scripts/backfill-mcp-registry.mjs";
import { canonicalDemoIds, checkStatic } from "../scripts/verify-demo-links.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("demo 連結一致性", () => {
  it("文件記載中英兩場正式 demo", () => {
    const canonical = canonicalDemoIds();
    expect(canonical.size).toBe(2);
  });

  it("repo 內所有 /c/<id>、/r/<id> 引用恰好等於正式 ID", () => {
    const result = checkStatic();
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("中英文首頁的參與按鈕連到各自語言的 demo", () => {
    // 中文首頁另有「English demo」跨語連結，故只比對每頁的主要參與（/c/）CTA：
    // 中文頁的 /c/ 必須等於 README.zh-TW 宣傳的 demo，英文頁的 /c/ 等於 README 宣傳的，
    // 且兩者不同（不可把兩個語言的首頁連到同一場）。
    const cta = (file) => {
      const ids = new Set(
        [...read(file).matchAll(/\/c\/([a-z0-9]{10})(?![a-z0-9])/g)].map((m) => m[1]),
      );
      return ids;
    };
    const advertised = (file) => {
      const ids = new Set(
        [...read(file).matchAll(/\/r\/([a-z0-9]{10})(?![a-z0-9])/g)].map((m) => m[1]),
      );
      return ids;
    };
    const canonical = canonicalDemoIds();
    const zhCta = cta("public/index.html");
    const enCta = cta("public/en.html");
    expect(zhCta).toEqual(advertised("README.zh-TW.md"));
    expect(enCta).toEqual(advertised("README.md"));
    expect(zhCta.size).toBe(1);
    expect(enCta.size).toBe(1);
    for (const id of [...zhCta, ...enCta]) expect(canonical.has(id)).toBe(true);
    expect([...zhCta].some((id) => enCta.has(id))).toBe(false);
  });
});

describe("討論不存在時的友善訊息", () => {
  it("app.notFound 中英字串存在且非空", () => {
    expect(STRINGS["app.notFound"]).toHaveLength(2);
    expect(STRINGS["app.notFound"][0].length).toBeGreaterThan(0);
    expect(STRINGS["app.notFound"][1].length).toBeGreaterThan(0);
  });

  it("isNotFoundMessage 只認 404 類訊息", () => {
    expect(isNotFoundMessage("conversation not found")).toBe(true);
    expect(isNotFoundMessage("not found")).toBe(true);
    expect(isNotFoundMessage("HTTP 404")).toBe(false);
    expect(isNotFoundMessage("internal error")).toBe(false);
    expect(isNotFoundMessage(null)).toBe(false);
  });

  it("參與／結果／管理頁都把 404 轉為在地化訊息", () => {
    for (const page of ["participate", "report", "admin"]) {
      const js = read(`public/js/${page}.js`);
      expect(js).toContain("isNotFoundMessage");
      expect(js).toContain('t("app.notFound")');
    }
    expect(read("public/js/common.js")).toContain("export function isNotFoundMessage");
  });
});

describe("demo 歸檔資料清潔度（M-14）", () => {
  it("data/demo/ 下所有快照 CSV 均通過格式驗證且不含 pending／rejected 陳述", () => {
    const demoDir = fileURLToPath(new URL("../data/demo", import.meta.url));
    const result = validateDemoArchive(demoDir);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.dirs.length).toBeGreaterThanOrEqual(2);
  });

  it("validateStatementsCsv 與 validateCommentsCsv 會拒絕未核准列", () => {
    const pendingStatements = [
      STATEMENTS_HEADER,
      "1,Approved statement,approved,1,10,2,1,2026-09-01T00:00:00.000Z",
      "2,Unapproved draft,pending,0,0,0,0,2026-09-01T00:01:00.000Z",
    ].join("\n");
    expect(validateStatementsCsv(pendingStatements)).toEqual([
      expect.stringContaining('non-approved status "pending"'),
    ]);

    const rejectedComments = [
      COMMENTS_HEADER,
      "1700000000000,2026-09-01T00:00:00.000Z,1,0,10,2,1,Approved",
      "1700000060000,2026-09-01T00:01:00.000Z,2,1,0,0,-1,Rejected",
    ].join("\n");
    expect(validateCommentsCsv(rejectedComments)).toEqual([
      expect.stringContaining('non-approved moderated="-1"'),
    ]);
  });
});

describe("維運腳本安全護欄（M-43 / C-F2）", () => {
  it("backfill-mcp-registry 拒絕非 HTTPS、非純 origin、未帶 --allow-prod 的 polis.tw", () => {
    expect(validateBaseUrl("https://polis.example.com/")).toBe("https://polis.example.com");
    expect(() => validateBaseUrl("http://polis.example.com")).toThrow(/non-HTTPS/i);
    expect(() => validateBaseUrl("http://127.0.0.1:8787")).toThrow(/non-HTTPS/i);
    expect(validateBaseUrl("http://127.0.0.1:8787", { allowInsecureLocal: true })).toBe("http://127.0.0.1:8787");
    expect(validateBaseUrl("http://localhost:8787", { allowInsecureLocal: true })).toBe("http://localhost:8787");
    expect(() => validateBaseUrl("http://evil.example", { allowInsecureLocal: true })).toThrow(/non-HTTPS/i);
    expect(() => validateBaseUrl("https://polis.tw")).toThrow(/--allow-prod/);
    expect(() => validateBaseUrl("https://sub.polis.tw")).toThrow(/--allow-prod/);
    expect(validateBaseUrl("https://polis.tw", { allowProd: true })).toBe("https://polis.tw");
    expect(() => validateBaseUrl("https://user:pass@polis.example.com")).toThrow(/credentials/i);
    expect(() => validateBaseUrl("https://polis.example.com/extra")).toThrow(/clean origin/i);

    const parsed = parseBackfillArgs([
      "--base-url",
      "https://polis.tw",
      "--account-id",
      "acct123",
      "--allow-prod",
    ]);
    expect(parsed).toMatchObject({
      baseUrl: "https://polis.tw",
      accountId: "acct123",
      allowProd: true,
      allowInsecureLocal: false,
    });
  });

  it("stress-test-10k 不會把 adminToken 寫進 --json-out 報表", () => {
    const src = read("scripts/stress-test-10k.mjs");
    expect(src).not.toMatch(/adminToken:\s*ownConversation/);
    expect(src).toContain("ADMIN_TOKEN");
    expect(src).toContain("--token-stdin");
  });

  it("L13-F1: stress/seed/webinar 腳本所有 fetch 都拒絕 redirect", () => {
    for (const file of [
      "scripts/stress-test-10k.mjs",
      "scripts/stress-test.mjs",
      "scripts/seed-demo-legislature.mjs",
      "data/webinar-humanity-pace/launch-webinar.mjs",
    ]) {
      const src = read(file);
      expect(src, file).not.toContain('"follow"');
      expect(src, file).toContain('redirect: "error"');
    }
  });

  it("L13-F2: backfill-mcp-registry 拒絕尾點主機名 polis.tw.", () => {
    expect(() => validateBaseUrl("https://polis.tw.")).toThrow(/--allow-prod/);
    expect(() => validateBaseUrl("https://sub.polis.tw.")).toThrow(/--allow-prod/);
    expect(() => validateBaseUrl("https://POLIS.TW.")).toThrow(/--allow-prod/);
    expect(validateBaseUrl("https://polis.tw.", { allowProd: true })).toBe("https://polis.tw.");
  });

  it("stress-test-10k 所有 POST /statements 路徑都先 ensureAdmitted 並帶 admission token", () => {
    const src = read("scripts/stress-test-10k.mjs");
    const submitters = src.slice(src.indexOf("async function runSubmitters"), src.indexOf("async function runDuplicateProbe"));
    expect(submitters).toContain("ensureAdmitted");
    expect(submitters).toContain("admissionToken");
    const submitHelpers = src.match(/const submit = async \(pid, text\) =>[\s\S]{0,240}?admissionToken/g) ?? [];
    expect(submitHelpers).toHaveLength(2);
  });
});
