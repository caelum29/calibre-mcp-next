// The gate's preconditions: the count of lists, the golden set a Baseline was frozen on, and what is missing.
// Each case runs on a copy of the eval's data with one thing wrong.

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { runGate } from "./gate.js";
import { stubConnect } from "./stub.js";

const HERE = import.meta.dirname;
const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function copy(): string {
  const dir = mkdtempSync(join(tmpdir(), "eval-gate-"));
  scratch.push(dir);
  for (const name of ["corpus", "corpus.json", "queries.json", "baseline"]) {
    cpSync(join(HERE, name), join(dir, name), { recursive: true });
  }
  return dir;
}

const jsonFile = z.looseObject({ perQuery: z.array(z.looseObject({ id: z.string() })) });

function edit(dir: string, file: string, change: (data: z.infer<typeof jsonFile>) => object): void {
  const path = join(dir, file);
  writeFileSync(path, JSON.stringify(change(jsonFile.parse(JSON.parse(readFileSync(path, "utf8"))))));
}

const run = (dir: string) => runGate(stubConnect("baseline"), dir);

describe("runGate", () => {
  it("passes on an unchanged copy", async () => {
    expect((await run(copy())).pass).toBe(true);
  });

  it("fails a ranking that answers backwards, in every mode", async () => {
    const result = await runGate(stubConnect("reversed"));
    const changed = result.lines.filter((line) => line.startsWith("  ")).map((line) => line.trim().split("/")[0]);
    expect(result.pass).toBe(false);
    expect(new Set(changed)).toEqual(new Set(["hybrid", "vector", "keyword"]));
  });

  it.each([
    ["rescored", "  hybrid/neg-01 (negative): best cosine changed: 0.806 → 0.826"],
    ["unreranked", "  hybrid/neg-01 (negative): reranked changed: true → false"],
    ["confident", "  hybrid/neg-01 (negative): low confidence changed: true → false"],
  ] as const)("fails a tier with equal lists and a changed signal: %s", async (variant, moved) => {
    const result = await runGate(stubConnect(variant));
    expect(result.pass).toBe(false);
    expect(result.lines).toContain("rerank-on: 0 of 303 lists changed; 1 confidence signal differs");
    expect(result.lines).toContain(moved);
  });

  it("tolerates a best cosine within 0.01 of the Baseline's", async () => {
    expect((await runGate(stubConnect("nudged"))).pass).toBe(true);
  });

  it("counts the lists of a Baseline: one lost list fails the tier", async () => {
    const dir = copy();
    edit(dir, "baseline/hash.json", (data) => ({ ...data, perQuery: data.perQuery.slice(1) }));
    const result = await run(dir);
    expect(result.pass).toBe(false);
    expect(result.lines[0]).toBe("hash: not run: the Baseline holds 338 lists, not 339");
  });

  it("fails a tier whose Baseline was frozen on another golden set", async () => {
    const dir = copy();
    edit(dir, "baseline/rerank-off.json", (data) => ({ ...data, meta: { goldenSetHash: "sha256:0" } }));
    const result = await run(dir);
    expect(result.pass).toBe(false);
    expect(result.lines).toContain("rerank-off: not run: the Baseline was frozen on another golden set");
  });

  it("says which Baseline is missing", async () => {
    const dir = copy();
    rmSync(join(dir, "baseline", "rerank-on.json"));
    const result = await run(dir);
    expect(result.pass).toBe(false);
    expect(result.lines).toContain("rerank-on: not run: the Baseline baseline/rerank-on.json is missing");
  });

  it("says that the corpus is missing", async () => {
    const dir = copy();
    rmSync(join(dir, "corpus"), { recursive: true });
    const result = await run(dir);
    expect(result.pass).toBe(false);
    expect(result.lines[0]).toMatch(/^the corpus or the golden set cannot be read: .*corpus/);
    expect(result.lines.at(-1)).toBe("eval gate: FAIL");
  });
});
