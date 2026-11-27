# AGENTS.md — calibre-mcp-next

From-scratch rewrite of [calibre-mcp](https://github.com/caelum29/calibre-mcp) (read-only reference:
port ideas, not code wholesale). Target: MCP protocol **2026-07-28** on the TypeScript SDK v2,
served through [NestJS MCP](https://docs.nestjs.com/mcp/overview) (`@nestjs/mcp`, built on
`@modelcontextprotocol/server`), Node ≥ 22, stdio transport.

## Layers

```
src/domain/       pure types + logic, one group per GLOSSARY area (kernel, library, content-server,
                  book, book-text, outline, reading, passages, full-text, diagnosis). Imports
                  domain only; no node:, no packages.
src/app/          use-cases over domain + ports (src/app/ports/<adapter group>.ts, with their DI
                  tokens). No adapters, no Nest, no MCP.
src/tools/        Nest providers whose @Tool methods call app/ use-cases: only *.tool.ts at the
                  root; what tools import in kit/ (coercion, result builders), what the modules
                  import in pipeline/ (registry, safety-net filter, call interceptor). May import
                  zod, @nestjs/common, @nestjs/mcp. No adapters.
src/adapters/     implement ports, one group per kind (content-server, converters, storage, log,
                  matching, runtime); log/jsonl-log.ts is the Server log and also Nest's logger.
src/app.module.ts composition root: imports the core and Slice modules, registers the tool safety
                  net and call interceptor, configures McpModule.
src/*.module.ts   calibre-core binds adapters to port tokens; each Slice module (read) binds its
                  use-cases over their ports and lists its tool providers (ADR-0021).
src/provide-over-ports.ts  the typed helper those modules bind a use-case with.
src/main.ts       process entry: installs the log adapter, Nest application context +
                  McpStdioServer.listen(). Nothing else.
```

`test/architecture.test.ts` enforces these directions; its failure messages name the fix. A
group's root files are its interface; its nested folder (`domain/book-text/normalise/`,
`domain/outline/structure/`) is private to it
([ADR-0022](docs/adr/0022-code-layout-groups-inside-layers-and-instructions-per-layer.md)). `test/`
mirrors `src/` group by group; `test/fakes/`, `test/catalog/`, `test/contracts/` stay. Add a new
top-level module to its `LAYER_OF` table on purpose, never to dodge a rule.

## Decisions

Read `GLOSSARY.md` and the ADRs for the area before changing it (index with one line per ADR:
[docs/adr/README.md](docs/adr/README.md)); name terms as the glossary does. The port plan is [ADR-0001](docs/adr/0001-port-by-vertical-slices.md): three Slices (Read,
Write, Semantic search), use-cases before tools. A change that contradicts an ADR says so in its PR.

## Invariants

- **No direct MCP SDK imports in src/.** `@nestjs/mcp` is the seam: it builds the SDK server and
  runs `serveStdio` under `McpStdioServer`. Tools return the SDK-free `ToolResult` mirror
  (`src/tools/kit/types.ts`), which the module passes through as a `CallToolResult`.
- **Keep `stdio: { legacy: "serve" }`** in `app.module.ts` until the clients we target (Claude
  Desktop, Claude Code, Cowork) are confirmed to open 2026-07-28 connections. `path: false`: no
  HTTP endpoint.
- **Explicit `@Inject(TOKEN)` on every constructor parameter.** The toolchain (tsx/esbuild, vitest,
  tsc) does not emit decorator metadata, so Nest cannot infer types; the architecture test checks it.
- **No sessions.** One server instance per connection, every tool on a singleton provider. State
  between calls travels as server-issued handles in tool arguments.
- **stdout is the JSON-RPC stream.** Log with Nest's `new Logger(context)`; main.ts installs
  `src/adapters/log/jsonl-log.ts`, which writes Server log records to stderr
  ([ADR-0020](docs/adr/0020-server-log-written-for-agents.md)), filtered by `CALIBRE_MCP_LOG_LEVEL`.
  Enforced by oxlint `no-console`, the architecture test, and the e2e test that parses every
  stdout line.
- **Return, don't throw.** Handlers return `toolError(code, message)` with a code from
  `src/domain/kernel/error-codes.ts`. `InternalErrorFilter` is a safety net that turns a stray throw
  into an `[internal]` result and logs it as a bug.
- **Text carries everything.** Some clients drop `structuredContent`, so the text content repeats
  every fact the model must act on. Return a `ToolResult` (`toolOk(text, data)`), not a bare value:
  a bare value becomes raw JSON text.
