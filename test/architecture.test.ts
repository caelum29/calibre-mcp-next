// Fitness functions for the layering in AGENTS.md. Each failure message names the fix, so an
// agent that trips one knows what to change. Each detector also has its own test below, so a
// rule cannot silently stop matching.
import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

interface SourceFile {
  path: string; // repo-relative, forward slashes
  source: string;
}

function readSources(): SourceFile[] {
  return readdirSync(join(ROOT, "src"), { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(".ts"))
    .map((e) => {
      const abs = join(e.parentPath, e.name);
      return { path: relative(ROOT, abs).split("\\").join("/"), source: readFileSync(abs, "utf8") };
    });
}

/** Code only: comments may name forbidden modules when they explain a rule. */
function stripComments(source: string): string {
  return source.replaceAll(/\/\*[\s\S]*?\*\//g, "").replaceAll(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

const IMPORT_SPEC = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/gm;

/** Import targets: relative ones resolved to repo paths (`src/x/y.ts`), packages as written. */
function importsOf(file: SourceFile): string[] {
  const dir = posix.dirname(file.path);
  return [...stripComments(file.source).matchAll(IMPORT_SPEC)].map(([, spec]) =>
    spec!.startsWith(".") ? posix.join(dir, spec!).replace(/\.js$/, ".ts") : spec!,
  );
}

// ── layers ──────────────────────────────────────────────────────────────────────────

type Layer = "domain" | "app" | "tools" | "adapters" | "seam" | "entry" | "infra";

/** Where every src module lives. A file that matches nothing has no home: that is a failure. */
const LAYER_OF: [RegExp, Layer][] = [
  [/^src\/domain\//, "domain"],
  [/^src\/app\//, "app"],
  [/^src\/tools\//, "tools"],
  [/^src\/adapters\//, "adapters"],
  [/^src\/server\.ts$/, "seam"],
  [/^src\/main\.ts$/, "entry"],
  [/^src\/logging\.ts$/, "infra"],
];

function layerOf(path: string): Layer | undefined {
  return LAYER_OF.find(([re]) => re.test(path))?.[1];
}

const SDK = /^@modelcontextprotocol\/(?:sdk|server|client|core)(?:\/|$)/;

/** Which layers each layer may import, and which packages. `node:` builtins are listed explicitly. */
const ALLOWED: Record<Layer, { layers: Layer[]; packages: RegExp; fix: string }> = {
  domain: {
    layers: ["domain"],
    packages: /^$/,
    fix: "domain/ is pure: move I/O behind a port in src/app/ports.ts and pass the data in.",
  },
  app: {
    layers: ["domain", "app"],
    packages: /^$/,
    fix: "app/ holds use-cases over domain + ports: declare a port in src/app/ports.ts and implement it in src/adapters/.",
  },
  tools: {
    layers: ["domain", "app", "tools"],
    packages: /^zod$/,
    fix: "tools/ is SDK-free and adapter-free: take what you need from ToolDeps (src/tools/types.ts), wired in src/server.ts.",
  },
  adapters: {
    layers: ["domain", "app", "adapters"],
    packages: /^node:/,
    fix: "adapters/ implement ports from src/app/ports.ts and must not reach into tools/ or the MCP seam.",
  },
  seam: {
    layers: ["domain", "app", "tools", "adapters", "infra"],
    packages: /^(?:zod|@modelcontextprotocol\/server)$/,
    fix: "server.ts wires adapters and registers tools; keep other logic in the layers.",
  },
  entry: {
    layers: ["seam", "infra"],
    packages: /^@modelcontextprotocol\/server\/stdio$/,
    fix: "main.ts only starts the transport; put wiring in src/server.ts.",
  },
  infra: { layers: [], packages: /^$/, fix: "logging.ts stays dependency-free." },
};

/** Why `from` may not import `target`, or undefined when it may. */
function importViolation(from: Layer, target: string): string | undefined {
  const rule = ALLOWED[from];
  if (target.startsWith("src/")) {
    const to = layerOf(target);
    return to && rule.layers.includes(to) ? undefined : rule.fix;
  }
  if (rule.packages.test(target)) return undefined;
  const why = SDK.test(target) ? "Only src/server.ts and src/main.ts may import the MCP SDK. " : "";
  return `${why}${rule.fix}`;
}

function layerViolations(files: readonly SourceFile[]): string[] {
  return files.flatMap((file) => {
    const from = layerOf(file.path);
    if (!from) return [`${file.path}: no layer. Put it under src/{domain,app,tools,adapters}/.`];
    return importsOf(file).flatMap((target) => {
      const fix = importViolation(from, target);
      return fix ? [`${file.path} → ${target}: ${fix}`] : [];
    });
  });
}

/** stdout is the JSON-RPC stream on stdio: one stray write corrupts it. */
function stdoutViolations(files: readonly SourceFile[]): string[] {
  return files.flatMap((f) =>
    /\bprocess\.stdout\b/.test(stripComments(f.source))
      ? [`${f.path}: writes to process.stdout. Log through src/logging.ts (stderr).`]
      : [],
  );
}

describe("architecture", () => {
  const files = readSources();

  it("reads the source tree", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("every module has a layer and imports only what its layer allows", () => {
    expect(layerViolations(files)).toEqual([]);
  });

  it("nothing in src writes to stdout", () => {
    expect(stdoutViolations(files)).toEqual([]);
  });
});

function file(path: string, source: string): SourceFile {
  return { path, source };
}

describe("architecture detectors", () => {
  it("parses every import form and ignores comments", () => {
    const src = [
      `import { a } from "./a.js";`,
      `import type { B } from '../app/ports.js';`,
      `export { c } from "./c.js";`,
      `import "./side.js";`,
      `const d = await import("node:fs");`,
      `// import { x } from "./commented.js";`,
      `/* from "./block.js" */`,
    ].join("\n");
    expect(importsOf(file("src/tools/x.ts", src))).toEqual([
      "src/tools/a.ts",
      "src/app/ports.ts",
      "src/tools/c.ts",
      "src/tools/side.ts",
      "node:fs",
    ]);
  });

  it.each([
    ["src/domain/x.ts", `import { readFileSync } from "node:fs";`],
    ["src/domain/x.ts", `import { ping } from "../app/ping.js";`],
    ["src/app/x.ts", `import { createNodeRuntime } from "../adapters/node-runtime.js";`],
    ["src/app/x.ts", `import { toolOk } from "../tools/result.js";`],
    ["src/tools/x.ts", `import { McpServer } from "@modelcontextprotocol/server";`],
    ["src/tools/x.ts", `import type { CallToolResult } from "@modelcontextprotocol/core";`],
    ["src/tools/x.ts", `import { createNodeRuntime } from "../adapters/node-runtime.js";`],
    ["src/adapters/x.ts", `import { pingTool } from "../tools/ping.js";`],
    ["src/main.ts", `import { allTools } from "./tools/registry.js";`],
    ["src/stray.ts", ``],
  ])("flags %s importing %j", (path, source) => {
    expect(layerViolations([file(path, source)])).toHaveLength(1);
  });

  it.each([
    ["src/domain/x.ts", `import type { ProtocolEra } from "./protocol-era.js";`],
    ["src/app/x.ts", `import type { RuntimeInfo } from "./ports.js";`],
    ["src/tools/x.ts", `import { z } from "zod";\nimport { ping } from "../app/ping.js";`],
    ["src/adapters/x.ts", `import { readFileSync } from "node:fs";`],
    ["src/server.ts", `import { McpServer } from "@modelcontextprotocol/server";`],
    ["src/main.ts", `import { serveStdio } from "@modelcontextprotocol/server/stdio";`],
  ])("allows %s importing %j", (path, source) => {
    expect(layerViolations([file(path, source)])).toEqual([]);
  });

  it("flags stdout writes but not comments about them", () => {
    expect(stdoutViolations([file("src/a.ts", `process.stdout.write("x");`)])).toHaveLength(1);
    expect(stdoutViolations([file("src/a.ts", `// never process.stdout here`)])).toEqual([]);
  });
});
