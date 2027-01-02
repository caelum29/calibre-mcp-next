// `pnpm eval --gate` as a process: the connected ranking in the hash tier, and the exit code and message with a
// missing tier, with one changed list and with every list equal. Exit 0 must mean that every tier was compared.

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../../..");

// a folder that is not there: this computer may hold the models, and then their tiers would run for minutes
const MODELS = "/nowhere/models";

function run(...args: string[]): { status: number | null; lines: string[] } {
  const env = { ...process.env, CALIBRE_MCP_MODELS_DIR: MODELS };
  const child = spawnSync(process.execPath, ["--import", "tsx", ...args], { cwd: ROOT, encoding: "utf8", env });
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

// this one test indexes the whole corpus and asks 303 questions
const HASH_TIER = { timeout: 60_000 };

describe("pnpm eval --gate", () => {
  it("answers every list of Books and Passages of the hash tier as the Old server did", HASH_TIER, () => {
    expect(run("scripts/eval.mts", "--gate")).toEqual({
      status: 1,
      lines: [
        `hash: ${EQUAL}`,
        `rerank-on: not run: the models are missing from ${MODELS}`,
        `rerank-off: not run: the models are missing from ${MODELS}`,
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
