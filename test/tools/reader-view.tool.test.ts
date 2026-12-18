// Tool seam (#714, ADR-0051): calibre_show_book names the Reader's view, the server serves that view as one
// HTML resource with the pinned pdf.js inlined, and both come and go with the reader Toolset.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Settings } from "../../src/app/ports/runtime.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const READER = "ui://calibre/reader.html";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(settings: Settings = fakeSettings): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { settings });
  open.push(connected);
  return connected.client;
}

/** The Widgets' resources the server lists, in order; a resource of another kind (a skill) is not theirs. */
async function widgetUris(client: Connected["client"]): Promise<string[]> {
  const { resources } = await client.listResources();
  return resources.map((r) => r.uri).filter((uri) => uri.startsWith("ui://"));
}

async function readerHtml(client: Connected["client"]): Promise<string> {
  const { contents } = await client.readResource({ uri: READER });
  return z.object({ text: z.string() }).parse(contents[0]).text;
}

describe("the Reader's view", () => {
  it("is what a host draws calibre_show_book with", async () => {
    const { tools } = await (await connect()).listTools();
    expect(tools.find((t) => t.name === "calibre_show_book")?._meta?.["ui"]).toEqual({ resourceUri: READER });
  });

  it("is served as an MCP Apps HTML resource", async () => {
    const { contents } = await (await connect()).readResource({ uri: READER });
    expect(contents).toEqual([
      expect.objectContaining({ uri: READER, mimeType: "text/html;profile=mcp-app", text: expect.any(String) }),
    ]);
  });

  it("is listed beside the Cover board and the Book card", async () => {
    expect(await widgetUris(await connect())).toEqual([
      "ui://calibre/cover-board.html",
      "ui://calibre/book-card.html",
      READER,
    ]);
  });

  it("is not listed when CALIBRE_MCP_TOOLSETS leaves the reader Toolset out", async () => {
    const client = await connect({ ...fakeSettings, toolsets: ["core", "reading"] });
    expect(await widgetUris(client)).toEqual(["ui://calibre/cover-board.html", "ui://calibre/book-card.html"]);
  });

  it("inlines the pdf.js version package.json pins, with its worker and its license notice", async () => {
    const html = await readerHtml(await connect());
    const manifest = z
      .object({ devDependencies: z.object({ "pdfjs-dist": z.string() }) })
      .parse(JSON.parse(readFileSync("package.json", "utf8")));
    const inlined = [...html.matchAll(/pdfjsVersion = (\S+)/g)].map((m) => m[1]);
    expect(inlined).toEqual([manifest.devDependencies["pdfjs-dist"], manifest.devDependencies["pdfjs-dist"]]);
    expect(html).toContain("Licensed under the Apache License, Version 2.0");
  });

  it("loads no script, style, font or image from anywhere", async () => {
    const html = await readerHtml(await connect());
    const markup = html.replaceAll(/<script[^>]*>[\s\S]*?<\/script>/g, "<script>");
    expect(markup).toContain("<script>");
    expect(html).not.toMatch(/<script[^>]*\ssrc=/);
    expect(markup).not.toMatch(/<link|@import|url\(|\ssrc=/);
  });

  it("keeps the room of a scrollbar whether or not the page needs one, so the page's width never depends on it", async () => {
    // else a page about as tall as the view loops: scrollbar, narrower page, shorter page, no scrollbar
    const style = /<style>([\s\S]*?)<\/style>/.exec(await readerHtml(await connect()))?.[1] ?? "";
    expect(style).toMatch(/^html\{[^}]*scrollbar-gutter:stable/m);
  });
});
