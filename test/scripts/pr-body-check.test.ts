// GitHub closes #N on any closing keyword in a PR body, negated or not: PR #208's "It does not close
// #31 yet" closed #31 at merge. The PR title check fails such a body and names `Refs #N` (#213).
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
