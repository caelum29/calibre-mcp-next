// GitHub closes #N on any closing keyword in a PR body, negated or not: PR #208's "It does not close
// #31 yet" closed #31 at merge. The PR title check fails such a body and names `Refs #N` (#213).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPrBody } from "../../scripts/lib/pr-body-check.mjs";

const fix = (ref: string) =>
  `${ref}: for a partial PR write \`Refs ${ref}\`; GitHub closes ${ref} on any \`close ${ref}\`, negated or not.`;

const failsOn = (body: string, ...refs: string[]) =>
  expect(checkPrBody(body)).toEqual({ ok: false, problems: refs.map(fix) });

describe("checkPrBody", () => {
  it("fails PR #208's body, which closed #31 while saying it did not", () => {
    failsOn(
      "Write 1 of ADR-0025. Part of #31. It does not close #31 yet: Settle 3 (GUI edit dialog) is waiting on Artem's run in the GUI.",
      "#31",
    );
  });

  it.each(["Closes #31", "Refs #31", "Part of #31", "Part of #31. Closes #32."])("passes %j", (body) => {
    expect(checkPrBody(body)).toEqual({ ok: true });
  });

  it.each(["", undefined])("passes an empty or missing body (%j)", (body) => {
    expect(checkPrBody(body)).toEqual({ ok: true });
  });

  it.each([
    "This won't fix #5.",
    "It never closes #5.",
    "It does not resolve: #5.",
    "Does NOT Close #5",
    "isn’t fixing… no, isn’t fixed #5",
  ])("fails a closing keyword with a negation in the three words before it: %j", (body) => {
    failsOn(body, "#5");
  });

  it("fails only the negated reference when another is closed in the same sentence", () => {
    failsOn("This doesn't fix #12, but closes #13", "#12");
  });

  it("passes a negation four words before the keyword", () => {
    expect(checkPrBody("Not that this one fixes #5, it does.")).toEqual({ ok: true });
  });

  it.each(["It won't really ever fix #5", "This *not* closes #5", "It cannot close #5"])(
    "fails a negation at the window's edge, in markdown emphasis, or inside a word: %j",
    (body) => {
      failsOn(body, "#5");
    },
  );

  it.each(["Nothing is not done here. Closes #5", "Is it done? Not yet!\nCloses #5", "It does not leak.\n\nCloses #5"])(
    "passes a negation that ends its sentence before the keyword: %j",
    (body) => {
      expect(checkPrBody(body)).toEqual({ ok: true });
    },
  );

  it("fails only the negated reference when a later keyword follows it", () => {
    failsOn("This does not close #5 closes #6", "#5");
  });

  it("passes a word that only ends like a negation", () => {
    expect(checkPrBody("Tie the knot, closes #5")).toEqual({ ok: true });
  });

  it.each(["Part of: #31. Closes #31", "Part\nof #31. Closes #31"])("fails %j on #31", (body) => {
    failsOn(body, "#31");
  });

  it("passes a word that only starts like a negation", () => {
    expect(checkPrBody("Notably, this closes #5")).toEqual({ ok: true });
  });

  it("fails `Part of #N` with a closing keyword for the same #N", () => {
    failsOn("Part of #31.\n\nFixes #31", "#31");
  });

  it("names an owner/repo reference as written", () => {
    failsOn("This does not close caelum29/calibre-mcp#4", "caelum29/calibre-mcp#4");
  });

  it("names each offending reference once, in the order the body has them", () => {
    failsOn("Part of #9. Won't close #8. Doesn't close #9. Never fixes #8.", "#8", "#9");
  });
});

// A PR that closes its issue lists what it left undone, each item with its follow-up issue: PR #220
// closed #32 while its prose kept an acceptance criterion for a later ticket (#228).
const PR_220 = readFileSync(join(import.meta.dirname, "..", "fixtures", "pr-bodies", "220.txt"), "utf8");
const PR_208 = readFileSync(join(import.meta.dirname, "..", "fixtures", "pr-bodies", "208.txt"), "utf8");

// a closing body with `## ` sections also lists its Deviations (#247); the Left undone tests add it as `none`
const DEVIATIONS = "\n\n## Deviations\n\nnone\n";

const missingDeviations = (refs: string) =>
  `\`## Deviations\` is missing or empty: this body closes ${refs}, so add the section with \`none\`, or one bullet per Deviation as AGENTS.md, "Decisions", defines it. What is not a Deviation goes under \`## Decisions\`, not here. Artem decides each Deviation before merge.`;

const missingSection = (refs: string) =>
  `\`## Left undone\` is missing or empty: this body closes ${refs}, so add the section with \`none\`, or one bullet per acceptance criterion or reviewer finding not done, each naming its follow-up issue (#N). A partial PR writes \`Refs ${refs}\` instead.`;

