// Whether a staged change to RED test lines may wait for Artem until merge, or stops the session before
// the commit (#724). Only an `expect(…)` call, or a test turned off, stops: fixture fixes stopped sessions
// mid-work for an approval Artem always gave. Apart from frozen-check.mjs, whose CI job runs without
// `pnpm install`: this one parses the tests with a dependency.
import { parseSync } from "oxc-parser";
import { addedLines, gitIn, isGitFailure, missingLine, stagedRedLines, TEST_FILE } from "./frozen-check.mjs";

const SUITES = new Set(["it", "test", "describe", "suite"]);
const TURNED_OFF = new Set(["skip", "only", "todo"]);
const INSIDE_EXPECT = "inside an expect(…) call";
const STOP = "frozen-verdict: stop: ask Artem before this commit (ADR-0014)";
const NOTHING = "frozen-verdict: no RED test line changes in the staged files";

// `skip` in `it.skip` and in `it["skip"]`
const propertyName = ({ computed, property }) => (computed ? property.value : property.name);

/** The names along a chain: `expect.soft(a).not.toBe` gives toBe, not, soft, expect. */
function* chainNames(node) {
  for (let at = node; at !== undefined; at = at.callee ?? at.object ?? at.expression ?? at.tag) {
    if (at.type === "Identifier") yield at.name;
    else if (at.type === "MemberExpression") yield propertyName(at);
  }
}

/** Every node of a syntax tree. */
function* nodesOf(value) {
  if (value === null || typeof value !== "object") return;
  if (typeof value.type === "string") yield value;
  for (const child of Object.values(value)) yield* nodesOf(child);
}

/**
 * The lines of `text`'s expect calls, each from `expect` through its last matcher, and of its
 * `.skip`, `.only` and `.todo`; undefined when it does not parse.
 */
function outline(path, text) {
  const { program, errors } = parseSync(path, text);
  if (errors.some(({ severity }) => severity === "Error")) return undefined;
  const lineAt = (offset) => text.slice(0, offset).split("\n").length;
  const expects = [];
  const turnedOff = [];
  for (const node of nodesOf(program)) {
    const isCall = node.type === "CallExpression" || node.type === "MemberExpression";
    if (!isCall) continue;
    // `expect` may be the test context's, as in `ctx.expect(a)`
    const names = [...chainNames(node)];
    if (names.includes("expect")) expects.push([lineAt(node.start), lineAt(node.end)]);
    const name = node.type === "MemberExpression" ? names[0] : undefined;
    if (TURNED_OFF.has(name) && SUITES.has(names.at(-1))) {
      turnedOff.push({ name, line: lineAt(node.property.start) });
    }
  }
  return { expects, turnedOff };
}

/** Outlines of file versions, each `rev:path` read and parsed once. */
function outlines(git) {
  const seen = new Map();
  return (rev, path) => {
    const spec = `${rev}:${path}`;
    if (!seen.has(spec)) seen.set(spec, outline(path, git("show", spec)));
    return seen.get(spec);
  };
}

const unparsed = (path) => `${path}  [does not parse]`;

// a removed line can break a file as well as an added one; a deleted file has nothing to parse
const stagedTestFiles = (git) =>
  git("diff", "--cached", "--name-only", "-z", "-M", "--diff-filter=ACMR")
    .split("\0")
    .filter((path) => TEST_FILE.test(path));

/** The report lines for the tests the staged files turn off, and for a staged test file that does not parse. */
function turnedOffTests(git, outlineOf) {
  const diff = git(
    "diff",
    "--cached",
    "-U0",
    "-M",
    "--no-color",
    "--no-ext-diff",
    "--src-prefix=a/",
    "--dst-prefix=b/",
  );
  const added = addedLines(diff);
  return stagedTestFiles(git).flatMap((path) => {
    const found = outlineOf("", path);
    if (found === undefined) return [unparsed(path)];
    return found.turnedOff.flatMap(({ name, line }) => {
      const addedLine = added.find((entry) => entry.file === path && entry.line === line);
      return addedLine === undefined ? [] : [`${path}:${line}  ${addedLine.text}  [adds .${name}]`];
    });
  });
}

/**
 * The report line for a taken RED line, and whether it stops. The check counts equal lines, so it cannot
 * say which copy changed: one copy inside an expect call stops for all of them.
 */
function judged(entry, frozen, outlineOf) {
  const copies = frozen.filter(({ path, text }) => path === entry.path && text === entry.text);
  for (const copy of copies) {
    const found = outlineOf(copy.sha, copy.file);
    if (found === undefined) return { stops: true, line: unparsed(copy.file) };
    if (found.expects.some(([from, to]) => from <= copy.line && copy.line <= to)) {
      return { stops: true, line: `${missingLine(copy)}  [${INSIDE_EXPECT}]` };
    }
  }
  return { stops: false, line: missingLine(entry) };
}

function verdict(git, base) {
  const { frozen, taken } = stagedRedLines(git, base);
  const outlineOf = outlines(git);
  const lines = taken.map((entry) => judged(entry, frozen, outlineOf));
  const turnedOff = turnedOffTests(git, outlineOf);
  const report = [...new Set([...lines.map(({ line }) => line), ...turnedOff])];
  const stopped = turnedOff.length > 0 || lines.some(({ stops }) => stops);
  if (stopped) return { code: 1, report: [...report, STOP].join("\n") };
  if (taken.length === 0) return { code: 0, report: NOTHING };
  const counted = `${taken.length} RED test line${taken.length === 1 ? "" : "s"} changed or removed`;
  const summary = `frozen-verdict: may wait: ${counted}, none inside an expect(…) call`;
  return { code: 0, report: [...report, summary].join("\n") };
}

/** Judges what the staged files take from the branch's RED test lines since `base`. */
export function frozenVerdict({ cwd, base }) {
  try {
    return verdict(gitIn(cwd), base);
  } catch (error) {
    if (!isGitFailure(error)) throw error;
    return { code: 2, report: `frozen-verdict: ${error.message}` };
  }
}
