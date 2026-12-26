// One property over the whole catalog (ADR-0018): for every listed tool, generated arguments,
// strings with null bytes and zero-width characters included, never make the call fail outside a
// tool result or the handler throw. The result is an isError result or carries structuredContent,
// which the client validates against the tool's outputSchema.
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { JsonObject, JsonValue } from "../../src/domain/kernel/json.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";
import type { ListedTool } from "./catalog-lint.js";
import { SCENARIOS } from "./scenarios.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const NASTY = ["\u0000", "​", "‍", "﻿", "a\u0000b", "‮evil", "\u0000​"];

const nastyString = fc.oneof(
  fc.string(),
  fc.constantFrom(...NASTY),
  fc.tuple(fc.string(), fc.constantFrom(...NASTY), fc.string()).map((parts) => parts.join("")),
);

const anyValue: fc.Arbitrary<JsonValue> = fc.oneof(
  nastyString,
  fc.integer(),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.boolean(),
  fc.constant(null),
  fc.array(nastyString, { maxLength: 3 }),
  fc.dictionary(nastyString, nastyString, { maxKeys: 3 }),
);

/** A value of the parameter's own JSON type half the time, anything the other half. */
function valueFor(schema: JsonValue): fc.Arbitrary<JsonValue> {
  const type = typeof schema === "object" && schema !== null && !Array.isArray(schema) ? schema["type"] : undefined;
  const typed = new Map<unknown, fc.Arbitrary<JsonValue>>([
    ["string", nastyString],
    ["integer", fc.integer()],
    ["number", fc.double({ noNaN: true, noDefaultInfinity: true })],
    ["boolean", fc.boolean()],
    ["array", fc.array(anyValue, { maxLength: 3 })],
  ]);
  return fc.oneof(typed.get(type) ?? anyValue, anyValue);
}

/** Arguments for a tool: some of its own parameters, plus keys it does not know. */
function argumentsFor(tool: ListedTool): fc.Arbitrary<JsonObject> {
  const own = Object.fromEntries(Object.entries(tool.inputSchema.properties ?? {}).map(([n, s]) => [n, valueFor(s)]));
  return fc
    .tuple(fc.record(own, { requiredKeys: [] }), fc.dictionary(nastyString, anyValue, { maxKeys: 2 }))
    .map(([known, junk]) => {
      const args: JsonObject = { ...junk };
      for (const [name, value] of Object.entries(known)) if (value !== undefined) args[name] = value;
      return args;
    });
}

const textOf = (content: unknown[]): string =>
  content.map((c) => (typeof c === "object" && c !== null && "text" in c ? String(c.text) : "")).join("\n");

/** Connect with the tool's first scenario's fakes, so the handler runs on realistic data. */
async function connectFor(name: string, extra: Parameters<typeof connectStdio>[1] = []) {
  const scenario = SCENARIOS.find((s) => s.tool === name);
  const settings = { ...(scenario?.settings ?? fakeSettings), writeEnabled: true };
  const server = scenario?.server() ?? new FakeContentServer();
  const providerOverrides = scenario?.ports?.() ?? [];
  const connected = await connectStdio({ pin: "2026-07-28" }, extra, { server, settings, providerOverrides });
  open.push(connected);
  return connected.client;
}

/** The property for one tool; resolves to whether it failed, with fast-check's report of the failure. */
async function checkTool(client: Connected["client"], tool: ListedTool, numRuns = 40) {
  const property = fc.asyncProperty(argumentsFor(tool), async (args) => {
    const result = await client.callTool({ name: tool.name, arguments: args });
    const text = textOf(result.content);
    if (text.startsWith("[internal]")) return false;
    return result.isError === true || result.structuredContent !== undefined;
  });
  try {
    await fc.assert(property, { numRuns });
    return { failed: false, message: "" };
  } catch (error) {
    return { failed: true, message: String(error) };
  }
}

@Injectable()
class ChokesOnNullTool {
  @Tool({ name: "calibre_fixture_chokes", inputSchema: z.object({ query: z.string().optional() }) })
  run({ query }: { query?: string }): string {
    if (query?.includes("\u0000")) throw new Error("null byte");
    return "ok";
  }
}

describe("every listed tool, under generated arguments", () => {
  it("answers with a tool result, never a throw", async () => {
    const listing = await connectFor("calibre_status");
    const { tools } = await listing.listTools();
    for (const tool of tools) {
      const report = await checkTool(await connectFor(tool.name), tool);
      expect(report.failed ? `${tool.name}: ${report.message}` : "").toBe("");
    }
  });

  it("catches a deliberately broken fixture tool that throws on a null byte", async () => {
    const client = await connectFor("calibre_fixture_chokes", [ChokesOnNullTool]);
    const tool = (await client.listTools()).tools.find((t) => t.name === "calibre_fixture_chokes");
    const report = await checkTool(client, tool!, 300);
    expect(report.failed).toBe(true);
  });
});
