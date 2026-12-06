// TEMPORARY (#385): tools/list and every catalog scenario's result, compared byte for byte with a
// baseline taken on main before the change. Removed before merge; its output goes in the PR.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { connectStdio, fakeSettings, type Connected } from "./helpers.js";
import type { JsonObject } from "../src/domain/kernel/json.js";
import { SCENARIOS, type Scenario } from "./catalog/scenarios.js";

const BASELINE = process.env["BYTE_BASELINE"] ?? "";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(ports: Parameters<typeof connectStdio>[2]) {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], ports);
  open.push(connected);
  return connected.client;
}

// Limits at and past their bounds, so every clamp and limit hint is in the dump.
const BOUNDS: { tool: string; args: JsonObject }[] = [
  { tool: "calibre_find_books", args: { limit: 999 } },
  { tool: "calibre_find_books", args: { limit: -3 } },
  { tool: "calibre_search_full_text", args: { query: "darcy", limit: 999 } },
  { tool: "calibre_search_in_book", args: { book_id: 42, query: "python", limit: 999 } },
  { tool: "calibre_search_in_book", args: { book_id: 42, query: "fluent python", mode: "keyword" } },
  { tool: "calibre_search_annotations", args: { limit: 999 } },
  { tool: "calibre_search_notes", args: { query: "intro", limit: 999 } },
  { tool: "calibre_list_category_items", args: { category: "tags", limit: 999 } },
  { tool: "calibre_read_book", args: { book_id: 42, max_chars: 5 } },
  { tool: "calibre_read_book", args: { book_id: 42, max_chars: 99_999 } },
  { tool: "calibre_get_book_outline", args: { book_id: 42, max_level: 99 } },
];

/** The scenario's server and ports, reused for a bounds call to the same tool. */
const scenarioOf = (tool: string): Scenario => {
  const found = SCENARIOS.find((s) => s.tool === tool && s.title !== "unknown Library");
  if (found === undefined) throw new Error(`no scenario for ${tool}`);
  return found;
};

async function dump(): Promise<string> {
  const parts: string[] = [];
  for (const writeEnabled of [false, true]) {
    const client = await connect({ settings: { ...fakeSettings, writeEnabled } });
    parts.push(`## tools/list writeEnabled=${writeEnabled}\n${JSON.stringify(await client.listTools(), null, 1)}`);
  }
  const calls = [
    ...SCENARIOS.map((s) => ({ name: `${s.tool}, ${s.title}`, scenario: s, args: s.args })),
    ...BOUNDS.map((b) => ({
      name: `${b.tool}, bounds ${JSON.stringify(b.args)}`,
      scenario: scenarioOf(b.tool),
      args: b.args,
    })),
  ];
  for (const { name, scenario, args } of calls) {
    const client = await connect({
      server: scenario.server(),
      settings: scenario.settings ?? fakeSettings,
      providerOverrides: scenario.ports?.() ?? [],
    });
    const result = await client.callTool({ name: scenario.tool, arguments: args });
    parts.push(`## ${name}\n${JSON.stringify(result, null, 1)}`);
  }
  // fresh random nonce per result: the only part that differs between two runs
  return parts.join("\n\n").replaceAll(/untrusted [0-9a-f]{8}/g, "untrusted NONCE");
}

describe.skipIf(BASELINE === "")("byte identity with main (#385, temporary)", () => {
  it("tools/list and every scenario's result match the baseline", { timeout: 120_000 }, async () => {
    const now = await dump();
    if (!existsSync(BASELINE)) {
      writeFileSync(BASELINE, now);
      return;
    }
    const before = readFileSync(BASELINE, "utf8");
    process.stderr.write(`compared ${now.split("\n## ").length} sections, ${now.length} chars, with the baseline\n`);
    expect(now).toBe(before);
  });
});
