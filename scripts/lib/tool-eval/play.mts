// One conversation of the tool-selection eval (#25), shared by its cases and the query-accuracy
// cases (#469): the model's turns with read results fed back, ending when it calls nothing, calls a
// write (never run) or goes one call past its budget.
import type { CatalogTool } from "./case.mjs";
import type { LateSearchResult, Mode, ServerSide, ToolEvalPorts, ToolOutcome, ToolSearch, Usage } from "./run.mjs";
import type { RecordedCall } from "./score.mjs";
import { addUsage, ZERO_USAGE } from "./usage.mjs";

/** What one conversation plays: a request, its call budget and which server it runs against. */
export interface PlayTask {
  id: string;
  request: string;
  budget: number;
  /** `off`: the server with the Write gate off (#36). */
  writeGate?: "on" | "off" | undefined;
}

/** What one conversation gave: the calls, the searches behind them, tokens, the answer and every result's text. */
export interface Played {
  calls: RecordedCall[];
  searches: ToolSearch[];
  usage: Usage;
  answer: string;
  /** The text of every result of the server's tools the model was shown, in order. */
  results: string[];
  /** The same results with the tool that gave each (#660). */
  toolResults: { tool: string; text: string }[];
  /** The calls that ran: not the ones of a turn that held a write, nor one past the budget. */
  ran: RecordedCall[];
}

/** The tools the runner may run: listed, with readOnlyHint true. Anything else is never sent. */
const readTools = (catalog: readonly CatalogTool[]): ReadonlySet<string> =>
  new Set(catalog.flatMap((tool) => (tool.annotations?.readOnlyHint === true ? [tool.name] : [])));

/** The searches so far with a turn's late results put on the ones that waited for them. */
function settle(searches: readonly ToolSearch[], late: readonly LateSearchResult[] = []): ToolSearch[] {
  return searches.map((search) => {
    const result = late.find(({ id }) => id === search.pending);
    if (result === undefined) return search;
    const { query, callsBefore } = search;
    const { id: _, ...outcome } = result;
    return { query, callsBefore, ...outcome };
  });
}

/** The server a case runs against: the one with writes off only when the case asks for it. */
function sideOf(ports: ToolEvalPorts, task: PlayTask, catalog: readonly CatalogTool[]): ServerSide {
  if (task.writeGate !== "off") return { catalog, tools: ports.tools, instructions: ports.instructions };
  if (ports.writesOff === undefined) throw new Error(`${task.id}: no server with the Write gate off was given`);
  return ports.writesOff;
}

/** One task in one mode: the model's turns until it calls nothing, calls a write or is past its budget. */
export async function playCase(
  ports: ToolEvalPorts,
  conversation: { task: PlayTask; mode: Mode; catalog: readonly CatalogTool[] },
): Promise<Played> {
  const { task, mode, catalog } = conversation;
  const side = sideOf(ports, task, catalog);
  const { instructions } = side;
  const session = ports.model.start({ request: task.request, mode, catalog: side.catalog, instructions });
  // one call past the budget is enough to fail it; more would only cost tokens
  const cap = task.budget + 1;
  const reads = readTools(side.catalog);
  let answerText = "";
  const calls: RecordedCall[] = [];
  const toolResults: { tool: string; text: string }[] = [];
  const ran: RecordedCall[] = [];
  let searches: ToolSearch[] = [];
  let usage = ZERO_USAGE;
  let results: (ToolOutcome & { id: string })[] = [];
  for (;;) {
    const turn = await session.next(results);
    usage = addUsage(usage, turn.usage);
    // before the break: the model can search and then answer without a call
    const made = (turn.searches ?? []).map((s) => ({ ...s, callsBefore: s.callsBefore + calls.length }));
    searches = [...settle(searches, turn.lateResults), ...made];
    answerText = turn.text ?? "";
    if (turn.calls.length === 0) break;
    calls.push(...turn.calls.map(({ tool, arguments: args }) => ({ tool, arguments: args })));
    // a case expects nothing after its write, and any reply to one would draw calls a real client never sees;
    // this is also what keeps a write off the server
    const holdsWrite = turn.calls.some(({ tool }) => !reads.has(tool));
    if (holdsWrite || calls.length >= cap) break;
    results = [];
    for (const { id, tool, arguments: args } of turn.calls) {
      const outcome = await side.tools.call({ tool, arguments: args });
      ran.push({ tool, arguments: args });
      toolResults.push({ tool, text: outcome.text });
      results.push({ id, text: outcome.text, isError: outcome.isError });
    }
  }
  return { calls, searches, usage, answer: answerText, results: toolResults.map(({ text }) => text), toolResults, ran };
}
