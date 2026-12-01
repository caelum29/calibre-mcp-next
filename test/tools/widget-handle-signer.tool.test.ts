// Tool seam (#24, triage note on the Signer key): when the Signer cannot sign (no key can be stored
// in the Data directory), calibre_find_books and calibre_get_book still answer in full, with no
// Widget handle: the Widgets are lost, the text never is (ADR-0010, ADR-0012).
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Signer } from "../../src/app/ports/runtime.js";
import { SIGNER } from "../../src/app/ports/runtime.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

/** The HMAC adapter on a Data directory it cannot write: every sign throws, as `storedKey` does. */
const broken: Signer = {
  sign: () => {
    throw new Error("EACCES: permission denied, open '/data/signer.key.4242.ab12cd34'");
  },
  verify: () => {
    throw new Error("EACCES: permission denied, open '/data/signer.key.4242.ab12cd34'");
  },
};

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

const logged: string[] = [];

async function connect(): Promise<Connected["client"]> {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 42, title: "Fluent Python" })] },
    matches: { [myBooks.id]: { "tags:python": [42] } },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    providerOverrides: [{ token: SIGNER, value: broken }],
    logWriter: (line) => void logged.push(line),
  });
  open.push(connected);
  return connected.client;
}

const textOf = (result: { content: unknown }): string =>
  z
    .array(z.object({ type: z.string(), text: z.string().optional() }))
    .parse(result.content)
    .map((c) => c.text ?? "")
    .join("\n");

describe("Widget handles without a working Signer", () => {
  it.each([
    ["calibre_find_books", { query: "tags:python" }, "- Book 42: Fluent Python"],
    ["calibre_get_book", { book_id: 42 }, "Book 42 in Library My_Books: Fluent Python"],
  ])("%s still answers in full, with no handle", async (name, args, line) => {
    const client = await connect();
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain(line);
    expect(textOf(result)).not.toContain("Widget handle");
    expect(z.object({ widget_handle: z.null() }).safeParse(result.structuredContent).success).toBe(true);
  });
});

describe("the Server log without a working Signer", () => {
  it("says why the Widgets stay empty and how to bring them back", async () => {
    const client = await connect();
    await client.callTool({ name: "calibre_get_book", arguments: { book_id: 42 } });
    expect(logged.join("\n")).toContain(
      "no Widget handle, the Widgets stay empty: EACCES: permission denied, open '/data/signer.key.4242.ab12cd34'. " +
        "Set CALIBRE_MCP_SECRET, or make the Data directory writable.",
    );
  });
});