const bulletWithoutIssue = (bullet: string, refs: string) =>
  `\`## Left undone\` bullet names no follow-up issue: "${bullet}". File the follow-up issue and link it (#N), or write \`Refs ${refs}\` instead of closing ${refs}.`;

// #220's bullet without its "(#439)", which names the Old server's issue, not a follow-up here
const NOT_IN_THIS_PR =
  '**Not in this PR: write access in `calibre_status`.** Probing it needs a POST to `/cdb/cmd/set_metadata/999`, and no recording of its answers exists yet (403 refused, 404 "not available in version" allowed). Proposed as a follow-up ticket with its own recording run on the Mac.';

/** PR #220's body with its "Not in this PR" bullet moved under `## Left undone` as `bullet`. */
function pr220Moved(bullet: string): string {
  const original = PR_220.split("\n").find((line) => line.startsWith("- **Not in this PR"));
  if (original === undefined) throw new Error("PR #220 fixture lost its Not in this PR bullet");
  return PR_220.replace(`${original}\n`, "").replace(
    "## Test plan",
    `## Left undone\n\n- ${bullet}\n\n## Deviations\n\nnone\n\n## Test plan`,
  );
}

describe("checkPrBody: Left undone (#228)", () => {
  it("fails PR #220's body as merged, which closed #32 with no Left undone section", () => {
    expect(checkPrBody(PR_220)).toEqual({ ok: false, problems: [missingSection("#32"), missingDeviations("#32")] });
  });

  it("fails PR #220's body with its Not in this PR bullet under Left undone, quoting the bullet", () => {
    expect(checkPrBody(pr220Moved(NOT_IN_THIS_PR))).toEqual({
      ok: false,
      problems: [bulletWithoutIssue(NOT_IN_THIS_PR, "#32")],
    });
  });

  it("passes the same body once the bullet names its follow-up issue", () => {
    expect(checkPrBody(pr220Moved(`${NOT_IN_THIS_PR} Follow-up: #223.`))).toEqual({ ok: true });
  });

  it("fails PR #208's body only as before: its one closing keyword is negated", () => {
    expect(checkPrBody(PR_208)).toEqual({ ok: false, problems: [fix("#31")] });
  });

  it.each(["none", "None", "- none", "* NONE", "+ none"])("passes a closing body whose section is just %j", (none) => {
    expect(checkPrBody(`## Summary\n\nCloses #5.\n\n## Left undone\n\n${none}\n${DEVIATIONS}`)).toEqual({ ok: true });
  });

  it.each(["## Summary\n\nRefs #5.", "## Summary\n\nRefs #5.\n\n## Left undone\n\n- the GUI check"])(
    "passes a body with no closing keyword, with or without the section: %j",
    (body) => {
      expect(checkPrBody(body)).toEqual({ ok: true });
    },
  );

  it("passes a body with no `## ` heading, written outside the template", () => {
    expect(checkPrBody("Closes #31\n\nThe GUI check is not done.")).toEqual({ ok: true });
  });

  it("ends the section at the next `## ` heading", () => {
    const body =
      "## Summary\n\nCloses #5.\n\n## Left undone\n\n- the GUI check, #6\n\n## Test plan\n\n- ran pnpm check" +
      DEVIATIONS;
    expect(checkPrBody(body)).toEqual({ ok: true });
  });

  it("checks a section that ends the body, and reads its heading in any case", () => {
    expect(
      checkPrBody("## Summary\n\nFixes #5.\n\n## Deviations\n\nnone\n\n## left undone\n\n- the GUI check\n"),
    ).toEqual({
      ok: false,
      problems: [bulletWithoutIssue("the GUI check", "#5")],
    });
  });

  it.each([
    "- the GUI check, caelum29/calibre-mcp-next#6",
    "- the GUI check\n  follow-up: #6",
    "1. the GUI check (#6)\n   - asked Artem",
  ])("passes a bullet whose item holds an issue reference: %j", (section) => {
    expect(checkPrBody(`## Summary\n\nCloses #5.\n\n## Left undone\n\n${section}${DEVIATIONS}`)).toEqual({ ok: true });
  });

  it("fails every bullet with no issue reference, and one beside `none`", () => {
    const body =
      "## Summary\n\nCloses #5.\n\n## Left undone\n\n- none\n- the GUI check, #6\n* the recording" + DEVIATIONS;
    expect(checkPrBody(body)).toEqual({
      ok: false,
      problems: [bulletWithoutIssue("none", "#5"), bulletWithoutIssue("the recording", "#5")],
    });
  });

  it.each([
    "## Left undone\n\n<!-- `none`, or one bullet per criterion not done -->\n",
    "## Left undone\n\nNothing left.\n",
    "## Left undone",
  ])("fails a section with no bullet and no `none`: %j", (section) => {
    expect(checkPrBody(`## Summary\n\nCloses #5, fixes #6.\n\n## Deviations\n\nnone\n\n${section}`)).toEqual({
      ok: false,
      problems: [missingSection("#5, #6")],
    });
  });

  it("reports a negated closing keyword and the missing section together", () => {
    expect(checkPrBody(`## Summary\n\nThis doesn't fix #4. Closes #5.${DEVIATIONS}`)).toEqual({
      ok: false,
      problems: [fix("#4"), missingSection("#5")],
    });
  });
});

