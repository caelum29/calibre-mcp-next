---
status: accepted
date: 2026-12-22
---

# The Reader's view words the Reader state

Decided with Artem on 2026-12-22, grilling a finding of an architecture review of the Reader.

The text the model gets as the [Reader state](../../GLOSSARY.md) is worded in the view script,
`src/tools/widgets/views/reader/reader-state.js`, while the text of a tool result is worded in `src/domain/`.
So the view has its own copy of some server rules. The review asked whether the view should send plain
facts to an app-only tool and pass on the text the server words.

## Decision

**No. The view keeps wording the Reader state.** No cost of the copies has been seen, only a possible one,
and moving the wording adds a real one.

What was checked on `main` on 2026-12-22:

- No line the model reads had changed since the Reader state was added in
  [#764](https://github.com/caelum29/calibre-mcp-next/pull/764), less than a day earlier.
  [#779](https://github.com/caelum29/calibre-mcp-next/issues/779), still open then, adds one highlight status.
- The view takes the fence legend and the length of a long value from `src/domain/`, filled into its HTML.
  `test/tools/widgets/reader-state.test.ts` compares its Untrusted fence with the server's.
- The rule for a long title differs in one edge case. The server measures the title as Calibre stores it;
  the view first turns line breaks and control characters into spaces and trims, then measures. A title over
  200 characters only because of them is fenced in a tool result and bare, on one line of at most 200
  characters, in the Reader state. No test compares this.

Look at this again when the wording changes often.

## Considered options

- **An app-only tool words the state.** The rules would live in `src/domain/` alone. Each state told would
  cost one more call to the server and one `tool call` line in the Server log. The human's selected text
  would pass through the server, though the log would keep only its length
  ([ADR-0020](0020-server-log-written-for-agents.md)). A Reader that cannot reach the server would tell the
  model nothing, where it still tells the state today.
- **The view takes the functions too from `src/domain/`.** The view's own script is inlined as written, so
  this needs a bundling step for it or printing a compiled function's source into it, for a few short
  functions.
- **Two more tests that compare the copies**, of the long title and of a line break in a title. Artem chose
  not to add them.
