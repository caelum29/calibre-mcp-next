---
status: proposed
date: 2027-01-02
---

# A next step names the whole command, and the models have a folder of their own

Decided with Artem on 2027-01-02, on [the pull request of this ADR](https://github.com/caelum29/calibre-mcp-next/pull/PRNUM),
after an audit of the plan for the Semantic slice.

Amends [ADR-0060](0060-the-index-is-built-fresh-with-vectors-and-only-the-cli-downloads-models.md): how a text names its
two commands, and where the models are. Amends
[ADR-0011](0011-full-index-build-runs-from-the-cli.md): what starts a build before 1.0. Amends
[ADR-0019](0019-use-cases-compose-through-ports-and-modules-follow-slices.md): the Data directory's name at 1.0. Amends
[ADR-0006](0006-next-becomes-calibre-mcp-1-0.md): which Old settings are read.

`calibre_status` and the errors of the Index tell the user to run `models download`, and no such command exists in a
terminal. An agent that fills the gap from ADR-0011 says `npx calibre-mcp index build`, which until 1.0 starts the Old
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
- **The Data directory stays `calibre-mcp-next`, also after 1.0.** In `calibre-mcp` lie the Old server's Index and models.
  Nothing is moved, the two servers never share a file, and going back to the Old server works.
- **The Old settings that nothing reads:**

  | Old setting                                              | Here                                                                                                                                             |
  | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
  | `CALIBRE_MCP_INDEX_DIR`                                  | dropped: `CALIBRE_MCP_DATA_DIR` and `CALIBRE_MCP_MODELS_DIR`. Its folder holds the Old Index                                                     |
  | `CALIBRE_MCP_RERANK`                                     | dropped: no fast mode (ADR-0057)                                                                                                                 |
  | `CALIBRE_MCP_SEMANTIC_FLOOR`                             | dropped: the floors are ranking rules, and a change of one goes through the eval gate                                                            |
  | `CALIBRE_MCP_INDEX_BUSY_TIMEOUT_MS`                      | dropped: a second writer is refused by the writer's claim (ADR-0060)                                                                             |
  | `CALIBRE_MCP_CALIBREDB_PATH`                             | dropped (ADR-0002)                                                                                                                               |
  | `CALIBRE_MCP_WIDGET_DEBUG`                               | dropped: it was for developing the Widgets                                                                                                       |
  | `CALIBRE_MCP_LIBRARY`, `_MAX_BOOK_BYTES`, `_BOARD_STYLE` | not decided: [#701](https://github.com/caelum29/calibre-mcp-next/issues/701) and [#158](https://github.com/caelum29/calibre-mcp-next/issues/158) |

## Considered options

- **The short names until the packaging is done.** Rejected: the texts are pinned by tests from the first command on, and
  each would change twice.
- **`calibre-mcp` as the Data directory at 1.0, with the files moved at the first start.** Rejected: two clients may start
  at once, and a move that fails half-way costs the Index.
- **One models folder fixed inside the Data directory.** Rejected: every eval with a Data directory of its own would run
  without models or download them again.
