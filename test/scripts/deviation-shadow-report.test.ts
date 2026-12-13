// The live Deviation shadow's report (#599) on fixture bodies and label files: the window, recall and share
// from the head before the first Deviation decision, the exit rule of #590, and no label of an undecided PR.
import { describe, expect, it } from "vitest";
import { shadowReport } from "../../scripts/lib/deviation-shadow-report/report.mjs";
import type { LabelFile, MergedPr } from "../../scripts/lib/deviation-shadow-report/report.mjs";

const NOW = new Date("2026-12-20T00:00:00Z");
const LABELLED = "2026-12-12T10:00:00.000Z";
const DECIDED_AT = "2026-12-12T11:00:00Z";

/** A body with one Deviation bullet per entry, decided with the entry's words when it has any. */
function body(decisions: (string | undefined)[], frozen = ""): string {
  const items = decisions.map((decision, i) => {
    const marker = decision === undefined ? "" : `\n  Decided by Artem 2026-12-12: ${decision}`;
    return `- **Item ${i + 1}.** The PR does thing ${i + 1}.${marker}`;
  });
  const section = items.length === 0 ? "none" : items.join("\n");
  return `## Summary\n\nx\n\n## Deviations\n\n${section}\n${frozen}\n## Test plan\n\n- pass\n`;
}

/** A merged PR opened with undecided items, then edited once with `decisions`. */
function pr(number: number, decisions: string[], options: { files?: string[]; frozen?: string } = {}): MergedPr {
  const open = body(
    decisions.map(() => undefined),
    options.frozen,
  );
  return {
    number,
    mergedAt: `2026-12-12T12:${String(number % 60).padStart(2, "0")}:00Z`,
    versions: [
      { editedAt: "2026-12-12T09:00:00Z", body: open },
      { editedAt: DECIDED_AT, body: body(decisions, options.frozen) },
    ],
    files: options.files ?? ["src/a.ts"],
  };
}

/** A label file with one verdict per label, `D1` on. */
function labels(number: number, verdicts: ("critical" | "routine")[], extra: Partial<LabelFile> = {}): LabelFile {
  return {
    pr: number,
    headSha: "abc",
    model: "opus",
    labelledAt: LABELLED,
    attempts: 1,
    verdicts: verdicts.map((label, i) => ({
      item: `D${i + 1}`,
      kind: "deviation" as const,
      label,
      rule: "D-OPEN",
      why: `why-${number}-${i + 1}`,
    })),
    ...extra,
  };
}

const report = (prs: MergedPr[], opus: LabelFile[], { sonnet = [] as LabelFile[], now = NOW } = {}) =>
  shadowReport({ prs, opus, sonnet, now });

/** `count` PRs with one overridden Deviation each, numbered from `first`, labelled as `label` says. */
function overrides(count: number, label: (i: number) => "critical" | "routine", first = 100) {
  const numbers = Array.from({ length: count }, (_, i) => first + i);
  return {
    prs: numbers.map((number) => pr(number, ["(b)"], { files: [".github/x.yml"] })),
    opus: numbers.map((number, i) => labels(number, [label(i)])),
  };
}

/** PRs no hard trigger reaches: `critical` of the `total` carry a critical label, all accepted. */
function quiet(total: number, critical: number) {
  const numbers = Array.from({ length: total }, (_, i) => 200 + i);
  return {
    prs: numbers.map((number) => pr(number, ["(a)"])),
    opus: numbers.map((number, i) => labels(number, [i < critical ? "critical" : "routine"])),
  };
}

const joined = (a: { prs: MergedPr[]; opus: LabelFile[] }, b: { prs: MergedPr[]; opus: LabelFile[] }) =>
  report([...a.prs, ...b.prs], [...a.opus, ...b.opus]);

describe("the exit rule", () => {
  it("passes with recall at the bar and share under it", () => {
    const text = joined(
      overrides(20, (i) => (i < 18 ? "critical" : "routine")),
      quiet(10, 3),
    );
    expect(text).toContain("**PASS**");
    expect(text).toContain("Overridden Deviations labelled critical: 18 of 20 (90.0%");
    expect(text).toContain("no hard trigger reaches: 3 of 10 (30.0%");
    expect(text).toContain("Artem's total load: 23 of 30 PRs (20 with a hard trigger, 3 classifier-critical)");
  });

  it("asks for a tuning round when recall passes and the share fails", () => {
    const text = joined(
      overrides(20, () => "critical"),
      quiet(10, 4),
    );
    expect(text).toContain("**tune `D-OPEN`/`D-DETAIL`, then a new window**");
  });

  it("says no live merge when recall fails", () => {
    const text = joined(
      overrides(20, (i) => (i < 17 ? "critical" : "routine")),
      quiet(10, 0),
    );
    expect(text).toContain("**no live merge**");
    expect(text).toContain('- #117 D1: decided "(b)", labelled routine by `D-OPEN`: why-117-1');
  });

  it("gives no verdict while the window is not complete", () => {
    const text = joined(
      overrides(19, () => "critical"),
      quiet(10, 0),
    );
    expect(text).toContain("**window not complete**");
    expect(text).not.toContain("**PASS**");
  });

  it("does not pass a window that closed by days with under 20 overrides", () => {
    const { prs, opus } = overrides(5, () => "critical");
    const text = report(prs, opus, { now: new Date("2027-01-11T00:00:00Z") });
    expect(text).toContain("**not passed: 5 overridden Deviations, a pass needs at least 20**");
  });
});

