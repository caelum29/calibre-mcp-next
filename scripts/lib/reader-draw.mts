// `pnpm reader:draw` (#761): its command line, and the report of what the drawn Reader shows.
import { parseCallArgs } from "./test-library/call.mjs";
import type { Theme } from "./reader-host.mjs";
import type { JsonObject } from "./tool-eval/case.mjs";

/** The options of the drawing, apart from the calibre_show_book arguments. */
export interface DrawOptions {
  search: string | undefined;
  /** Presses "Show more"; set only when asked for. */
  more?: true;
  outline: boolean;
  fullscreen: boolean;
  width: number | undefined;
  theme: Theme;
}

/** The parsed command line, or why it is malformed. */
export type DrawArgs = (DrawOptions & { args: JsonObject }) | { error: string };

/** Takes the value of one option into `options`; the problem with it, when it has one. */
const VALUE_OPTIONS: Record<string, (options: DrawOptions, value: string) => string | undefined> = {
  "--search": (options, value) => {
    options.search = value;
    return undefined;
  },
  "--width": (options, value) => {
    const width = Number(value);
    if (!Number.isInteger(width) || width < 1) return `--width takes a number of pixels, got ${value}`;
    options.width = width;
    return undefined;
  },
  "--theme": (options, value) => {
    if (value !== "light" && value !== "dark") return `--theme takes light or dark, got ${value}`;
    options.theme = value;
    return undefined;
  },
};

/** The calibre_show_book arguments, as test-library:call takes them, and the options of the drawing. */
export function parseDrawArgs(argv: readonly string[]): DrawArgs {
  const options: DrawOptions = {
    search: undefined,
    outline: false,
    fullscreen: false,
    width: undefined,
    theme: "light",
  };
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    const take = VALUE_OPTIONS[arg];
    if (arg === "--more") options.more = true;
    else if (arg === "--outline") options.outline = true;
    else if (arg === "--fullscreen") options.fullscreen = true;
    else if (take) {
      const value = argv[(i += 1)];
      // a blank search never ends: the view shows no count for it
      if (value === undefined || value.trim() === "" || value.startsWith("--")) {
        return { error: `${arg} needs a value` };
      }
      const problem = take(options, value);
      if (problem !== undefined) return { error: problem };
    } else if (arg.startsWith("--")) return { error: `unknown option ${arg}` };
    else rest.push(arg);
  }
  const call = parseCallArgs(["calibre_show_book", ...rest]);
  return "error" in call ? call : { args: call.args, ...options };
}

/** What the drawn view shows at the end, and what happened on the way. */
export interface Drawing {
  state: string;
  page: string;
  pageCount: string;
  textSpans: number;
  highlight: string | undefined;
  matches: number | undefined;
  /** The view's failure message, in its failed state. */
  failure: string | undefined;
  /** What the drawing still waited for when its time ran out. */
  timedOut: string | undefined;
  consoleErrors: readonly string[];
  refused: readonly string[];
  screenshot: string;
}

/** Whether the drawing counts as a failure: exit code 1. */
export const drawingFailed = (drawing: Drawing): boolean => drawing.state === "error" || drawing.timedOut !== undefined;

const listed = (items: readonly string[]): string =>
  items.length === 0 ? "none" : items.map((item) => `\n  - ${item}`).join("");

/** The report of `reader:draw`, for stdout. */
export function formatReport(drawing: Drawing): string {
  const lines = [
    `state: ${drawing.state}`,
    ...(drawing.failure === undefined ? [] : [`failure: ${drawing.failure}`]),
    ...(drawing.timedOut === undefined ? [] : [`timed out waiting for ${drawing.timedOut}`]),
    `page: ${drawing.page} of ${drawing.pageCount}`,
    `text layer: ${drawing.textSpans} spans`,
    `highlight: ${drawing.highlight ?? "none"}`,
    `search matches: ${drawing.matches ?? "not searched"}`,
    `console errors: ${listed(drawing.consoleErrors)}`,
    `requests the stand-in host refused: ${listed(drawing.refused)}`,
    `screenshot: ${drawing.screenshot}`,
    "This draws the view in a stand-in host: it does not replace the Code tab check.",
  ];
  return lines.join("\n");
}
