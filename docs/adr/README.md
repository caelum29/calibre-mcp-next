# Architecture decision records

One file per decision, numbered in the order they were made. Read the ones that touch an area
before changing it; a change that contradicts one says so in its PR. Domain terms are defined in
[GLOSSARY.md](../../GLOSSARY.md).

A new ADR takes the next number, the frontmatter of its neighbours (`status`, `date`) and a row
here. `test/adr-index.test.ts` fails when a row is missing or its title or status differs from
the file.

**An ADR's decision does not change after it is accepted.** Until code builds on an ADR, a decision
Artem makes later may be added to it, with its date and a link to its source, when it contradicts
nothing the ADR says; ADR-0060 shows the form. A later decision that replaces it is a
new ADR; the old one gets `status: superseded` and a `Superseded by [ADR-NNNN](…)` line under its
title, and its row here says `superseded`. A later ADR that only narrows or refines one adds an
`Amended by [ADR-NNNN](…)` line to it, and the status stays `accepted`. File paths, links and code
names in an ADR are pointers, not the decision: fix them in place when the code moves. A fact in an ADR
that stopped being true gets a dated note under it, with its source.

| ADR                                                                                       | Decision                                                                                                               | Status     |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------- |
| [0001](0001-port-by-vertical-slices.md)                                                   | Port the old server in three vertical slices, use-cases first                                                          | accepted   |
| [0002](0002-writes-over-content-server-http.md)                                           | Write through Content Server HTTP routes, never spawn `calibredb`                                                      | accepted   |
| [0003](0003-confirm-destructive-writes-with-the-human.md)                                 | Destructive and bulk writes ask the human through MRTR elicitation                                                     | accepted   |
| [0004](0004-extract-book-text-locally.md)                                                 | Extract Book text locally after downloading the format from the Content Server                                         | accepted   |
| [0005](0005-port-semantic-search-behind-the-eval-gate.md)                                 | Port semantic search behind the old retrieval eval gate, then improve                                                  | accepted   |
| [0006](0006-next-becomes-calibre-mcp-1-0.md)                                              | This rewrite ships as `calibre-mcp` 1.0, and lives beside the old server until then                                    | accepted   |
| [0007](0007-optional-login-for-remote-content-servers.md)                                 | Log in to the Content Server only when credentials are set                                                             | accepted   |
| [0008](0008-narrow-tools-for-host-tool-search.md)                                         | Narrow task tools, designed for host tool search                                                                       | accepted   |
| [0009](0009-write-tools-absent-when-the-gate-is-off.md)                                   | Write tools are absent when the Write gate is off                                                                      | accepted   |
| [0010](0010-results-readable-in-both-channels.md)                                         | Results are readable in both channels and stay within a budget                                                         | accepted   |
| [0011](0011-full-index-build-runs-from-the-cli.md)                                        | A full Index build runs from the command line                                                                          | accepted   |
| [0012](0012-widgets-resolve-handles-not-caches.md)                                        | Widgets resolve server-issued handles, never a cache                                                                   | accepted   |
| [0013](0013-operating-guidance-has-one-owner-per-fact.md)                                 | Operating guidance has one owner per fact                                                                              | accepted   |
| [0014](0014-test-first-at-seams-agreed-in-the-ticket.md)                                  | Test first, at seams agreed in the ticket                                                                              | accepted   |
| [0015](0015-content-server-tests-replay-recorded-responses.md)                            | Content Server tests replay recorded responses from a Test library                                                     | accepted   |
| [0016](0016-expected-failures-are-result-values.md)                                       | Expected failures are Result values; throw only for bugs                                                               | accepted   |
| [0017](0017-port-old-domain-with-its-tests-as-characterization.md)                        | Port old domain modules with their tests as characterization tests                                                     | accepted   |
| [0018](0018-quality-gates-beyond-coverage.md)                                             | Quality gates beyond coverage: properties and mutation testing                                                         | accepted   |
| [0019](0019-use-cases-compose-through-ports-and-modules-follow-slices.md)                 | Use-cases compose through ports, Nest modules follow Slices, state sits behind ports                                   | accepted   |
| [0020](0020-server-log-written-for-agents.md)                                             | The Server log is written for agents, and calibre_status shows Recent errors                                           | accepted   |
| [0021](0021-use-cases-are-bound-over-their-ports-in-the-slice-module.md)                  | A use-case is bound over its ports in its Slice module, and a tool injects the use-case                                | accepted   |
| [0022](0022-code-layout-groups-inside-layers-and-instructions-per-layer.md)               | Code layout: groups inside layers, and instructions per layer                                                          | accepted   |
| [0023](0023-outline-sources-are-read-at-conversion-and-cached-with-the-book-text.md)      | Outline sources are read at conversion and cached with the Book text                                                   | accepted   |
| [0024](0024-content-server-endpoints-map-to-task-tools.md)                                | Content Server endpoints become tools only where a user task needs them                                                | accepted   |
| [0025](0025-content-server-writes-own-port-sent-once.md)                                  | Content Server writes have their own port over one transport, and are sent once                                        | accepted   |
| [0026](0026-writes-name-their-library-when-more-than-one-is-served.md)                    | Writes name their Library when more than one is served                                                                 | accepted   |
| [0027](0027-an-unconfirmed-write-is-checked-by-one-read.md)                               | A use-case checks an Unconfirmed write with one read before it reports it                                              | accepted   |
| [0030](0030-mutation-runs-are-fresh-on-the-changed-lines.md)                              | Mutation runs are fresh, on the lines a branch changes                                                                 | accepted   |
| [0031](0031-mutation-runs-skip-static-mutants.md)                                         | Mutation runs skip static mutants                                                                                      | accepted   |
| [0032](0032-mutation-runs-cover-the-scripts-shared-modules.md)                            | Mutation runs cover the scripts' shared modules                                                                        | accepted   |
| [0033](0033-this-server-writes-an-isbn-as-isbn-13.md)                                     | This server writes an ISBN as ISBN-13                                                                                  | accepted   |
| [0034](0034-elicitation-is-a-hand-built-result-read-through-mcp-context.md)               | Confirmation is a hand-built input_required result, read through McpContext                                            | accepted   |
| [0035](0035-bulk-updates-write-each-book-and-tags-keep-the-library-spelling.md)           | Bulk updates write each Book, and an added tag keeps the Library's spelling                                            | accepted   |
| [0036](0036-mutation-testing-is-a-signal-never-a-gate.md)                                 | Mutation testing is a signal, never a gate                                                                             | accepted   |
| [0037](0037-category-item-changes-go-through-calibre-items-bound-to-book-ids.md)          | Category item changes go through Calibre's `items`, bound to the Books' ids                                            | accepted   |
| [0038](0038-nestjs-mcp-is-patched-with-an-extensions-option-until-upstream-ships-one.md)  | `@nestjs/mcp` is patched with an `extensions` option until upstream ships one                                          | accepted   |
| [0039](0039-update-tools-keep-the-library-spelling-of-every-category-item.md)             | Update tools keep the Library spelling of every Category item; a change of case goes through `items`                   | accepted   |
| [0040](0040-calibre-find-books-sorts-by-calibre-field-names-as-its-query-does.md)         | calibre_find_books sorts by Calibre Field names, as its query does                                                     | accepted   |
| [0041](0041-curation-tools-propose-and-metadata-lookup-goes-through-calibre.md)           | Curation tools propose and never write; metadata lookup goes through Calibre's `/metadata-download`                    | accepted   |
| [0042](0042-search-expressions-go-to-calibre-as-written-with-search-hints.md)             | Search expressions go to Calibre as written, with Search hints; only ISBN forms and regex parentheses are rewritten    | accepted   |
| [0043](0043-book-merge-rebuilds-calibres-gui-merge-from-content-server-steps.md)          | A Book merge rebuilds Calibre's GUI merge from Content Server steps, with the trash last                               | accepted   |
| [0044](0044-saved-searches-and-virtual-libraries-replace-bundles.md)                      | Saved searches and Virtual libraries replace Bundles: names in the expression, no Exclusion markers, one tool per kind | accepted   |
| [0045](0045-comments-are-written-as-markdown-or-sanitised-html-in-separate-parameters.md) | Comments are written as Markdown or as sanitised HTML, in separate parameters                                          | superseded |
| [0046](0046-content-server-port-stays-one-and-its-parts-split-by-capability.md)           | The Content Server port stays one; its fake, contract, recording targets and adapter split by capability               | accepted   |
| [0047](0047-a-folder-is-added-by-add-books-in-time-bounded-pages-without-server-state.md) | A folder is added by `calibre_add_books` itself, in time-bounded pages that keep no server state                       | accepted   |
| [0048](0048-use-cases-name-the-content-server-methods-they-call.md)                       | Use-cases name the Content Server methods they call                                                                    | accepted   |
| [0049](0049-comments-are-read-and-written-as-sanitised-html-in-one-parameter.md)          | Comments are read and written as sanitised HTML, in one parameter                                                      | accepted   |
| [0050](0050-a-book-line-shows-the-fields-the-agent-asks-for-through-include.md)           | A Book line shows the Fields the agent asks for through `include`                                                      | accepted   |
| [0051](0051-the-reader-draws-a-format-in-the-view-from-bytes-fetched-through-a-handle.md) | The Reader draws a Format in the view from bytes fetched through a Handle                                              | accepted   |
| [0052](0052-mcp-extensions-take-the-sdks-server-extension-shape.md)                       | MCP extensions take the SDK's `ServerExtension` shape, and the patch only passes the option through                    | accepted   |
| [0053](0053-sdk-rejections-are-logged-by-an-extension.md)                                 | An SDK extension logs what the SDK rejects, and a line that is not JSON leaves no record                               | accepted   |
| [0054](0054-the-readers-handle-names-the-opened-place.md)                                 | The Reader's Handle names the opened place                                                                             | accepted   |
| [0055](0055-the-reader-view-words-the-reader-state.md)                                    | The Reader's view words the Reader state                                                                               | accepted   |
| [0056](0056-the-tool-call-line-carries-the-steps-of-its-call.md)                          | The `tool call` line carries the steps of its call                                                                     | accepted   |
| [0057](0057-parity-is-the-old-servers-three-tiers-checked-on-ranked-lists.md)             | Parity is the Old server's three tiers, checked on ranked lists                                                        | accepted   |
| [0058](0058-figures-are-a-slice-of-their-own-in-two-parts.md)                             | Figures are a Slice of their own, in two parts                                                                         | accepted   |
| [0059](0059-one-passage-search-tool-with-one-hit-shape.md)                                | One tool searches by meaning, and its hit is always a Passage with a locator                                           | accepted   |
| [0060](0060-the-index-is-built-fresh-with-vectors-and-only-the-cli-downloads-models.md)   | The Index is built fresh, always with vectors, and only the CLI downloads models                                       | accepted   |
| [0061](0061-figures-are-pointers-and-markers-live-only-in-the-indexs-view.md)             | Figures are pointers with self-contained handles, and markers live only in the Index's view of the text                | accepted   |
| [0062](0062-ordering-rules-are-pure-and-the-index-store-has-no-fake.md)                   | Ordering rules are pure domain functions, and the Index store is tested on its real adapter                            | accepted   |
| [0063](0063-a-book-text-read-gets-its-limit-and-names-the-cause-of-a-failure.md)          | A Book text read takes its time limit from the caller, and one table names the cause of a failure                      | accepted   |
| [0064](0064-the-write-gate-is-the-only-setting-that-changes-the-tool-list.md)             | The Write gate is the only setting that changes the tool list                                                          | accepted   |
| [0065](0065-the-outline-says-what-kind-of-text-a-chunk-is.md)                             | The Outline says what kind of text a Chunk is, by its one Front matter rule                                            | accepted   |
| [0066](0066-the-index-stores-a-version-of-every-rule-it-was-made-by.md)                   | The Index stores a version of every rule it was made by, and a run repairs only what that rule made                    | accepted   |
| [0067](0067-a-next-step-names-the-whole-command-and-the-models-have-a-folder.md)          | A next step names the whole command, and the models have a folder of their own                                         | accepted   |
| [0068](0068-a-delegated-ticket-merges-on-a-session-and-a-reviewer.md)                     | In a delegated ticket, a session and a reviewer that agree decide for Artem                                            | accepted   |
| [0069](0069-a-delegated-pr-waits-only-for-what-cannot-be-left-out.md)                     | A delegated PR waits only for what the ticket cannot do without                                                        | accepted   |
| [0070](0070-a-book-text-is-identified-by-its-text-fingerprint.md)                         | A Book text is identified by its Text fingerprint, and the Text rules version says when it would differ                | accepted   |
| [0071](0071-the-book-text-cache-is-keyed-by-the-format-stamp.md)                          | The Book text cache is keyed by the Format stamp, not the Book's `last_modified`                                       | accepted   |
