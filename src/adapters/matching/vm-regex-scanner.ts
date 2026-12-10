// The RegexScanner port over node:vm: the regex runs in a fresh context with a time limit, which
// V8 enforces even inside a backtracking match, so no user pattern stalls the server for longer
// (calibre-mcp #637). The guard in safe-regex.ts refuses the exponential cases first.
import { runInNewContext } from "node:vm";
import type { RegexScan, RegexScanner } from "../../app/ports/matching.js";
import type { TextMatch } from "../../domain/passages/passages.js";
import { err, ok } from "../../domain/kernel/result.js";
import type { PatternTimeout } from "../../domain/passages/safe-regex.js";

// Collects [index, length] pairs inside the context, so the time limit covers the whole scan.
const SCAN = `
  const found = [];
  let more = false;
  for (const m of text.matchAll(new RegExp(source, flags))) {
    if (m[0].length === 0) continue;
    if (found.length === max) { more = true; break; }
    found.push([m.index, m[0].length]);
  }
  ({ found, more });
`;

// Tests every text in one context under one time limit: a context per text cost 12.1 s for 30,000
// names (#451). Without g and y, test() starts each text from its beginning.
const MATCH_EACH = `
  const regex = new RegExp(source, flags.replaceAll(/[gy]/g, ""));
  const hits = [];
  for (let i = 0; i < texts.length; i++) if (regex.test(texts[i])) hits.push(i);
  hits;
`;

/** The globals a script sees: the regex, and the text or texts it runs over. */
interface ScanGlobals {
  source: string;
  flags: string;
  text?: string;
  max?: number;
  texts?: readonly string[];
}

/** One script run in a fresh context, and how its result is read back. */
interface ScriptRun<T> {
  script: string;
  globals: ScanGlobals;
  readAs: (result: unknown) => T;
}

/** A {@link RegexScanner} that stops any scan after `timeoutMs`. */
export function createVmRegexScanner(timeoutMs = 1000): RegexScanner {
  /** The script's result, or the timeout as the pattern's failure. */
  function run<T>({ script, globals, readAs }: ScriptRun<T>) {
    try {
      return ok(readAs(runInNewContext(script, { ...globals }, { timeout: timeoutMs })));
    } catch (error) {
      // The only expected failure: the pattern passed the guard. Not `instanceof Error`: the
      // error may come from another realm.
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ERR_SCRIPT_EXECUTION_TIMEOUT"
      ) {
        return err<PatternTimeout>({ code: "pattern_timeout", pattern: globals.source, seconds: timeoutMs / 1000 });
      }
      throw error;
    }
  }
  return {
    scan: ({ source, flags }, text, maxMatches) =>
      run({ script: SCAN, globals: { source, flags, text, max: maxMatches }, readAs: read }),
    matchingIndexes: ({ source, flags }, texts) =>
      run({ script: MATCH_EACH, globals: { source, flags, texts }, readAs: readIndexes }),
  };
}

/** The context's result back as matches. Its shape is fixed by SCAN; anything else is a bug. */
function read(result: unknown): RegexScan {
  if (typeof result !== "object" || result === null || !("found" in result) || !("more" in result)) {
    throw new TypeError("regex scan returned an unexpected shape");
  }
  const { found, more } = result;
  if (!Array.isArray(found) || typeof more !== "boolean") {
    throw new TypeError("regex scan returned an unexpected shape");
  }
  const matches = found.map((pair: unknown): TextMatch => {
    if (!Array.isArray(pair) || typeof pair[0] !== "number" || typeof pair[1] !== "number") {
      throw new TypeError("regex scan returned an unexpected match");
    }
    return { index: pair[0], length: pair[1] };
  });
  return { matches, more };
}

/** The context's indexes back as numbers. Their shape is fixed by MATCH_EACH; anything else is a bug. */
function readIndexes(result: unknown): number[] {
  if (!Array.isArray(result) || !result.every((index): index is number => typeof index === "number")) {
    throw new TypeError("regex match returned an unexpected shape");
  }
  return result;
}
