import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { benchWorkspace } from "../scripts/bench/workspace";

it("never uses a caller's existing kernel directory or follows a redirected cache", () => {
  const parent = mkdtempSync(join(tmpdir(), "polis-cache-test-"));
  try {
    const existing = join(parent, "b2r-probe", "axes");
    mkdirSync(existing, { recursive: true });
    writeFileSync(join(existing, "keep"), "not a build");
    const own = benchWorkspace(parent);
    expect(benchWorkspace(parent)).toBe(own);
    expect(join(own, "b2r-probe", "axes")).not.toBe(existing);
    symlinkSync(join(parent, "b2r-probe"), join(own, "b2r-probe"), "junction");
    expect(() => benchWorkspace(parent)).toThrow(/real benchmark directory/);
    expect(readFileSync(join(existing, "keep"), "utf8")).toBe("not a build");
    rmSync(join(own, ".owner"));
    expect(() => benchWorkspace(parent)).toThrow(/unowned/);
  } finally {
    rmSync(parent, { force: true, recursive: true });
  }
});
