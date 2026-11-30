// `pnpm mutate` mutates the lines a branch changed and names the survivors on them (retro 6): agents
// wrote their own diff-hunk filters seven times, and a layout move made 108 renamed files count.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  branchLines,
  changedLines,
  MUTATED_DIRS,
  mutateTargets,
  recheckedSurvivors,
  recheckTargets,
  survivorsOn,
} from "../../scripts/lib/changed-lines.mjs";

const EDITED = `diff --git a/src/app/a.ts b/src/app/a.ts
index 1111111..2222222 100644
--- a/src/app/a.ts
+++ b/src/app/a.ts
@@ -3 +3 @@ import x
-const a = 1;
+const a = 2;
@@ -10,0 +11,3 @@ export function f() {
+  one();
+  two();
+  three();
@@ -20,2 +23,0 @@ export function g() {
-  gone();
-  gone();
`;

const RENAMED = `diff --git a/src/domain/x.ts b/src/domain/book/x.ts
similarity index 100%
rename from src/domain/x.ts
rename to src/domain/book/x.ts
diff --git a/src/domain/y.ts b/src/domain/book/y.ts
similarity index 96%
rename from src/domain/y.ts
rename to src/domain/book/y.ts
index 3333333..4444444 100644
--- a/src/domain/y.ts
+++ b/src/domain/book/y.ts
@@ -2 +2 @@
-import { k } from "./k.js";
+import { k } from "../k.js";
`;

const ADDED_AND_DELETED = `diff --git a/src/app/new.ts b/src/app/new.ts
new file mode 100644
index 0000000..5555555
--- /dev/null
+++ b/src/app/new.ts
@@ -0,0 +1,4 @@
+// header
+export const n = 1;
+export const m = 2;
+export const o = 3;
diff --git a/src/app/old.ts b/src/app/old.ts
deleted file mode 100644
index 6666666..0000000
--- a/src/app/old.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-export const old = 1;
-export const older = 2;
`;

describe("changedLines", () => {
  it("takes each hunk's new lines, and none from a hunk that only deletes", () => {
    expect(changedLines(EDITED)).toEqual({
      "src/app/a.ts": [
        [3, 3],
        [11, 13],
      ],
    });
  });

  it("takes only the edited lines of a moved file, and nothing of a pure rename", () => {
    expect(changedLines(RENAMED)).toEqual({ "src/domain/book/y.ts": [[2, 2]] });
  });

  it("takes every line of a new file and nothing of a deleted one", () => {
    expect(changedLines(ADDED_AND_DELETED)).toEqual({ "src/app/new.ts": [[1, 4]] });
  });

  it("is empty for an empty diff", () => {
    expect(changedLines("")).toEqual({});
  });
});

describe("mutateTargets", () => {
  it("names each changed range as Stryker's file:start-end", () => {
    expect(
      mutateTargets({
        "src/app/a.ts": [
          [3, 3],
          [11, 13],
        ],
        "src/app/new.ts": [[1, 4]],
      }),
    ).toEqual(["src/app/a.ts:3-3", "src/app/a.ts:11-13", "src/app/new.ts:1-4"]);
  });
});

const mutant = (line: number, status: string) => ({
  id: String(line),
  mutatorName: "ConditionalExpression",
  replacement: "true",
  status,
  location: { start: { line, column: 5 }, end: { line, column: 9 } },
});

describe("survivorsOn", () => {
  const report = {
    files: {
      "src/app/a.ts": {
        mutants: [mutant(3, "Survived"), mutant(5, "Survived"), mutant(12, "NoCoverage"), mutant(13, "Killed")],
      },
      "src/app/other.ts": { mutants: [mutant(3, "Survived")] },
    },
  };

  it("lists the surviving and uncovered mutants on changed lines, and none elsewhere", () => {
    expect(
      survivorsOn(report, {
        "src/app/a.ts": [
          [3, 3],
          [11, 13],
        ],
      }),
    ).toEqual([
      {
        file: "src/app/a.ts",
        line: 3,
        endLine: 3,
        column: 5,
        status: "Survived",
        mutator: "ConditionalExpression",
        replacement: "true",
      },
      {
        file: "src/app/a.ts",
        line: 12,
        endLine: 12,
        column: 5,
        status: "NoCoverage",
        mutator: "ConditionalExpression",
        replacement: "true",
      },
    ]);
  });

  it("matches a report that keys its files by absolute path", () => {
    const absolute = { files: { "/repo/src/app/a.ts": report.files["src/app/a.ts"] } };
    expect(survivorsOn(absolute, { "src/app/a.ts": [[12, 12]] })).toEqual([
      expect.objectContaining({ file: "src/app/a.ts", line: 12, status: "NoCoverage" }),
    ]);
  });
});

describe("survivorsOn with Timeout mutants (#168)", () => {
  const report = {
    files: { "src/app/a.ts": { mutants: [mutant(5, "Timeout"), mutant(12, "Timeout"), mutant(13, "Killed")] } },
  };

  it("lists a Timeout mutant on a changed line with its status, and none outside the ranges", () => {
    expect(survivorsOn(report, { "src/app/a.ts": [[11, 13]] })).toEqual([
      expect.objectContaining({ file: "src/app/a.ts", line: 12, status: "Timeout" }),
    ]);
  });
});

const survivor = (file: string, line: number, status: string) => ({
  file,
  line,
  column: 5,
  status,
  mutator: "ConditionalExpression",
  replacement: "true",
});

