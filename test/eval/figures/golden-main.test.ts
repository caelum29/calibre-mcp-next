// `pnpm figures:golden`: the section it prints, its exit code, and the local tier that its variable turns on.
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { goldenRunProblems } from "../../../scripts/lib/figures-golden-check.mjs";
import { tempDir, write } from "../../hooks/temp-repo.js";
import { fromBookFiles, type ExtractedFigure } from "./extraction.js";
import { goldenMain, LOCAL_TIER_ENV } from "./golden-main.js";

const entry = { label: "3.2", caption: "A kettle", page: 7, box: [100, 100, 200, 200] } satisfies ExtractedFigure;
const CLEAN = { found: true, caption: "exact", crop: "ok", entries: "ok" } as const;
const set = {
  books: [
    {
      library: "Kitchen",
      book: 5,
      format: "pdf" as const,
      file: "kettles.pdf",
      figures: [{ n: 1, ...entry, entries: 1, old: CLEAN, frozen: CLEAN }],
      negativePages: [],
    },
  ],
};
const PASS = "Open tier: PASS, every verdict as frozen: 1 of 1 Golden figures clean, 0 of 0 negative pages empty";
const LOCAL = "Local tier: 1 of 1 Golden figures clean, before 1 of 1: 0 worse and 0 better";

/** The command over a made-up open tier, its extraction answering `found`, with the local set of `files`. */
async function golden({ argv = [] as string[], found = [entry] as ExtractedFigure[], local = "" } = {}) {
  const root = tempDir();
  write(root, "kettles.pdf", "%PDF");
  write(root, "local.json", JSON.stringify(set));
  write(root, "broken.json", "{}");
  write(root, "answers.json", JSON.stringify({ books: [{ library: "Kitchen", book: 5, figures: [entry] }] }));
  write(root, "other.json", JSON.stringify({ books: [{ library: "Cellar", book: 5, figures: [entry] }] }));
  const { code, text } = await goldenMain(
    argv.map((arg) => (arg.endsWith(".json") ? join(root, arg) : arg)),
    {
      open: { set, root },
      connected: fromBookFiles(() => Promise.resolve(found)),
      env: local === "" ? {} : { [LOCAL_TIER_ENV]: join(root, local) },
    },
  );
  return { code, text, lines: text.split("\n"), root };
}

describe("pnpm figures:golden", () => {
  it("prints the section with the open tier alone while the variable is unset", async () => {
    expect(await golden()).toMatchObject({ code: 0, text: `## Figures golden set\n\n${PASS}\n` });
  });

  it("adds the local table when the variable names the local set", async () => {
    const { code, lines } = await golden({ local: "local.json" });
    expect([code, lines.slice(0, 6)]).toEqual([0, ["## Figures golden set", "", PASS, "", LOCAL, ""]]);
  });

  it("prints what the merge-ready check accepts", async () => {
    const { text } = await golden({ local: "local.json" });
    expect(goldenRunProblems(`## Summary\n\nx\n\n${text}`, ["src/domain/figures/captions.ts"])).toEqual([]);
  });

  it("exits 1 when the open tier fails", async () => {
    expect((await golden({ found: [] })).code).toBe(1);
  });

  it("says why a local set cannot be read, and leaves the exit code to the open tier", async () => {
    const { code, text, root } = await golden({ local: "broken.json" });
    expect([code, text]).toEqual([
      0,
      expect.stringContaining(`Local tier: skipped: ${LOCAL_TIER_ENV} names ${root}/broken.json, which is no set: `),
    ]);
  });

  it("scores recorded answers in place of the connected extraction", async () => {
    expect(await golden({ argv: ["--answers", "answers.json"], found: [] })).toMatchObject({ code: 0 });
  });

  it("prints recorded answers under a heading the merge-ready check does not accept", async () => {
    const { text, lines } = await golden({ argv: ["--answers", "answers.json"], local: "local.json" });
    expect(lines.slice(0, 3)).toEqual(["## Figures golden set, recorded answers", "", PASS]);
    expect(goldenRunProblems(text, ["src/domain/figures/captions.ts"])).toHaveLength(2);
  });

  it("skips a tier whose Book the recorded answers do not hold", async () => {
    const { code, lines } = await golden({ argv: ["--answers", "other.json"] });
    expect([code, lines[2]]).toEqual([1, "Open tier: skipped: the recorded answers hold no Kitchen 5"]);
  });

  it("reads several files of answers", async () => {
    const argv = ["--answers", "other.json", "--answers", "answers.json"];
    expect(await golden({ argv, found: [] })).toMatchObject({ code: 0 });
  });
});
