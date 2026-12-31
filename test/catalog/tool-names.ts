// The registry check of the texts that name tools (#742, #743): the skill folder and the server's
// `instructions` may name only registered tools.

/** Every `calibre_*` name in the text of `file` that is no registered tool, each message naming the fix. */
export function toolProblems(file: string, text: string, tools: ReadonlySet<string>): string[] {
  return (text.match(/calibre_[a-z0-9_]+/g) ?? [])
    .filter((name) => !tools.has(name))
    .map((name) => `${file}: ${name} is not a registered tool; use a name from tools/list or remove it`);
}

/** The messages for a result that names a write tool without the setting that lists it (ADR-0064). */
export function writeNamesWithoutGate(tool: string, result: string, writeTools: ReadonlySet<string>): string[] {
  throw new Error(`writeNamesWithoutGate not implemented: ${tool}, ${writeTools.size}, ${result}`);
}