describe("checkPrBody: Left undone in a body from GitHub's web form", () => {
  it("passes `none` between CRLF line ends", () => {
    expect(
      checkPrBody(
        "## Summary\r\n\r\nCloses #5.\r\n\r\n## Left undone\r\n\r\nnone\r\n\r\n## Deviations\r\n\r\nnone\r\n",
      ),
    ).toEqual({ ok: true });
  });

  it("quotes a bullet without its CRLF line end", () => {
    expect(
      checkPrBody(
        "## Summary\r\n\r\nCloses #5.\r\n\r\n## Deviations\r\n\r\nnone\r\n\r\n## Left undone\r\n\r\n- the GUI check\r\n",
      ),
    ).toEqual({
      ok: false,
      problems: [bulletWithoutIssue("the GUI check", "#5")],
    });
  });

  it("fails a closing reference that a later sentence negates, and does not ask it for the section", () => {
    expect(checkPrBody("## Summary\n\nCloses #5. It does not close #5 yet.")).toEqual({
      ok: false,
      problems: [fix("#5")],
    });
  });
});

const closing = (section: string) =>
  `## Summary\n\nCloses #5.\n\n## Deviations\n\nnone\n\n## Left undone\n\n${section}`;

describe("checkPrBody: Left undone edge cases (#228 mutants)", () => {
  it.each(["<!-- the template's comment -->\nnone", "none <!-- nothing left -->", "none \n \n", "  none"])(
    "passes `none` beside a comment, blank lines or spaces: %j",
    (section) => {
      expect(checkPrBody(closing(section))).toEqual({ ok: true });
    },
  );

  it("quotes a bullet without its trailing spaces", () => {
    expect(checkPrBody(closing("- the GUI check   \n"))).toEqual({
      ok: false,
      problems: [bulletWithoutIssue("the GUI check", "#5")],
    });
  });

  it("does not ask for the section when a negated reference is closed again later", () => {
    expect(checkPrBody("## Summary\n\nWon't close #5. Closes #5.")).toEqual({ ok: false, problems: [fix("#5")] });
  });

  it("names a reference closed twice once, as first written", () => {
    expect(checkPrBody(`## Summary\n\nCloses Owner/Repo#4, closes owner/repo#4.${DEVIATIONS}`)).toEqual({
      ok: false,
      problems: [missingSection("Owner/Repo#4")],
    });
  });

  it("names a reference negated twice as first written", () => {
    expect(checkPrBody("Doesn't close Owner/Repo#4. Won't close owner/repo#4.")).toEqual({
      ok: false,
      problems: [fix("Owner/Repo#4")],
    });
  });
});

describe("checkPrBody: Left undone beside fenced blocks (#228 review)", () => {
  it("reads no heading inside a fenced block", () => {
    const body = `## Summary\n\nCloses #5.\n\n\`\`\`diff\n+## Left undone\n+none\n\`\`\`\n${DEVIATIONS}`;
    expect(checkPrBody(body)).toEqual({ ok: false, problems: [missingSection("#5")] });
  });

  it("does not end the section at a heading quoted in a fenced block", () => {
    const body =
      "## Summary\n\nCloses #5.\n\n## Deviations\n\nnone\n\n## Left undone\n\n- a #6\n\n~~~md\n## Test plan\n~~~\n\n- the GUI check\n";
    expect(checkPrBody(body)).toEqual({ ok: false, problems: [bulletWithoutIssue("the GUI check", "#5")] });
  });

  it("passes `none` beside a fenced block in the section", () => {
    expect(checkPrBody(closing("none\n\n```text\nrun log\n```\n"))).toEqual({ ok: true });
  });

  it("does not take a body whose only `## ` line is fenced as written with sections", () => {
    expect(checkPrBody("Closes #5.\n\n```md\n## Summary\n```\n")).toEqual({ ok: true });
  });
});

// Claude Code ends a PR body with a footer after the last section, so `## Left undone` held the
// footer's lines too and PR #230's own `none` failed in CI (#228)
const FOOTER = "\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_\n";

