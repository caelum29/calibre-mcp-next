// Tool seam: calibre_search_in_book through the in-memory MCP client (#23): Passages inside the
// Untrusted fence with their offsets in the text, and a Passage's offset read on with the real
// calibre_read_book tool.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createVmRegexScanner } from "../../src/adapters/matching/vm-regex-scanner.js";
import { BOOK_TEXT_SOURCE } from "../../src/app/ports/book-text.js";
import { REGEX_SCANNER } from "../../src/app/ports/matching.js";
import { NONCE_SOURCE } from "../../src/app/ports/runtime.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeNonceSource, fakeNonce } from "../fakes/fake-nonce-source.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const TEXT = "…the event store keeps every event. Event sourcing is a way to persist state as events.";
const AT = TEXT.indexOf("Event sourcing");

async function connect(more: { token: symbol; value: object }[] = []): Promise<Connected["client"]> {
  const server = new FakeContentServer({ info: { libraries: [myBooks], defaultLibraryId: myBooks.id } });
  const texts = new FakeBookTextSource({ "My_Books/1": { epub: TEXT }, "My_Books/2": { txt: ".".repeat(20_000) } });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    providerOverrides: [
      { token: NONCE_SOURCE, value: new FakeNonceSource() },
      { token: BOOK_TEXT_SOURCE, value: texts },
      ...more,
    ],
  });
  open.push(connected);
  return connected.client;
}

function textOf(result: { content: unknown }): string {
  const content = z.array(z.object({ type: z.string(), text: z.string().optional() })).parse(result.content);
  return content.map((c) => c.text ?? "").join("\n");
}

describe("calibre_search_in_book", () => {
  it("lists each Passage with its offset and its excerpt inside the Untrusted fence, in both channels", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "calibre_search_in_book",
      arguments: { id: 1, query: "event sourcing" },
    });
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text.split("\n")[0]).toBe(
      '1 Passage matching "event sourcing" in Book 1 (epub), Library My_Books (literal match).',
    );
    expect(text).toContain(
      `- Passage at offset ${AT}:\n[untrusted ${fakeNonce(1)}]\n${TEXT}\n[/untrusted ${fakeNonce(1)}]`,
    );
    expect(
      z
        .object({ passages: z.array(z.object({ offset: z.number(), excerpt: z.string() })) })
        .parse(result.structuredContent),
    ).toEqual({
      passages: [{ offset: AT, excerpt: `[untrusted ${fakeNonce(1)}]\n${TEXT}\n[/untrusted ${fakeNonce(1)}]` }],
    });
    expect(parityGaps(result.structuredContent, text)).toEqual([]);
  });

  it("gives an offset that calibre_read_book reads on from, starting at the Passage", async () => {
    const client = await connect();
    const found = textOf(
      await client.callTool({ name: "calibre_search_in_book", arguments: { id: 1, query: "event sourcing" } }),
    );
    const offset = Number(/Passage at offset (\d+):/.exec(found)?.[1]);
    const read = textOf(await client.callTool({ name: "calibre_read_book", arguments: { id: 1, offset } }));
    expect(read).toContain(`[untrusted ${fakeNonce(2)}]\nEvent sourcing is a way`);
  });

  it("answers no match with 0 Passages and a hint, not an error", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "calibre_search_in_book", arguments: { id: 1, query: "kafka" } });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toMatch(
      /^0 Passages matching "kafka" in Book 1 \(epub\), Library My_Books \(literal match\)\.\n.*fewer words/,
    );
  });

  it("says what to try when a regex runs past the time limit", async () => {
    const client = await connect([{ token: REGEX_SCANNER, value: createVmRegexScanner(50) }]);
    const result = await client.callTool({
      name: "calibre_search_in_book",
      arguments: { id: 2, query: ".*.*.*x", mode: "regex" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^\[pattern_timeout\] .*0\.05 s.*literal or keyword/);
  });

  it("refuses a catastrophic regex with what to do instead", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "calibre_search_in_book",
      arguments: { id: 1, query: "(a+)+$", mode: "regex" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^\[invalid_pattern\] .*nested.*literal/);
  });
});
