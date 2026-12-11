// The Deviation backtest's classifier input (#587): the two sections' items in the form the approved
// rubric reads, plus the PR's diff, whose lockfile and recorded Content Server responses are left out.

// machine-written content: it holds no choice of the PR's, and #530's recordings alone are 0.6 MB
const LEFT_OUT = [
  [/^pnpm-lock\.yaml$/, "the lockfile"],
  [/^test\/fixtures\/content-server\//, "a recorded Content Server response"],
];
const FILE_START = /^(?=diff --git )/m;
const PATH = /^diff --git a\/.* b\/(.*)$/m;

/** One file's diff, or its header and line counts when its content is left out. */
function filterFile(block) {
  const path = PATH.exec(block)?.[1] ?? "";
  const reason = LEFT_OUT.find(([pattern]) => pattern.test(path))?.[1];
  if (reason === undefined) return block;
  const lines = block.split("\n");
  // hunk lines only: the `---`/`+++` header above the first `@@` is not content
  const start = lines.findIndex((line) => line.startsWith("@@"));
  const hunks = start === -1 ? [] : lines.slice(start);
  const added = hunks.filter((line) => line.startsWith("+")).length;
  const removed = hunks.filter((line) => line.startsWith("-")).length;
  return `${lines[0]}\n[content left out of the classifier input: ${reason}, +${added} -${removed} lines]\n`;
}

/** `diff` with the content of the lockfile and of recorded Content Server responses left out. */
export function filterDiff(diff) {
  return diff.split(FILE_START).map(filterFile).join("");
}

/** One section's tags, each item verbatim inside its own. */
const sectionTags = (tag, items) => [
  `<${tag}>`,
  ...items.flatMap(({ id, text }) => [`<item id="${id}">`, text, "</item>"]),
  `</${tag}>`,
];

/** The classifier's user message for one PR, in the form the approved rubric reads; decisions never go in. */
export function classifierInput(items, diff) {
  const inSection = (section) => items.filter((item) => item.section === section);
  return [
    ...sectionTags("deviations", inSection("deviation")),
    ...sectionTags("frozen_test_exception", inSection("frozen")),
    "<diff>",
    ...(diff === "" ? [] : [diff.replace(/\n$/, "")]),
    "</diff>",
    "",
  ].join("\n");
}
