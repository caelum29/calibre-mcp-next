// The command line of `pnpm reader:draw` (#761): the calibre_show_book arguments, as test-library:call
// takes them, and the options of the drawing. The browser run itself is not tested here.
import { describe, expect, it } from "vitest";
import { parseDrawArgs } from "../../scripts/lib/reader-draw.mjs";

describe("parseDrawArgs", () => {
  it("reads the calibre_show_book arguments, inline and light by default", () => {
    expect(parseDrawArgs(["book_id=12", "page:=40", "highlight=a tree is"])).toEqual({
      args: { book_id: "12", page: 40, highlight: "a tree is" },
      search: undefined,
      outline: false,
      fullscreen: false,
      width: undefined,
      theme: "light",
    });
  });

  it("takes the options from anywhere in the line", () => {
    const argv = ["--outline", "--search", "graph", "book_id=12", "--fullscreen", "--width", "480", "--theme", "dark"];

    expect(parseDrawArgs(argv)).toEqual({
      args: { book_id: "12" },
      search: "graph",
      outline: true,
      fullscreen: true,
      width: 480,
      theme: "dark",
    });
  });

  it("takes --more, which presses Show more", () => {
    expect(parseDrawArgs(["--more", "book_id=12"])).toMatchObject({ args: { book_id: "12" }, more: true });
  });

  it("takes a light theme and a width of one pixel", () => {
    expect(parseDrawArgs(["--theme", "light", "--width", "1"])).toMatchObject({ theme: "light", width: 1 });
  });

  it.each([
    [["book_id=12", "novalue"], "novalue"],
    [["page:=not json"], "page"],
    [["--search"], "--search needs a value"],
    [["--search", "--outline"], "--search needs a value"],
    [["--search", "  "], "--search needs a value"],
    [["--width"], "--width needs a value"],
    [["--width", "wide"], "--width takes a number of pixels"],
    [["--width", "0"], "--width takes a number of pixels"],
    [["--theme", "sepia"], "--theme takes light or dark"],
    [["--url", "http://127.0.0.1:9"], "unknown option --url"],
  ])("is an error for %j: %s", (argv, mentions) => {
    const parsed = parseDrawArgs(argv);

    expect("error" in parsed && parsed.error).toContain(mentions);
  });
});
