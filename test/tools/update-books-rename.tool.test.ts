// Tool seam (#245): calibre_update_books takes rename_tags, a list of {from, to}, through the in-memory
// MCP client over a FakeContentServer. A change of case reaches every Book that carries the tag, so
// the Preview says so in its text, in the form the human answers and in structuredContent
// (case_renames), and the writes rename the tag only on the confirmed Books.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const LIB = "test-library";

/** Books 1 to 5 tagged python and Book 6 tagged js; the exact tag search finds the python ones. */
function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: {
      [LIB]: [
        ...[1, 2, 3, 4, 5].map((id) => aBook({ id, title: `Python ${id}`, tags: ["python"] })),
        aBook({ id: 6, title: "JS", tags: ["js", "web"] }),
      ],
    },
    matches: { [LIB]: { 'tags:"=python"': [1, 2, 3, 4, 5] } },
  });
}

async function connect(server: FakeContentServer, answer?: { action: "accept"; content: { confirm: boolean } }) {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
    ...(answer && { clientCapabilities: { elicitation: { form: {} } } }),
  });
  open.push(connected);
  const asked: string[] = [];
  if (answer) {
    connected.client.setRequestHandler("elicitation/create", (request) => {
      asked.push(request.params.message);
      return answer;
    });
  }
  return { client: connected.client, asked };
}

const textOf = (result: { content: { type: string; text?: string }[] }): string =>
  result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");

const update = (client: Connected["client"], args: JsonObject) =>
  client.callTool({ name: "calibre_update_books", arguments: { library_id: LIB, ...args } });

const tagsOf = async (server: FakeContentServer, id: number) => {
  const found = await server.book(LIB, id);
  return found.ok ? found.value?.tags : found;
};

const caseOnly = { book_ids: [1, 2], rename_tags: [{ from: "python", to: "Python" }] };

describe("calibre_update_books with rename_tags", () => {
  it("renames js to JavaScript on the confirmed Book, in-band", async () => {
    const server = shelf();
    const { client } = await connect(server);
    const args = { book_ids: [6], rename_tags: [{ from: "js", to: "JavaScript" }] };
    const preview = await update(client, args);
    const { confirmation } = z.object({ confirmation: z.string() }).parse(preview.structuredContent);
    await update(client, { ...args, confirmation });
    expect(await tagsOf(server, 6)).toEqual(["JavaScript", "web"]);
  });

  it("takes rename_tags as a JSON string too", async () => {
    const { client } = await connect(shelf());
    const result = await update(client, { book_ids: [6], rename_tags: '[{"from":"js","to":"JavaScript"}]' });
    expect(result.structuredContent).toMatchObject({ outcome: "preview", books: [{ book_id: 6 }] });
  });

  it("gives a change of case's reach in structuredContent as case_renames (example 2)", async () => {
    const { client } = await connect(shelf());
    const result = await update(client, caseOnly);
    expect(result.structuredContent).toMatchObject({
      outcome: "preview",
      case_renames: [{ from: "python", to: "Python", book_count: 5, outside_count: 3 }],
    });
  });

  it("says the reach in the in-band text", async () => {
    const { client } = await connect(shelf());
    expect(textOf(await update(client, caseOnly))).toContain(
      "the tag changes on every Book that carries it, 5 Books of Library test-library, 3 of them outside the Selection.",
    );
  });

  it("says the reach in the form the human answers", async () => {
    const { client, asked } = await connect(shelf(), { action: "accept", content: { confirm: true } });
    await update(client, caseOnly);
    expect(asked[0]).toContain("3 of them outside the Selection");
  });

  it("refuses a tag in a rename and in add_tags with invalid_input (example 3)", async () => {
    const server = shelf();
    const { client } = await connect(server);
    const result = await update(client, { book_ids: [6], rename_tags: [{ from: "a", to: "b" }], add_tags: ["b"] });
    expect([result.isError, textOf(result).includes("rename_tags"), server.writes]).toEqual([true, true, []]);
  });
});
