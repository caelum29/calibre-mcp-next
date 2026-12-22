// The live model of the tool-selection eval (#25): Claude through the Messages API. In the deferred
// mode the tools a client always loads (`anthropic/alwaysLoad`, ADR-0008) stay loaded and the rest
// wait behind the API's BM25 tool search, unseen until a search returns them (Claude Code also lists
// their names); the turn keeps each search for the report (#326). Used only by the manual
// `pnpm tool:eval`, never by `pnpm check`: every call costs money.
import Anthropic from "@anthropic-ai/sdk";
import { asJson, type CatalogTool, type JsonObject } from "./case.mjs";
import {
  addUsage,
  ZERO_USAGE,
  type Mode,
  type ModelCall,
  type ModelSession,
  type ModelTurn,
  type SelectionModel,
  type ToolOutcome,
  type ToolSearch,
  type Usage,
} from "./run.mjs";

/**
 * The host's part of the prompt, short, fixed and neutral: it names no tool or library, so the tool
 * names and descriptions do all the steering (the server's `instructions` follow this).
 */
const SYSTEM = "You are a helpful assistant. Use a tool when the request needs one; answer directly when it does not.";

/** A server tool turn the API pauses: resent as is, a few times at most. */
const MAX_PAUSES = 3;

/** The request's tools for one mode: every definition, the deferred ones behind tool search. */
function toolsFor(
  catalog: readonly CatalogTool[],
  mode: Mode,
  alwaysLoaded: ReadonlySet<string>,
): Anthropic.ToolUnion[] {
  const tools: Anthropic.ToolUnion[] = catalog.map((tool) => ({
    name: tool.name,
    description: tool.description ?? "",
    input_schema: { ...tool.inputSchema, type: "object" },
    defer_loading: mode === "deferred" && !alwaysLoaded.has(tool.name),
  }));
  if (mode === "all") return tools;
  return [{ type: "tool_search_tool_bm25_20251119", name: "tool_search_tool_bm25" }, ...tools];
}

/** A tool_use block's input as JSON. */
const inputOf = (input: unknown): JsonObject => {
  const json = asJson(input ?? {});
  return typeof json === "object" && json !== null && !Array.isArray(json) ? json : {};
};

function usageOf(usage: Anthropic.Usage): Usage {
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
  };
}

/** The part of the API client the eval uses, so a test can see the requests. */
export interface MessagesClient {
  messages: { create(params: Anthropic.MessageCreateParamsNonStreaming): PromiseLike<Anthropic.Message> };
}

/** One case's conversation, its history kept here, every assistant block sent back unchanged. */
class ApiSession implements ModelSession {
  private readonly messages: Anthropic.MessageParam[];

  constructor(
    private readonly client: MessagesClient,
    private readonly request: Omit<Anthropic.MessageCreateParamsNonStreaming, "messages">,
    userText: string,
  ) {
    this.messages = [{ role: "user", content: userText }];
  }

  async next(results: (ToolOutcome & { id: string })[]): Promise<ModelTurn> {
    if (results.length > 0) {
      const content = results.map(({ id, text, isError }) => ({
        type: "tool_result" as const,
        tool_use_id: id,
        content: text,
        is_error: isError,
      }));
      this.messages.push({ role: "user", content });
    }
    const responses: Anthropic.Message[] = [];
    for (;;) {
      const response = await this.client.messages.create({ ...this.request, messages: this.messages });
      responses.push(response);
      this.messages.push({ role: "assistant", content: response.content });
      // a refusal or an answer ends the case with the calls made so far
      if (response.stop_reason !== "pause_turn" || responses.length > MAX_PAUSES) return turnOf(responses);
    }
  }
}

/** What a tool search's result block holds: the tools that came back, or the API's error code. */
function outcomeOf({ content }: Anthropic.ToolSearchToolResultBlock): Pick<ToolSearch, "tools" | "error"> {
  if (content.type === "tool_search_tool_result_error") return { tools: [], error: content.error_code };
  return { tools: content.tool_references.map((reference) => reference.tool_name) };
}

/** A tool search with what came back, pending when its result is in none of the turn's blocks. */
function searchOf(
  block: Anthropic.ServerToolUseBlock,
  blocks: readonly Anthropic.ContentBlock[],
  callsBefore: number,
): ToolSearch {
  const { query } = inputOf(block.input);
  const search = { query: typeof query === "string" ? query : JSON.stringify(query ?? ""), callsBefore };
  const result = blocks.find((b) => b.type === "tool_search_tool_result" && b.tool_use_id === block.id);
  if (result?.type !== "tool_search_tool_result") return { ...search, tools: [], pending: block.id };
  return { ...search, ...outcomeOf(result) };
}

/** The model turn in the API's responses (more than one when it paused): calls, tool searches, tokens. */
export function turnOf(messages: readonly Anthropic.Message[]): ModelTurn {
  const blocks = messages.flatMap((message) => message.content);
  const calls: ModelCall[] = [];
  const searches: ToolSearch[] = [];
  for (const block of blocks) {
    if (block.type === "tool_use") calls.push({ id: block.id, tool: block.name, arguments: inputOf(block.input) });
    if (block.type === "server_tool_use") searches.push(searchOf(block, blocks, calls.length));
  }
  const asked = new Set(blocks.flatMap((block) => (block.type === "server_tool_use" ? [block.id] : [])));
  // a search made beside a client call gets its result in the next response
  const lateResults = blocks.flatMap((block) =>
    block.type === "tool_search_tool_result" && !asked.has(block.tool_use_id)
      ? [{ id: block.tool_use_id, ...outcomeOf(block) }]
      : [],
  );
  return {
    calls,
    searches,
    lateResults,
    text: blocks.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n"),
    usage: messages.map((message) => usageOf(message.usage)).reduce(addUsage, ZERO_USAGE),
  };
}

/** Claude as the model under test; the key comes from the environment, as the SDK reads it. */
export function anthropicModel(
  model: string,
  alwaysLoaded: ReadonlySet<string>,
  client: MessagesClient = new Anthropic(),
): SelectionModel {
  return {
    id: model,
    start({ request, mode, catalog, instructions }) {
      // no fallbacks: a refused request scores as no call, instead of another model answering
      return new ApiSession(
        client,
        {
          model,
          max_tokens: 16_000,
          // a host puts a server's instructions in the prompt, after its own part
          system: [
            {
              type: "text",
              text: instructions === undefined ? SYSTEM : `${SYSTEM}\n\n${instructions}`,
              // the tools and system are the same for every case: cases share this cached prefix
              cache_control: { type: "ephemeral" },
            },
          ],
          tools: toolsFor(catalog, mode, alwaysLoaded),
          // and the growing conversation of one case
          cache_control: { type: "ephemeral" },
        },
        request,
      );
    },
  };
}
