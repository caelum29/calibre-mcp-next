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

type Layer = "domain" | "app" | "tools" | "adapters" | "root" | "entry";

/** Where every src module lives. A file that matches nothing has no home: that is a failure. */
const LAYER_OF: [RegExp, Layer][] = [
  [/^src\/domain\//, "domain"],
  [/^src\/app\//, "app"],
  [/^src\/tools\//, "tools"],
  [/^src\/adapters\//, "adapters"],
  [/^src\/(?:app|calibre-core|read)\.module\.ts$/, "root"],
  [/^src\/main\.ts$/, "entry"],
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
    fix: "app/ holds use-cases over domain + ports, free of Nest: declare a port and its DI token in src/app/ports.ts and implement it in src/adapters/.",
  },
  tools: {
    layers: ["domain", "app", "tools"],
    packages: /^(?:zod|rxjs|@nestjs\/common|@nestjs\/mcp)$/,
    fix: "tools/ are Nest providers with @Tool methods over app/ use-cases: inject ports by their token (@Inject(TOKEN)); adapters are bound in src/app.module.ts.",
  },
  adapters: {
    layers: ["domain", "app", "adapters"],
    // snowball-stemmers: the Snowball stemmer behind the Stemmer port (calibre-mcp #308 repair).
    packages: /^(?:node:|snowball-stemmers$)/,
    fix: "adapters/ implement ports from src/app/ports.ts and must not reach into tools/ or the framework.",
  },
  root: {
    layers: ["domain", "app", "tools", "adapters", "root"],
    packages: /^(?:@nestjs\/common|@nestjs\/core|@nestjs\/mcp)$/,
    fix: "The *.module.ts files bind adapters to tokens and list providers; keep other logic in the layers.",
  },
  entry: {
    // adapters: main.ts installs the JSON-lines log adapter as Nest's logger before Nest starts (ADR-0020).
    layers: ["root", "adapters"],
    packages: /^(?:@nestjs\/core|@nestjs\/mcp)$/,
    fix: "main.ts only installs the log adapter, boots the application context and serves stdio; put wiring in src/app.module.ts.",
  },
};

/** Why `from` may not import `target`, or undefined when it may. */
function importViolation(from: Layer, target: string): string | undefined {
  const rule = ALLOWED[from];
  if (target.startsWith("src/")) {
    const to = layerOf(target);
    return to && rule.layers.includes(to) ? undefined : rule.fix;
  }
  if (rule.packages.test(target)) return undefined;
  const why = SDK.test(target) ? "Nothing in src/ imports the MCP SDK: @nestjs/mcp is the seam. " : "";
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

/**
 * ADR-0019: use-cases never call use-cases. A file in src/app/ imports the domain and the ports
 * (src/app/ports.ts) and nothing else from src/app/; shared logic is a domain service or a port.
 */
function useCaseViolations(files: readonly SourceFile[]): string[] {
  return files
    .filter((f) => f.path.startsWith("src/app/") && f.path !== "src/app/ports.ts")
    .flatMap((f) =>
      importsOf(f)
        .filter((target) => target.startsWith("src/app/") && target !== "src/app/ports.ts")
        .map(
          (target) =>
            `${f.path} → ${target}: a use-case never calls another use-case (ADR-0019). Move the shared logic into src/domain/ or behind a port in src/app/ports.ts.`,
        ),
    );
}

/** ADR-0019: the Read and Write Slice modules never import each other; shared things are ports in the core module. */
function sliceViolations(files: readonly SourceFile[]): string[] {
  const slices = ["read", "write"];
  return files.flatMap((f) => {
    const own = slices.find((slice) => f.path === `src/${slice}.module.ts`);
    if (!own) return [];
    const other = slices.find((slice) => slice !== own);
    return importsOf(f)
      .filter((target) => target === `src/${other}.module.ts`)
      .map(
        (target) =>
          `${f.path} → ${target}: Read and Write never import each other (ADR-0019). Put what they share behind a port in src/calibre-core.module.ts.`,
      );
  });
}

// main.ts hands process.stdout to McpStdioServer through the wire tap (#72): the one place the
// stream is passed on, not written to. Only that exact hand-over is exempt; the e2e test parses stdout.
const STDIO_HAND_OVER = "{ stdin: process.stdin, stdout: process.stdout }";
const withoutStdioHandOver = (f: SourceFile, source: string): string =>
  f.path === "src/main.ts" ? source.replaceAll(STDIO_HAND_OVER, "") : source;

/** stdout is the JSON-RPC stream on stdio: one stray write corrupts it. */
function stdoutViolations(files: readonly SourceFile[]): string[] {
  return files.flatMap((f) =>
    /\bprocess\.stdout\b/.test(withoutStdioHandOver(f, stripComments(f.source)))
      ? [
          `${f.path}: writes to process.stdout. Log with Nest's new Logger(context): src/adapters/jsonl-log.ts writes it to stderr.`,
        ]
      : [],
  );
}

/**
 * Nest resolves a constructor parameter from `design:paramtypes` metadata, which neither tsx
 * (esbuild) nor the build emits here. Each parameter therefore names its token with @Inject().
 */
function injectViolations(files: readonly SourceFile[]): string[] {
  const ctor = /\bconstructor\s*\(((?:[^()]|\([^()]*\))*)\)/g;
  return files.flatMap((f) =>
    [...stripComments(f.source).matchAll(ctor)].flatMap(([, params]) =>
      splitParams(params!).some((p) => !p.startsWith("@Inject("))
        ? [`${f.path}: constructor parameter without @Inject(TOKEN). Add it; decorator metadata is not emitted.`]
        : [],
    ),
  );
}

function splitParams(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of list) {
    depth += ch === "(" ? 1 : ch === ")" ? -1 : 0;
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
    } else current += ch;
  }
  out.push(current.trim());
  return out.filter((p) => p.length > 0);
}

describe("architecture", () => {
  const files = readSources();

  it("reads the source tree", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("every module has a layer and imports only what its layer allows", () => {
    expect(layerViolations(files)).toEqual([]);
  });

  it("no use-case calls another use-case", () => {
    expect(useCaseViolations(files)).toEqual([]);
  });

  it("the Read and Write modules never import each other", () => {
    expect(sliceViolations(files)).toEqual([]);
  });

  it("nothing in src writes to stdout", () => {
    expect(stdoutViolations(files)).toEqual([]);
  });

  it("every constructor parameter names its DI token", () => {
    expect(injectViolations(files)).toEqual([]);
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
    ["src/domain/x.ts", `import { getStatus } from "../app/status.js";`],
    ["src/app/x.ts", `import { createNodeRuntime } from "../adapters/node-runtime.js";`],
    ["src/app/x.ts", `import { toolOk } from "../tools/result.js";`],
    ["src/tools/x.ts", `import { McpServer } from "@modelcontextprotocol/server";`],
    ["src/tools/x.ts", `import { NestFactory } from "@nestjs/core";`],
    ["src/app/x.ts", `import { Injectable } from "@nestjs/common";`],
    ["src/tools/x.ts", `import type { CallToolResult } from "@modelcontextprotocol/core";`],
    ["src/tools/x.ts", `import { createNodeRuntime } from "../adapters/node-runtime.js";`],
    ["src/adapters/x.ts", `import { StatusTool } from "../tools/status.tool.js";`],
    ["src/main.ts", `import { toolProviders } from "./tools/registry.js";`],
    ["src/main.ts", `import { serveStdio } from "@modelcontextprotocol/server/stdio";`],
    ["src/app.module.ts", `import { McpServer } from "@modelcontextprotocol/server";`],
    ["src/stray.ts", ``],
  ])("flags %s importing %j", (path, source) => {
    expect(layerViolations([file(path, source)])).toHaveLength(1);
  });

  it.each([
    ["src/domain/x.ts", `import type { ProtocolEra } from "./protocol-era.js";`],
    ["src/app/x.ts", `import type { RuntimeInfo } from "./ports.js";`],
    ["src/tools/x.ts", `import { z } from "zod";\nimport { getStatus } from "../app/status.js";`],
    ["src/tools/x.ts", `import { Inject } from "@nestjs/common";\nimport { Tool } from "@nestjs/mcp";`],
    ["src/adapters/x.ts", `import { readFileSync } from "node:fs";`],
    [
      "src/app.module.ts",
      `import { McpModule } from "@nestjs/mcp";\nimport { StatusTool } from "./tools/status.tool.js";`,
    ],
    ["src/main.ts", `import { McpStdioServer } from "@nestjs/mcp";\nimport { AppModule } from "./app.module.js";`],
  ])("allows %s importing %j", (path, source) => {
    expect(layerViolations([file(path, source)])).toEqual([]);
  });

  it("flags a use-case importing another use-case but allows ports and the domain", () => {
    const bad = file("src/app/a.ts", `import { getStatus } from "./status.js";`);
    const good = file(
      "src/app/a.ts",
      `import type { RuntimeInfo } from "./ports.js";\nimport { ok } from "../domain/result.js";`,
    );
    expect(useCaseViolations([bad])).toHaveLength(1);
    expect(useCaseViolations([good])).toEqual([]);
    expect(useCaseViolations([file("src/app/ports.ts", `import type { X } from "./a.js";`)])).toEqual([]);
  });

  it("flags Read importing Write and Write importing Read", () => {
    expect(
      sliceViolations([file("src/read.module.ts", `import { WriteModule } from "./write.module.js";`)]),
    ).toHaveLength(1);
    expect(
      sliceViolations([file("src/write.module.ts", `import { ReadModule } from "./read.module.js";`)]),
    ).toHaveLength(1);
    expect(
      sliceViolations([file("src/read.module.ts", `import { CalibreCoreModule } from "./calibre-core.module.js";`)]),
    ).toEqual([]);
  });

  it("flags constructor parameters without @Inject", () => {
    const ok = `constructor(@Inject(A) private readonly a: A, @Inject(B) b: B) {}`;
    const bad = `constructor(@Inject(A) a: A, private readonly b: B) {}`;
    expect(injectViolations([file("src/tools/x.ts", ok)])).toEqual([]);
    expect(injectViolations([file("src/tools/x.ts", `constructor() {}`)])).toEqual([]);
    expect(injectViolations([file("src/tools/x.ts", bad)])).toHaveLength(1);
  });

  it("flags stdout writes but not comments about them", () => {
    expect(stdoutViolations([file("src/a.ts", `process.stdout.write("x");`)])).toHaveLength(1);
    expect(stdoutViolations([file("src/a.ts", `// never process.stdout here`)])).toEqual([]);
    expect(
      stdoutViolations([file("src/main.ts", `listen(tap({ stdin: process.stdin, stdout: process.stdout }))`)]),
    ).toEqual([]);
    expect(
      stdoutViolations([file("src/main.ts", `listen({ stdin, stdout: process.stdout }); process.stdout.write("x")`)]),
    ).toHaveLength(1);
    expect(
      stdoutViolations([file("src/a.ts", `listen(tap({ stdin: process.stdin, stdout: process.stdout }))`)]),
    ).toHaveLength(1);
  });
});