describe("checkPrBody: a footer after Left undone (#228 CI)", () => {
  it.each(["none", "- the GUI check, #6"])("passes %j followed by a thematic break and a footer", (section) => {
    expect(checkPrBody(`${closing(section)}${FOOTER}`)).toEqual({ ok: true });
  });

  it("fails a bullet without an issue before the footer, quoting the bullet alone", () => {
    expect(checkPrBody(`${closing("- the GUI check")}${FOOTER}`)).toEqual({
      ok: false,
      problems: [bulletWithoutIssue("the GUI check", "#5")],
    });
  });

  it.each(["***", "___", " - - -", "* * *", "-----"])("ends the section at the thematic break %j", (rule) => {
    expect(checkPrBody(`${closing("none")}\n\n${rule}\n\n🤖 Generated with Claude Code\n`)).toEqual({ ok: true });
  });

  it("fails a closing body with a footer and no Left undone section", () => {
    expect(checkPrBody(`## Summary\n\nCloses #5.${DEVIATIONS}${FOOTER}`)).toEqual({
      ok: false,
      problems: [missingSection("#5")],
    });
  });
});

// PR #231 decided a Deviation silently and wrote "Deferred to the tickets that adapt those modules"
// with no issue to pick the work up (retro 12, #247)
const PR_231 = readFileSync(join(import.meta.dirname, "..", "fixtures", "pr-bodies", "231.txt"), "utf8");
const PR_239 = readFileSync(join(import.meta.dirname, "..", "fixtures", "pr-bodies", "239.txt"), "utf8");

const deferredWithoutIssue = (item: string) =>
  `"deferred" item names no issue: "${item}". File the follow-up issue and link it (#N).`;

const PORTED_MODULES =
  "**Ported modules, 155** (`edition` 38, `normalize` 41, `filename-guess` 34, `add-probe` 20, `isbn` 11, `extract-isbn` 7, plus timeouts): characterization ports (ADR-0017). The old tests are what pinned this code, and many branches (Cyrillic ordinals, pubdate gaps, copy suffixes, author parentheticals) are reachable only through find_duplicates or recover_metadata cases this ticket does not port. Deferred to the tickets that adapt those modules.";

const withDeviations = (section: string) =>
  `## Summary\n\nCloses #5.\n\n## Left undone\n\nnone\n\n## Deviations\n\n${section}`;

describe("checkPrBody: Deviations (#247)", () => {
  it("fails PR #239's body as merged, which closed #34 with no Deviations section", () => {
    expect(checkPrBody(PR_239)).toEqual({ ok: false, problems: [missingDeviations("#34")] });
  });

  it.each(["none", "None", "- none", "- `MAX_BOOKS` 50, not asked for", "1. a fourth outcome\n2. a new code"])(
    "passes a closing body whose Deviations section is %j",
    (section) => {
      expect(checkPrBody(withDeviations(section))).toEqual({ ok: true });
    },
  );

  it.each(["", "<!-- `none`, or one bullet per value -->", "We kept the cap."])(
    "fails a Deviations section with no bullet and no `none`: %j",
    (section) => {
      expect(checkPrBody(withDeviations(section))).toEqual({ ok: false, problems: [missingDeviations("#5")] });
    },
  );

  it("passes a closing body with no `## ` heading, and a body that closes nothing, without the section", () => {
    expect(checkPrBody("Closes #5")).toEqual({ ok: true });
    expect(checkPrBody("## Summary\n\nRefs #5.")).toEqual({ ok: true });
  });

  it("ends the section at the next heading, at a footer, and reads no heading in a fence", () => {
    expect(checkPrBody(`${withDeviations("none")}\n## Test plan\n\n- ran it${FOOTER}`)).toEqual({ ok: true });
    expect(checkPrBody(`${withDeviations("")}${FOOTER}`)).toEqual({ ok: false, problems: [missingDeviations("#5")] });
    const fenced = "## Summary\n\nCloses #5.\n\n## Left undone\n\nnone\n\n```md\n## Deviations\nnone\n```\n";
    expect(checkPrBody(fenced)).toEqual({ ok: false, problems: [missingDeviations("#5")] });
  });

  it("reads the section between CRLF line ends", () => {
    const body = "## Summary\r\n\r\nCloses #5.\r\n\r\n## Left undone\r\n\r\nnone\r\n\r\n## deviations\r\n\r\nnone\r\n";
    expect(checkPrBody(body)).toEqual({ ok: true });
  });

  it("reports a missing Left undone before a missing Deviations", () => {
    expect(checkPrBody("## Summary\n\nCloses #5.")).toEqual({
      ok: false,
      problems: [missingSection("#5"), missingDeviations("#5")],
    });
  });
});

