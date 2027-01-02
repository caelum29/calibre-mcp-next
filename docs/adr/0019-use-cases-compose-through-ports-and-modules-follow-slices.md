---
status: accepted
date: 2026-11-25
---

# Use-cases compose through ports, Nest modules follow Slices, state sits behind ports

Amended by [ADR-0021](0021-use-cases-are-bound-over-their-ports-in-the-slice-module.md): how a
use-case is bound over its ports in the Slice module and injected into its tool.

Amended by [ADR-0060](0060-the-index-is-built-fresh-with-vectors-and-only-the-cli-downloads-models.md): the
limit of the Book text cache becomes a setting, 2 GB by default, and an Index build stores its texts as
entries that are evicted first.

Amended by [ADR-0067](0067-a-next-step-names-the-whole-command-and-the-models-have-a-folder.md): 1.0 moves
the files of the Data directory to its new name once, and the models folder has a setting of its own.

Amended by [ADR-0071](0071-the-book-text-cache-is-keyed-by-the-format-stamp.md): the Book text cache is keyed by
the Format stamp in place of the Book's `last_modified`, so a metadata edit is a hit.

Three decisions about the shape of the code that every [Slice](0001-port-by-vertical-slices.md) will
copy. They are made before the first adapter exists so that later tickets do not each invent their own.

## Use-cases never call use-cases

A use-case in `src/app/` depends on domain functions and ports, never on another use-case. When two
use-cases need the same logic (for example, "get the Book text of this Format"), that logic is a
**domain service** or a **port** both depend on: `BookTextSource` is the first one, shared by read,
outline and search inside a Book.

Why: a use-case that calls another use-case inherits its failure modes and its test setup, and the call
graph hides in the code instead of in the ports it is given (a use-case's factory takes only ports, and
its Slice module binds them: [ADR-0021](0021-use-cases-are-bound-over-their-ports-in-the-slice-module.md)). With ports as the only seam, a use-case test
needs one set of fakes from `test/fakes/` and nothing else, which is what
[ADR-0014](0014-test-first-at-seams-agreed-in-the-ticket.md) assumes.

## One Nest module per Slice, a thin shared core

- `CalibreCoreModule` provides the Content Server port, `RuntimeInfo` and the other ports every Slice
  uses, and exports **only their DI tokens**, never a use-case or a tool.
- `ReadModule` holds the Read tools and their use-cases.
- `WriteModule` holds the Write tools and their Confirmation; the HMAC signing it uses is the
  `Signer` port, which `CalibreCoreModule` binds (`src/adapters/runtime/hmac-signer.ts`). It is
  registered in `AppModule` only when writes are enabled, so with the Write gate off the tools do not
  exist ([ADR-0009](0009-write-tools-absent-when-the-gate-is-off.md)) and no write code is even
  constructed.
- `SemanticModule` comes with the Semantic search Slice ([ADR-0005](0005-port-semantic-search-behind-the-eval-gate.md)).
- `AppModule` stays the composition root: it imports the modules (`CalibreCoreModule` binds the adapters to their port tokens) and
  configures `McpModule`.
- **`ReadModule` and `WriteModule` never import each other.** What they share goes into
  `CalibreCoreModule` as a port. An architecture test enforces it, in the same way as the layer rules
  in `test/architecture.test.ts`.

Why: the Write gate then decides what is registered, not what is checked at call time; and a Slice can be
deleted or built without reading the others.

## State sits behind ports, and the server stays session-free

The server keeps files between runs, but a use-case never touches the filesystem or a clock-dependent
secret directly:

- **`DataDir` port**: the directory for everything this server persists. Until 1.0 it is named
  `calibre-mcp-next`, so this server and the Old server never share a text cache or an Index
  ([ADR-0006](0006-next-becomes-calibre-mcp-1-0.md)). It follows the Old server's platform convention
  (`dataDir()` in its `src/config.ts`): `~/Library/Application Support/calibre-mcp-next` on macOS,
  `%APPDATA%\calibre-mcp-next` on Windows, `$XDG_DATA_HOME/calibre-mcp-next` (default
  `~/.local/share/calibre-mcp-next`) elsewhere. `CALIBRE_MCP_DATA_DIR` overrides it. At 1.0 the name
  becomes `calibre-mcp`.
- **`TextCache` port**: caches Book text, keyed by Library ID, book id, Format and the Book's
  `last_modified`, so a changed Book is a miss, not a stale hit. The adapter evicts by total size,
  least recently used first, at about 500 MB. The in-memory fake has the same key and the same
  contract.
- **Widget handles are stateless and signed**
  ([ADR-0012](0012-widgets-resolve-handles-not-caches.md)): the handle carries what the model saw and a
  signature, and any process that holds the key can resolve it.
- **`Signer` port** signs and verifies handles and the Confirmation
  ([ADR-0003](0003-confirm-destructive-writes-with-the-human.md)). The adapter uses HMAC with the key from
  `CALIBRE_MCP_SECRET`; when it is unset, it generates one, stores it in the data directory with mode
  `0600`, and reuses it, so two server processes on one data directory verify each other's handles.

## The environment is read once

Decided with Artem on 2026-12-13, in the triage of [#596](https://github.com/caelum29/calibre-mcp-next/issues/596).

`src/main.ts` is the only `src/` file that reads `process.env`; an architecture test enforces it. It hands
the object to `loadRuntime` (`src/load-runtime.ts`), which builds what the environment decides, once:
`Settings`, the `ProcessLog`, the `DataDir`, the converter paths and the `Signer`.
`AppModule.forRoot` and `CalibreCoreModule.forRoot` take those values and have no default, and
`CalibreCoreModule` binds the very objects to their port tokens. `Settings` stays a pure parse of the
environment, with no file-system lookup in it.

## Considered

- **Nest `useFactory` providers for the settings and the log.** Rejected: `main.ts` needs the log before
  Nest starts, so a second logger would stay, and the environment would still be read inside a module.
- **The env object as a second `forRoot` argument**, or the data directory, converters and secret moved
  into `Settings`. Rejected: the first keeps the environment a module dependency, the second makes
  `loadSettings` look at the file system.
- **Use-cases calling use-cases through a shared "application service" layer.** Rejected: it moves the
  hidden dependency up one level instead of removing it.
- **A single `AppModule` with every provider.** Rejected: the Write gate would be a runtime flag in
  every tool, and an accidental Read to Write import would not be visible.
- **A cache in process memory only.** Rejected: Claude Desktop reaches two processes, and a cold cache
  in each is the failure ADR-0012 describes. Extracting a large Book twice costs seconds.
- **Always generate the HMAC key.** Rejected as the only option: a user running one server for several
  clients may want to set the key; the environment variable is optional, not required.
