// Input coercion over the catalog (issue #16): some clients send every argument as a string, so
// each number, integer, boolean, array or object parameter of every listed tool must accept its
// string form. A fixture tool with a plain z.number() parameter must fail the check.
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { JsonObject, JsonValue } from "../../src/domain/kernel/json.js";
import { CoercedBool, CoercedInt, jsonArray, jsonRecord, limitParam } from "../../src/tools/kit/coerce.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";
import type { ListedTool } from "./catalog-lint.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(extra: Parameters<typeof connectStdio>[1] = []) {
  const connected = await connectStdio({ pin: "2026-07-28" }, extra, {
    settings: { ...fakeSettings, writeEnabled: true },
  });
  open.push(connected);
  return connected.client;
}

const textOf = (content: unknown[]): string =>
  content.map((c) => (typeof c === "object" && c !== null && "text" in c ? String(c.text) : "")).join("\n");

const isObject = (v: unknown): v is JsonObject => typeof v === "object" && v !== null && !Array.isArray(v);

const SAMPLES = new Map<string, JsonValue>([
  ["integer", 1],
  ["number", 1],
  ["boolean", false],
  ["object", {}],
  ["string", "x"],
]);

/** An object with each required property sampled, as rename_tags' {from, to} items need (#245). */
function sampleObject(schema: JsonObject): JsonObject {
  const properties = isObject(schema["properties"]) ? schema["properties"] : {};
  const required = Array.isArray(schema["required"]) ? schema["required"].map(String) : [];
  return Object.fromEntries(required.map((name) => [name, sample(properties[name])]));
}

/** A valid value for a JSON Schema: its default, else the smallest thing of its type. */
function sample(schema: unknown): JsonValue {
  if (!isObject(schema)) return "x";
  if (schema["default"] !== undefined) return schema["default"];
  const enumValues = schema["enum"];
  if (Array.isArray(enumValues) && enumValues.length > 0) return enumValues[0] ?? "x";
  if (schema["type"] === "array") return [sample(schema["items"])];
  if (schema["type"] === "object" && isObject(schema["properties"])) return sampleObject(schema);
  return SAMPLES.get(String(schema["type"])) ?? "x";
}

const STRINGIFIED = new Set(["integer", "number", "boolean", "array", "object"]);

/** For each parameter a client may stringify: the call with it as a string and every required one set. */
function stringFormCalls(tool: ListedTool): { param: string; args: JsonObject }[] {
  const properties = Object.entries(tool.inputSchema.properties ?? {});
  const required = new Set(tool.inputSchema.required ?? []);
  const base: JsonObject = Object.fromEntries(
    properties.filter(([name]) => required.has(name)).map(([n, s]) => [n, sample(s)]),
  );
  return properties.flatMap(([param, schema]) => {
    if (!isObject(schema) || !STRINGIFIED.has(String(schema["type"]))) return [];
    const value = sample(schema);
    return [{ param, args: { ...base, [param]: typeof value === "string" ? value : JSON.stringify(value) } }];
  });
}

/** `tool.param` for each parameter whose string form is refused as invalid input. */
async function coercionFailures(client: Connected["client"], tools: ListedTool[]): Promise<string[]> {
  const failures: string[] = [];
  for (const tool of tools) {
    for (const { param, args } of stringFormCalls(tool)) {
      const result = await client.callTool({ name: tool.name, arguments: args });
      const refused = result.isError === true && /Input validation error/.test(textOf(result.content));
      if (refused) failures.push(`${tool.name}.${param}`);
    }
  }
  return failures;
}

@Injectable()
class StrictTool {
  @Tool({ name: "calibre_fixture_strict", inputSchema: z.object({ limit: z.number(), exact: z.boolean().optional() }) })
  run(): string {
    return "ok";
  }
}

@Injectable()
class CoercingTool {
  @Tool({
    name: "calibre_fixture_coercing",
    inputSchema: z.object({
      limit: limitParam({ max: 50, default: 20, min: 1 }),
      page: CoercedInt(),
      exact: CoercedBool(),
      ids: jsonArray(z.number()),
      fields: jsonRecord(z.string()).optional(),
    }),
  })
  run(args: JsonObject): string {
    return JSON.stringify(args);
  }
}

describe("input coercion over the catalog", () => {
  it("every listed tool accepts the string form of each parameter", async () => {
    const client = await connect();
    expect(await coercionFailures(client, (await client.listTools()).tools)).toEqual([]);
  });

  it("fails a deliberately broken fixture tool with plain z.number() and z.boolean(), naming them", async () => {
    const client = await connect([StrictTool]);
    const tools = (await client.listTools()).tools.filter((t) => t.name === "calibre_fixture_strict");
    expect(await coercionFailures(client, tools)).toEqual([
      "calibre_fixture_strict.limit",
      "calibre_fixture_strict.exact",
    ]);
  });

  it("passes a fixture tool built from the coercion helpers", async () => {
    const client = await connect([CoercingTool]);
    const tools = (await client.listTools()).tools.filter((t) => t.name === "calibre_fixture_coercing");
    expect(await coercionFailures(client, tools)).toEqual([]);
  });
});

describe("issue #16 examples through MCP", () => {
  it('reads limit "5", ids "[1,2]" and exact "false" as 5, [1, 2] and false', async () => {
    const client = await connect([CoercingTool]);
    const result = await client.callTool({
      name: "calibre_fixture_coercing",
      arguments: { limit: "5", page: "2", exact: "false", ids: "[1,2]" },
    });
    expect(JSON.parse(textOf(result.content))).toEqual({ limit: 5, page: 2, exact: false, ids: [1, 2] });
  });

  it("answers an unparsable JSON string with a validation error that names the argument", async () => {
    const client = await connect([CoercingTool]);
    const result = await client.callTool({
      name: "calibre_fixture_coercing",
      arguments: { page: 1, exact: true, ids: "[1," },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result.content)).toMatch(
      /^Input validation error: .*\bids: Invalid input: expected array, received string/,
    );
  });
});