- **`tools/list` order is `toolProviders` order** (`src/tools/pipeline/registry.ts`), identical on
  every connection. A new tool class is listed there.
- **Every Calibre call goes over Content Server HTTP**, writes included; never spawn `calibredb`
  ([ADR-0002](docs/adr/0002-writes-over-content-server-http.md)). Local processes are only the
  text converters ([ADR-0004](docs/adr/0004-extract-book-text-locally.md)).
- **Destructive and bulk writes ask the human** through an `inputRequired()` elicitation bound to
  their Preview, with in-band `preview`/`confirm` only for clients without the `elicitation`
  capability ([ADR-0003](docs/adr/0003-confirm-destructive-writes-with-the-human.md)).
- **Tool definitions follow ADR-0008 to ADR-0013**: one job and one result shape per tool, a
  description on every parameter, all annotations explicit, write tools unlisted when the Write gate
  is off, every fact the model needs in the text as well as `structuredContent`. Read them before
  adding a tool. `test/catalog/` checks every listed tool (catalog lint, channel parity, read-only
  hints against `WRITE_PORTS`, string-form arguments, one fast-check property); a new tool adds
  its calls to `test/catalog/scenarios.ts`. Number, boolean, array and object parameters use the
  helpers in `src/tools/kit/coerce.ts`, never `z.coerce.boolean()`.
- **Test first** with the `tdd` skill, at the seams the ticket's **Seams under test** section names;
  approving the ticket is the seam confirmation the skill asks for. The main seam is the use-case in
  `src/app/` with in-memory port fakes from `test/fakes/`; no `vi.mock` of our own modules
  ([ADR-0014](docs/adr/0014-test-first-at-seams-agreed-in-the-ticket.md)). Content Server adapter
  tests replay recorded responses from the Test library
  ([ADR-0015](docs/adr/0015-content-server-tests-replay-recorded-responses.md)).
- **Use-cases never call use-cases.** Shared logic is a domain service or a port (`BookTextSource`
  is the first); a use-case's factory takes only ports
  ([ADR-0019](docs/adr/0019-use-cases-compose-through-ports-and-modules-follow-slices.md)). The
  Slice module binds it with `provideOverPorts`, and a tool injects the use-case, never its ports
  ([ADR-0021](docs/adr/0021-use-cases-are-bound-over-their-ports-in-the-slice-module.md)).
- **One Nest module per Slice.** `CalibreCoreModule` exports only port tokens; `ReadModule` and
  `WriteModule` never import each other (architecture test); `WriteModule`, with the Confirmation and
  its HMAC signing, is registered only when writes are enabled; `AppModule` is the root
  ([ADR-0019](docs/adr/0019-use-cases-compose-through-ports-and-modules-follow-slices.md)).
- **Persistent state goes through ports:** `DataDir` (platform data dir named `calibre-mcp-next` until 1.0, override `CALIBRE_MCP_DATA_DIR`), `TextCache` (key: Library ID,
  book id, Format, `last_modified`; about 500 MB size LRU; an in-memory fake with the same contract) and
  `Signer` (HMAC key from `CALIBRE_MCP_SECRET`, else generated into the data directory with mode
  `0600`). Widget handles are stateless and signed
  ([ADR-0019](docs/adr/0019-use-cases-compose-through-ports-and-modules-follow-slices.md)).
- **Expected failures are `Result` values** tagged with an `ErrorCode`; `throw` only for bugs
  ([ADR-0016](docs/adr/0016-expected-failures-are-result-values.md)).
- **Porting an old domain module:** first commit is the old code with its old tests, changed only as
  the formatter and linter require, green, no assertion changed; `pnpm port:check` proves it and the
  PR pastes its output; adapt after
  ([ADR-0017](docs/adr/0017-port-old-domain-with-its-tests-as-characterization.md)).
- **Mutation testing:** before a PR, run `pnpm mutate` and read the surviving mutants: add a test
  that kills one, or say why it is equivalent. Report only during the Read Slice, not a CI step
  ([ADR-0018](docs/adr/0018-quality-gates-beyond-coverage.md)).
- Lint limits (complexity, max-lines, max-params, max-depth) are errors. Split the code; don't
  raise the limit. The architecture test adds three more: every `src/` file starts with a `//` or
  `/** */` header comment, every exported class has a `/** */` JSDoc block above it (and its
  decorators), and `src/domain/` scans markup with `markup-tags.ts`, never with `[\s\S]*?` or
  `[^>]*>`, which backtrack on unclosed tags.

## Commands

