---
status: accepted
date: 2026-12-22
---

# The Reader's view words the Reader state

Decided with Artem on 2026-12-22, grilling a finding of an architecture review of the Reader.

The text the model gets as the [Reader state](../../GLOSSARY.md) is worded in the view script,
`src/tools/widgets/views/reader/reader-state.js`. Every other text for the model is worded in `src/domain/`.
So the view has its own copy of some server rules. The review asked whether the view should send plain
facts to an app-only tool and pass on the text the server words.

## Decision

**No. The view keeps wording the Reader state.** No cost of the copies has been seen, only a possible one,
and moving the wording adds a real one.

What was checked on `main` on 2026-12-22:

- No line the model reads had changed since the Reader state was added in
  [#764](https://github.com/caelum29/calibre-mcp-next/pull/764), and the copies had not diverged. That is two
  days of history.
- The view takes the fence legend and the length of a long value from `src/domain/` when its HTML is built.
  `test/tools/widgets/reader-state.test.ts` compares its Untrusted fence with the server's.

Look at this again when the wording changes often, or when a copy diverges.

## Considered options

- **An app-only tool words the state.** The rules would live in `src/domain/` alone. Each state told would
  cost one more call to the server and one `tool call` line in the Server log, the human's selected text
  would pass through the server, and a Reader that cannot reach the server would tell the model nothing,
  where it still tells the state today.
- **The view takes the functions too from `src/domain/` when its HTML is built.** The view's own script is
  inlined as written, so this needs a bundling step for it or printing a compiled function's source into it,
  for a few short functions.
- **Two more tests that compare the copies.** A title of 200 and of 201 characters, and a line break in a
  title, are compared by no test. Both copies follow the same rule today. Artem chose not to add the tests.
