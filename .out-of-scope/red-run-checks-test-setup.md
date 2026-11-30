# A RED run that checks the test's setup

`pnpm red` does not report whether a RED test reached an assertion, and does not warn about a RED
test whose failure is not an assertion.

## Why this is out of scope

`pnpm red` runs the named tests on the merge-base's tree with only `test/` copied in (ADR-0014). The
typed stub a RED commit adds (`test/AGENTS.md`) is not there, so on the base a test of a new module
fails on `Cannot find module` before any test runs, and a test of a new method fails on a
`TypeError`. A "never reached an assertion" warning would fire on almost every RED.

It would also not catch the defect that asked for it. In #236 the test's `FakeContentServer` did not
serve the Library, which only the real implementation calls, so the defect showed at GREEN whatever
the RED failed on. A stub that returns a value instead of throwing `not implemented` reaches the
assertion without calling the fake either, and goes against the RED rule in `test/AGENTS.md`.
Fixing a RED test's setup after GREEN keeps going through a `## Frozen-test exception`.

## Reopen if

- Frozen-test exceptions for setup defects (fixtures, fakes, not assertions) keep recurring after
  retro 15; then the question is how `pnpm frozen:check` treats setup lines, not a `pnpm red`
  warning.
- `pnpm red` starts running the tests on the branch's own stubs.

## Prior requests

- #282: "pnpm red: warn when a RED test fails before its first assertion"
