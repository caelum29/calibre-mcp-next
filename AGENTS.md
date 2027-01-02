# AGENTS.md — calibre-mcp-next

From-scratch rewrite of [calibre-mcp](https://github.com/caelum29/calibre-mcp) (read-only reference:
port ideas, not code wholesale). Target: MCP protocol **2026-07-28** on the TypeScript SDK v2,
served through [NestJS MCP](https://docs.nestjs.com/mcp/overview) (`@nestjs/mcp`, built on
`@modelcontextprotocol/server`), Node ≥ 24, stdio transport.

## Layers

```
src/domain/       pure types + logic, one group per GLOSSARY area.
src/app/          use-cases over domain + ports (src/app/ports/).
src/tools/        Nest providers whose @Tool methods call app/ use-cases.
src/adapters/     implement the ports.
src/*.module.ts   composition: calibre-core binds adapters to port tokens; each Slice module (read, figures, write, curation, semantic)
                  binds its use-cases with provide-over-ports.ts and lists its tool providers
                  (ADR-0021); app.module.ts is the root: core and Slice modules, the tool safety
                  net and call interceptor, McpModule config.
src/cli.ts       the command line (`models download`): boots without McpModule, writes to stderr (ADR-0060).
src/index-build.ts  `index build` of it: the core and the Semantic Slice, one run, its signals and its exit code.
src/load-runtime.ts  builds from an env object what both forRoot take: Settings, the one Server log,
                  DataDir, converter paths, Signer, the models folder, the embedder, the text cache's limit, the whole command
                  (ADR-0019, ADR-0067).
src/main.ts       process entry: hands process.env to loadRuntime (the only read of the environment in
                  src/), installs the log it returns, Nest application context + McpStdioServer.listen().
                  With arguments it hands them to src/cli.ts instead of serving. Nothing else.
```

Each layer and `test/` has an `AGENTS.md` with its own rules, loaded when you work there
([ADR-0022](docs/adr/0022-code-layout-groups-inside-layers-and-instructions-per-layer.md)).
`test/architecture.test.ts` enforces the directions; its failure messages name the fix. A group's
root files are its interface; its nested folder (`domain/book-text/normalise/`) is private to it.
Add a new top-level module to the test's `LAYER_OF` table on purpose, never to dodge a rule.

## Decisions

Read `GLOSSARY.md` and the ADRs for the area before changing it (index with one line per ADR:
[docs/adr/README.md](docs/adr/README.md)); name terms as the glossary does. The port plan is Slices Read, Write, Semantic search and
Curation ([ADR-0001](docs/adr/0001-port-by-vertical-slices.md),
[ADR-0041](docs/adr/0041-curation-tools-propose-and-metadata-lookup-goes-through-calibre.md)), use-cases
before tools. A change that contradicts an ADR says so in its PR.
A **Deviation** is what the ticket did not ask for and Artem can see in behaviour. Always one,
visible or not, when the ticket did not ask for it: a changed existing test assertion (one already on `main`); an added,
changed or contradicted ADR; a limit or cap set or moved; a hook or CI file touched; a client-facing
value, outcome, error code or message text added or changed. A field in the answer of an app-only
tool (`_meta.ui.visibility: ["app"]`), which only the Widget's view reads, is not client-facing and
goes under `## Decisions`; what the view then shows or tells the model stays a Deviation. What Artem cannot see and is
not on this list goes under `## Decisions`. A kept "not asked for" finding of the Spec review is judged by
the same rule. The PR lists each Deviation under `## Deviations` (or `none`), and Artem decides each
before merge; a request to merge is not a decision on the Deviations. In a ticket labelled `delegated`,
[ADR-0068](docs/adr/0068-a-delegated-ticket-merges-on-a-session-and-a-reviewer.md) says who decides, and who approves a changed RED line;
[ADR-0069](docs/adr/0069-a-delegated-pr-waits-only-for-what-cannot-be-left-out.md) holds the stop-list, which still waits for Artem. Decisions are, for example, a
file name, which folder holds a function, an extra argument form a parser accepts, and these from
merged PRs:

