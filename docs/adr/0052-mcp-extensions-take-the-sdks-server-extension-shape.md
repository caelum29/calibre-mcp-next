---
status: accepted
date: 2026-12-18
---

# MCP extensions take the SDK's `ServerExtension` shape, and the patch only passes the option through

Decided with Artem on 2026-12-18, on the pull request for
[#697](https://github.com/caelum29/calibre-mcp-next/issues/697). Amends
[ADR-0038](0038-nestjs-mcp-is-patched-with-an-extensions-option-until-upstream-ships-one.md).

`@modelcontextprotocol/server` 2.5.0 ships the `extensions` option of `McpServer` that ADR-0038
waited for. `@nestjs/mcp` 1.0.0 still has no option that reaches it
([nestjs/mcp#47](https://github.com/nestjs/mcp/issues/47)).

## Decision

- **`McpModuleOptions.extensions` is `readonly ServerExtension[]`, the SDK's own type.** The patch of
  `@nestjs/mcp` 1.0.0 hands the list to the `McpServer` constructor and does nothing else. The
  `{ server, serving }` context of ADR-0038 is gone.
- **`setup` receives the SDK's `ServerExtensionContext`** and runs inside the constructor, so before
  the module registers the tools, resources and prompts, not after. It runs once per server, as
  before. An async `setup` finishes later, before `connect`, and so do the setups listed after it.
- **An extension advertises itself with `ctx.capability`** and adds its own methods with
  `ctx.setRequestHandler`. The SDK refuses a second id and a capability set from outside.
- **A `setup` that throws or rejects still fails that connection.** The Server log gets the error as
  `MCP stdio error: <message>`; the record no longer names the extension's `id`, only its stack names
  the file.
- **The patch stays until `@nestjs/mcp` passes the option through itself.** Then delete the patch;
  the extensions do not change.

## Note of 2027-01-02

`@nestjs/mcp` 1.1.0 passes `extensions` through itself and takes the same array, so the patch is deleted
([#1039](https://github.com/caelum29/calibre-mcp-next/issues/1039)). What this ADR says about `setup`
still holds; read "the patch" above as the module's own option.
