// "node_modules exists" is not "the locked dependencies are installed": the lockfile pnpm wrote into
// node_modules must equal pnpm-lock.yaml (#78).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isInstallCurrent } from "../../scripts/lib/install-current.mjs";
import { checkout } from "./checkout.js";

const LOCK = "lockfileVersion: '9.0'\npackages:\n  zod@4.6.7: {}\n";

describe("isInstallCurrent", () => {
  it("is true when the installed lockfile equals pnpm-lock.yaml", () => {
    expect(isInstallCurrent(checkout(LOCK, LOCK))).toBe(true);
  });

  it("is false when pnpm-lock.yaml gained a package since the install", () => {
    expect(isInstallCurrent(checkout(`${LOCK}  fast-check@4.11.0: {}\n`, LOCK))).toBe(false);
  });

  it("is false when there is no node_modules", () => {
    expect(isInstallCurrent(checkout(LOCK))).toBe(false);
  });

  it("is false when node_modules has no installed lockfile", () => {
    const root = checkout(LOCK);
    mkdirSync(join(root, "node_modules"));
    expect(isInstallCurrent(root)).toBe(false);
  });
});
