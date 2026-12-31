// The checks of the texts that name tools: the skill folder and the server's `instructions` may name
// only registered tools (#742, #743), and a result given with the Write gate off (ADR-0064).

const TOOL_NAME = /calibre_[a-z0-9_]+/g;
const WRITE_GATE = "CALIBRE_MCP_ENABLE_WRITE";

/** Every `calibre_*` name in the text of `file` that is no registered tool, each message naming the fix. */
export function toolProblems(file: string, text: string, tools: ReadonlySet<string>): string[] {
  return (text.match(TOOL_NAME) ?? [])
    .filter((name) => !tools.has(name))
    .map((name) => `${file}: ${name} is not a registered tool; use a name from tools/list or remove it`);
}

// Its writes-off note says "once writes are on" and names no setting; a change to that text was left
// to Artem (#981). One tool name per tool, so any other name it gains is still caught.
const UNEXPLAINED_ON_PURPOSE = new Map([["calibre_find_duplicates", "calibre_merge_books"]]);

/** The messages for a result that names a write tool without the setting that lists it (ADR-0064). */
export function writeNamesWithoutGate(tool: string, result: string, writeTools: ReadonlySet<string>): string[] {
  if (result.includes(WRITE_GATE)) return [];
  const named = new Set(result.match(TOOL_NAME) ?? []);
  return [...named].flatMap((name) =>
    writeTools.has(name) && UNEXPLAINED_ON_PURPOSE.get(tool) !== name
      ? [
          `${tool}: names ${name} with the Write gate off, where it is not listed; name ${WRITE_GATE} in the same result`,
        ]
      : [],
  );
}
