---
status: accepted
date: 2026-11-27
---

# A use-case is bound over its ports in its Slice module, and a tool injects the use-case

Decided with Artem in the grilling of [#102](https://github.com/caelum29/calibre-mcp-next/issues/102),
after `/improve-codebase-architecture` chose the pattern. It makes concrete what
[ADR-0019](0019-use-cases-compose-through-ports-and-modules-follow-slices.md) says in one line:
"`ReadModule` holds the Read tools and their use-cases".

## What went wrong

A use-case in `src/app/` is a plain function, `fn(ports, request)`. Each tool listed that use-case's
ports as `@Inject(TOKEN)` constructor parameters and built the `XPorts` object again where it
called the function. A fourth parameter breaks the lint rule `max-params: 3`, which AGENTS.md says
never to raise. In the overnight wave of 2026-11-26 three threads hit it and invented three
workarounds: a `*_PORTS` provider with `useFactory` inside the tool file (`calibre_status`,
`calibre_search_in_book`), and a use-case filed as a port (`BookOutlineSource` in `ports.ts`). The
Write Slice needs the Content Server, Settings, `Signer`, `NonceSource` and elicitation in nearly
every tool, so every write tool would have copied one of them.

## The pattern

- **The use-case file** (`src/app/<name>.ts`) keeps its exported function `fn(ports, request)`,
  which the use-case tests call, and its `XPorts` interface. It adds:
  - a function type for the bound use-case, named after it (`FindBooks = (request) => Promise<…>`);
  - a factory `create<Name>(ports: XPorts): <Name>`, which binds the function to its ports;
  - a DI token, `FIND_BOOKS = Symbol("FindBooks")`, in the same file.
- **The Slice module** (`src/read.module.ts`, later `WriteModule`) binds each use-case with one
  typed helper from the root-layer file `src/provide-over-ports.ts`:
  `provideOverPorts(FIND_BOOKS, createFindBooks, { server: CONTENT_SERVER })`. TypeScript checks the
  map from port name to port token against `XPorts`, so a missing or extra port does not compile, and
  the helper hides Nest's positional `inject` and `useFactory`. `CalibreCoreModule` binds a port
  built over other ports (`BOOK_TEXT_SOURCE`) with the same helper.
- **The tool** injects its use-case into a field named `run`, and `NONCE_SOURCE` when it fences Book
  text: `@Inject(FIND_BOOKS) private readonly run: FindBooks`, then `await this.run(input)`. The
  field is not named after the use-case because the tool's `@Tool` method already is. A tool's
  constructor therefore has at most two parameters, however many ports its use-case needs.
- **Every tool follows it,** also those whose use-case has one port, so there is one example to copy.
- **A use-case takes one request object.** `calibre_status`'s era is a field of `StatusRequest`, not a
  second argument. A use-case with no input (`listLibraries`) takes no argument rather than an empty
  request.
- **`src/app/ports/` holds only ports.** A use-case's request and error types live in its own file.

## Enforced by

`test/architecture.test.ts` fails when a file under `src/tools/` contains `provide:` or `useFactory`,
or when a tool constructor injects a port token from `src/app/ports/` other than `NONCE_SOURCE`. Its
message names `provideOverPorts` and the Slice module. A type-level test holds the helper to its
port map.

## Considered

- **An exception to `max-params` for constructors.** Rejected: it hides the symptom, and each tool
  still repeats its use-case's port list.
- **One `READ_PORTS` bundle for the whole Slice.** Rejected: every tool would see every port, and
  the wiring would stop showing which use-case needs what, which ADR-0019 wants visible.
- **Use-cases as `@Injectable` classes.** Rejected: `src/app/` may not import Nest, and their
  constructors would meet the same limit.
- **A bound use-case as an object with a method** (`run(request)` or a verb per use-case). Rejected:
  a function needs no method name, and the tool's field name already says what it is.
- **All use-case tokens in one `src/app/use-cases.ts`.** Rejected: parallel threads adding use-cases
  would all edit one file, and the token belongs beside the factory it names.
- **The helper inside `calibre-core.module.ts` or `src/app/`.** Rejected: a module file should only
  bind, and `src/app/` must not know the shape of a Nest provider.
