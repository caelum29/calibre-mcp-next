// A PR that closes a porting ticket gives each old path of its `### Old code` section a verdict: PR #310
// closed #24 with the widgets rewritten and `calibre_open_book` left out, and its body said neither (#314).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkOldCode, closedIssueNumbers } from "../../scripts/lib/old-code-check.mjs";

const REPOSITORY = "caelum29/calibre-mcp-next";
const ISSUE_24 = {
  number: 24,
  body: readFileSync(join(import.meta.dirname, "..", "fixtures", "issue-bodies", "24.txt"), "utf8"),
};
const VERDICTS =
  "`ported as is`, `ported with changes: <reason>`, `rewritten: <reason>` or `not ported: <reason or #N>`";

const BULLETS = [
  "- `src/ui/board/`: ported with changes: data comes from widget_handle instead of rpc.js",
  "- `src/ui/card/`: rewritten: the card reads one handle",
  "- `src/ui/board-html.ts`: ported as is",
  "- `src/ui/card-html.ts`: ported as is",
  "- `src/tools/calibre_board_data.ts`: rewritten: handles, not the cache",
  "- `src/tools/calibre_open_book.ts`: not ported: #312",
  "- `src/tools/board-meta.ts`: ported with changes: new tool names",
  "- `src/ui/board-cache.ts`: not ported: the ticket excludes it",
];

const bodyWith = (...bullets: string[]) =>
  `## Summary\n\nCloses #24.\n\n## Old code\n\n${bullets.join("\n")}\n\n## Left undone\n\nnone\n`;

const crlf = (text: string) => text.replaceAll("\n", "\r\n");

/** An issue whose `### Old code` section holds `text`. */
const issue = (text: string, number = 7) => ({ number, body: `### Slice\nRead\n\n### Old code\n${text}\n` });

/** The check of `bullets` against an issue that names `src/a.ts`. */
const check = (...bullets: string[]) => checkOldCode(bodyWith(...bullets), [issue("`src/a.ts`")]);

const missing = (path: string) =>
  `\`## Old code\` has no bullet for \`${path}\`: add \`- \`${path}\`: <verdict>\`, the verdict one of ${VERDICTS}.`;
const noVerdict = (path: string) =>
  `\`## Old code\` bullet for \`${path}\` has no valid verdict: after \`${path}\` and a colon write ${VERDICTS}.`;

describe("checkOldCode: #24's Old code section (#314)", () => {
  it("passes a body with all eight old paths and their verdicts", () => {
    expect(checkOldCode(bodyWith(...BULLETS), [ISSUE_24])).toEqual({ ok: true });
  });

  it("fails a body without the section, naming the issue, its eight paths and the verdicts", () => {
    const paths = BULLETS.map((bullet) => bullet.split("`")[1]);
    expect(checkOldCode("## Summary\n\nCloses #24.\n", [ISSUE_24])).toEqual({
      ok: false,
      problems: [
        `\`## Old code\` is missing: this body closes #24, whose \`### Old code\` section names old paths, so add the section with one bullet for each of ${paths.map((path) => `\`${path}\``).join(", ")}, as \`- \`<path>\`: <verdict>\`, the verdict one of ${VERDICTS}.`,
      ],
    });
  });

  it("fails a body without the calibre_open_book bullet, naming that path alone", () => {
    const bullets = BULLETS.filter((bullet) => !bullet.includes("calibre_open_book"));
    expect(checkOldCode(bodyWith(...bullets), [ISSUE_24])).toEqual({
      ok: false,
      problems: [missing("src/tools/calibre_open_book.ts")],
    });
  });
});

describe("checkOldCode: what an old path is (#314)", () => {
  it("asks no bullet for the repository, the commit, a parameter or a slashed word without an extension", () => {
    const text = "`caelum29/calibre-mcp` at `dfe9a8e`: `mode=fts`, `changes`, `board.ts`, `src/ui`";
    expect(checkOldCode("Closes #7", [issue(text)])).toEqual({ ok: true });
  });

  it("reads no path outside the section, which ends at the next heading of any level", () => {
    const body = "`src/a.ts`\n\n### Old code\nNone.\n\n#### Notes\n`src/b.ts`\n\n### Old issues\n`src/c.ts`\n";
    expect(checkOldCode("Closes #7", [{ number: 7, body }])).toEqual({ ok: true });
  });

  it("passes an issue without the section, and no issue", () => {
    expect(checkOldCode("Closes #7", [{ number: 7, body: "## Problem\n\n`src/a.ts` is slow." }])).toEqual({ ok: true });
    expect(checkOldCode("Refs #7", [])).toEqual({ ok: true });
  });

  it("compares paths as written, and a directory covers itself only", () => {
    const result = checkOldCode(bodyWith("- `src/ui/`: ported as is"), [issue("`src/ui/`, `src/ui/a.ts`, `src/UI/`")]);
    expect(result).toEqual({ ok: false, problems: [missing("src/ui/a.ts"), missing("src/UI/")] });
  });

  it("asks one bullet for a path two closed issues name, and for one named twice", () => {
    const issues = [issue("`src/a.ts` and `src/a.ts`", 7), issue("`src/a.ts`", 8)];
    expect(checkOldCode(bodyWith("- `src/a.ts`: ported as is"), issues)).toEqual({ ok: true });
    expect(checkOldCode(bodyWith("none"), issues)).toEqual({ ok: false, problems: [missing("src/a.ts")] });
  });

  it("names each closed issue that has old paths when the section is missing", () => {
    const issues = [issue("`src/a.ts`", 7), issue("nothing", 8), issue("`src/b.ts`", 9)];
    expect(checkOldCode("Closes #7, closes #8, closes #9", issues)).toEqual({
      ok: false,
      problems: [expect.stringContaining("this body closes #7, #9, whose")],
    });
  });

  it("reads an issue and a body from GitHub's web form, with CRLF line ends", () => {
    const { number, body } = issue("`src/a.ts`\n\n### Next\n`src/b.ts`");
    const result = checkOldCode(crlf(bodyWith("- `src/a.ts`: ported as is")), [{ number, body: crlf(body) }]);
    expect(result).toEqual({ ok: true });
  });
});