describe("recheckTargets", () => {
  it("names one file:line-line per line holding a Timeout mutant, de-duplicated", () => {
    expect(
      recheckTargets([
        survivor("src/app/a.ts", 12, "Timeout"),
        { ...survivor("src/app/a.ts", 12, "Timeout"), column: 9 },
        survivor("src/app/a.ts", 3, "Survived"),
        survivor("src/app/b.ts", 4, "Timeout"),
      ]),
    ).toEqual(["src/app/a.ts:12-12", "src/app/b.ts:4-4"]);
  });

  it("is empty when no mutant timed out", () => {
    expect(recheckTargets([survivor("src/app/a.ts", 3, "NoCoverage")])).toEqual([]);
  });
});

describe("recheckedSurvivors", () => {
  it("replaces the first run's survivors on the re-checked lines with the second run's", () => {
    const first = [
      survivor("src/app/a.ts", 3, "Survived"),
      survivor("src/app/a.ts", 12, "Timeout"),
      { ...survivor("src/app/a.ts", 12, "Survived"), column: 1 },
      survivor("src/app/b.ts", 4, "Timeout"),
      survivor("src/app/b.ts", 7, "Timeout"),
    ];
    const second = [survivor("src/app/a.ts", 12, "Survived"), survivor("src/app/b.ts", 7, "Timeout")];
    expect(recheckedSurvivors(first, second)).toEqual([
      survivor("src/app/a.ts", 3, "Survived"),
      survivor("src/app/a.ts", 12, "Survived"),
      survivor("src/app/b.ts", 7, "Timeout"),
    ]);
  });
});

describe("#168 mutants", () => {
  it("takes no hunk from an added line that only quotes a hunk header", () => {
    expect(changedLines("+++ b/src/app/a.ts\n@@ -1 +1 @@\n+// @@ -1 +9,3 @@\n")).toEqual({ "src/app/a.ts": [[1, 1]] });
  });

  it("takes no hunk before the first file header, and counts a hunk of ten lines or more", () => {
    expect(changedLines("@@ -1 +1 @@\n+++ b/src/app/a.ts\n@@ -1,0 +2,12 @@\n")).toEqual({ "src/app/a.ts": [[2, 13]] });
  });

  it("drops the second run's mutants off the re-checked lines", () => {
    const first = [survivor("src/app/a.ts", 12, "Timeout")];
    expect(
      recheckedSurvivors(first, [survivor("src/app/a.ts", 12, "Survived"), survivor("src/app/a.ts", 30, "Survived")]),
    ).toEqual([survivor("src/app/a.ts", 12, "Survived")]);
  });
});

const spanning = (line: number, endLine: number, status: string) => ({
  ...survivor("src/app/a.ts", line, status),
  endLine,
});

describe("re-checking a mutant that spans lines (#168 review)", () => {
  it("reaches the last line of every survivor starting on a timed-out line, since Stryker mutates only whole mutants", () => {
    expect(
      recheckTargets([spanning(12, 15, "Timeout"), spanning(12, 18, "Survived"), spanning(20, 30, "Survived")]),
    ).toEqual(["src/app/a.ts:12-18"]);
  });

  it("reports a survivor's last line from the Stryker report", () => {
    const report = {
      files: {
        "src/app/a.ts": {
          mutants: [
            { ...mutant(12, "Timeout"), location: { start: { line: 12, column: 5 }, end: { line: 15, column: 1 } } },
          ],
        },
      },
    };
    expect(survivorsOn(report, { "src/app/a.ts": [[12, 12]] })).toEqual([
      expect.objectContaining({ line: 12, endLine: 15 }),
    ]);
  });
});

// #212 and #213 changed only scripts/lib and had to pass `--mutate` by hand, so with no `--mutate`
// `pnpm mutate` takes the changed lines of src/ .ts and scripts/lib/ .mjs files (#228, ADR-0032).
const ACROSS_SCOPES = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-const a = 1;
+const a = 2;
diff --git a/scripts/lib/b.mjs b/scripts/lib/b.mjs
--- a/scripts/lib/b.mjs
+++ b/scripts/lib/b.mjs
@@ -4,0 +5,2 @@
+const b = 1;
+const c = 2;
diff --git a/scripts/c.mjs b/scripts/c.mjs
--- a/scripts/c.mjs
+++ b/scripts/c.mjs
@@ -1 +1 @@
-run(1);
+run(2);
diff --git a/test/d.test.ts b/test/d.test.ts
--- a/test/d.test.ts
+++ b/test/d.test.ts
@@ -1 +1 @@
-it("x");
+it("y");
`;

const STRYKER_CONFIG = join(import.meta.dirname, "..", "..", "stryker.config.json");

describe("branchLines", () => {
  it("takes the changed lines of src/ .ts and scripts/lib/ .mjs files, and no entry point or test", () => {
    expect(branchLines(ACROSS_SCOPES, {})).toEqual({ "src/a.ts": [[1, 1]], "scripts/lib/b.mjs": [[5, 6]] });
  });

  it("takes every line of an untracked file in scope, and none outside it", () => {
    expect(
      branchLines("", { "scripts/lib/new.mjs": 3, "src/new.ts": 2, "scripts/new.mjs": 4, "test/new.test.ts": 5 }),
    ).toEqual({ "scripts/lib/new.mjs": [[1, 3]], "src/new.ts": [[1, 2]] });
  });

  it("leaves out type declarations and other files in scope", () => {
    const untracked = { "scripts/lib/b.d.mts": 3, "src/notes.md": 2, "src/x.tsx": 1, "lib/scripts/lib/c.mjs": 1 };
    expect(branchLines("", untracked)).toEqual({});
  });

  it("names the folders it diffs, which stryker.config.json mutates too", () => {
    const config = z.object({ mutate: z.array(z.string()) }).parse(JSON.parse(readFileSync(STRYKER_CONFIG, "utf8")));
    expect(MUTATED_DIRS).toEqual(["src", "scripts/lib"]);
    expect(config.mutate).toEqual(["src/**/*.ts", "scripts/lib/**/*.mjs"]);
  });
});