`mise install` (Node and pnpm from `mise.toml`) · `pnpm install` · `pnpm check` (format, lint,
typecheck, knip, tests) · `pnpm build` · `pnpm test:coverage` (ratchet in `vitest.config.ts`:
raise it, never lower it) · `pnpm mutate` (StrykerJS on the `src/` files the branch changes;
`pnpm mutate --mutate <file>` for another file) · `pnpm dev`.

## Process

Work on a branch, open a PR, merge to `main` only when CI is green. PR titles are Conventional
Commits (`feat(read): …`), checked in CI, because the squash commit feeds release-please at 1.0.
Code, commits, issues and PRs are in English.

## Worktrees and the environment

- **Setup:** `pnpm worktree:setup` installs the locked dependencies when
  `node_modules/.pnpm/lock.yaml` is missing or differs from `pnpm-lock.yaml`, links the Test library
  and `.env` and prints what the machine has. The SessionStart hook runs it under the same condition,
  and pnpm itself installs before running a script in a stale checkout (`verifyDepsBeforeRun`). Run
  it first in a fresh worktree. `mise install` gives the pinned Node and pnpm.
- **A worktree shares the git history and nothing else.** `node_modules` is its own. Gitignored
  files stay in the main checkout: the Test library (`assets/test-library/`, only for re-recording
  fixtures, [docs/test-library.md](docs/test-library.md)) and `.env` are symlinked by the setup script.
- **Normal tests need no Calibre.** They replay recorded responses and use fakes. A test that needs
  a real binary (`pdftotext`, `ebook-convert`) skips with the need in its name. Install poppler
  with `brew install poppler`.
- **Configuration is plain environment variables.** An MCP client passes them in its server config.
  For local runs copy `.env.example` to `.env` (gitignored): `pnpm dev`, `pnpm start` and
  `pnpm record:fixtures` load it through Node's `--env-file-if-exists`, and a variable already set
  in the shell wins. The setup script links the main checkout's `.env` into a worktree. Never
  commit a password.
- **Hooks resolve the checkout of the edited file**, not `CLAUDE_PROJECT_DIR` (the checkout the
  session started in, which holds every worktree under `.claude/worktrees/`). If a hook reports an
  oxlint config error, run `pnpm lint` yourself: it is the source of truth.
- **A git pre-commit hook** (`.githooks/pre-commit`, enabled by `pnpm worktree:setup` through
  `core.hooksPath`, which all worktrees share) formats the staged files and re-stages them, and
  refuses the commit on lint errors. A partially staged file (and any file in `git commit <path>`)
  is only checked: format and stage it yourself. Without `node_modules` the hook lets the commit
  through with a note.
- **A running Calibre GUI blocks `calibredb` and `calibre-server`**, even for another library. It
  matters only when rebuilding the Test library.

## Agent skills

Skills in `.claude/skills/` are vendored copies, except `nestjs-mcp`; refresh the vendored ones in
their own PR, never by hand-edit:

- Matt Pocock's engineering flow (`mattpocock/skills`, commit per skill in `skills-lock.json`).
  `/ask-matt` routes to the right one. Refresh: `npx skills@latest add mattpocock/skills -a
  claude-code --copy -y -s <names from skills-lock.json>`.
- Official NestJS skills `nestjs` and `nestjs-testing` (version in each `.nestjs-skills`). Refresh:
  `npx @nestjs/skills@latest add --agent claude nestjs nestjs-testing`. They target HTTP apps built
  with decorator metadata; here the invariants above win: explicit `@Inject(TOKEN)` under tsx, and
  logs on stderr only. Current Nest docs: https://docs.nestjs.com/llms.txt; `@nestjs/mcp` is 0.0.x,
  so read https://docs.nestjs.com/mcp/overview.md and the installed package's types over memory.
- Our own `nestjs-mcp`: `@nestjs/mcp` at the pinned version (tool options, results, modules,
  testing, limits), each claim checked against the installed package. Edit it in place; a PR that
  bumps `@nestjs/mcp` re-checks it.

`.claude/settings.json` hooks format and lint each edited file, refuse git commands that bypass
review (force-push, push to `main`, `--no-verify`, `reset --hard`, `clean -f`), and run
`pnpm check` when a session stops with uncommitted code changes. The git pre-commit hook (see
"Worktrees and the environment") also catches files edited through Bash, which the edit hook
never sees.

### Issue tracker

GitHub Issues on `caelum29/calibre-mcp-next`, via `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical roles under their default names. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` at the root plus ADRs in `docs/adr/`. See `docs/agents/domain.md`.
