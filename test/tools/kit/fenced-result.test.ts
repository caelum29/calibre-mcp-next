// The fenced tool result (#117): one nonce per result, one Untrusted fence in the text and in
// every Book-text field of structuredContent; the tool names those fields with a mapper.
import { describe, expect, it } from "vitest";
import { fencedToolOk } from "../../../src/tools/kit/fenced-result.js";
import { outcomeOf } from "../../../src/tools/kit/result.js";
import { FakeNonceSource, fakeNonce } from "../../fakes/fake-nonce-source.js";

const fenced = (nonce: string, text: string): string => `[untrusted ${nonce}]\n${text}\n[/untrusted ${nonce}]`;

const passage = (nonces: FakeNonceSource) =>
  fencedToolOk(nonces, {
    text: (fence) => `Passage:\n${fence.wrap("Call me Ishmael.")}`,
    data: { title: "Moby-Dick", excerpt: "Call me Ishmael." },
    fenceData: (data, wrap) => ({ ...data, excerpt: wrap(data.excerpt) }),
  });

describe("fencedToolOk", () => {
  it("fences the text with the result's nonce", () => {
    const result = passage(new FakeNonceSource());
    expect(result.content).toStrictEqual([
      { type: "text", text: `Passage:\n${fenced(fakeNonce(1), "Call me Ishmael.")}` },
    ]);
  });

  it("fences structuredContent with the same nonce as the text", () => {
    const result = passage(new FakeNonceSource());
    expect(result.structuredContent?.["excerpt"]).toBe(fenced(fakeNonce(1), "Call me Ishmael."));
  });

  it("takes a fresh nonce for each result", () => {
    const nonces = new FakeNonceSource();
    passage(nonces);
    expect(passage(nonces).structuredContent?.["excerpt"]).toBe(fenced(fakeNonce(2), "Call me Ishmael."));
  });

  it("leaves a field the mapper does not wrap bare", () => {
    const result = passage(new FakeNonceSource());
    expect(result.structuredContent?.["title"]).toBe("Moby-Dick");
  });

  it("wraps every snippet of every Book and keeps a null snippets list null", () => {
    const result = fencedToolOk(new FakeNonceSource(), {
      text: (fence) => fence.wrap("two snippets"),
      data: {
        books: [
          { id: 1, snippets: ["whale", "sea"] },
          { id: 2, snippets: null },
        ],
      },
      fenceData: (data, wrap) => ({
        books: data.books.map((b) => ({ ...b, snippets: b.snippets?.map((s) => wrap(s)) ?? null })),
      }),
    });
    expect(result.structuredContent).toStrictEqual({
      books: [
        { id: 1, snippets: [fenced(fakeNonce(1), "whale"), fenced(fakeNonce(1), "sea")] },
        { id: 2, snippets: null },
      ],
    });
  });

  it("hands the Server log the facts it is given", () => {
    const result = fencedToolOk(new FakeNonceSource(), {
      text: (fence) => fence.wrap("x"),
      data: {},
      fenceData: (data) => data,
      facts: { libraryId: "My_Books", bookIds: [7] },
    });
    expect(outcomeOf(result)).toStrictEqual({ libraryId: "My_Books", bookIds: [7] });
  });
});
