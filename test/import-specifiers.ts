// The import reader of the architecture test (#265): a module's import specifiers, read from the
// TypeScript scanner's tokens, so a string, template, regex or comment that holds `from "x"` is no import.

/** The specifiers a module imports, in source order, as written. */
export function importSpecifiers(_source: string): string[] {
  throw new Error("not implemented: importSpecifiers");
}
