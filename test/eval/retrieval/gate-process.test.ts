// `pnpm eval --gate` as a process: its exit code and message with no ranking, with a missing tier, with one
// changed list and with every list equal. Exit 0 must mean that every tier was compared.

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../../..");

function run(...args: string[]): { status: number | null; lines: string[] } {
  const child = spawnSync(process.execPath, ["--import", "tsx", ...args], { cwd: ROOT, encoding: "utf8" });
  return { status: child.status, lines: child.stdout.trim().split("\n") };
}

// the gate as `pnpm eval --gate` runs it, with a stub ranking in place of the connected one
const stub = (variant: string) =>
  run(
    "--input-type=module",
    "--eval",
    `import { gateMain } from "./test/eval/retrieval/gate.ts";
     import { stubConnect } from "./test/eval/retrieval/stub.ts";
     process.exitCode = await gateMain(["--gate"], stubConnect("${variant}"));`,
  );

const EQUAL = "303 of 303 lists equal the Baseline; 36 lists of Figures are not reproduced yet (#1002)";

describe("pnpm eval --gate", () => {
  it("fails today and says that no ranking is connected", () => {
    expect(run("scripts/eval.mts", "--gate")).toEqual({
      status: 1,
      lines: [
        "hash: not run: no ranking is connected",
        "rerank-on: not run: no ranking is connected",
        "rerank-off: not run: no ranking is connected",
        "eval gate: FAIL",
      ],
    });
  });

  it("passes on a ranking that answers the Baseline, and does not count the Figure lists", () => {
    expect(stub("baseline")).toEqual({
      status: 0,
      lines: [`hash: ${EQUAL}`, `rerank-on: ${EQUAL}`, `rerank-off: ${EQUAL}`, "eval gate: PASS"],
    });
  });

  it("fails when the models of a tier are missing, also with the other tiers equal", () => {
    expect(stub("hash-only")).toEqual({
      status: 1,
      lines: [
        `hash: ${EQUAL}`,
        "rerank-on: not run: the models are missing",
        "rerank-off: not run: the models are missing",
        "eval gate: FAIL",
      ],
    });
  });

  it("names the query, the mode and the moved hits of one changed list", () => {
    expect(stub("moved")).toEqual({
      status: 1,
      lines: [
        "hash: 1 of 303 lists changed",
        "  hybrid/sp-01 (semantic-paraphrase): top-10 changed at rank 1: 119 → 116",
        `rerank-on: ${EQUAL}`,
        `rerank-off: ${EQUAL}`,
        "eval gate: FAIL",
      ],
    });
  });

  it("refuses to run without --gate", () => {
    expect(run("scripts/eval.mts").status).toBe(2);
  });
});
