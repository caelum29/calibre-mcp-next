// The live model of the tool-selection eval (#25): Claude through the Messages API. In the deferred
// mode the tools a client always loads (`anthropic/alwaysLoad`, ADR-0008) stay loaded and the rest
// wait behind the API's BM25 tool search, which is how Claude Code meets them. Used only by the
// manual `pnpm tool:eval`, never by `pnpm check`: every call costs money.
import Anthropic from "@anthropic-ai/sdk";
import { asJson, type CatalogTool, type JsonObject } from "./case.mjs";
import type { Mode, ModelCall, ModelSession, ModelTurn, SelectionModel, ToolOutcome, Usage } from "./run.mjs";

/**
 * The host's part of the prompt, kept short and fixed: what a client says about a connected server.
 * The server sends no `instructions`, so the tool descriptions do the steering, as they must.
 */
const SYSTEM =
  "You help the user with their Calibre ebook library. The calibre_* tools reach it. " +
  "Use them when the request needs the library; answer directly when it does not.";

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

const sum = (a: Usage, b: Usage): Usage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
});

/** One case's conversation, its history kept here, every assistant block sent back unchanged. */
class ApiSession implements ModelSession {
  private readonly messages: Anthropic.MessageParam[];

  constructor(
    private readonly client: Anthropic,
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
    let usage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    for (let pause = 0; ; pause += 1) {
      const response = await this.client.messages.create({ ...this.request, messages: this.messages });
      usage = sum(usage, usageOf(response.usage));
      this.messages.push({ role: "assistant", content: response.content });
      // a refusal or an answer ends the case with the calls made so far
      if (response.stop_reason !== "pause_turn" || pause >= MAX_PAUSES) return { calls: callsOf(response), usage };
    }
  }
}

/** The client tool calls of a response; tool search runs on the server and is not one. */
function callsOf(response: Anthropic.Message): ModelCall[] {
  return response.content.flatMap((block) =>
    block.type === "tool_use" ? [{ id: block.id, tool: block.name, arguments: inputOf(block.input) }] : [],
  );
}

/** Claude as the model under test; the key comes from the environment, as the SDK reads it. */
export function anthropicModel(model: string, alwaysLoaded: ReadonlySet<string>): SelectionModel {
  const client = new Anthropic();
  return {
    id: model,
    start({ request, mode, catalog }) {
      // no fallbacks: a refused request scores as no call, instead of another model answering
      return new ApiSession(
        client,
        {
          model,
          max_tokens: 16_000,
          system: SYSTEM,
          tools: toolsFor(catalog, mode, alwaysLoaded),
          // the tools and system are the same for every case: cache them
          cache_control: { type: "ephemeral" },
        },
        request,
      );
    },
  };
}
