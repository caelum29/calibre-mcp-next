/* oxlint-disable curly, max-depth, no-console, no-unsafe-optional-chaining, typescript/ban-ts-comment, typescript/no-explicit-any, typescript/no-non-null-assertion, typescript/no-unsafe-argument, typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access, typescript/no-unsafe-return, typescript/no-unsafe-type-assertion, unicorn/prefer-string-raw -- throwaway prototype, never merged (#475) */
// @ts-nocheck
// PROTOTYPE (#475), throwaway: `pnpm exec tsx prototypes/475-book-card/draw.mts` calls this repo's server on
// a copy of the Test library, writes index.html (open it: ?variant=A|B|C, arrow keys) and the PNGs in shots/.
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { withTestLibraryServer } from "../../scripts/lib/test-library/serve.mjs";
import { wrappedCalibreServer } from "../../scripts/lib/test-library/spawner.mjs";
import { connectClient } from "../../scripts/lib/tool-eval/server-tools.mjs";
import { htmlPlainText } from "../../src/domain/book-text/html-markdown.js";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "../..");
const read = (name: string) => readFileSync(join(HERE, name), "utf8");
const inScript = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");

const books: Record<string, { label: string; text: string; card: unknown }> = {};
let view = "";
await withTestLibraryServer(
  { source: join(ROOT, "assets/test-library"), tmpRoot: tmpdir(), spawner: wrappedCalibreServer(process.env) },
  async (base) => {
    const client = await connectClient(ROOT, base, {});
    const { tools } = await client.listTools();
    const uri = (tools.find((t) => t.name === "calibre_get_book")?._meta as any).ui.resourceUri;
    view = ((await client.readResource({ uri })).contents[0] as any).text;
    for (const [key, id, label] of [
      ["short", 8, "Book 8"],
      ["long", 21, "Book 21"],
      ["stress", 3, "Book 3"],
    ] as const) {
      const got = await client.callTool({ name: "calibre_get_book", arguments: { book_id: id } });
      const handle = (got.structuredContent as any).widget_handle;
      const card = await client.callTool({ name: "calibre_book_card", arguments: { handle } });
      const stored: any = await (await fetch(`${base}/ajax/book/${id}`)).json();
      const text = key === "stress" ? read("stress.txt").trim() : htmlPlainText(stored.comments);
      books[key] = {
        label: `${label}, ${text.length} chars${key === "stress" ? " (stress: text from the book, not its Comments)" : ""}`,
        text,
        card,
      };
    }
    await client.close();
  },
);

const injected = view
  .replace("</style>", () => `${read("variants.css")}</style>`)
  .replace("</body>", () => `<script>${read("variants.js")}</script></body>`);
writeFileSync(
  join(HERE, "index.html"),
  read("host.html").replace("/*DATA*/", () => `const VIEW=${inScript(injected)}, BOOKS=${inScript(books)};`),
);

const browser = await chromium.launch({ channel: "chrome" });
const shots: [string, string, boolean, number, string][] = [];
for (const v of ["A", "B", "C"])
  for (const book of ["short", "long", "stress"])
    for (const open of [false, true]) {
      if (book === "stress" && !open) continue;
      if (v === "A" && book === "short" && open) continue; // nothing to unfold
      shots.push([v, book, open, 700, "light"]);
    }
for (const v of ["A", "B", "C"]) shots.push([v, "long", true, 400, "light"], [v, "long", true, 700, "dark"]);
await Promise.all(
  shots.map(async ([variant, book, open, width, theme]) => {
    const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 2 });
    page.on("pageerror", (e) => console.error(variant, book, e.message));
    await page.goto(
      `${pathToFileURL(join(HERE, "index.html"))}?variant=${variant}&book=${book}&theme=${theme}&bar=0${open ? "&open=1" : ""}`,
    );
    await page.frameLocator("iframe").locator("body[data-drawn]").waitFor();
    await page.waitForTimeout(700);
    const name = `${variant}-${book}-${open ? "open" : "closed"}${width === 400 ? "-narrow" : ""}${theme === "dark" ? "-dark" : ""}.png`;
    const frame = page.locator("iframe");
    await frame.screenshot({ path: join(HERE, "shots", name) });
    console.log(name, Math.round((await frame.boundingBox())!.height));
    await page.close();
  }),
);
await browser.close();
