// TEMPORARY (#404): tools/list (Write gate on) and every calibre_add_books catalog scenario's
// result, compared byte for byte with a baseline taken on main before the change. Removed before
// merge; its output goes in the PR.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { connectStdio, fakeSettings, type Connected } from "./helpers.js";
import type { JsonObject } from "../src/domain/kernel/json.js";
import { SCENARIOS, type Scenario } from "./catalog/scenarios.js";

const BASELINE = process.env["BYTE_BASELINE"] ?? "";
const TOOL = "calibre_add_books";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(ports: Parameters<typeof connectStdio>[2]) {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], ports);
  open.push(connected);
  return connected.client;
}

const paths = (n: number): string[] => Array.from({ length: n }, (_, i) => `/books/f${i}.epub`);

// The file limit at and past its bounds, so the schema's refusals are in the dump.
const BOUNDS: JsonObject[] = [
  { paths: [], library_id: "My_Books" },
  { paths: paths(20), library_id: "My_Books" },
  { paths: paths(21), library_id: "My_Books" },
];

const scenarios = SCENARIOS.filter((s) => s.tool === TOOL);
const first = (): Scenario => {
  const found = scenarios[0];
  if (found === undefined) throw new Error(`no scenario for ${TOOL}`);
  return found;
};

async function dump(): Promise<string> {
  const parts: string[] = [];
  const client = await connect({ settings: { ...fakeSettings, writeEnabled: true } });
  parts.push(`## tools/list writeEnabled=true\n${JSON.stringify(await client.listTools(), null, 1)}`);
  const calls = [
    ...scenarios.map((s) => ({ name: s.title, scenario: s, args: s.args })),
    ...BOUNDS.map((args) => ({ name: `bounds ${JSON.stringify(args)}`, scenario: first(), args })),
  ];
  for (const { name, scenario, args } of calls) {
    const c = await connect({
      server: scenario.server(),
      settings: scenario.settings ?? fakeSettings,
      providerOverrides: scenario.ports?.() ?? [],
    });
    const result = await c.callTool({ name: TOOL, arguments: args });
    parts.push(`## ${name}\n${JSON.stringify(result, null, 1)}`);
  }
  // fresh random nonce per result: the only part that differs between two runs
  return parts.join("\n\n").replaceAll(/untrusted [0-9a-f]{8}/g, "untrusted NONCE");
}

describe.skipIf(BASELINE === "")("byte identity with main (#404, temporary)", () => {
  it("tools/list and every calibre_add_books result match the baseline", { timeout: 120_000 }, async () => {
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
