// `pnpm reader:draw` (#761): its command line.
import type { JsonObject } from "./tool-eval/case.mjs";

/** The parsed command line, or why it is malformed. */
export type DrawArgs =
  | {
      args: JsonObject;
      search: string | undefined;
      outline: boolean;
      fullscreen: boolean;
      width: number | undefined;
      theme: "light" | "dark";
    }
  | { error: string };

/** The calibre_show_book arguments and the options of the drawing. */
export function parseDrawArgs(argv: readonly string[]): DrawArgs {
  throw new Error(`not implemented: ${argv.join(" ")}`);
}
