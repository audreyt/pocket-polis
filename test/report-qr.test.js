import { describe, expect, it } from "vitest";
import { qrSvgString } from "../public/js/qr.js";
import { reportQrUrlPrefix } from "../src/report-qr";

describe("report QR URL prefix", () => {
  it.each([
    undefined,
    "",
    "/survey/",
    "javascript:alert(1)",
    "https://user:password@example.org/",
    "https://example.org/?token=secret",
    "https://example.org/#section",
    "http://localhost:8787/",
    "http://127.0.0.1:8787/",
    "http://[::1]:8787/",
    `https://example.org/${"x".repeat(182)}/`,
  ])("falls back to the public default for %s", (value) => {
    expect(reportQrUrlPrefix(value)).toBe("https://polis.tw/");
  });

  it("retains the configured path prefix for both routes", () => {
    const prefix = reportQrUrlPrefix(" https://POLIS.example.org:443/議題// ");
    expect(prefix).toBe("https://polis.example.org/%E8%AD%B0%E9%A1%8C/");
    expect(new URL("c/abc1234567", prefix).href).toBe(`${prefix}c/abc1234567`);
    expect(new URL("r/abc1234567", prefix).href).toBe(`${prefix}r/abc1234567`);
  });

  it("accepts the longest prefix that still fits the existing QR encoder", () => {
    const value = `https://example.org/${"x".repeat(180)}/`;
    const prefix = reportQrUrlPrefix(value);
    expect(prefix).toBe(value);
    expect(qrSvgString(new URL("r/abc1234567", prefix).href)).toMatch(/^<svg\b/);
  });
});
