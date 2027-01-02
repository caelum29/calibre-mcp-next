// Fitness functions for the layering in AGENTS.md. Each failure message names the fix, so an
// agent that trips one knows what to change. Each detector also has its own test below, so a
// rule cannot silently stop matching.
import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative } from "node:path";
import { describe, expect, it } from "vitest";
import oxlintConfig from "../oxlint.config.js";
import { importSpecifiers } from "./import-specifiers.js";
import { maxParams, typeSignatures } from "./type-signatures.js";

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

/** Import targets: relative ones resolved to repo paths (`src/x/y.ts`), packages as written. */
function importsOf(file: SourceFile): string[] {
  const dir = posix.dirname(file.path);
  // read from tokens, so a string holding `from "x"` is no import (#265)
  return importSpecifiers(file.source).map((spec) =>
    spec.startsWith(".") ? posix.join(dir, spec).replace(/\.js$/, ".ts") : spec,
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
  [/^src\/(?:app|calibre-core|read|figures|write|curation|semantic)\.module\.ts$/, "root"],
  // what the environment decides, built from the adapters once for AppModule.forRoot (#596)
  [/^src\/load-runtime\.ts$/, "root"],
  // the command line's own composition, without McpModule (ADR-0060, #991)
  [/^src\/cli\.ts$/, "root"],
  // `index build` of it: its own composition too, over the core and the Semantic Slice (#994)
  [/^src\/index-build\.ts$/, "root"],
  // the binding helper of the Slice modules (ADR-0021): root, so app/ and tools/ never see a Nest provider
  [/^src\/provide-over-ports\.ts$/, "root"],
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
    fix: "domain/ is pure: move I/O behind a port in src/app/ports/<group>.ts and pass the data in.",
  },
  app: {
    layers: ["domain", "app"],
    packages: /^$/,
    fix: "app/ holds use-cases over domain + ports, free of Nest: declare a port and its DI token in src/app/ports/<group>.ts and implement it in src/adapters/.",
  },
  tools: {
    layers: ["domain", "app", "tools"],
    packages: /^(?:zod|rxjs|@nestjs\/common|@nestjs\/mcp)$/,
    fix: "tools/ are Nest providers with @Tool methods over app/ use-cases: inject the bound use-case by its token (@Inject(FIND_BOOKS) private readonly run: FindBooks), which the Slice module binds over its ports with provideOverPorts (ADR-0021); adapters are bound in src/calibre-core.module.ts.",
  },
  adapters: {
    layers: ["domain", "app", "adapters"],
    // snowball-stemmers: the Snowball stemmer behind the Stemmer port (calibre-mcp #308 repair).
    // @huggingface/transformers: the models behind Embedder and Reranker; modelLibraryViolations says where and how.
    packages: /^(?:node:|snowball-stemmers$|@huggingface\/transformers$)/,
    fix: "adapters/ implement ports from src/app/ports/<group>.ts and must not reach into tools/ or the framework.",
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

// ADR-0038: MCP extensions hold the SDK server, so their folder is the one place in src/ that imports it
const EXTENSIONS_DIR = "src/tools/extensions/";
const SDK_SERVER = /^@modelcontextprotocol\/server(?:\/|$)/;

/** Why `from` may not import `target`, or undefined when it may. */
function importViolation(from: Layer, target: string): string | undefined {
  const rule = ALLOWED[from];
  if (target.startsWith("src/")) {
    const to = layerOf(target);
    return to && rule.layers.includes(to) ? undefined : rule.fix;
  }
  if (rule.packages.test(target)) return undefined;
  const why = SDK.test(target)
    ? `Nothing in src/ imports the MCP SDK: @nestjs/mcp is the seam, and only ${EXTENSIONS_DIR} may import @modelcontextprotocol/server, for an MCP extension's setup (ADR-0038). `
    : "";
  return `${why}${rule.fix}`;
}

function layerViolations(files: readonly SourceFile[]): string[] {
  return files.flatMap((file) => {
    const from = layerOf(file.path);
    if (!from) return [`${file.path}: no layer. Put it under src/{domain,app,tools,adapters}/.`];
    return importsOf(file).flatMap((target) => {
      if (file.path.startsWith(EXTENSIONS_DIR) && SDK_SERVER.test(target)) return [];
      const fix = importViolation(from, target);
      return fix ? [`${file.path} → ${target}: ${fix}`] : [];
    });
  });
}

// One ports file per adapter group (ADR-0022): src/app/ports/<group>.ts.
const PORTS_DIR = "src/app/ports/";

/**
 * ADR-0019: use-cases never call use-cases. A file in src/app/ imports the domain and the ports
 * (src/app/ports/) and nothing else from src/app/; shared logic is a domain service or a port.
 */
function useCaseViolations(files: readonly SourceFile[]): string[] {
  return files
    .filter((f) => f.path.startsWith("src/app/") && !f.path.startsWith(PORTS_DIR))
    .flatMap((f) =>
      importsOf(f)
        .filter((target) => target.startsWith("src/app/") && !target.startsWith(PORTS_DIR))
        .map(
          (target) =>
            `${f.path} → ${target}: a use-case never calls another use-case (ADR-0019). Move the shared logic into src/domain/ or behind a port in src/app/ports/<group>.ts.`,
        ),
    );
}

/**
 * ADR-0048: a use-case names the Content Server methods it calls. Outside ports/, `ContentServer`
 * appears only as the first argument of `Pick<ContentServer, …>` and in `import type`.
 */
function contentServerViolations(files: readonly SourceFile[]): string[] {
  return files
    .filter((f) => f.path.startsWith("src/app/") && !f.path.startsWith(PORTS_DIR))
    .flatMap((f) => {
      const code = stripComments(f.source)
        .replaceAll(/^import\s+type\s[^;]*;/gm, "")
        .replaceAll(/\bPick<\s*ContentServer\s*,/g, "");
      return /\bContentServer\b/.test(code)
        ? [
            `${f.path}: names ContentServer outside Pick<ContentServer, …>. Declare \`type <Name>Server = Pick<ContentServer, "method", …>\` with the methods this file calls, and use that alias in its ports and helpers (ADR-0048).`,
          ]
        : [];
    });
}

/** ADR-0019, ADR-0041: the Slice modules never import each other; shared things are ports in the core module. */
function sliceViolations(files: readonly SourceFile[]): string[] {
  const slices = ["read", "figures", "write", "curation", "semantic"];
  return files.flatMap((f) => {
    const own = slices.find((slice) => f.path === `src/${slice}.module.ts`);
    if (!own) return [];
    const others = new Set(slices.flatMap((slice) => (slice === own ? [] : [`src/${slice}.module.ts`])));
    return importsOf(f)
      .filter((target) => others.has(target))
      .map(
        (target) =>
          `${f.path} → ${target}: the Slice modules (Read, Figures, Write, Curation, Semantic) never import each other (ADR-0019). Put what they share behind a port in src/calibre-core.module.ts.`,
      );
  });
}

// main.ts hands process.stdout to McpStdioServer (#72): the one place the
// stream is passed on, not written to. Only that exact hand-over is exempt; the e2e test parses stdout.
const STDIO_HAND_OVER = "{ stdin: process.stdin, stdout: process.stdout }";
const withoutStdioHandOver = (f: SourceFile, source: string): string =>
  f.path === "src/main.ts" ? source.replaceAll(STDIO_HAND_OVER, "") : source;

/** stdout is the JSON-RPC stream on stdio: one stray write corrupts it. */
function stdoutViolations(files: readonly SourceFile[]): string[] {
  return files.flatMap((f) =>
    /\bprocess\.stdout\b/.test(withoutStdioHandOver(f, stripComments(f.source)))
      ? [
          `${f.path}: writes to process.stdout. Log with Nest's new Logger(context): src/adapters/log/jsonl-log.ts writes it to stderr.`,
        ]
      : [],
  );
}

// A constructor's parameter list, one level of nested parentheses deep (a decorator's call).
const CONSTRUCTOR = /\bconstructor\s*\(((?:[^()]|\([^()]*\))*)\)/g;

/**
 * Nest resolves a constructor parameter from `design:paramtypes` metadata, which neither tsx
 * (esbuild) nor the build emits here. Each parameter therefore names its token with @Inject().
 */
function injectViolations(files: readonly SourceFile[]): string[] {
  return files.flatMap((f) =>
    [...stripComments(f.source).matchAll(CONSTRUCTOR)].flatMap(([, params]) =>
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

// ── use-cases in tools (ADR-0021) ──────────────────────────────────────────────────

const USE_CASE_PATTERN =
  "Bind the use-case over its ports with provideOverPorts (src/provide-over-ports.ts) in its Slice module (ReadModule in src/read.module.ts, FiguresModule, WriteModule, CurationModule or SemanticModule), and inject the bound use-case into the tool's field `run` (ADR-0021).";

/** A tool never wires providers: a use-case is bound over its ports in its Slice module. */
function toolProviderViolations(files: readonly SourceFile[]): string[] {
  return files.flatMap((f) =>
    f.path.startsWith("src/tools/") && /\b(?:provide:|useFactory\b)/.test(stripComments(f.source))
      ? [`${f.path}: binds a provider (provide: / useFactory) in the tools layer. ${USE_CASE_PATTERN}`]
      : [],
  );
}

// NONCE_SOURCE is the one port a tool takes itself: it fences Book text in the tool's result.
const TOOL_PORTS = new Set(["NONCE_SOURCE"]);

/** The DI tokens the files in src/app/ports/ export. */
function portTokens(files: readonly SourceFile[]): Set<string> {
  const ports = files.filter((f) => f.path.startsWith(PORTS_DIR));
  return new Set(
    ports.flatMap((f) => [...f.source.matchAll(/^export const (\w+) = Symbol\(/gm)].map(([, name]) => name!)),
  );
}

/** A tool constructor injects its use-case (and NONCE_SOURCE), never the use-case's ports. */
function toolPortViolations(files: readonly SourceFile[]): string[] {
  const tokens = portTokens(files);
  return files
    .filter((f) => f.path.startsWith("src/tools/") && f.path.endsWith(".tool.ts"))
    .flatMap((f) =>
      [...stripComments(f.source).matchAll(CONSTRUCTOR)].flatMap(([, params]) =>
        [...params!.matchAll(/@Inject\(\s*(\w+)\s*\)/g)].flatMap(([, token]) =>
          tokens.has(token!) && !TOOL_PORTS.has(token!)
            ? [`${f.path}: the tool injects the port ${token}. ${USE_CASE_PATTERN}`]
            : [],
        ),
      ),
    );
}

// ── the model library (ADR-0060) ───────────────────────────────────────────────────

const MODEL_LIBRARY = "@huggingface/transformers";
const MODEL_LIBRARY_HOME = "src/adapters/models/lazy-model.ts";

/** One file names the model library, and only inside `import()`: a server that needs no model must not load it. */
function modelLibraryViolations(files: readonly SourceFile[]): string[] {
  return files.flatMap((f) => {
    const imports = importSpecifiers(f.source).filter((spec) => spec === MODEL_LIBRARY);
    const lazy = [...stripComments(f.source).matchAll(/\bimport\(\s*["']@huggingface\/transformers["']\s*\)/g)];
    return imports.length === 0 || (f.path === MODEL_LIBRARY_HOME && lazy.length === imports.length)
      ? []
      : [
          `${f.path}: imports ${MODEL_LIBRARY}. Only ${MODEL_LIBRARY_HOME} names it, as import("${MODEL_LIBRARY}"), so that a server that needs no model starts without it (ADR-0060). Take the loaded library from there.`,
        ];
  });
}

// ── fenced results (#117) ───────────────────────────────────────────────────────────

const FENCED_RESULT = "src/tools/kit/fenced-result.ts";

/** A tool fences Book text only through fencedToolOk: one nonce, the same fence in both channels. */
function fenceViolations(files: readonly SourceFile[]): string[] {
  return files.flatMap((f) =>
    f.path.startsWith("src/tools/") && f.path !== FENCED_RESULT && /\buntrustedFence\s*\(/.test(stripComments(f.source))
      ? [
          `${f.path}: builds an Untrusted fence itself. Return fencedToolOk(this.nonces, { text, data, fenceData, facts }) from ${FENCED_RESULT}: it takes one nonce per result and fences the text and structuredContent with it.`,
        ]
      : [],
  );
}

// ── groups inside layers (ADR-0022) ─────────────────────────────────────────────────

/** The tools root holds only tools: what a tool imports is in kit/, what a module imports in pipeline/, extensions in extensions/. */
function toolsRootViolations(files: readonly SourceFile[]): string[] {
  return files.flatMap((f) =>
    /^src\/tools\/[^/]+$/.test(f.path) && !f.path.endsWith(".tool.ts")
      ? [
          `${f.path}: only *.tool.ts files sit at the tools root (ADR-0022). Move a helper the tools import into src/tools/kit/, what the Nest modules import into src/tools/pipeline/, and an MCP extension into ${EXTENSIONS_DIR}.`,
        ]
      : [],
  );
}

// src/<layer>/<group>/<folder>/…: the folder below a group, private to that group
const NESTED = /^(src\/[^/]+\/[^/]+\/)[^/]+\/.+/;

/** A group's nested folder is private: only files inside the same group import it (ADR-0022). */
function nestedFolderViolations(files: readonly SourceFile[]): string[] {
  return files.flatMap((f) =>
    importsOf(f).flatMap((target) => {
      const group = NESTED.exec(target)?.[1];
      return group && !f.path.startsWith(group)
        ? [
            `${f.path} → ${target}: a group's nested folder is private to ${group} (ADR-0022). Import the group's root files instead, or move what other groups need to the root of ${group}.`,
          ]
        : [];
    }),
  );
}

// The kernel is what every domain group builds on (#389): one that imported a group would tie them all to it.
const KERNEL = "src/domain/kernel/";

/** A file in the kernel imports only other kernel files. */
function kernelViolations(files: readonly SourceFile[]): string[] {
  return files
    .filter((f) => f.path.startsWith(KERNEL))
    .flatMap((f) =>
      importsOf(f)
        .filter((target) => !target.startsWith(KERNEL))
        .map(
          (target) =>
            `${f.path} → ${target}: src/domain/kernel/ imports nothing outside itself, since every domain group builds on it. Move what the kernel needs into src/domain/kernel/, or move the code that needs the group out of the kernel into that group.`,
        ),
    );
}

// ── one reader of the environment (ADR-0019, #596) ───────────────────────────────────

const ENV_READER = "src/main.ts";
// process.env, process["env"] and `const { env } = process`
const ENV_READ = /\bprocess\s*(?:\??\.\s*env\b|\[\s*["'`]env["'`]\s*\])|\benv\b[^{}=]*\}\s*=\s*process\b/;

/** Only the process entry reads the environment; everything else is handed the values. */
function envReadViolations(files: readonly SourceFile[]): string[] {
  return files.flatMap((f) =>
    f.path !== ENV_READER && ENV_READ.test(stripComments(f.source))
      ? [
          `${f.path}: reads the environment. Only ${ENV_READER} does: it hands process.env to loadRuntime (src/load-runtime.ts). Build the value there, add it to LoadedRuntime and take it through forRoot.`,
        ]
      : [],
  );
}

// ── documentation ───────────────────────────────────────────────────────────────────

// An optional shebang line, then a `//` line comment or a `/** */` block (#105).
const FILE_HEADER = /^(?:#!.*\r?\n)?(?:\/\/|\/\*\*)/;

/** Every src file opens with a comment saying what it is for (AGENTS.md, lint limits). */
function headerViolations(files: readonly SourceFile[]): string[] {
  return files.flatMap((f) =>
    FILE_HEADER.test(f.source)
      ? []
      : [
          `${f.path}: no header comment. Start the file with a 1-3 line \`//\` comment: what it holds and why it exists.`,
        ],
  );
}

const EXPORTED_CLASS = /^export\s+(?:default\s+)?(?:abstract\s+)?class\s+(\w+)/gm;

/** `before` without the decorators at its end (`@Injectable()`, `@Module({ … })`, `@Foo`). */
function withoutTrailingDecorators(before: string): string {
  let rest = before.trimEnd();
  for (;;) {
    let end = rest.length;
    if (rest.endsWith(")")) end = openingParen(rest);
    const name = /@[\w.]+$/.exec(rest.slice(0, end));
    if (!name) return rest;
    rest = rest.slice(0, name.index).trimEnd();
  }
}

/** Offset of the `(` matching the `)` that ends `text`, or -1. */
function openingParen(text: string): number {
  let depth = 0;
  for (let i = text.length - 1; i >= 0; i--) {
    depth += text[i] === ")" ? 1 : text[i] === "(" ? -1 : 0;
    if (depth === 0) return i;
  }
  return -1;
}

// The last comment is a `/** */` block: its body never holds `*/`, so the match is that comment alone.
const ENDS_WITH_JSDOC = /\/\*\*(?:[^*]|\*(?!\/))*\*\/$/;

// vendored Snowball code is not edited to please a check, so its classes carry no JSDoc (#985)
const VENDORED = "src/adapters/matching/snowball/";

/** Every exported class has a JSDoc block directly above it; decorators may sit between. */
function classDocViolations(files: readonly SourceFile[]): string[] {
  return files
    .filter((f) => !f.path.startsWith(VENDORED))
    .flatMap((f) =>
      [...f.source.matchAll(EXPORTED_CLASS)].flatMap((m) => {
        const above = withoutTrailingDecorators(f.source.slice(0, m.index));
        const documented = ENDS_WITH_JSDOC.test(above);
        return documented
          ? []
          : [
              `${f.path}: exported class ${m[1]} has no JSDoc. Add a /** … */ comment right above it (above its decorators): what it is for.`,
            ];
      }),
    );
}

// ── parameter counts (#407) ─────────────────────────────────────────────────────────

/**
 * oxlint's max-params counts a function's parameters but not a signature's in an interface or type,
 * so a port could grow a fourth parameter and fail only when an adapter implements it (#398).
 */
function paramViolations(files: readonly SourceFile[], limit: number): string[] {
  return files.flatMap((f) =>
    typeSignatures(f.source)
      .filter((s) => s.params > limit)
      .map(
        (s) =>
          `${f.path}:${s.line}: ${s.name} takes ${s.params} parameters, and max-params in oxlint.config.ts allows ${limit}. Take one object parameter instead, as ContentServer.setFields(call: SetFieldsCall) does.`,
      ),
  );
}

// ── markup parsing ──────────────────────────────────────────────────────────────────

// Forms that rescan to the end of the text from every unclosed tag (#22 review, #105). The
// markup-dos test is the real guard; this ban points the next parser at the linear scanner.
const BACKTRACKING_FORMS = [String.raw`[\s\S]*?`, "[^>]*>"];

/** src/domain/ scans markup with markup-tags.ts, never with the backtracking tag regexes. */
function backtrackingRegexViolations(files: readonly SourceFile[]): string[] {
  return files
    .filter((f) => f.path.startsWith("src/domain/") && f.path !== "src/domain/outline/markup-tags.ts")
    .flatMap((f) => {
      const code = stripComments(f.source);
      return BACKTRACKING_FORMS.flatMap((form) =>
        code.includes(form)
          ? [
              `${f.path}: uses ${form}, which backtracks quadratically on unclosed tags. Scan markup with src/domain/outline/markup-tags.ts (markupTags, withoutTags, visibleText), and add the parser to test/domain/outline/markup-dos.test.ts.`,
            ]
          : [],
      );
    });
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

  it("the Read, Figures, Write and Curation modules never import each other", () => {
    expect(sliceViolations(files)).toEqual([]);
  });

  it("nothing in src writes to stdout", () => {
    expect(stdoutViolations(files)).toEqual([]);
  });

  it("every constructor parameter names its DI token", () => {
    expect(injectViolations(files)).toEqual([]);
  });

  it("the tools layer binds no providers", () => {
    expect(toolProviderViolations(files)).toEqual([]);
  });

  it("a tool injects its use-case, not the use-case's ports", () => {
    expect(toolPortViolations(files)).toEqual([]);
  });

  it("a use-case names the Content Server methods it calls", () => {
    expect(contentServerViolations(files)).toEqual([]);
  });

  it("only main.ts reads the environment", () => {
    expect(envReadViolations(readSources())).toEqual([]);
  });

  it("every file starts with a header comment", () => {
    expect(headerViolations(files)).toEqual([]);
  });

  it("every exported class has JSDoc", () => {
    expect(classDocViolations(files)).toEqual([]);
  });

  it("the domain scans markup without backtracking regexes", () => {
    expect(backtrackingRegexViolations(files)).toEqual([]);
  });

  it("the tools root holds only *.tool.ts files", () => {
    expect(toolsRootViolations(files)).toEqual([]);
  });

  it("only the model adapters load the model library, and only when a call needs it", () => {
    expect(modelLibraryViolations(files)).toEqual([]);
  });

  it("a tool fences Book text only through fencedToolOk", () => {
    expect(fenceViolations(files)).toEqual([]);
  });

  it("a group's nested folder is imported only from inside the group", () => {
    expect(nestedFolderViolations(files)).toEqual([]);
  });

  it("the domain kernel imports nothing outside itself", () => {
    expect(kernelViolations(files)).toEqual([]);
  });

  it("no signature in a type takes more parameters than max-params allows", () => {
    // the limit is read from the lint config, not copied: changing max-params there moves this rule too
    expect(paramViolations(files, maxParams(oxlintConfig))).toEqual([]);
  });
});

function file(path: string, source: string): SourceFile {
  return { path, source };
}

describe("architecture detectors", () => {
  it("parses every import form and ignores comments", () => {
    const src = [
      `import { a } from "./a.js";`,
      `import type { B } from '../app/ports/runtime.js';`,
      `export { c } from "./c.js";`,
      `import "./side.js";`,
      `const d = await import("node:fs");`,
      `// import { x } from "./commented.js";`,
      `/* from "./block.js" */`,
    ].join("\n");
    expect(importsOf(file("src/tools/x.ts", src))).toEqual([
      "src/tools/a.ts",
      "src/app/ports/runtime.ts",
      "src/tools/c.ts",
      "src/tools/side.ts",
      "node:fs",
    ]);
  });

  // #245: an error message holding `"from" or "to"` was read as an import of `or `
  it("reads no import from a string that holds from and a quote", () => {
    const src = [`import { z } from "zod";`, `const msg = 'A rename has an empty "from" or "to"';`].join("\n");
    expect(importsOf(file("src/tools/x.ts", src))).toEqual(["zod"]);
  });

  it("names src/tools/extensions/ when it flags an SDK import elsewhere in src/", () => {
    const kit = file("src/tools/kit/x.ts", `import { McpServer } from "@modelcontextprotocol/server";`);
    expect(layerViolations([kit])).toEqual([expect.stringContaining("only src/tools/extensions/ may import")]);
  });

  it("names extensions/ in the tools-root fix", () => {
    expect(toolsRootViolations([file("src/tools/helper.ts", "")])).toEqual([
      expect.stringContaining("src/tools/extensions/"),
    ]);
  });

  it("flags a forbidden import with the layer's fix", () => {
    const domain = file("src/domain/x.ts", `import { Injectable } from "@nestjs/common";`);
    expect(layerViolations([domain])).toEqual([
      "src/domain/x.ts → @nestjs/common: domain/ is pure: move I/O behind a port in src/app/ports/<group>.ts and pass the data in.",
    ]);
  });

  it.each([
    ["src/domain/x.ts", `import { readFileSync } from "node:fs";`],
    ["src/domain/x.ts", `import { getStatus } from "../app/status.js";`],
    ["src/app/x.ts", `import { createNodeRuntime } from "../adapters/runtime/node-runtime.js";`],
    ["src/app/x.ts", `import { toolOk } from "../tools/kit/result.js";`],
    ["src/tools/x.ts", `import { McpServer } from "@modelcontextprotocol/server";`],
    ["src/tools/x.ts", `import { NestFactory } from "@nestjs/core";`],
    ["src/app/x.ts", `import { Injectable } from "@nestjs/common";`],
    ["src/tools/x.ts", `import type { CallToolResult } from "@modelcontextprotocol/core";`],
    ["src/tools/x.ts", `import { createNodeRuntime } from "../adapters/runtime/node-runtime.js";`],
    ["src/adapters/x.ts", `import { StatusTool } from "../tools/status.tool.js";`],
    ["src/main.ts", `import { toolProviders } from "./tools/pipeline/registry.js";`],
    ["src/main.ts", `import { serveStdio } from "@modelcontextprotocol/server/stdio";`],
    ["src/app.module.ts", `import { McpServer } from "@modelcontextprotocol/server";`],
    // #298: only src/tools/extensions/ may import the SDK (ADR-0038)
    ["src/tools/x.tool.ts", `import { McpServer } from "@modelcontextprotocol/server";`],
    ["src/tools/kit/x.ts", `import { McpServer } from "@modelcontextprotocol/server";`],
    ["src/tools/pipeline/x.ts", `import { McpServer } from "@modelcontextprotocol/server";`],
    ["src/app/x.ts", `import { McpServer } from "@modelcontextprotocol/server";`],
    ["src/tools/extensions/x.ts", `import { Client } from "@modelcontextprotocol/client";`],
    ["src/tools/extensions/x.ts", `import { createNodeRuntime } from "../../adapters/runtime/node-runtime.js";`],
    ["src/stray.ts", ``],
  ])("flags %s importing %j", (path, source) => {
    expect(layerViolations([file(path, source)])).toHaveLength(1);
  });

  it.each([
    ["src/domain/diagnosis/x.ts", `import type { ProtocolEra } from "./protocol-era.js";`],
    ["src/app/x.ts", `import type { RuntimeInfo } from "./ports/runtime.js";`],
    ["src/tools/x.ts", `import { z } from "zod";\nimport { getStatus } from "../app/status.js";`],
    ["src/tools/x.ts", `import { Inject } from "@nestjs/common";\nimport { Tool } from "@nestjs/mcp";`],
    ["src/adapters/x.ts", `import { readFileSync } from "node:fs";`],
    [
      "src/app.module.ts",
      `import { McpModule } from "@nestjs/mcp";\nimport { StatusTool } from "./tools/status.tool.js";`,
    ],
    ["src/main.ts", `import { McpStdioServer } from "@nestjs/mcp";\nimport { AppModule } from "./app.module.js";`],
    ["src/tools/extensions/x.ts", `import type { McpServer } from "@modelcontextprotocol/server";`],
    ["src/tools/extensions/x.ts", `import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";`],
    ["src/tools/extensions/x.ts", `import type { McpModuleOptions } from "@nestjs/mcp";\nimport { z } from "zod";`],
  ])("allows %s importing %j", (path, source) => {
    expect(layerViolations([file(path, source)])).toEqual([]);
  });

  it("flags a use-case importing another use-case but allows ports and the domain", () => {
    const bad = file("src/app/a.ts", `import { getStatus } from "./status.js";`);
    const good = file(
      "src/app/a.ts",
      `import type { RuntimeInfo } from "./ports/runtime.js";\nimport { ok } from "../domain/kernel/result.js";`,
    );
    expect(useCaseViolations([bad])).toHaveLength(1);
    expect(useCaseViolations([good])).toEqual([]);
    expect(useCaseViolations([file("src/app/ports/runtime.ts", `import type { X } from "./a.js";`)])).toEqual([]);
  });

  it("flags a use-case taking ContentServer whole but allows Pick<ContentServer, …>, imports and the port", () => {
    const bad = file(
      "src/app/a.ts",
      `import type { ContentServer } from "./ports/content-server.js";\ninterface P { server: ContentServer }\nasync function f(server: ContentServer) {}`,
    );
    const good = file(
      "src/app/a.ts",
      `import type { ContentServer } from "./ports/content-server.js";\ntype AServer = Pick<ContentServer, "search">;\ninterface P { server: AServer; e: ContentServerError }`,
    );
    expect(contentServerViolations([bad])).toHaveLength(1);
    expect(contentServerViolations([bad])[0]).toContain("Pick<ContentServer");
    expect(contentServerViolations([good])).toEqual([]);
    expect(
      contentServerViolations([file("src/app/ports/content-server.ts", `export interface ContentServer {}`)]),
    ).toEqual([]);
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

  it("flags Curation importing Read or Write, and Read importing Curation", () => {
    expect(
      sliceViolations([file("src/curation.module.ts", `import { ReadModule } from "./read.module.js";`)]),
    ).toHaveLength(1);
    expect(
      sliceViolations([file("src/curation.module.ts", `import { WriteModule } from "./write.module.js";`)]),
    ).toHaveLength(1);
    expect(
      sliceViolations([file("src/read.module.ts", `import { CurationModule } from "./curation.module.js";`)]),
    ).toHaveLength(1);
  });

  it("flags Figures importing Read, and Write importing Figures", () => {
    expect(
      sliceViolations([file("src/figures.module.ts", `import { ReadModule } from "./read.module.js";`)]),
    ).toHaveLength(1);
    expect(
      sliceViolations([file("src/write.module.ts", `import { FiguresModule } from "./figures.module.js";`)]),
    ).toHaveLength(1);
  });

  it("flags constructor parameters without @Inject", () => {
    const ok = `constructor(@Inject(A) private readonly a: A, @Inject(B) b: B) {}`;
    const bad = `constructor(@Inject(A) a: A, private readonly b: B) {}`;
    expect(injectViolations([file("src/tools/x.ts", ok)])).toEqual([]);
    expect(injectViolations([file("src/tools/x.ts", `constructor() {}`)])).toEqual([]);
    expect(injectViolations([file("src/tools/x.ts", bad)])).toHaveLength(1);
  });

  it("flags an environment read outside main.ts with the fix, but not comments about it", () => {
    const reads = ["const a = process.env;", 'const b = process["env"];', "const { env } = process;"].map(
      (source, i) => ({ path: `src/adapters/x/${i}.ts`, source }),
    );
    const clean = [
      { path: "src/main.ts", source: "loadRuntime(process.env);" },
      { path: "src/adapters/x/comment.ts", source: "// process.env is read in main.ts\nconst pid = process.pid;" },
    ];
    expect(envReadViolations([...reads, ...clean])).toEqual(
      reads.map(
        ({ path }) =>
          `${path}: reads the environment. Only src/main.ts does: it hands process.env to loadRuntime (src/load-runtime.ts). Build the value there, add it to LoadedRuntime and take it through forRoot.`,
      ),
    );
  });

  it("flags provider wiring in the tools layer but not elsewhere or in comments", () => {
    const provider = `export const p = { provide: X_PORTS, useFactory: (a: A) => ({ a }), inject: [A] };`;
    expect(toolProviderViolations([file("src/tools/x.tool.ts", provider)])).toHaveLength(1);
    expect(toolProviderViolations([file("src/tools/x.ts", `const f = { useFactory: make };`)])).toHaveLength(1);
    expect(toolProviderViolations([file("src/read.module.ts", provider)])).toEqual([]);
    expect(toolProviderViolations([file("src/tools/x.tool.ts", `// never provide: here`)])).toEqual([]);
  });

  it("flags a tool constructor injecting a port other than NONCE_SOURCE", () => {
    const ports = [
      file("src/app/ports/content-server.ts", `export const CONTENT_SERVER = Symbol("ContentServer");`),
      file("src/app/ports/runtime.ts", `export const NONCE_SOURCE = Symbol("NonceSource");`),
    ];
    const tool = (params: string) => file("src/tools/x.tool.ts", `constructor(${params}) {}`);
    expect(
      toolPortViolations([...ports, tool(`@Inject(CONTENT_SERVER) private readonly server: ContentServer`)]),
    ).toEqual([expect.stringContaining("CONTENT_SERVER")]);
    expect(
      toolPortViolations([
        ...ports,
        tool(
          `@Inject(FIND_BOOKS) private readonly run: FindBooks, @Inject(NONCE_SOURCE) private readonly n: NonceSource`,
        ),
      ]),
    ).toEqual([]);
    // the call interceptor is no tool: it reads the Server log and the tool schemas as ports
    const interceptor = file(
      "src/tools/pipeline/tool-call.interceptor.ts",
      `constructor(@Inject(CONTENT_SERVER) s: S) {}`,
    );
    expect(toolPortViolations([...ports, interceptor])).toEqual([]);
  });

  it("flags an Untrusted fence built in the tools layer outside fencedToolOk", () => {
    const direct = `const fence = untrustedFence(this.nonces.nonce());`;
    expect(fenceViolations([file("src/tools/x.tool.ts", direct)])).toEqual([expect.stringContaining("fencedToolOk")]);
    expect(fenceViolations([file("src/tools/kit/other.ts", direct)])).toHaveLength(1);
    expect(fenceViolations([file("src/tools/kit/fenced-result.ts", direct)])).toEqual([]);
    expect(fenceViolations([file("src/domain/x.ts", direct)])).toEqual([]);
    expect(fenceViolations([file("src/tools/x.tool.ts", `// never untrustedFence( here`)])).toEqual([]);
  });

  it("flags a helper file at the tools root but allows a *.tool.ts there and helpers in a group", () => {
    expect(toolsRootViolations([file("src/tools/helper.ts", "")])).toEqual([expect.stringContaining("src/tools/kit/")]);
    expect(toolsRootViolations([file("src/tools/status.tool.ts", "")])).toEqual([]);
    expect(toolsRootViolations([file("src/tools/kit/helper.ts", "")])).toEqual([]);
  });

  it("flags an import of a group's nested file from another group but allows it from inside the group", () => {
    const nested = `import { RULES } from "../book-text/normalise/rules.js";`;
    expect(nestedFolderViolations([file("src/domain/outline/x.ts", nested)])).toEqual([
      expect.stringContaining("Import the group's root files instead"),
    ]);
    // another layer is outside the group too
    const fromApp = `import { RULES } from "../domain/book-text/normalise/rules.js";`;
    expect(nestedFolderViolations([file("src/app/x.ts", fromApp)])).toEqual([
      expect.stringContaining("private to src/domain/book-text/"),
    ]);
    expect(
      nestedFolderViolations([file("src/domain/book-text/x.ts", `import { RULES } from "./normalise/rules.js";`)]),
    ).toEqual([]);
    expect(
      nestedFolderViolations([file("src/domain/book-text/normalise/x.ts", `import { RULES } from "./rules.js";`)]),
    ).toEqual([]);
    expect(
      nestedFolderViolations([file("src/domain/outline/x.ts", `import { f } from "../book-text/normalise.js";`)]),
    ).toEqual([]);
  });

  it("flags a kernel file importing a domain group but allows kernel imports and group files importing the kernel", () => {
    const fromGroup = `import type { BookSort } from "../book/search.js";`;
    expect(kernelViolations([file("src/domain/kernel/cursor.ts", fromGroup)])).toEqual([
      expect.stringContaining("src/domain/kernel/ imports nothing outside itself"),
    ]);
    expect(kernelViolations([file("src/domain/kernel/cursor.ts", `import { ok } from "./result.js";`)])).toEqual([]);
    expect(kernelViolations([file("src/domain/book/x.ts", `import { ok } from "../kernel/result.js";`)])).toEqual([]);
  });

  it("flags the model library anywhere but in an import() of the model adapters' one file", () => {
    const lazy = `const load = () => import("@huggingface/transformers"); // from "@huggingface/transformers"`;
    const still = `import { pipeline } from "@huggingface/transformers";`;
    expect(modelLibraryViolations([file(MODEL_LIBRARY_HOME, lazy)])).toEqual([]);
    expect(modelLibraryViolations([file(MODEL_LIBRARY_HOME, `${still}\n${lazy}`)])).toHaveLength(1);
    expect(modelLibraryViolations([file("src/adapters/models/transformers-embedder.ts", lazy)])).toEqual([
      expect.stringContaining("so that a server that needs no model starts without it"),
    ]);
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

  it.each([
    ["a line comment", "// What this holds.\nexport const a = 1;"],
    ["a JSDoc block", "/** What this holds. */\nexport const a = 1;"],
    ["a shebang, then a line comment", "#!/usr/bin/env node\n// Process entry.\nmain();"],
    ["a CRLF shebang, then a line comment", "#!/usr/bin/env node\r\n// Process entry.\r\nmain();"],
  ])("accepts a file that starts with %s", (_label, source) => {
    expect(headerViolations([file("src/a.ts", source)])).toEqual([]);
  });

  it.each([
    ["code", "export const a = 1;"],
    ["a blank line", "\n// late header"],
    ["a plain block comment", "/* not JSDoc */\nexport const a = 1;"],
    ["a shebang and no comment", "#!/usr/bin/env node\nmain();"],
  ])("flags a file that starts with %s", (_label, source) => {
    expect(headerViolations([file("src/a.ts", source)])).toHaveLength(1);
  });

  it.each([
    ["JSDoc", "/** Does a. */\nexport class A {}"],
    ["JSDoc above a decorator", "/** Does a. */\n@Injectable()\nexport class A {}"],
    [
      "JSDoc above stacked, multi-line decorators",
      "/** Does a. */\n@Catch()\n@Module({\n  providers: [f(x)],\n})\nexport class A {}",
    ],
    ["JSDoc above a bare decorator", "/** Does a. */\n@Sealed\nexport default class A {}"],
    ["JSDoc that mentions `/*`", "/** Strips each /* block. */\nexport class A {}"],
    ["no export", "class A {}"],
  ])("accepts an exported class with %s", (_label, source) => {
    expect(classDocViolations([file("src/a.ts", source)])).toEqual([]);
  });

  it.each([
    ["no comment", "export class A {}"],
    ["only a decorator", "@Injectable()\nexport class A {}"],
    ["a line comment", "// Does a.\n@Injectable()\nexport class A {}"],
    ["a plain block comment", "/* Does a. */\nexport abstract class A {}"],
    ["JSDoc on the code above", "/** The b. */\nconst b = 1;\nexport class A {}"],
    ["a plain block comment after JSDoc further up", "/** The b. */\nconst b = 1;\n/* Does a. */\nexport class A {}"],
  ])("flags an exported class with %s", (_label, source) => {
    expect(classDocViolations([file("src/a.ts", source)])).toEqual([
      "src/a.ts: exported class A has no JSDoc. Add a /** … */ comment right above it (above its decorators): what it is for.",
    ]);
  });

  it.each([
    ["src/domain/outline/structure/x.ts", String.raw`const re = /<!--[\s\S]*?-->/g;`],
    ["src/domain/x.ts", String.raw`const re = /<item\b[^>]*>/g;`],
  ])("flags %s using a backtracking tag regex", (path, source) => {
    expect(backtrackingRegexViolations([file(path, source)])).toHaveLength(1);
  });

  it.each([
    ["markup-tags itself", "src/domain/outline/markup-tags.ts", String.raw`const re = /<!--[\s\S]*?-->/g;`],
    ["a comment naming the form", "src/domain/x.ts", "// the old `<item\\b[^>]*>` rescanned"],
    ["code outside the domain", "src/adapters/x.ts", String.raw`const re = /<[^>]*>/g;`],
  ])("allows %s", (_label, path, source) => {
    expect(backtrackingRegexViolations([file(path, source)])).toEqual([]);
  });

  it("flags a port method over the limit with its place, count, limit and the one-object fix", () => {
    const port = file(
      "src/app/ports/content-server.ts",
      "// The Content Server port.\nexport interface ContentServer {\n  setFields(libraryId: string, bookId: number, changes: Changes, ratings?: Ratings): Promise<void>;\n}",
    );
    expect(paramViolations([port], 3)).toEqual([
      "src/app/ports/content-server.ts:3: ContentServer.setFields takes 4 parameters, and max-params in oxlint.config.ts allows 3. Take one object parameter instead, as ContentServer.setFields(call: SetFieldsCall) does.",
    ]);
  });

  it.each([
    ["an interface method", "interface Port { m(a: A, b: B, c: C, d: D): void }", "Port.m"],
    ["a method in a type literal", "type Port = { m(a: A, b: B, c: C, d: D): void };", "Port.m"],
    ["a function-typed property", "interface Port { m: (a: A, b: B, c: C, d: D) => void }", "Port.m"],
    ["a call signature", "interface Port { (a: A, b: B, c: C, d: D): void }", "Port(…)"],
    ["a construct signature", "interface Port { new (a: A, b: B, c: C, d: D): Port }", "new Port(…)"],
    ["a method outside src/app/ports/", "export interface Clock { at(a: A, b: B, c: C, d: D): void }", "Clock.at"],
    ["a `this` other than void", "interface Port { m(this: Date, b: B, c: C, d: D): void }", "Port.m"],
  ])("flags %s with four parameters", (_label, source, name) => {
    expect(paramViolations([file("src/domain/x.ts", source)], 3)).toEqual([
      expect.stringContaining(`${name} takes 4 parameters`),
    ]);
  });

  it.each([
    ["an interface method", "interface Port { m(a: A, b: B, c: C): void }"],
    ["a method in a type literal", "type Port = { m(a: A, b: B, c: C): void };"],
    ["a method with a `this: void`", "interface Port { m(this: void, a: A, b: B, c: C): void }"],
  ])("allows %s with three parameters", (_label, source) => {
    expect(paramViolations([file("src/app/ports/x.ts", source)], 3)).toEqual([]);
  });

  it("judges against the limit it is given", () => {
    const four = file("src/app/ports/x.ts", "interface Port { m(a: A, b: B, c: C, d: D): void }");
    const three = file("src/app/ports/x.ts", "interface Port { m(a: A, b: B, c: C): void }");
    expect(paramViolations([four], 4)).toEqual([]);
    expect(paramViolations([three], 2)).toHaveLength(1);
  });

  it("reads the max-params limit from a config that gives a number or an object", () => {
    expect(maxParams({ rules: { "max-params": ["error", 5] } })).toBe(5);
    expect(maxParams({ rules: { "max-params": ["error", { max: 2 }] } })).toBe(2);
  });

  it("refuses a config without a max-params limit", () => {
    expect(() => maxParams({ rules: {} })).toThrow(/max-params/);
  });

  it("refuses a config without rules", () => {
    expect(() => maxParams({})).toThrow("oxlint.config.ts sets no max-params limit");
  });

  it.each([
    ["a quoted key", `interface Port { "set-fields"(a: A): void }`, ["Port.set-fields"]],
    ["a numeric key", "interface Port { 1(a: A): void }", ["Port.1"]],
    ["a computed key", "interface Port { [KEY](a: A): void }", ["Port.[…]"]],
    ["a function type alias", "type Handler = (a: A) => void;", ["Handler(…)"]],
    ["a constructor type", "type Make = new (a: A) => Port;", ["new Make(…)"]],
    ["a type in a function's parameter", "function f(o: { m(a: A): void }) {}", ["{…}.m"]],
    ["a property's type literal", "interface A { p: { m(a: A): void; (b: B): void } }", ["A.p.m", "A.p(…)"]],
    ["a property after a nested one", "interface A { p: { q: Q }; r: (a: A) => void }", ["A.r"]],
    ["a method's callback", "interface A { m(cb: (x: X) => void): void }", ["A.m", "a function type in A.m"]],
    [
      "a callback in a property's method",
      "interface A { p: { m(cb: (x: X) => void): void } }",
      ["A.p.m", "a function type in A.p.m"],
    ],
    ["a method's object parameter", "interface A { m(o: { x: (a: A) => void }): void }", ["A.m", "A.m.x"]],
    ["a property's array of functions", "interface A { p: Array<(a: A) => void> }", ["a function type in A.p"]],
    ["a function's callback", "function f(cb: (a: A) => void) {}", ["a function type in {…}"]],
    ["an interface with an untyped property", "interface A { p; m(a: A): void }", ["A.m"]],
    [
      "a parenthesised function type",
      "interface A { p: ((a: A) => void) }\ntype H = ((a: A) => void);",
      ["A.p", "H(…)"],
    ],
    [
      "a method's constructor parameter",
      "interface A { m(c: new (a: A) => B): void }",
      ["A.m", "a constructor type in A.m"],
    ],
    ["the code after an interface", "interface A { p: P }\nfunction f(o: { m(a: A): void }) {}", ["{…}.m"]],
    ["the code after a type alias", "type A = { p: P };\nfunction f(o: { m(a: A): void }) {}", ["{…}.m"]],
    ["a function type after a property", "interface A { p: P }\ntype B = (a: A) => void;", ["B(…)"]],
  ])("names a signature in %s by where it is written", (_label, source, names) => {
    expect(typeSignatures(source).map((s) => s.name)).toEqual(names);
  });

  it.each([
    ["a `this` without a type", "interface Port { m(this, b: B): void }", 2],
    ["a parameter of type void", "interface Port { m(a: void, b: B): void }", 2],
    ["a `this: void`", "interface Port { m(this: void, b: B): void }", 1],
  ])("counts %s as lint does", (_label, source, params) => {
    expect(typeSignatures(source).map((s) => s.params)).toEqual([params]);
  });
});
