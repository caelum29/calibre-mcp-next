// The in-process zip reader behind the EPUB outline (#22): stored and deflated entries, the size
// cap that stops a zip bomb, and the damaged archives it refuses instead of throwing.
import { describe, expect, it } from "vitest";
import { openZip } from "../../../src/adapters/converters/zip-entries.js";
import { zip } from "../../fixtures/books/zip.js";

const archive = zip([
  { name: "stored.txt", data: "plain bytes" },
  { name: "deflated.txt", data: "squeezed ".repeat(50), deflate: true },
]);

describe("openZip", () => {
  it("reads a stored and a deflated entry", () => {
    const read = openZip(archive, 1024);
    expect([read?.("stored.txt")?.toString(), read?.("deflated.txt")?.toString()]).toEqual([
      "plain bytes",
      "squeezed ".repeat(50),
    ]);
  });

  it("gives nothing for an entry it does not hold", () => {
    expect(openZip(archive, 1024)?.("missing.txt")).toBeUndefined();
  });

  it("refuses an entry bigger than the cap, stored or deflated", () => {
    const read = openZip(archive, 10);
    expect([read?.("stored.txt"), read?.("deflated.txt")]).toEqual([undefined, undefined]);
  });

  it.each([
    ["empty bytes", new Uint8Array(0)],
    ["bytes that are not a zip", new TextEncoder().encode("%PDF-1.7 not a zip at all, just some text")],
  ])("refuses %s", (_label, bytes) => {
    expect(openZip(bytes, 1024)).toBeUndefined();
  });

  it("refuses a central directory that points past the end", () => {
    const cut = new Uint8Array(archive.subarray(archive.length - 22));
    expect(openZip(cut, 1024)).toBeUndefined();
  });

  it("gives nothing for an entry whose local header was overwritten", () => {
    const broken = Buffer.from(archive);
    broken.fill(0, 0, 4); // the first local header's signature
    expect(openZip(broken, 1024)?.("stored.txt")).toBeUndefined();
  });
});
