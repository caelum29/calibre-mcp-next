// The checks of the texts that name tools: the skill folder and the server's `instructions` name only
// registered tools (#742, #743), and a result names a write tool with the Write gate off only beside
// the setting that lists it (ADR-0064).

const TOOL_NAME = /calibre_[a-z0-9_]+/g;
const WRITE_GATE = "CALIBRE_MCP_ENABLE_WRITE";

/** Every `calibre_*` name in the text of `file` that is no registered tool, each message naming the fix. */
export function toolProblems(file: string, text: string, tools: ReadonlySet<string>): string[] {
  return (text.match(TOOL_NAME) ?? [])
    .filter((name) => !tools.has(name))
    .map((name) => `${file}: ${name} is not a registered tool; use a name from tools/list or remove it`);
}

// The writes-off note of calibre_find_duplicates says these words and names no setting. Only they are
// passed over, so any other mention of a write tool, in that result too, still needs the setting.
const UNEXPLAINED_WORDS = "calibre_merge_books once writes are on";

/** The messages for a result that names a write tool without the setting that lists it (ADR-0064). */
export function writeNamesWithoutGate(tool: string, result: string, writeTools: ReadonlySet<string>): string[] {
  if (result.includes(WRITE_GATE)) return [];
  const named = new Set(result.replaceAll(UNEXPLAINED_WORDS, "").match(TOOL_NAME) ?? []);
  return [...named].flatMap((name) =>
    writeTools.has(name)
      ? [
          `${tool}: names ${name} with the Write gate off, where it is not listed; name ${WRITE_GATE} in the same result`,
        ]
      : [],
  );
}
