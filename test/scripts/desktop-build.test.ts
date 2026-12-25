// The rules of `pnpm desktop [<ref>]` and the SessionStart warnings (#313): Claude Desktop runs the
// main checkout's dist/main.js, and hooks run the main checkout's files, so a session must not work
// there and must hear when that build is behind origin/main.
import { describe, expect, it } from "vitest";
import {
  behindWarning,
  desktopRef,
  dirtyRefusal,
  isMainCheckout,
  skillsWarning,
} from "../../scripts/lib/desktop-build.mjs";

const USAGE = "usage: pnpm desktop [<ref>]";

describe("desktopRef", () => {
  it("builds origin/main when no ref is given", () => {
    expect(desktopRef([])).toEqual({ ref: "origin/main" });
  });

  it("builds the one ref given", () => {
    expect(desktopRef(["origin/feat/313-desktop"])).toEqual({ ref: "origin/feat/313-desktop" });
  });

  it.each([
    ["two refs", ["origin/main", "origin/feat/x"]],
    ["an option, which git would read as one", ["--force"]],
    ["an empty ref", [""]],
  ])("refuses %s with the usage line", (_label, argv) => {
    expect(desktopRef(argv)).toEqual({ usage: USAGE });
  });
});

describe("dirtyRefusal", () => {
  it("lets a clean main checkout through", () => {
    expect(dirtyRefusal("", "/Users/artem/calibre-mcp-next")).toBeUndefined();
  });

  it("lets through output with only a line end", () => {
    expect(dirtyRefusal("\n", "/Users/artem/calibre-mcp-next")).toBeUndefined();
  });

  it("names the count of modified and untracked paths and the main checkout", () => {
    expect(dirtyRefusal(" M README.md\n?? notes.md\n", "/Users/artem/calibre-mcp-next")).toBe(
      "pnpm desktop: /Users/artem/calibre-mcp-next has 2 uncommitted or untracked paths; commit or remove them there first. Nothing was fetched or switched.",
    );
  });

  it("says path for one", () => {
    expect(dirtyRefusal("?? notes.md\n", "/repo")).toBe(
      "pnpm desktop: /repo has 1 uncommitted or untracked path; commit or remove them there first. Nothing was fetched or switched.",
    );
  });
});

describe("isMainCheckout", () => {
  it("is true for the folder that holds the shared git dir", () => {
    expect(isMainCheckout("/repo", "/repo/.git")).toBe(true);
  });

  it("is false for a Claude Code worktree under .claude/worktrees/", () => {
    expect(isMainCheckout("/repo/.claude/worktrees/x", "/repo/.git")).toBe(false);
  });

  it("is false for a worktree outside the main checkout", () => {
    expect(isMainCheckout("/wt2", "/repo/.git")).toBe(false);
  });

  it("compares resolved paths", () => {
    expect(isMainCheckout("/repo/", "/repo/sub/../.git/")).toBe(true);
  });
});

describe("behindWarning", () => {
  it("says nothing when the main checkout is at origin/main", () => {
    expect(behindWarning(0, "f6f07fe")).toBeUndefined();
  });

  // retro 19: the main checkout sat at 0881bc1, 13 commits behind, and ran old hooks all day
  it("names the count and the sha the hooks run from", () => {
    expect(behindWarning(13, "0881bc1")).toBe(
      "main checkout is 13 commits behind origin/main; hooks and skills run from 0881bc1: ask Artem to run `pnpm desktop`",
    );
  });

  it("says commit for one", () => {
    expect(behindWarning(1, "0881bc1")).toBe(
      "main checkout is 1 commit behind origin/main; hooks and skills run from 0881bc1: ask Artem to run `pnpm desktop`",
    );
  });
});

// `git ls-tree -d <rev> .claude/skills/`
const tree = (skills: Record<string, string>) =>
  Object.entries(skills)
    .map(([name, sha]) => `040000 tree ${sha}\t.claude/skills/${name}`)
    .join("\n");

describe("skillsWarning", () => {
  it("says nothing when both sides have the same skills", () => {
    expect(skillsWarning(tree({ tdd: "a1" }), tree({ tdd: "a1" }))).toBeUndefined();
  });

  it("says nothing when neither side has skills", () => {
    expect(skillsWarning("", "")).toBeUndefined();
  });

  it("names added, changed and removed skills by name", () => {
    expect(
      skillsWarning(tree({ tdd: "a1", gone: "c3", pr: "d4" }), tree({ tdd: "b2", pr: "d4", fresh: "e5" })),
    ).toContain("differ from origin/main: fresh (added), gone (removed), tdd (changed). ");
  });
});
