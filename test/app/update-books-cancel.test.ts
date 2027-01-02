// Use-case seam (#978): a cancelled calibre_update_books writes no further Book. The call's signal
// aborts during the first write; the read that checks it when no answer came still runs, the rest
// are not_attempted, and the same change again writes them.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { updateBooks, type UpdateBooksRequest } from "../../src/app/update-books.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { atFirstSetFields } from "../fakes/first-write.js";

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const url = "http://localhost:8080";
const IDS = [1, 2, 3];

function world() {
  const server = new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: IDS.map((id) => aBook({ id, title: `Title ${id}`, tags: [] })) },
  });
  const ports = {
    server,
    writes: server,
    libraries: createLibraryResolver({ server }),
    items: createCategoryItems({ server }),
    signer: new FakeSigner(),
    clock: { now: () => Date.parse("2026-11-30T12:00:00Z") },
    settings: { serverUrl: url },
  };
  const run = (request: Partial<UpdateBooksRequest>) =>
    updateBooks(ports, { ids: IDS, addTags: ["to-check"], ...request });
  /** Preview the change, then apply it under `signal`. */
  const confirm = async (signal?: AbortSignal) => {
    const preview = await run({});
    if (!preview.ok || preview.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(preview)}`);
    return run({ confirmation: { token: preview.value.confirmation, accepted: true }, signal });
  };
  const written = () => server.writes.flatMap((write) => ("bookId" in write ? [write.bookId] : []));
  return { server, confirm, written };
}

const outcomes = (result: Awaited<ReturnType<typeof updateBooks>>) =>
  result.ok && result.value.outcome === "updated" ? result.value.books.map((book) => book.outcome) : result;

describe("updateBooks cancelled during the first write", () => {
  it("writes no second Book and reports the rest not_attempted", async () => {
    const { server, confirm, written } = world();
    const call = new AbortController();
    atFirstSetFields(server, () => call.abort());

    const result = await confirm(call.signal);

    expect(written()).toEqual([1]);
    expect(outcomes(result)).toEqual(["applied", "not_attempted", "not_attempted"]);
  });

  it("still reads the Book back when that write got no answer", async () => {
    const { server, confirm, written } = world();
    const call = new AbortController();
    server.failNext("setFields", { code: "write_unconfirmed", retryable: false, url }, { afterApplying: true });
    atFirstSetFields(server, () => call.abort());

    const result = await confirm(call.signal);

    expect(written()).toEqual([1]);
    expect(outcomes(result)).toEqual(["applied", "not_attempted", "not_attempted"]);
  });

  it("writes the rest when the same change comes again", async () => {
    const { server, confirm, written } = world();
    const call = new AbortController();
    atFirstSetFields(server, () => call.abort());
    await confirm(call.signal);

    const again = await confirm();

    expect(outcomes(again)).toEqual(["unchanged", "applied", "applied"]);
    expect(written()).toEqual([1, 2, 3]);
  });
});
