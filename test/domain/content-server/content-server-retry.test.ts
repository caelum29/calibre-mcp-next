// What a retry line says about a Content Server request target (#70): the path without its query
// string, and the Library ID wherever the target names it.
import { describe, expect, it } from "vitest";
import { retryTarget } from "../../../src/domain/content-server/content-server-retry.js";

describe("retryTarget", () => {
  it.each([
    ["/ajax/search/My_Books?query=title%3ADune&num=20", { path: "/ajax/search/My_Books", libraryId: "My_Books" }],
    ["/ajax/book/42/My%20Books", { path: "/ajax/book/42/My%20Books", libraryId: "My Books" }],
    ["/ajax/books/L?ids=1,2", { path: "/ajax/books/L", libraryId: "L" }],
    ["/interface-data/init?library_id=My_Books", { path: "/interface-data/init", libraryId: "My_Books" }],
    ["/ajax/library-info", { path: "/ajax/library-info" }],
  ])("%s", (target, expected) => {
    expect(retryTarget(target)).toEqual(expected);
  });
});
