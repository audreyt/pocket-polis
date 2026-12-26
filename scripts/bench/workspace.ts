import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Treat --work-dir as a parent, never as permission to empty its contents. */
export function benchWorkspace(parent: string): string {
  mkdirSync(parent, { recursive: true });
  const dir = join(parent, "polis-math-cache-v1");
  const marker = join(dir, ".owner");
  const owner = "pocket-polis/scripts/bench/v1\n";
  if (!existsSync(dir)) {
    mkdirSync(dir);
    writeFileSync(marker, owner, { flag: "wx" });
  } else if (
    !lstatSync(dir).isDirectory() ||
    !existsSync(marker) ||
    !lstatSync(marker).isFile() ||
    readFileSync(marker, "utf8") !== owner
  ) {
    throw new Error(`Refusing to reuse unowned benchmark directory: ${dir}`);
  }
  for (const part of ["b2r-probe", "native-rust-bin", "fixtures"]) {
    const target = join(dir, part);
    if (existsSync(target) && !lstatSync(target).isDirectory()) {
      throw new Error(`Expected a real benchmark directory: ${target}`);
    }
  }
  return dir;
}
