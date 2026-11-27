---
status: accepted
date: 2026-11-25
---

# Expected failures are Result values; throw only for bugs

A port or use-case that can fail in a way the model should react to (the Library is not found, the
Content Server cannot be reached or refuses the login, a Cursor is stale) returns the failure as a
value instead of throwing it:

```ts
type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };
```

`E` is a tagged union whose tag is a member of the closed `ErrorCode` set in
`src/domain/kernel/error-codes.ts`, carrying the facts the message needs (`{ code: "library_not_found",
libraryId, known }`). The type and its two constructors live in `src/domain/`, hand-written, with no
library. A tool turns a failed `Result` into `toolError(code, message)` through one function per error
union, which writes the actionable message; adding a member to the union fails the type check until
that function handles it.

`throw` is left for bugs and broken invariants. `InternalErrorFilter` turns them into an `[internal]`
result and logs them, as now.

The Old server threw typed `Error` subclasses (a dozen of them) and mapped them back to codes in one
large `errorCodeFor` function. A signature there did not say what could fail, and a case the mapping
missed reached the model as an internal error.

## Considered

- Typed error classes and `throw`, as in the Old server. Rejected for the reasons above.
- `neverthrow` or Effect. Rejected: one more dependency and a style every agent session would need
  explained, for what a ten-line type covers.