describe("checkPrBody: a deferred item names its issue (#247)", () => {
  // PR #231 predates the approval in its Frozen-test exception (#345), which the body check reads since #408
  it("fails PR #231's body on its Deferred item and its missing Deviations, not on its deferred items with a follow-up", () => {
    expect(checkPrBody(PR_231)).toEqual({
      ok: false,
      problems: [
        missingDeviations("#33"),
        deferredWithoutIssue(PORTED_MODULES),
        noApproval("test/domain/book/file-probe.test.ts"),
      ],
    });
  });

  it("passes PR #231's body once the item names an issue and the Deviations are listed", () => {
    const fixed = PR_231.replace("adapt those modules.", "adapt those modules (#250).")
      .replace("## Left undone", "## Deviations\n\n- a fourth outcome, `unconfirmed`\n\n## Left undone")
      .replace("is left as it is.", "is left as it is. Approved by Artem 2026-11-29: kind 3 yes");
    expect(checkPrBody(fixed)).toEqual({ ok: true });
  });

  it.each([
    "- deferred: the GUI check",
    "* The GUI check is Deferred.",
    "1. DEFERRED, see below",
    "- the run\n  - the GUI check, deferred to a later ticket",
    "- the run\n    1. deeper\n       - deferred: the recording",
  ])("fails a deferred list item with no issue, at any depth: %j", (list) => {
    const item =
      list
        .split("\n")
        .at(-1)
        ?.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "") ?? "";
    expect(checkPrBody(`${withDeviations("none")}\n\n## Test plan\n\n${list}\n`)).toEqual({
      ok: false,
      problems: [deferredWithoutIssue(item)],
    });
  });

  it.each([
    "- deferred: the GUI check, #6",
    "- deferred: the GUI check, caelum29/calibre-mcp-next#6",
    "- deferred: the GUI check\n  follow-up: #6",
    "- the run, deferred? no: done\n  #6",
    "- undeferred work\n- deferredness",
    "- the run #6\n  - deferred: the GUI check (#7)",
  ])("passes a deferred item that names an issue, or a word that only contains deferred: %j", (list) => {
    expect(checkPrBody(`${withDeviations("none")}\n\n## Test plan\n\n${list}\n`)).toEqual({ ok: true });
  });

  it("fails a nested deferred item whose parent names the issue, quoting the nested item", () => {
    const list = "- the run, #6\n  - deferred: the GUI check";
    expect(checkPrBody(`${withDeviations("none")}\n\n## Test plan\n\n${list}\n`)).toEqual({
      ok: false,
      problems: [deferredWithoutIssue("deferred: the GUI check")],
    });
  });

  it.each([
    "The GUI check is deferred.",
    "```text\n- deferred: the GUI check\n```",
    "<!-- - deferred: the GUI check -->",
  ])("ignores prose outside list items, fenced blocks and comments: %j", (text) => {
    expect(checkPrBody(`${withDeviations("none")}\n\n## Test plan\n\n${text}\n`)).toEqual({ ok: true });
  });

  it("checks no deferred item in a body that closes nothing", () => {
    expect(checkPrBody("## Summary\n\nRefs #5.\n\n- deferred: the GUI check")).toEqual({ ok: true });
  });

  it("quotes a deferred item without its CRLF line end", () => {
    const body = `${withDeviations("none")}\r\n\r\n## Test plan\r\n\r\n- deferred: the GUI check\r\n`;
    expect(checkPrBody(body)).toEqual({ ok: false, problems: [deferredWithoutIssue("deferred: the GUI check")] });
  });
});

const testPlan = (list: string) => `${withDeviations("none")}\n\n## Test plan\n\n${list}\n`;

describe("checkPrBody: deferred item edges (#247 mutants)", () => {
  it("ends a deferred item at a blank or whitespace-only line, so a later paragraph's issue does not count", () => {
    expect(checkPrBody(testPlan("- deferred: the GUI check\n   \nSee #6 for the rest."))).toEqual({
      ok: false,
      problems: [deferredWithoutIssue("deferred: the GUI check")],
    });
  });

  it.each(["- deferred: the GUI check   ", "- deferred: the GUI check<!-- see #6 -->"])(
    "quotes a deferred item without its trailing spaces or comment, whose issue does not count: %j",
    (list) => {
      expect(checkPrBody(testPlan(list))).toEqual({
        ok: false,
        problems: [deferredWithoutIssue("deferred: the GUI check")],
      });
    },
  );
});

// PR #254 wrote `none.` and then prose under both sections, and CI called them "missing or empty",
// which sent the reader to the wrong fix: `none` stands alone on its line (#266)
const noneWithMore = {
  Deviations:
    "`## Deviations` says `none` and then more text: `none` stands alone on its line. Move the explanation to `## Decisions`, or write bullets.",
  "Left undone":
    "`## Left undone` says `none` and then more text: `none` stands alone on its line. Move the explanation to `## Decisions`, or write one bullet per item not done, each naming its follow-up issue (#N).",
};

/** A closing body whose `section` holds `text` and whose other section is a lone `none`. */
function closingWith(section: keyof typeof noneWithMore, text: string): string {
  const deviations = section === "Deviations" ? text : "none";
  const leftUndone = section === "Left undone" ? text : "none";
  return `## Summary\n\nCloses #5.\n\n## Deviations\n\n${deviations}\n\n## Left undone\n\n${leftUndone}\n`;
}

