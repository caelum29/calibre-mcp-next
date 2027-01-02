---
status: accepted
date: 2027-01-02
---

# A next step names the whole command, and the models have a folder of their own

Decided with Artem on 2027-01-02, on [the pull request of this ADR](https://github.com/caelum29/calibre-mcp-next/pull/1009),
after an audit of the plan for the Semantic slice.

Amends [ADR-0060](0060-the-index-is-built-fresh-with-vectors-and-only-the-cli-downloads-models.md): how a text names its
two commands, and where the models are. Amends
[ADR-0011](0011-full-index-build-runs-from-the-cli.md): what starts a build before 1.0. Amends
[ADR-0019](0019-use-cases-compose-through-ports-and-modules-follow-slices.md): how the files get to the Data directory's
name of 1.0. Amends
[ADR-0006](0006-next-becomes-calibre-mcp-1-0.md): which Old settings are read.

The plan has `calibre_status` and the errors of the Index tell the user to run `models download`, and a terminal knows no
such command. An agent that fills the gap from ADR-0011 says `npx calibre-mcp index build`, which until 1.0 starts the Old
server.

## Decision

- **A text that asks the user to run a command prints the whole command**, ready to paste. One function gives it, and
  every text takes it from there.
  - Before 1.0: `node "<checkout>/dist/main.js" models download`, with the path of the checkout this server runs from.
  - From 1.0: `npx calibre-mcp models download`. The release changes the one function. What an MCPB bundle says is decided
    with the release.
  - `models download` and `index build` stay the names of the commands in the records and in this repository's prose.
- **An error that is about a file names it with its full path**: the Index file with its `-wal` and `-shm`, the model file
  that failed its check, the folder that is full.
- **A command first says what it works with**: the Content Server, the Data directory and the models folder. A terminal
  does not have the settings of the MCP client, and a command that finds another Library or none should show why. The user
  documentation lists the variables to bring over.
- **The models have a folder of their own.** `CALIBRE_MCP_MODELS_DIR` names it; by default it is `models` in the Data
  directory. So an eval or a worktree can have a Data directory of its own without a second download of 700 MB.
- **At 1.0 the Data directory becomes `calibre-mcp`, as ADR-0019 says, and 1.0 moves the files there once.** The first
  start of 1.0 that finds a `calibre-mcp-next` directory moves what this server wrote: the Index, the models, the Book text
  cache, the key and the logs. Nobody builds the Index again for a new name.
  - The Old server keeps its Index in `calibre-mcp/index`. That folder is never read, moved or deleted, so going back
    to the Old server works. **No file or folder this server writes into the Data directory is named `index`.**
  - How two clients that start at once are kept apart, what a move does that stops half-way or finds `CALIBRE_MCP_DATA_DIR`
    set, and what the user is told when it fails, is decided with the release
    ([#699](https://github.com/caelum29/calibre-mcp-next/issues/699)), which builds the move.
- **The Old settings that nothing here reads**, dropped or still open:

  | Old setting                                              | Here                                                                                                                                                                            |
  | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `CALIBRE_MCP_INDEX_DIR`                                  | dropped: `CALIBRE_MCP_DATA_DIR` and `CALIBRE_MCP_MODELS_DIR`. Its folder holds the Old Index                                                                                    |
  | `CALIBRE_MCP_RERANK`                                     | dropped: no fast mode (ADR-0057)                                                                                                                                                |
  | `CALIBRE_MCP_SEMANTIC_FLOOR`                             | dropped: the floors are ranking rules, and a change of one goes through the eval gate                                                                                           |
  | `CALIBRE_MCP_INDEX_BUSY_TIMEOUT_MS`                      | dropped: a second writer is refused by the writer's claim (ADR-0060)                                                                                                            |
  | `CALIBRE_MCP_CALIBREDB_PATH`                             | dropped (ADR-0002)                                                                                                                                                              |
  | `CALIBRE_MCP_LIBRARY`, `_MAX_BOOK_BYTES`, `_BOARD_STYLE` | open; ADR-0006 keeps `CALIBRE_MCP_LIBRARY`: [#701](https://github.com/caelum29/calibre-mcp-next/issues/701) and [#158](https://github.com/caelum29/calibre-mcp-next/issues/158) |

  Note of 2027-01-02 ([#701](https://github.com/caelum29/calibre-mcp-next/issues/701)): `CALIBRE_MCP_LIBRARY` is read, as
  the Default Library of a read. `CALIBRE_MCP_MAX_BOOK_BYTES` is dropped (a download is limited by a stall and a total
  time, and a size limit is [#158](https://github.com/caelum29/calibre-mcp-next/issues/158)), and so is
  `CALIBRE_MCP_BOARD_STYLE` (the Cover board has a switch between its views).

## Considered options

- **The short names until the packaging is done.** Rejected: the texts are pinned by tests from the first command on, and
  each would change twice.
- **The name `calibre-mcp-next` for good.** Nothing would have to be moved, and the two servers would never meet in one
  directory. Rejected: one name for the package, the server and its directory is worth one move.
- **One models folder fixed inside the Data directory.** Rejected: every eval with a Data directory of its own would run
  without models or download them again.