- `dataFile` put on the read port, though the ticket listed it among the write port methods (#722);
- a coverage table marking a route `planned`, not `used`, as no tool calls it yet (#722);
- a test fixture recorded as a HEAD instead of the no-Range
  GET the ticket named (#720);
- a login answer probed by hand instead of recorded (#720);
- findings written in `docs/test-library.md` as well as in the asked-for comment (#720);
- `section_index` in `calibre_reader`'s answer, which only the Reader's view reads (#781, listed there
  as a Deviation before this exception).

A PR that closes a ticket with `### Old code` gives each old path a verdict under `## Old code`
(the PR template lists the four), and the Spec review compares each verdict with the diff.
An ADR an agent writes on its own stays `status: proposed` until Artem accepts it; from ADR-0036 on,
an accepted ADR says "Decided with Artem on <date>, …" or "Asked for in #N" (`test/adr-index.test.ts`).
Judgement calls the reviewer checks (tool wire names, …) are in [CODING_STANDARDS.md](CODING_STANDARDS.md).
A code comment states a fact the code cannot show; before you write one, or change code that has one,
read _Code comments_ there.

## Invariants

- **No direct MCP SDK imports in src/**, except in `src/tools/extensions/`. `@nestjs/mcp` is the
  seam: it builds the SDK server and runs `serveStdio` under `McpStdioServer`. The extensions there
  are the SDK's `ServerExtension`, handed to its `McpServer` by the module's `extensions` option
  ([ADR-0038](docs/adr/0038-nestjs-mcp-is-patched-with-an-extensions-option-until-upstream-ships-one.md),
  [ADR-0052](docs/adr/0052-mcp-extensions-take-the-sdks-server-extension-shape.md)).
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
- **Expected failures are `Result` values** tagged with an `ErrorCode`; `throw` only for bugs
  ([ADR-0016](docs/adr/0016-expected-failures-are-result-values.md)).
- **Destructive and bulk writes ask the human** through an `inputRequired()` elicitation bound to
  their Preview, with in-band `preview`/`confirm` only for clients without the `elicitation`
  capability or whose capabilities are unknown
  ([ADR-0003](docs/adr/0003-confirm-destructive-writes-with-the-human.md),
  [ADR-0034](docs/adr/0034-elicitation-is-a-hand-built-result-read-through-mcp-context.md)).
- **One Nest module per Slice.** `CalibreCoreModule` exports only port tokens; `ReadModule`,
  `FiguresModule`, `WriteModule`, `CurationModule` and `SemanticModule` never import each other (architecture test); `WriteModule`, whose destructive tools ask for a
  Confirmation signed through the `Signer` port that `CalibreCoreModule` binds, is registered only when
  writes are enabled; `FiguresModule` and `SemanticModule` are registered whatever the Write gate says, and so is `CurationModule`, whose tools only propose
  ([ADR-0041](docs/adr/0041-curation-tools-propose-and-metadata-lookup-goes-through-calibre.md)); `AppModule` is the root
  ([ADR-0019](docs/adr/0019-use-cases-compose-through-ports-and-modules-follow-slices.md)).
- **Test first** with the `tdd` skill, at the seams the ticket's **Seams under test** section names;
  approving the ticket is the seam confirmation the skill asks for. The failing test is committed
  first, as `test(<scope>): failing test for #<n>`. Changing its lines later needs a
  `## Frozen-test exception` section in the PR body with Artem's approval (`pnpm frozen:check`, and CI)
  ([ADR-0014](docs/adr/0014-test-first-at-seams-agreed-in-the-ticket.md)).
- **Mutation testing:** before a PR, run `pnpm mutate` and read the surviving mutants. A real
  survivor gets a test that kills it; an equivalent one goes in the PR with a one-line reason. Never
  change `src/` or `scripts/lib/` only to kill a mutant. A signal, never a CI step or a merge gate
  ([ADR-0036](docs/adr/0036-mutation-testing-is-a-signal-never-a-gate.md)).
- Lint limits (complexity, max-lines, max-params, max-depth) are errors. Split the code; don't
  raise the limit. The architecture test adds two more: every `src/` file starts with a `//` or
  `/** */` header comment, and every exported class has a `/** */` JSDoc block above it (and its
  decorators).

## Commands

`mise install` (Node and pnpm from `mise.toml`) · `pnpm install` · `pnpm check` (format, lint,
typecheck, knip, tests) · `pnpm build` · `pnpm test:coverage` (ratchet in `vitest.config.ts`:
raise it, never lower it) · `pnpm mutate` (StrykerJS on the `src/` and `scripts/lib/` lines the
branch changes, ending with the survivors on them, also written to `reports/mutation/survivors.txt`;
`pnpm mutate --mutate <file>` for another file;
a run takes 1 to 4 minutes: run it in the foreground with Bash `timeout: 600000`, never in the
background) · `pnpm frozen:check` (the branch kept its RED test lines, and a changed Baseline file has its
`## Baseline re-freeze` section) · `pnpm eval --gate` (the ranking against the Old server's Baseline;
[test/eval/retrieval/README.md](test/eval/retrieval/README.md)) · `pnpm figures:golden` (the Figures golden set;
a PR that changes Figures code pastes its output; [test/eval/figures/README.md](test/eval/figures/README.md)) · `pnpm red <test files>`
(they fail on the merge-base's `src/`, run in a throwaway worktree; `--repeat <n>` probes a flake
there, `--count` prints the base's test totals) · `pnpm test-library:serve` (pnpm's `-s` flag drops its banner from stdout for the bare URL; a fresh copy of the Test
library on a free loopback port, URL on stdout) · `pnpm test-library:call <tool> [key=value]...
[--url <url>]` (one tool call against it) · `pnpm reader:draw book_id=<n>` (the Reader drawn in headless
Chrome on the Test library, with a screenshot; [docs/test-library.md](docs/test-library.md)) · `pnpm dev` · `pnpm exec oxfmt <files>` formats the
named files.

## Process

Work on a branch, open a PR, merge to `main` only when CI is green. PR titles are Conventional
Commits (`feat(read): …`), checked in CI, because the squash commit feeds release-please at 1.0.
Code, commits, issues and PRs are in English.

## Environment

Run `pnpm worktree:setup` first in a fresh worktree. Normal tests need no Calibre: they replay
recorded responses and use fakes. Configuration is plain environment variables, `.env` for local
runs; never commit a password. Read
[docs/agents/environment.md](docs/agents/environment.md) when a worktree, a hook or the pre-commit
check surprises you, or a local run needs configuration.

## Agent skills

Skills in `.claude/skills/` are vendored copies, refreshed in their own PR, never by hand-edit;
`nestjs-mcp` and `run-ticket` are ours and edited in place; no skill a dependency ships is linked
(pnpm's `approve <pkg>` command, run in a terminal, approves one). When a personal or account skill has the same name as one
here, use this repo's copy. Read
[docs/agents/skills.md](docs/agents/skills.md) before refreshing a skill or when a Nest skill
disagrees with this file.

### Issue tracker

GitHub Issues on `caelum29/calibre-mcp-next`, via `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical roles under their default names. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` at the root plus ADRs in `docs/adr/`. See `docs/agents/domain.md`.