const SECTIONS = ["Deviations", "Left undone"] as const;

describe("checkPrBody: `none` and then more text (#266)", () => {
  it("fails PR #254's body on both sections with the `none` stands alone message", () => {
    const body =
      "## Summary\n\nCloses #253.\n\n## Deviations\n\nnone. The rule name, `prettier`, stays as the hook had it.\n\n## Left undone\n\nnone. The stale-file deletion was not needed.\n";
    expect(checkPrBody(body)).toEqual({
      ok: false,
      problems: [noneWithMore["Left undone"], noneWithMore.Deviations],
    });
  });

  it.each(
    SECTIONS.flatMap((section) =>
      [
        "none. The cap stays at 50.",
        "none\n\nThe cap stays at 50, as the ticket asked.",
        "None: nothing to decide",
        "- none, the cap stays at 50",
        "none\nthe cap stays",
        "  none (the cap stays)\n<!-- the template's comment -->",
      ].map((text) => [section, text] as const),
    ),
  )("fails `## %s` holding %j with the `none` stands alone message", (section, text) => {
    expect(checkPrBody(closingWith(section, text))).toEqual({ ok: false, problems: [noneWithMore[section]] });
  });

  it.each(SECTIONS)("passes a lone `none`, and bullets that name their issues, in `## %s`", (section) => {
    expect(checkPrBody(closingWith(section, "none"))).toEqual({ ok: true });
    expect(checkPrBody(closingWith(section, "- the GUI check, #6\n- the recording, #7"))).toEqual({ ok: true });
  });

  it("still calls a section missing or empty when it is, or holds prose that only starts like `none`", () => {
    expect(checkPrBody(closingWith("Deviations", "Nonetheless, we kept the cap."))).toEqual({
      ok: false,
      problems: [missingDeviations("#5")],
    });
    expect(checkPrBody(closingWith("Left undone", ""))).toEqual({ ok: false, problems: [missingSection("#5")] });
  });

  it("keeps reading a list that opens with a `none` bullet as bullets", () => {
    expect(checkPrBody(closingWith("Left undone", "- none\n- the recording, #6"))).toEqual({
      ok: false,
      problems: [bulletWithoutIssue("none", "#5")],
    });
    expect(checkPrBody(closingWith("Deviations", "none\n\n- `MAX_BOOKS` 50, not asked for"))).toEqual({ ok: true });
  });
});

describe("checkPrBody: `none` and more text before bullets (#266 review)", () => {
  it.each(SECTIONS)("fails `## %s` with prose after `none` on its line, even when bullets follow", (section) => {
    expect(checkPrBody(closingWith(section, "none. See below\n- the recording, #7"))).toEqual({
      ok: false,
      problems: [noneWithMore[section]],
    });
  });
});

describe("checkPrBody: `none`, then prose, then bullets (#266 mutants)", () => {
  it.each(SECTIONS)("fails `## %s` whose `none` line has prose below it before the bullets", (section) => {
    expect(checkPrBody(closingWith(section, "none\nThe cap stays.\n- the recording, #7"))).toEqual({
      ok: false,
      problems: [noneWithMore[section]],
    });
  });

  it("reads a `none` bullet followed by bullets with indented lines as bullets", () => {
    expect(checkPrBody(closingWith("Left undone", "- none\n- the recording\n  follow-up: #6"))).toEqual({
      ok: false,
      problems: [bulletWithoutIssue("none", "#5")],
    });
  });
});

// PR #373 wrote `Approved by Artem 2026-12-05 ("2 a").` and learnt the approval form from a red
// `frozen-red-tests` run; the body check reads the section's format before the PR is opened (#408)
const FROZEN_BODY = "## Summary\n\nRefs #5.\n\n## Frozen-test exception\n\n";

const noApproval = (files: string) =>
  `\`## Frozen-test exception\` has no approval with a kind for ${files}: write \`Approved by Artem <YYYY-MM-DD>: kind <N> …\`, with a colon right after the date, into the list item that names each file, once Artem has approved it. N is the kind of change, and Artem types it in his approval: 1 moved word for word, 2 a bug in the test itself, 3 adapted to the code or to another feature, 4 the meaning of the acceptance criterion changed.`;

const NO_TEST_FILE =
  "`## Frozen-test exception` names no test file: write one list item per changed test file, with its path, why it changed and `Approved by Artem <YYYY-MM-DD>: kind <N> …`, or drop the section when no RED test line changed.";

