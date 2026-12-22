// Whether a staged change to RED test lines may wait for Artem until merge, or stops the session before
// the commit (#724). Only an `expect(…)` call, or a test turned off, stops: fixture fixes stopped sessions
// mid-work for an approval Artem always gave. Apart from frozen-check.mjs, whose CI job runs without
// `pnpm install`: this one parses the tests with a dependency.
import { parseSync } from "oxc-parser";
import { addedLines, gitIn, isGitFailure, missingLine, stagedRedLines } from "./frozen-check.mjs";

const SUITES = new Set(["it", "test", "describe", "suite"]);
const TURNED_OFF = new Set(["skip", "only", "todo"]);
const INSIDE_EXPECT = "inside an expect(…) call";
const STOP = "frozen-verdict: stop: ask Artem before this commit (ADR-0014)";
const NOTHING = "frozen-verdict: no RED test line changes in the staged files";

/** The name a chain such as `expect.soft(a).not.toBe` or `it.concurrent.skip` starts with. */
function rootName(node) {
  let at = node;
  while (at !== undefined && at.type !== "Identifier") at = at.callee ?? at.object ?? at.expression ?? at.tag;
  return at?.name;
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
    if ((node.type === "CallExpression" || node.type === "MemberExpression") && rootName(node) === "expect") {
      expects.push([lineAt(node.start), lineAt(node.end)]);
    }
    const name = node.type === "MemberExpression" ? node.property.name : undefined;
    if (TURNED_OFF.has(name) && SUITES.has(rootName(node))) {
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
  return [...new Set(added.map(({ file }) => file))].flatMap((path) => {
    const found = outlineOf("", path);
    if (found === undefined) return [unparsed(path)];
    return found.turnedOff.flatMap(({ name, line }) => {
      const on = added.find((entry) => entry.file === path && entry.line === line);
      return on === undefined ? [] : [`${path}:${line}  ${on.text}  [adds .${name}]`];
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
  const off = turnedOffTests(git, outlineOf);
  const report = [...new Set([...lines.map(({ line }) => line), ...off])];
  if (off.length > 0 || lines.some(({ stops }) => stops)) return { code: 1, report: [...report, STOP].join("\n") };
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