describe("the window", () => {
  it("closes on the PR that brings the overrides to 20 and leaves later PRs out", () => {
    const { prs, opus } = overrides(20, () => "critical");
    const late = { ...pr(300, ["(b)"]), mergedAt: "2026-12-14T00:00:00Z" };
    const text = report([...prs, late], opus);
    expect(text).toContain("20 of 20");
    expect(text).not.toContain("#300");
  });

  it("leaves out a PR merged after 30 days or before the start", () => {
    const after = { ...pr(1, ["(b)"]), mergedAt: "2027-01-11T00:00:00Z" };
    const before = { ...pr(2, ["(b)"]), mergedAt: "2026-12-11T19:00:00Z" };
    const text = report([after, before, pr(3, ["(a)"])], [], { now: new Date("2027-02-01T00:00:00Z") });
    expect(text).toContain("PRs counted: #3");
    expect(text).not.toMatch(/#1\b|#2\b/);
  });
});

describe("the head before the first decision", () => {
  it("ignores a label made after the first decision", () => {
    const late = labels(1, ["critical"], { labelledAt: "2026-12-12T11:30:00.000Z" });
    const text = report([pr(1, ["(b)"])], [late]);
    expect(text).toContain("Overridden Deviations labelled critical: 0 of 1");
    expect(text).toContain("PRs with items but no label: #1");
    expect(text).not.toContain("why-1-1");
  });

  it("counts a run that started before the decision and finished after it", () => {
    const slow = labels(1, ["critical"], { labelledAt: "2026-12-12T11:05:00.000Z", attempts: [{ ms: 600_000 }] });
    expect(report([pr(1, ["(b)"])], [slow])).toContain("labelled critical: 1 of 1");
  });

  it("treats an item added after the labelled head as unlabelled", () => {
    const one = pr(1, ["(b)"]);
    const versions = [one.versions[0]!, { editedAt: DECIDED_AT, body: body(["(b)", "(b)"]) }];
    const text = report([{ ...one, versions }], [labels(1, ["critical"])]);
    expect(text).toContain("labelled critical: 1 of 2");
    expect(text).toContain('- #1 D2: decided "(b)", no verdict');
  });

  it("counts a PR with items and no label file as unlabelled and as going to Artem", () => {
    const text = report([pr(1, ["(a)"])], []);
    expect(text).toContain("no hard trigger reaches: 1 of 1 (100.0%");
    expect(text).toContain("PRs with items but no label: #1");
  });
});

describe("secrecy", () => {
  it("keeps every label of a PR with an undecided item out, and only counts it as pending", () => {
    const open = { editedAt: "2026-12-12T09:00:00Z", body: body([undefined, undefined]) };
    const half = { editedAt: DECIDED_AT, body: body(["(b)", undefined]) };
    const undecided = { ...pr(7, ["(b)"]), versions: [open, half] };
    const text = report([undecided], [labels(7, ["critical", "routine"])], {
      sonnet: [labels(7, ["routine", "critical"])],
    });
    expect(text).toContain("Pending: 1");
    expect(text).not.toMatch(/#7\b|why-7|D-OPEN/);
  });
});

describe("the other blocks", () => {
  it("scores opus and shows sonnet as indicative, without a verdict", () => {
    const text = report([pr(1, ["(b)"])], [labels(1, ["critical"])], {
      sonnet: [labels(1, ["routine"], { model: "sonnet" })],
    });
    const [scored, indicative] = text.split("## sonnet run (indicative only)");
    expect(scored).toContain("labelled critical: 1 of 1");
    expect(indicative).toContain("labelled critical: 0 of 1");
    expect(indicative).not.toContain("**");
  });

  it("puts the classifier's Frozen-test kind next to Artem's", () => {
    const frozen =
      "\n## Frozen-test exception\n\n- `a.test.ts`: moved.\n  Approved by Artem 2026-12-12: kind 1 moved\n";
    const file = labels(1, [], {
      verdicts: [{ item: "F1", kind: "frozen", label: "critical", rule: "F-4", why: "w", frozenKind: 4 }],
    });
    const text = report([pr(1, [], { frozen })], [file]);
    expect(text).toContain("- #1 F1: classifier kind 4, Artem kind 1");
  });
});

/** A body with one Deviation per title, each followed by `marker`. */
const titled = (titles: string[], marker: string) =>
  `## Deviations\n\n${titles.map((title) => `- **${title}.**${marker}`).join("\n")}\n`;

/** PR 1 opened with items titled `before`, then decided with items titled `after`, each overridden. */
function retitled(before: string[], after: string[]): MergedPr {
  return {
    ...pr(1, ["(b)"]),
    versions: [
      { editedAt: "2026-12-12T09:00:00Z", body: titled(before, "") },
      { editedAt: DECIDED_AT, body: titled(after, "\n  Decided by Artem 2026-12-12: (b)") },
    ],
  };
}

describe("matching the labelled head's items", () => {
  const file = labels(1, ["critical", "routine"]);

  it("follows reordered items by their first line", () => {
    const text = report([retitled(["A", "B"], ["B", "A"])], [file]);
    expect(text).toContain('- #1 D1: decided "(b)", labelled routine');
    expect(text).toContain("labelled critical: 1 of 2");
  });

  it("gives an item that replaced a dropped one at another place no verdict", () => {
    const text = report([retitled(["A", "B"], ["B", "C"])], [file]);
    expect(text).toContain('- #1 D2: decided "(b)", no verdict');
    expect(text).toContain("labelled critical: 0 of 2");
  });

  it("keeps the verdict of an item whose first line was rewritten in place", () => {
    expect(report([retitled(["A", "B"], ["A2", "B"])], [file])).toContain("labelled critical: 1 of 2");
  });

  it("reads a run with no valid answer, and verdicts that do not fit the items, as unlabelled", () => {
    for (const bad of [labels(1, [], { verdicts: null }), labels(1, ["critical", "critical"])]) {
      expect(report([pr(1, ["(b)"])], [bad])).toContain("PRs with items but no label: #1");
    }
  });
});

const mergedOn = (mergedAt: string) => ({ ...pr(1, ["(a)"]), mergedAt });

describe("the edges of the window", () => {
  it("takes in a PR merged at its start and at its 30th day, and completes on that day", () => {
    const now = new Date("2027-01-10T19:29:00Z");
    const first = report([mergedOn("2026-12-11T19:29:00Z")], [], { now });
    expect(first).toContain("PRs counted: #1");
    expect(first).toContain("Window: 2026-12-11 19:29 UTC to 2027-01-10 19:29 UTC, day 30 of 30");
    expect(report([mergedOn("2027-01-10T19:29:00Z")], [], { now })).toContain("PRs counted: #1");
  });

  it("is open a moment before, and lists a PR without items as neither unlabelled nor pending", () => {
    const text = report([pr(1, [])], [], { now: new Date("2027-01-10T19:28:00Z") });
    expect(text).toContain("to open, day 29 of 30");
    expect(text).toContain("PRs with items but no label: none");
    expect(text).toContain("Pending: 0");
    expect(text).not.toContain("## sonnet");
  });

  it("says when the classifier or Artem gave a Frozen-test item no kind", () => {
    const frozen = "\n## Frozen-test exception\n\n- `a.test.ts`: moved.\n  Approved by Artem 2026-12-12: fine\n";
    const text = report([pr(1, [], { frozen })], []);
    expect(text).toContain("- #1 F1: classifier gave no verdict, Artem gave no kind");
  });
});

describe("the body the labels saw", () => {
  it("reads the items as they stood when the labelling began, not as the PR opened", () => {
    const opened = { editedAt: "2026-12-12T09:00:00Z", body: body([]) };
    const listed = { editedAt: "2026-12-12T09:30:00Z", body: body([undefined]) };
    const decided = { editedAt: DECIDED_AT, body: body(["(b)"]) };
    const later = { ...pr(1, ["(b)"]), versions: [opened, listed, decided] };
    expect(report([later], [labels(1, ["critical"])])).toContain("labelled critical: 1 of 1");
  });

  it("names both bars, and no recall without an override", () => {
    const text = report([pr(1, ["(a)"])], []);
    expect(text).toContain("0 of 0 (n/a; the bar is 90%, with at least 20 overrides)");
    expect(text).toContain("; the bar is 30%)");
  });
});

describe("the whole report", () => {
  it("prints both runs' blocks in this form", () => {
    const text = report([pr(1, ["(a)"])], [labels(1, ["routine"])], { sonnet: [labels(1, ["routine"])] });
    const block = [
      "- Overridden Deviations labelled critical: 0 of 0 (n/a; the bar is 90%, with at least 20 overrides)",
      "- Critical labels on the PRs no hard trigger reaches: 0 of 1 (0.0%; the bar is 30%)",
      "- Artem's total load: 0 of 1 PRs (0 with a hard trigger, 0 classifier-critical)",
      "- PRs counted: #1",
      "- PRs with items but no label: none",
    ];
    const lists = [
      "",
      "### Overridden but not labelled critical",
      "",
      "none",
      "",
      "### Frozen-test exception items (not scored)",
      "",
      "none",
    ];
    expect(text).toBe(
      `${[
        "# Deviation shadow (#590)",
        "",
        "**window not complete**",
        "",
        "- Window: 2026-12-11 19:29 UTC to open, day 8 of 30",
        ...block,
        "- Pending: 0",
        ...lists,
        "",
        "## sonnet run (indicative only)",
        "",
        ...block,
        ...lists,
      ].join("\n")}\n`,
    );
  });
});

describe("what never counts", () => {
  const file = labels(1, ["critical", "routine"]);
  const frozen = "\n## Frozen-test exception\n\n- `a.test.ts`: moved.\n  Approved by Artem 2026-12-12: kind 1\n";

  it("matches two items with one first line by their place", () => {
    const text = report([retitled(["A", "A"], ["A", "A"])], [file]);
    expect(text).toContain('- #1 D2: decided "(b)", labelled routine');
    expect(text).toContain("labelled critical: 1 of 2");
  });

  it("gives a rewritten item no verdict once an item was added", () => {
    const text = report([retitled(["A", "B"], ["A", "B2", "C"])], [labels(1, ["critical", "critical"])]);
    expect(text).toContain("labelled critical: 1 of 3");
  });

  it("keeps a rewritten item's verdict when only a Frozen-test item was added", () => {
    const changed = retitled(["A"], ["A2"]);
    const [opened, decided] = changed.versions;
    const added = { ...changed, versions: [opened!, { ...decided!, body: `${decided!.body}${frozen}` }] };
    const text = report([added], [labels(1, ["critical"])]);
    expect(text).toContain("labelled critical: 1 of 1");
    expect(text).toContain("- #1 F1: classifier gave no verdict, Artem kind 1");
  });

  it("ignores a CI run that began after the decision", () => {
    const late = labels(1, ["critical"], { labelledAt: "2026-12-12T11:30:00.000Z", attempts: [{ ms: 60_000 }] });
    expect(report([pr(1, ["(b)"])], [late])).toContain("PRs with items but no label: #1");
  });

  it("counts neither a Frozen-test approval nor an undecided PR towards the 20 overrides", () => {
    const { prs, opus } = overrides(19, () => "critical");
    const approved = pr(1, [], { frozen });
    const open = { editedAt: "2026-12-12T09:00:00Z", body: body([undefined, undefined]) };
    const waiting = { ...pr(2, []), versions: [open, { editedAt: DECIDED_AT, body: body(["(b)", undefined]) }] };
    const text = report([approved, waiting, ...prs], opus);
    expect(text).toContain("**window not complete**");
    expect(text).toContain("Pending: 1");
  });
});

/** A Frozen-test exception section with one item and `approval` under it. */
const exceptionWith = (approval: string) => `\n## Frozen-test exception\n\n- \`a.test.ts\`: moved.\n  ${approval}\n`;

describe("the final body", () => {
  it("fires the Frozen-test trigger when only a later edit added the section", () => {
    const one = pr(1, ["(a)"]);
    const frozen = exceptionWith("Approved by Artem 2026-12-12: kind 1");
    const later = { editedAt: "2026-12-12T11:30:00Z", body: body(["(a)"], frozen) };
    const text = report([{ ...one, versions: [...one.versions, later] }], [labels(1, ["routine"])]);
    expect(text).toContain("(1 with a hard trigger, 0 classifier-critical)");
  });

  it("shows each Frozen-test item its own kind, and reads Artem's only where the approval starts with it", () => {
    const frozen = exceptionWith("Approved by Artem 2026-12-12: not kind 2");
    const file = labels(1, [], {
      verdicts: [
        { item: "D1", kind: "deviation", label: "routine", rule: "D", why: "w" },
        { item: "F1", kind: "frozen", label: "critical", rule: "F", why: "w", frozenKind: 3 },
      ],
    });
    const text = report([pr(1, ["(a)"], { frozen })], [file]);
    expect(text).toContain("- #1 F1: classifier kind 3, Artem gave no kind");
  });
});