describe("checkOldCode: the verdict of a bullet (#314)", () => {
  it.each([
    "- `src/a.ts`: ported as is",
    "* `src/a.ts`: ported as is.",
    "- `src/a.ts`: ported as is\n  `pnpm port:check`: 0 lines missing",
    "- `src/a.ts`: Rewritten: the port has no cache",
    "- `src/a.ts`: not ported: #312",
    "- `src/a.ts`: ported with changes:\n  the reason on the next line",
  ])("passes %j", (bullet) => {
    expect(check(bullet)).toEqual({ ok: true });
  });

  it.each([
    "- `src/a.ts`",
    "- `src/a.ts`:",
    "- `src/a.ts`: done",
    "- `src/a.ts` ported as is",
    "- `src/a.ts`: ported as is, except the header",
    "- `src/a.ts`: ported with changes",
    "- `src/a.ts`: ported with changes:",
    "- `src/a.ts`: rewritten:",
    "- `src/a.ts`: not ported:  ",
    "- `src/a.ts`: rewritten:\n\nA paragraph below the list.",
    "- `src/a.ts`: not ported: <!-- why? -->",
  ])("fails %j", (bullet) => {
    expect(check(bullet)).toEqual({ ok: false, problems: [noVerdict("src/a.ts")] });
  });

  it.each(["  - `src/a.ts`: ported as is", "- The file `src/a.ts`: ported as is", "`src/a.ts`: ported as is"])(
    "does not count %j, which is no top-level bullet that starts with the path",
    (line) => {
      expect(check("- `src/z.ts`: rewritten: x", line)).toEqual({ ok: false, problems: [missing("src/a.ts")] });
    },
  );

  it("allows a bullet for a path the issue does not name", () => {
    expect(check("- `src/a.ts`: ported as is", "- `src/extra.ts`: ported as is")).toEqual({ ok: true });
  });

  it("fails the second of two bullets for one path when it has no verdict", () => {
    const result = check("- `src/a.ts`: ported as is", "- `src/a.ts`: maybe");
    expect(result).toEqual({ ok: false, problems: [noVerdict("src/a.ts")] });
  });

  it("ends the section at the next `## ` heading and at a footer's thematic break", () => {
    for (const end of ["## Notes", "---"]) {
      const body = `Closes #7\n\n## Old code\n\n${end}\n\n- \`src/a.ts\`: ported as is\n`;
      expect(checkOldCode(body, [issue("`src/a.ts`")])).toEqual({ ok: false, problems: [missing("src/a.ts")] });
    }
  });
});

describe("closedIssueNumbers (#314)", () => {
  it.each([
    ["Closes #24", [24]],
    ["Closes #24, fixes #7. Resolves: #24", [24, 7]],
    ["Closes Caelum29/calibre-mcp-next#24 and closes #24", [24]],
    ["Refs #24", []],
    ["Part of #24. Closes #24", []],
    ["This does not close #24 yet", []],
    ["Closes other/repo#24", []],
    ["Closes caelum29/calibre-mcp#24", []],
    ["", []],
  ])("reads %j", (body, numbers) => {
    expect(closedIssueNumbers(body, REPOSITORY)).toEqual(numbers);
  });
});

describe("the Old code check: mutants (#314)", () => {
  it("reads this repository's qualified reference in any case", () => {
    expect(closedIssueNumbers("Closes Caelum29/Calibre-MCP-next#24", REPOSITORY)).toEqual([24]);
  });

  it("reads no path in a comment, and a heading with a comment after it", () => {
    const body = "### Old code <!-- dfe9a8e -->\n`src/a.ts`\n<!-- `src/b.ts` -->\n";
    const result = checkOldCode(bodyWith("- `src/z.ts`: ported as is"), [{ number: 7, body }]);
    expect(result).toEqual({ ok: false, problems: [missing("src/a.ts")] });
  });
});