describe("checkPrBody: the Frozen-test exception format (#408)", () => {
  it("fails PR #373's approval, which has no colon after the date, quoting the expected form", () => {
    const body = `${FROZEN_BODY}- \`test/read/a.test.ts\`: the RED guessed the fixture wrong. Approved by Artem 2026-12-05 ("2 a").\n`;
    expect(checkPrBody(body)).toEqual({ ok: false, problems: [noApproval("test/read/a.test.ts")] });
  });

  it("passes an approval with a colon after the date in the list item of each named file", () => {
    const body = `${FROZEN_BODY}- test/read/a.test.ts: the fixture. Approved by Artem 2026-12-05: kind 2 "2 a".\n- test/write/b.test.ts: the fixture.\n  Approved by Artem 2026-12-05: kind 3 "2 a".\n`;
    expect(checkPrBody(body)).toEqual({ ok: true });
  });

  it("names only the files whose list item has no approval", () => {
    const body = `${FROZEN_BODY}- a.test.ts: x. Approved by Artem 2026-12-05: kind 1 yes\n- b.test.ts: y.\n- c.contract.ts: z. Approved by Artem\n`;
    expect(checkPrBody(body)).toEqual({ ok: false, problems: [noApproval("b.test.ts, c.contract.ts")] });
  });

  it("fails a section that names no test file, with the fix", () => {
    const body = `${FROZEN_BODY}- the fixture was wrong. Approved by Artem 2026-12-05: yes\n`;
    expect(checkPrBody(body)).toEqual({ ok: false, problems: [NO_TEST_FILE] });
  });

  it("gives a body without the section the verdict it gave before", () => {
    expect(checkPrBody("## Summary\n\nRefs #5.\n\n## Test plan\n\n- a.test.ts runs\n")).toEqual({ ok: true });
  });
});

describe("checkPrBody: Frozen-test exception edges (#408)", () => {
  const APPROVED = "Approved by Artem 2026-12-05: kind 2 yes";

  it.each([
    ["in backticks with a line number", `- \`test/a.test.ts:42\` (RED dc59b34): x. ${APPROVED}`],
    ["in bold, ending a sentence", `- The fixture of **a.test.ts**. ${APPROVED}`],
    ["in a link", `- [the test](test/a.test.ts): x. ${APPROVED}`],
    ["as a .test.mjs file", `- a.test.mjs: x. ${APPROVED}`],
    ["at a sentence's end", `- The fixture of a.test.ts. ${APPROVED}`],
    ["before an ellipsis", `- The fixture of a.test.ts... ${APPROVED}`],
    ["by path and bare name in one item", `- test/read/a.test.ts (a.test.ts): x. ${APPROVED}`],
  ])("passes a test file named %s", (_label, items) => {
    expect(checkPrBody(`${FROZEN_BODY}${items}\n`)).toEqual({ ok: true });
  });

  it("reads a file name that ends its line apart from the next line", () => {
    expect(checkPrBody(`${FROZEN_BODY}- the fixture of a.test.ts\n- b.test.ts: x. ${APPROVED}\n`)).toEqual({
      ok: false,
      problems: [noApproval("a.test.ts")],
    });
  });

  it("fails a test file named only in prose, as the frozen check does", () => {
    expect(checkPrBody(`${FROZEN_BODY}a.test.ts: the fixture. ${APPROVED}\n`)).toEqual({
      ok: false,
      problems: [noApproval("a.test.ts")],
    });
  });

  it.each([
    ["no line", "## Summary\n\nRefs #5.\n\n## Frozen-test exception\n\n## Test plan\n\n- a.test.ts runs\n"],
    ["only a comment", `${FROZEN_BODY}<!-- a.test.ts: ${APPROVED} -->\n`],
    ["a source file", `${FROZEN_BODY}- src/a.ts: x. ${APPROVED}\n`],
  ])("fails a section with %s as naming no test file", (_label, body) => {
    expect(checkPrBody(body)).toEqual({ ok: false, problems: [NO_TEST_FILE] });
  });

  it("does not read a section quoted in a fenced block", () => {
    expect(checkPrBody("## Summary\n\n```md\n## Frozen-test exception\n\n- a.test.ts: x.\n```\n")).toEqual({
      ok: true,
    });
  });

  it("reads the section in a body that also closes an issue, after its other problems", () => {
    const body = `## Summary\n\nCloses #5.\n\n## Left undone\n\nnone\n\n## Frozen-test exception\n\n- a.test.ts: x.\n`;
    expect(checkPrBody(body)).toEqual({ ok: false, problems: [missingDeviations("#5"), noApproval("a.test.ts")] });
  });
});

/** A body whose one exception item holds Artem's approval with `words` after the colon. */
const approval = (words: string) => `${FROZEN_BODY}- a.test.ts: the fixture. Approved by Artem 2026-12-13: ${words}\n`;

