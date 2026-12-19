// Pins how @modelcontextprotocol/server 2.5.0 answers what it refuses itself (#72): the rejections
// extension recognises these exact shapes, so an SDK bump that changes them fails here, loudly, not silently
// in the log. Through the MCP client, both protocol eras.
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ToolResult } from "../../src/tools/kit/types.js";
import { SDK_REJECTION } from "../../src/tools/extensions/sdk-rejections.js";
import { connectStdio, type Connected, type Mode } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

@Injectable()
class BadOutTool {
  @Tool({ name: "test_bad_out", description: "Breaks its output schema.", outputSchema: z.object({ n: z.number() }) })
  run(): ToolResult {
    return { content: [{ type: "text", text: "x" }], structuredContent: { n: "nope" } };
  }
}

@Injectable()
class NoStructuredTool {
  @Tool({
    name: "test_no_sc",
    description: "Declares an output schema, returns none.",
    outputSchema: z.object({ n: z.number() }),
  })
  run(): ToolResult {
    return { content: [{ type: "text", text: "x" }] };
  }
}

const textOf = (r: { content: unknown }): string =>
  z.array(z.object({ text: z.string() })).parse(r.content)[0]?.text ?? "";

const eras: Mode[] = [{ pin: "2026-07-28" }, "legacy"];

describe.each(eras)("SDK 2.5.0 rejections, era %j", (mode) => {
  it("answers refused arguments with an isError result starting with the arguments prefix", async () => {
    const c = await connectStdio(mode, []);
    open.push(c);
    const r = await c.client.callTool({ name: "calibre_find_books", arguments: { query: 123 } });
    expect([r.isError, textOf(r)]).toEqual([
      true,
      `${SDK_REJECTION.arguments}calibre_find_books: query: Invalid input: expected string, received number`,
    ]);
  });

  it("answers a refused result with an isError result starting with the result prefix", async () => {
    const c = await connectStdio(mode, [BadOutTool]);
    open.push(c);
    const r = await c.client.callTool({ name: "test_bad_out", arguments: {} });
    expect([r.isError, textOf(r)]).toEqual([
      true,
      `${SDK_REJECTION.result}test_bad_out: n: Invalid input: expected number, received string`,
    ]);
  });

  // Not the SDK's "has an output schema but no structured content" text: with @nestjs/mcp in front, a
  // missing result is validated as undefined, so the result prefix covers it too.
  it("answers a missing structuredContent under an output schema with the result prefix", async () => {
    const c = await connectStdio(mode, [NoStructuredTool]);
    open.push(c);
    const r = await c.client.callTool({ name: "test_no_sc", arguments: {} });
    expect([r.isError, textOf(r)]).toEqual([
      true,
      `${SDK_REJECTION.result}test_no_sc: n: Invalid input: expected number, received undefined`,
    ]);
  });

  it("answers an unknown tool with a JSON-RPC error of the pinned code and message", async () => {
    const c = await connectStdio(mode, []);
    open.push(c);
    await expect(c.client.callTool({ name: "no_such_tool", arguments: {} })).rejects.toMatchObject({
      code: SDK_REJECTION.unknownToolCode,
      message: "Tool no_such_tool not found",
    });
  });
});
