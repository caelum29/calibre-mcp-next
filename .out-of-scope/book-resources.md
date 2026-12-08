# Books as MCP resources

The server does not expose each Book as an MCP resource (`calibre://book/{libId}/{id}`), and its
tools do not return `resource_link` content blocks that point at one. The Old server
(`caelum29/calibre-mcp` @ `dfe9a8e`, `src/tools/resource-link.ts`) did both: `calibre_search`,
`calibre_semantic_search`, `calibre_get_book`, `calibre_find_duplicates` and
`calibre_recover_metadata` returned one link per Book, and reading a link gave the Book's full
metadata as fenced JSON.

## Why this is out of scope

The search goal Artem set on 2026-12-08: the agent finds what it needs in the Library in the fewest
tool calls and with the least clutter in its context. A Book link works against both:

- **No call saved.** Following a link is one `resources/read`, the same cost as one
  `calibre_get_book` call, which already returns the Book's details. The model has nothing it can
  do with a link that it cannot do with the `book_id` the result already names.
- **More clutter.** A link is one more content block per Book in every search result, on top of the
  text line that already names the Book.
- **Clients treat links unevenly.** A link only helps where the client lets the model read it:
  - Claude Code reads a link through its `ReadMcpResource` tool. That is a maintainer's comment on
    [anthropics/claude-code#2826](https://github.com/anthropics/claude-code/issues/2826), "supported
    in 1.0.44". Reports disagree on how well it works: in
    [#6099](https://github.com/anthropics/claude-code/issues/6099) (1.0.84) the model read a linked
    resource that filled its context, and
    [#53453](https://github.com/anthropics/claude-code/issues/53453) (2.1.117) says a link is dropped.
  - Live check on 2026-12-08: the Old server called from a claude.ai project thread through the
    Claude Desktop connection showed each link to the model only as text,
    `[Resource link: <title>] calibre://book/Programming_Books/406 (<authors>)`, and that thread had
    no tool to read it.
  - Claude Desktop was not checked, and no source was found.

What a human gets from a Book resource, picking one Book to attach as context, is covered by
`calibre_get_book` and its Book card Widget (ADR-0012).

## Reopen if

- A target client (Claude Desktop, Claude Code, Cowork) reads a `resource_link` into the model's
  context at a lower cost than a tool call, for example by fetching it without a model turn.
- Agents in the find_books eval (#452) miss Books, or make extra calls, that a link in the result
  would have saved.
- A Book resource is wanted for a human to attach in the client's UI. That is a resource template
  only, with no links in tool results, and needs its own issue.

## Prior requests

- #448: "Idea: Books as MCP resources with resource_link in results, as the Old server had"