// Artem's approvals carried no review signal, so each records their own kind of change (#587, #600)
describe("checkPrBody: a Frozen-test approval records the kind of change (#600)", () => {
  it.each([
    "kind 1 the lines moved",
    "kind 2 the RED guessed the tag",
    "kind 3 the fake took another port",
    "kind 4 the limit is now 5",
    "kind 1",
    "kind 2. The RED guessed the tag.",
    "kind 3: the fake took another port",
    "kind 4, the limit is now 5",
  ])("passes %j", (words) => {
    expect(checkPrBody(approval(words))).toEqual({ ok: true });
  });

  it("passes a kind after a bold label", () => {
    const body = `${FROZEN_BODY}- a.test.ts: x.\n  **Approved by Artem 2026-12-13:** kind 2\n`;
    expect(checkPrBody(body)).toEqual({ ok: true });
  });

  it.each([
    "the RED guessed the tag",
    "kind 0 x",
    "kind 5 x",
    "kind two x",
    "kind 12 x",
    "kind 2-3 x",
    "kind 2.5 x",
    "kind 2–3 x",
    "kind 2,3 x",
    "kind 2+3 x",
    "kind2 x",
    "frozen ok, kind 2",
    '"kind 2"',
  ])("fails %j, naming the four kinds", (words) => {
    expect(checkPrBody(approval(words))).toEqual({ ok: false, problems: [noApproval("a.test.ts")] });
  });
});

// sessions are told to keep model identifiers out of a PR body, so no rule reads a Model line (#606)
describe("checkPrBody: a Model line (#606)", () => {
  it("passes a body with a Model line and no attribution comment", () => {
    expect(checkPrBody("## Summary\n\nRefs #5.\n\nModel: sonnet medium\n")).toEqual({ ok: true });
  });
});

describe("checkPrBody: an approval quoted in a code span (#603)", () => {
  const QUOTED = "Approved by Artem 2026-12-13: kind 2";

  it.each([
    ["single backticks", `- a.test.ts: the fixture. The form is \`${QUOTED}\`.`],
    ["double backticks", `- a.test.ts: the fixture. The form is \`\`${QUOTED}\`\`.`],
  ])("does not count an approval in %s", (_label, items) => {
    expect(checkPrBody(`${FROZEN_BODY}${items}\n`)).toEqual({ ok: false, problems: [noApproval("a.test.ts")] });
  });

  it("counts an approval on a line with code spans", () => {
    const items = `- \`a.test.ts\`: the fixture of \`a()\`. ${QUOTED} \`toBe(3)\``;
    expect(checkPrBody(`${FROZEN_BODY}${items}\n`)).toEqual({ ok: true });
  });
});

describe("checkPrBody: an approval quoted in a fenced block (#604)", () => {
  const QUOTED = "Approved by Artem 2026-12-13: kind 2";

  it.each([
    ["indented backtick fence", `  \`\`\`\n  ${QUOTED}\n  \`\`\``],
    ["indented tilde fence", `  ~~~\n  ${QUOTED}\n  ~~~`],
    ["fence that is never closed", `  \`\`\`\n  ${QUOTED}`],
  ])("does not count an approval in an %s", (_label, fence) => {
    const body = `${FROZEN_BODY}- a.test.ts: the fixture. The form:\n\n${fence}\n`;
    expect(checkPrBody(body)).toEqual({ ok: false, problems: [noApproval("a.test.ts")] });
  });

  it("counts an approval below a fence", () => {
    const body = `${FROZEN_BODY}- a.test.ts: the fixture.\n  \`\`\`\n  x\n  \`\`\`\n  ${QUOTED}\n`;
    expect(checkPrBody(body)).toEqual({ ok: true });
  });
});

// a change outside every expect call waits for Artem until merge, so the PR opens before the approval (#724)
describe("checkPrBody: a Frozen-test item pending Artem's approval (#724)", () => {
  const PENDING = "Pending Artem: a helper number outside every expect call";

  it.each([
    ["on the bullet's line", `- a.test.ts: the filler. ${PENDING}`],
    ["on a nested line", `- a.test.ts: the filler.\n  ${PENDING}`],
    ["with a bold label", "- a.test.ts: the filler.\n  **Pending Artem:** a helper number"],
    ["beside an approved item", `- a.test.ts: x. ${PENDING}\n- b.test.ts: y. Approved by Artem 2026-12-22: kind 2`],
  ])("passes a pending line %s", (_label, items) => {
    expect(checkPrBody(`${FROZEN_BODY}${items}\n`)).toEqual({ ok: true });
  });

  it.each([
    ["neither an approval nor a pending line", "- a.test.ts: the filler."],
    ["a pending line with no reason", "- a.test.ts: the filler. Pending Artem:"],
    ["a pending line in a code span", `- a.test.ts: the form is \`${PENDING}\`.`],
    ["a pending line in a fenced block", `- a.test.ts: the form:\n\n  \`\`\`\n  ${PENDING}\n  \`\`\``],
    ["a pending line in a comment", `- a.test.ts: the filler. <!-- ${PENDING} -->`],
  ])("fails an item with %s", (_label, items) => {
    expect(checkPrBody(`${FROZEN_BODY}${items}\n`)).toEqual({ ok: false, problems: [noApproval("a.test.ts")] });
  });
});
