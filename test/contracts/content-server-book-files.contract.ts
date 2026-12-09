// What the ContentServer port promises of Book files: the cover thumbnail, a Book's Data files and a Format file
// (ADR-0046). Run by the main ContentServer contract.
import { expect, it } from "vitest";
import type { ContentServer } from "../../src/app/ports/content-server.js";
import type { CalibreWrites } from "./content-server.contract.js";

/** The Book files cases of the ContentServer contract. */
export function describeBookFilesContract(makeServer: (writes?: CalibreWrites) => Promise<ContentServer>): void {
  it("gives a Book's cover thumbnail as a JPEG (#24)", async () => {
    const result = await (await makeServer()).coverThumbnail("test-library", 8);
    expect(result.ok && result.value?.mimeType).toBe("image/jpeg");
    expect(result.ok && [...(result.value?.bytes.subarray(0, 3) ?? [])]).toEqual([0xff, 0xd8, 0xff]);
  });

  // #183: `/interface-data/book-metadata` needs no write access, as #177 recorded on Calibre 9.20
  it("lists a Book's Data files by name and size, where Calibre refuses writes too", async () => {
    const errata = { ok: true, value: [{ name: "errata.txt", size: 111 }] };
    expect(await (await makeServer()).dataFiles("test-library", 12)).toEqual(errata);
    expect(await (await makeServer("refused")).dataFiles("test-library", 12)).toEqual(errata);
  });

  it("lists no Data file for a Book without any", async () => {
    expect(await (await makeServer()).dataFiles("test-library", 8)).toEqual({ ok: true, value: [] });
  });
}
