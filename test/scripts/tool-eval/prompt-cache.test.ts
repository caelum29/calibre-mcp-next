// The eval's requests (#25) share their cached prefix across cases (#743): the tools and the system
// prompt are the same for every case, so the cache breakpoint sits on the system block, not only on
// the request's last block, which differs in every case.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { anthropicModel } from "../../../scripts/lib/tool-eval/anthropic-model.mjs";

const recorded = join(import.meta.dirname, "..", "..", "fixtures", "tool-eval", "deferred-search.json");

/** The request the model sends for one case whose server says `instructions`. */
async function sentWith(instructions: string | undefined): Promise<Anthropic.MessageCreateParamsNonStreaming> {
  const sent: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const client = {
    messages: {
      async create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> {
        sent.push(params);
        const message: Anthropic.Message = JSON.parse(readFileSync(recorded, "utf8"));
        return message;
      },
    },
  };
  const model = anthropicModel("claude-haiku-5-5", new Set(), client);
  await model.start({ request: "find Emma", mode: "all", catalog: [], instructions }).next([]);
  const [first] = sent;
  if (first === undefined) throw new Error("no request was sent");
  return first;
}

describe("the eval's request", () => {
  it.each(["Server says.", undefined])(
    "puts a cache breakpoint on the system block (instructions: %s)",
    async (instructions) => {
      const { system } = await sentWith(instructions);

      expect(system).toEqual([
        {
          type: "text",
          text: expect.stringContaining(instructions ?? "You are a helpful assistant."),
          cache_control: { type: "ephemeral" },
        },
      ]);
    },
  );
});
