// Small invented Books that the Outline rules version is pinned on: each family of them runs through the
// rules of one part of the Outline group, at and around their limits. A rule that gets a new word or shape
// needs a Book here that has it, or the pin cannot see the change.
import { parseContainerRootfile, parseOpfSpine } from "../../../src/domain/outline/epub-package.js";
import {
  anchorSpineDocs,
  parseNavToc,
  parseNcxToc,
  parseOpfTocRefs,
  pickToc,
} from "../../../src/domain/outline/epub-toc.js";
import type { ConverterLabel } from "../../../src/domain/book-text/converter-label.js";
import type { PlacedChunk } from "../../../src/domain/outline/matter-kind.js";
import type { OutlineSources } from "../../../src/domain/outline/outline-sources.js";
import { parsePdfOutlineXml } from "../../../src/domain/outline/pdf-outline.js";

/** One Book text with its Outline sources; `chunks` when they are not simply cut every 400 characters. */
export interface SampleBook {
  format: string;
  text: string;
  outlineSources: OutlineSources;
  converter?: ConverterLabel;
  chunks?: PlacedChunk[];
}

/** `n` characters of prose without a heading, a number or a name the rules know. */
const prose = (n: number): string =>
  "The keeper counted the ships that passed.\n".repeat(Math.ceil(n / 42)).slice(0, n);
const plain = (text: string): SampleBook => ({ format: "txt", text, outlineSources: {} });
const MAKERS = ["ebook-convert", "ebook-convert:plain", "pdftotext", "raw"] as const;
/** The text as if each converter had made it. */
const byEach = (text: string): SampleBook[] => MAKERS.map((converter) => ({ ...plain(text), converter }));

// ---- titles

const list = (titles: string): string[] => titles.trim().split(/\s*\|\s*/);
const FRONT_TITLES = list(`
  Cover | TITLE PAGE | Copyright © 2024 | Praise for the Lamp | Also by Iris Moor | Contents. | Foreword |
  Preface to the Second Edition | Author’s Note | About the Author | Who This Book Is For | Packt Page | Ｃｏｖｅｒ |
  Предисловие | Оглавление | Об авторе | Зміст | Передмова | Про автора | Подяки | О научном редакторе`);
const NEAR_FRONT_TITLES = list("Prefaces in Kotlin | Contents of a Box | Coverage | Glossary | Передмовник");
const CHAPTER_TITLES = list(`
  Chapter 1 | CHAPTER 1: Lamps | Chapter 1. Lamps | Chapter 12 Lamps | Chapter 6 explores lamps | ch. 3 Oil |
  Chapter 2025 | Chapitre 2 — Huile | Kapitel 3 Öl | Capítulo 4: Luz | Capitolo 5 | Hoofdstuk 6 | Kapitola 7 |
  Глава 1. Лампа | Глава 5 рассматривает лампы | Розділ 3 | Розділ 4 Єдність | Раздел 2: Масло | Часть 2 |
  Частина 1 | Chapter5 Lamps | Chapter 5  Lamps | Chapter 5Lamps | Chapter 5 says: Lamps | Ch 5 | I: Loomings | I :  Loomings | II. The Carpet-Bag | IV | XIV. Nantucket | IIII. Wrong | III. lower case |
  第一章 灯 | 第１２章 | 第二十三回 | 第〇章 | ## 一 · 灯 | ## 第三讲 | # 百 · 灯 | 第x章 | 第一百二十节 | 第千章 | 第0章 | 第1章 | 第９９９章 | 第1000章 | 第十x章 |
  ##  一  · 灯 | 10. Lamps | 12 Lamps | 1  Lamps | 1: Lamps | 1.Lamps | 12.1 Lamps | A 1 Lamps | 1) | Part 12: Oil | Part  I | A Part 1 |
  Part I | Part II: Oil | Part 3 | Part X | Part Of It | PART IV | Book One | Lamps | 1 | 1 Lamps | 1. Lamps |
  1.1 Lamps | 12: Lamps | Часть I | Глава I | Розділ II. Олія | Глави 2 | Lamps, Part 1 | iv. Lamps | iv Lamps | 2) Lamps | Introduction | Introduction to Oil | Intro | Introductory |
  Overview of Oil | Prologue | Getting Started | Вступ | Введение | Пролог | Appendix A | [ 1 ] | 2001`);

/** Headings as long as a heading may be, and one longer. */
const LONG_TITLES = [80, 81].flatMap((n) => [
  `1 ${"lamp".repeat(20)}`.slice(0, n),
  `Chapter 1: ${"Lamp".repeat(20)}`.slice(0, n),
]);

/** The title first, then front matter, then four chapters: does the title join the front matter? */
const ledBy = (title: string): string[] => [title, "Contents", "Alpha", "Beta", "Gamma", "Delta"];
/** The title between the front matter and the chapters: does it end the front matter? */
const followedBy = (title: string): string[] => ["Cover", title, "Alpha", "Beta", "Gamma", "Delta"];

// ---- PDF

const item = (title: string, page: number | string): string => `<item page="${page}">${title}</item>`;
const outline = (...items: string[]): string => `<outline>${items.join("")}</outline>`;
const pdf = (pages: readonly string[], xml: string): SampleBook => ({
  format: "pdf",
  text: pages.join("\f"),
  outlineSources: { pdfOutline: parsePdfOutlineXml(xml) },
});
/** Each part twice as long as the one before, so that the leading ones can be Front matter. */
const growing = (i: number): number => 60 * 2 ** i;
/** One page per title, with one bookmark each, nested by `levels`. */
function pdfOf(titles: readonly string[], levels: readonly number[] = []): SampleBook {
  let depth = 0;
  const xml = titles.map((title, i) => {
    const level = levels[i] ?? 1;
    const tags = level > depth ? "<outline>".repeat(level - depth) : "</outline>".repeat(depth - level);
    depth = level;
    return tags + item(title, i + 1);
  });
  return pdf(
    titles.map((t, i) => `${t}\n${prose(growing(i))}`),
    xml.join("") + "</outline>".repeat(depth),
  );
}

const PAGES = [
  `The Lamp Room\n${prose(300)}`,
  `12\n\nRunning header\n${prose(100)}\n1.2\n\nAnchor drills\n${prose(200)}\n1.2.1\n\nSpare bulbs\non the stairs\n${prose(100)}`,
  `2\n\nMoorings\n${prose(90)}\n\nMoorings in detail\n${prose(200)}\nA.1\nTables of light\n${prose(50)}`,
  `Chapter 3\nThe wrapped\ntitle of a chapter\n${prose(300)}\n3. Storm\n${prose(50)}`,
  prose(900),
  `${prose(200)}\nOil &amp; wicks\nOil & wicks\n${prose(300)}`,
  `12\n\nWick trimming\n${prose(90)}\n1.3 Wick trimming\n${prose(90)}\n4\nStorm at sea went on\n${prose(90)}\n4 Storm at sea\nLast words`,
  `of the keeper\nFog\n${prose(90)}\nFoghorns and bells\n${prose(90)}\nSignal\n${prose(90)}\n"<Lamps>" & 'oil'\n${prose(90)}`,
];
const PDF_XML = [
  outline(item("The Lamp Room", 1), item("1.2 Anchor drills", 2), item("1.2.1 Spare bulbs on the stairs", 2)),
  outline(item("2 Moorings", 3), item("Moorings in detail", 3), item("A.1 Tables of light", 3), item("Oil", 6)),
  outline(item("2. Moorings", 3), item("Chapter 3 The wrapped title of a chapter", 4), item("3. Storm", 4)),
  outline(item("Lamp", 1), item("Lamp", 1), item("Moor", 3), item("Oil &amp; wicks &#33;&#x41;&nbsp;&unknown;&#0;", 6)),
  outline(item("Oil &amp; wicks", 6), item("Oil &amp;amp; wicks", 6), item("The Lamp Room", 1), item("Moorings", 5)),
  outline(
    item("## Lamp  \n room #", 1),
    item("L".repeat(250), 2),
    item("", 3),
    item("  ", 4),
    item("<b>Bold</b> one", 5),
  ),
  outline(item("Zero", 0), item("Far", 99), item("None", "x"), "<item>No page</item>", item("One", 1)),
  outline(item("Two", 2), item("Six", 6), item("Seven", 7)),
  outline(item("Lamp", 1), "<outline/>", outline(item("Two", 2), outline(item("Three", 3), outline(item("Four", 4))))),
  outline(outline(outline(outline(item("Four deep", 2), outline(item("Five deep", 3))), item("Three deep", 4)))),
  `${item("Outside", 1)}${outline(item("One", 1), "<item page='2'>Quote</item>", '<item page="3">Open', item("Two", 4))}`,
  outline(item("Same page", 3), outline(item("Deeper, same place", 3)), item("Shallower, same place", 3)),
  outline(item("Only one", 2)),
  outline(item("2 Moorings", 3), outline(item("Not on the page", 3)), item("Storm", 4)),
  outline(
    item("Running header", 2),
    item("The Lamp Room", 2),
    item("12 Running header", 2),
    item(`${"L".repeat(199)} M`, 3),
  ),
  outline(
    item("1.3 Wick trimming", 7),
    item("4 Storm at sea", 7),
    item("Last words of the keeper", 7),
    item("Foghorns and bells", 8),
  ),
  outline(item("Signals at sea", 8), item("&quot;&lt;Lamps&gt;&quot; &amp; &apos;oil&apos;", 8)),
  `<outline ><item page = "1" >  Lamp </item><item  page="3">Moor\n ings</item></outline ><outline / ><item page="4">Out</item>`,
  "not xml <outline",
];

/** Four Books with two parts each, so that they stay the chapter level unless they are parts. */
const wrappers = (title: (n: number) => string, child: (n: number) => string): [string, number][] => [
  ["Preface", 1],
  ...[1, 2, 3, 4].flatMap((n): [string, number][] => [
    [title(n), 1],
    [child(2 * n - 1), 2],
    [child(2 * n), 2],
  ]),
];
const WRAPPED: [string, number][][] = [
  wrappers(
    (n) => `Book ${n}`,
    (n) => `Chapter ${n}`,
  ),
  wrappers(
    (n) => `Part ${n}`,
    (n) => `Lamp ${n}`,
  ),
  wrappers(
    (n) => `Book ${n}`,
    (n) => `Lamp ${n}`,
  ),
  wrappers(
    (n) => `Book ${n}`,
    (n) => (n % 2 ? `Chapter ${n}` : `Lamp ${n}`),
  ),
  [
    ["Preface", 1],
    ["Part I", 1],
    ["Chapter 1", 2],
    ["Chapter 2", 2],
    ["Part II", 1],
    ["Chapter 3", 2],
    ["Chapter 4", 2],
  ],
  [
    ["Book", 1],
    ["Copyright", 2],
    ["Contents", 2],
    ["One", 2],
    ["Two", 2],
    ["Three", 2],
    ["Four", 2],
  ],
  [
    ["Setup", 1],
    ["Preface", 2],
    ["Lamps", 2],
    ["Work", 1],
    ["Oil", 2],
    ["Fog", 3],
    ["Storm", 3],
  ],
  [
    ["Root", 1],
    ["Cover", 2],
    ["Inner", 2],
    ["Cover", 3],
    ["Deep one", 3],
    ["Cover", 4],
    ["Deeper", 4],
    ["Deep two", 3],
  ],
  [
    ["Preface", 1],
    ["Book 1", 1],
    ["Chapter 1", 2],
    ["Chapter 2", 2],
    ["Book 2", 1],
    ["Chapter 3", 2],
    ["Chapter 4", 2],
  ],
  [
    ["Preface", 1],
    ["Book 1", 1],
    ["Chapter 1", 2],
    ["Topic", 2],
    ["Book 2", 1],
    ["Fog", 2],
    ["Book 3", 1],
    ["Book 4", 1],
  ],
  [
    ["Cover", 1],
    ["One", 1],
    ["Two", 1],
    ["Three", 1],
  ],
  [
    ["Cover", 1],
    ["Contents", 1],
  ],
  [
    ["Title", 1],
    ["Subtitle", 1],
    ["Contents", 1],
    ["One", 1],
    ["Two", 1],
    ["Three", 1],
  ],
  [
    ["One", 1],
    ["Preface to Part II", 1],
    ["Two", 1],
    ["Three", 1],
    ["Four", 1],
  ],
  [
    ["Jump", 1],
    ["Three", 3],
    ["Two", 2],
    ["One", 1],
  ],
  [
    ["Cover", 1],
    ["Lamps", 1],
    ["Preface", 2],
    ["Oil", 2],
    ["Fog", 1],
    ["Storm", 1],
  ],
];

// ---- EPUB

const NAV = `<html><body><nav epub:type="landmarks"><ol><li><a href="cover.xhtml">Cover</a></li></ol></nav>
<nav epub:type="toc"><h1>Contents</h1><ol><li><a href="Text/pre.xhtml">Preface</a></li>
<li><a href="Text/one.xhtml">Chapter 1. <em>Lamps</em></a><ol><li><a href='Text/one.xhtml#oil'>Oil &amp; wicks</a></li>
<li><a href="Text/one.xhtml#fog">Fog</a><ol><li><a href="Text/one.xhtml#deep">Deep</a><ol><li><a href="Text/one.xhtml#five">Four</a><ol><li><a href="Text/one.xhtml#five">Five</a></li></ol>
</li></ol></li></ol></li></ol></li><li><a href="../OEBPS/./Text/tw%20o.xhtml">Chapter 2</a></li>
<li><a href="https://example.com">External</a></li><li><a href="#here">Here</a></li><li><a>None</a></li>
<li><a href="Text/gone.xhtml">Gone</a></li><li><a href="Text/end%zz.xhtml">  Index </a></li></ol></nav></body></html>`;
const PLAIN_NAV = NAV.replace(/^.*\n/, "<html><body>").replace(' epub:type="toc"', "");
const point = (label: string, src: string, kids = ""): string =>
  `<navPoint><navLabel><text>${label}</text></navLabel><content src="${src}"/>${kids}</navPoint>`;
const NCX_BODY = [
  point("Обложка", "Text/pre.xhtml"),
  point("Раздел I", "Text/one.xhtml", point("Глава 1", "Text/one.xhtml#oil") + point("Глава 2", "Text/one.xhtml#fog")),
  "<navPoint><navLabel><text>First</text></navLabel><navLabel><text>Second</text></navLabel></navPoint>",
  '<navPoint><navLabel>No text</navLabel><content src="Text/tw%20o.xhtml"/></navPoint>',
  point("Глава 3", "Text/tw%20o.xhtml"),
  point("External", "mailto:a@b.c"),
  point("Указатель", "Text/end%zz.xhtml"),
].join("");
const NCX = `<ncx><docTitle><text>Lamps</text></docTitle><navMap>${NCX_BODY}</navMap><pageList>${point("9", "Text/one.xhtml")}</pageList></ncx>`;
const BARE_NCX = `<ncx><navMap>${NCX_BODY}`;

const OIL = `Oil & wicks\n${prose(300)}\nFog\n${prose(200)}\nDeep\n${prose(50)}`;
/** What a spine document holds, and how the converter wrote it. */
const SPINE: { href: string; html: string; text: string }[] = [
  { href: "OEBPS/Text/cover.xhtml", html: "<body><img/>Lamps</body>", text: "Lamps\n" },
  {
    href: "OEBPS/Text/pre.xhtml",
    html: `<head><title>Head</title></head><body><script>hidden()</script><h1>Preface</h1><!-- c --><p>${prose(400)}</p></body>`,
    text: `# Preface\n\n${prose(400)}\n`,
  },
  {
    href: "OEBPS/Text/one.xhtml",
    html: `<body><p>The converter wrote a figure here, and not these words.</p><p>ＬＡＭＰＳ and «öl», burning 24 hours a day in the tower.</p>${OIL.replace("&", "&amp;")}</body>`,
    text: `[image]\n**Lamps** and \\«Öl\\», burning 24 hours a day in the tower.\n\n${OIL}\n`,
  },
  {
    href: "OEBPS/Text/tw o.xhtml",
    html: `<h1>Chapter 2</h1>${"lost words ".repeat(13)}Глава о тумане и о том, как звонит колокол над самой водой.${prose(4000)}`,
    text: `Глава о тумане и о том, как звонит колокол над самой водой.\n${prose(4000)}\n`,
  },
  { href: "OEBPS/Text/end%zz.xhtml", html: "<body>Index lamp, 12 oil, 14</body>", text: "Index\nlamp, 12\noil, 14\n" },
];
const MANIFEST = SPINE.map((d, i) => `<item id="d${i}" href="${encodeURI(d.href.slice("OEBPS/".length))}"/>`).join("");
const OPF = `<package><manifest><item id="a" href="nav.xhtml" properties="scripted nav"/><item id="b" href="toc.ncx"/>${MANIFEST}</manifest>
<spine toc="b">${SPINE.map((_, i) => `<itemref idref="d${i}"/>`).join("")}<itemref idref="gone"/></spine></package>`;
const NO_NAV = OPF.replace(' properties="scripted nav"', "");
const OPFS = [
  OPF,
  OPF.replace("scripted nav", "nav scripted"),
  OPF.replace("scripted nav", "navigation"),
  NO_NAV,
  OPF.replace(' toc="b"', ""),
  NO_NAV.replace(' toc="b"', ""),
  NO_NAV.replace(' toc="b"', "").replace('"toc.ncx"', '"toc.ncx" media-type="application/x-dtbncx+xml"'),
];
const CONTAINER = '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>';

/** An EPUB read as the Outline source reader does, from its container down to the spine documents. */
function epub(opf: string, files: { nav: string; ncx: string }, container = CONTAINER): SampleBook {
  const text = SPINE.map((d) => d.text).join("\n");
  const opfPath = parseContainerRootfile(container) ?? "";
  const refs = parseOpfTocRefs(opf, opfPath);
  const entries = pickToc(
    refs.nav ? parseNavToc(files.nav, refs.nav) : [],
    refs.ncx ? parseNcxToc(files.ncx, refs.ncx) : [],
  );
  const docs = parseOpfSpine(opf, opfPath).flatMap((href) => SPINE.filter((d) => d.href === href));
  return { format: "epub", text, outlineSources: { epubToc: { entries, anchors: anchorSpineDocs(text, docs) } } };
}
/** One spine document per title, nested by `levels`. */
function epubOf(titles: readonly string[], levels: readonly number[] = []): SampleBook {
  const parts = titles.map((t, i) => `${t}\n${prose(growing(i))}\n`);
  const starts = parts.map((_, i) => parts.slice(0, i).join("").length);
  return {
    format: "epub",
    text: parts.join(""),
    outlineSources: {
      epubToc: {
        entries: titles.map((title, i) => ({ title, level: levels[i] ?? 1, href: `${i}.xhtml` })),
        anchors: starts.map((start, i) => ({ href: `${i}.xhtml`, start })),
      },
    },
  };
}

/** One spine document per entry, its body as the converter wrote it, with the entry's title and level. */
function epubDocs(...docs: [title: string, level: number, body: string][]): SampleBook {
  const starts = docs.map((_, i) => docs.slice(0, i).reduce((n, [, , body]) => n + body.length, 0));
  return {
    format: "epub",
    text: docs.map(([, , body]) => body).join(""),
    converter: "ebook-convert",
    outlineSources: {
      epubToc: {
        entries: docs.map(([title, level], i) => ({ title, level, href: `${i}.xhtml` })),
        anchors: starts.map((start, i) => ({ href: `${i}.xhtml`, start })),
      },
    },
  };
}
const under = (h: string): string => `${h}\n\n${prose(300)}\n`;
/** Where a section of a table of contents ends among headings the contents leave out. */
const SECTION_ENDS: SampleBook[] = [
  // the same level, a higher one, a lower one
  ["## Fog", "# Fog", "### Fog"].map((h) =>
    epubDocs(["Lamps", 1, under("## Lamps") + under(h)], ["Oil", 1, under("## Oil")]),
  ),
  // its own heading: split in two, below another one, too short to be said in part, none at all
  [`## 1\n\n${under("## Lamps")}`, under("### Lamps at night") + under("## Lamps"), under("### 1") + under("## 1 Fog")]
    .concat(prose(300) + under("## Fog"))
    .map((body) => epubDocs(["Lamps", 1, body], ["Oil", 1, under("## Oil")])),
  // a number word with an apostrophe, in the entry's title and in a heading that only counts (#1078)
  ...["'", "’"].flatMap((mark) => [
    epubDocs(
      [`Розділ п${mark}ятий: Море`, 1, under("### У цьому розділі") + under("# Море")],
      ["Oil", 1, under("## Oil")],
    ),
    epubDocs(
      ["Метод дослідження", 1, under(`## Розділ двадцять дев${mark}ятий`) + under("## Метод")],
      ["Oil", 1, under("## Oil")],
    ),
  ]),
  // under another entry: the entry's heading, a heading before it, a child whose heading is higher than its parent's
  [
    epubDocs(["Lamps", 1, under("# Lamps")], ["Wicks", 2, under("# Wicks")], ["Oil", 1, under("# Oil")]),
    epubDocs(
      ["Lamps", 1, under("# Lamps") + under("# Fog")],
      ["Wicks", 2, under("## Wicks")],
      ["Oil", 1, under("# Oil")],
    ),
    epubDocs(
      ["Lamps", 1, under("## Lamps")],
      ["Wicks", 2, under("# Wicks") + under("## Fog")],
      ["Oil", 1, under("## Oil")],
    ),
  ],
].flat();

// ---- texts alone

/** A line too long to be the title of a bare "Chapter 2" above it. */
const LONG_LINE = "The keeper counted the ships that passed, one by one, until the last light was gone from the sea.";
const heading = (h: string, chars: number): string => `${h}\n\n${prose(chars)}\n`;
const book = (...parts: [string, number][]): SampleBook => plain(parts.map(([h, n]) => heading(h, n)).join("\n"));
/** Code and scene breaks: a comment, rows of tildes, fences that close and that do not. */
const CODE_TEXTS = [
  `# Lamps\n\n    # code\n    lamp()\n    ===\n\t# Oil\n   # Wicks\n\t    # code\n\n# Fog\n${prose(300)}`,
  `# Lamps\n~~~\n# Oil\n${prose(300)}`,
  `# Lamps\n~~~\n# Oil\n~~~\n====\n# Fog\n${prose(300)}`,
  `# Lamps\n~~~~\n# Oil\n~~~\n# Fog\n\`\`\`\`\n# Wicks\n~~~~ x\n# Storm\n~~~~~\n# Sea\n${prose(300)}`,
  `# Lamps\n\n    # 一、灯\n\n# Oil\n${prose(300)}\n    Chapter 5\n${prose(300)}`,
].flatMap(byEach);
const TEXTS: SampleBook[] = [
  prose(3000),
  `Contents\nChapter 1: Lamps ..... 3\nChapter 2: Oil ..... 9\n\n${heading("Chapter 1: Lamps", 2000)}${heading("Chapter 2: Oil", 2000)}`,
  // a titled "Chapter 2" 499, 500 and 557 characters above the running header
  ...[482, 483, 540].map(
    (n) =>
      `${heading("Chapter 1", 300)}${heading("Chapter 2: Oil", n)}Chapter 2\n${LONG_LINE}\n${prose(3000)}\nChapter 2\n${LONG_LINE}\n${prose(900)}\nChapter 2 9\n${prose(200)}`,
  ),
  `Chapter 1\n\nThe Lamp\n${prose(900)}\nChapter 2.\n\n\n\n\nToo far\n${prose(900)}\nChapter 3\nChapter 4\n${prose(300)}`,
  `${heading("Chapter 1", 300)}Chapter 2 ..... 9\n${prose(600)}\nChapter 2\n${LONG_LINE}\n${prose(3000)}`,
  `${heading("Chapter 1", 300)}Chapter 2: Oil 9\n${prose(600)}\nChapter 2\n${LONG_LINE}\n${prose(3000)}`,
  `Chapter 1\n. . . 12\n${prose(600)}\nChapter 2\n${"A long line of words ".repeat(5)}\n${prose(600)}\nChapter 3\n\n\n\nNear\n${prose(200)}`,
  `\f  Chapter 1: Lamps\n${prose(900)}\f\f\tChapter 2: Oil\n${prose(900)}`,
  `Lamps\n=====\n${prose(500)}\nOil and wicks\n-----\n${prose(400)}\nFog\n---\n${prose(400)}\nStorm\n-------\n${prose(300)}`,
  `# The Book\n${prose(300)}\n## Lamps ##\n${prose(900)}\n## Oil\n${prose(900)}\n## Lamps\n${prose(300)}\n### Deep\n${prose(300)}`,
  `## Deep\n${prose(300)}\n## Deeper\n${prose(300)}\n# Lamps   and  oil\n${prose(300)}\n# LAMPS\n${prose(300)}\n# lamps\n${prose(300)}`,
  `\n===\n${prose(300)}\n\n---\nLamps\n=-=-=-=\n${prose(300)}\n\`\`\`js\n# code\n\`\`\`\n# Oil\n${prose(300)}`,
  `# One\n## Two\n### Three\n${prose(900)}`,
  `== Lamps\n${prose(900)}\n== Oil\n${prose(900)}\n=====\n-----\n## 5 Setup\n## ***\n`,
  `\`\`\`\n# code\n\`\`\`\n# Lamps\n${prose(900)}\n~~~\n# code two\n~~~\n# Oil\r\n${prose(900)}`,
  `#No space\n####### Seven\n###### Six\n${prose(900)}\n###### Six more\n${prose(300)}`,
].map(plain);

/** A title page and a section too long to be one. */
const LEAD: [string, number][] = [
  ["# The Lamp", 90],
  ["# Notes on oil", 2600],
];
const FRONT_TEXTS: SampleBook[] = [
  ...["~~~", "    # Lamps", "~~~\n# Lamps\n~~~"].flatMap((inPreface) =>
    byEach(`${heading(`# Preface\n${inPreface}`, 300)}${heading("# Oil", 9000)}`),
  ),
  // the anchor rule: the run rule alone would end at "Notes on oil"
  ...[2400, 2490, 2510, 2600].flatMap((n) => [
    book(...LEAD, ["# **Chapter 1.** Lamps", n], ["# Chapter 2. Oil", 17_000]),
    book(...LEAD, ["# Part I", n], ["## Chapter 1. Lamps", 5000], ["## Chapter 2. Oil", 17_000]),
  ]),
  book(...LEAD, ["## Chapter 1. Lamps", 90], ["## Chapter 2. Oil", 600], ["# 1 Lamps", 5000], ["# 2 Oil", 27_000]),
  book(...LEAD, ["# 2 Oil", 90], ["# 1 Lamps", 5000], ["# 1 Fog", 4000], ["# 2 Fog", 27_000]),
  // the cap, a share of the text and a number of characters
  ...[9900, 10_100].map((n) => book(["# Preface", n], ["# Chapter 1", 30_000], ["# Chapter 2", 50_000 - 30_000 - n])),
  ...[59_800, 60_100].map((n) => book(["# Preface", n], ["# Chapter 1", 130_000], ["# Chapter 2", 130_000])),
  ...[9900, 10_100].map((n) => book(["# Preface", n], ["# Lamps", 50_000 - n])),
  ...[9900, 10_100].map((n) =>
    plain(`${prose(n)}\nChapter 1: Lamps\n${prose(20_000)}\nChapter 2: Oil\n${prose(20_000 - n)}`),
  ),
  // the run rule
  ...[2450, 2490, 2510, 2550].map((n) => book(["# The Lamp", n], ["# Oil", 9000], ["# Fog", 9000])),
  ...[1400, 1510].map((n) => plain(`${prose(n)}\n${heading("# Preface", 900)}${heading("# Lamps", 40_000)}`)),
  ...[38, 39, 40, 41].map((n) =>
    book(...Array.from({ length: n }, (): [string, number] => ["# Foreword", 40]), ["# Lamps", 17_000]),
  ),
  book(
    ["# The Lamp", 90],
    ["# Preface", 400],
    ["## Who reads", 3000],
    ["## Why", 300],
    ["# Lamps", 200],
    ["# Oil", 17_000],
  ),
  book(["# Lamps", 17_000], ["# Preface", 300]),
  book(["# [ 1 ]", 3000], ["# [ 2 ]", 3000]),
  plain(
    `\`\`\`\n# Chapter 1\n\`\`\`\n${heading("# Preface", 500)}~~~\n# Chapter 1\n~~~\n\f${heading("# Lamps", 30_000)}${heading("# Oil", 9000)}`,
  ),
  book([`# 1 ${"lamp ".repeat(15)}`, 90], ["# Preface", 90], [`# 1 ${"lamp ".repeat(16)}`, 9000], ["# Oil", 17_000]),
];

// ---- Chunks

const lines = (n: number, line: (i: number) => string): string =>
  Array.from({ length: n }, (_, i) => line(i)).join("\n");
const mixed = (marked: string, n: number, of: number): string => lines(of, (i) => (i < n ? marked : "a word alone"));
const SENTENCE = "The old keeper climbed the tower every single night.";
const SENTENCES = `${SENTENCE.replaceAll(" ", "\n")}\n${SENTENCE.replaceAll(" ", "\n")}`;
const INDEX = lines(40, () => "lamp, 12");
/** Enough lines without a page number to read as prose, were there sentences. */
const UNMARKED = lines(3, () => "y".repeat(21));
const CHUNK_TEXTS = [
  prose(500),
  ...[
    "lamp, 12",
    "lamp 12-14",
    "lamp 12 – 14",
    "lamp.12",
    "Lamp ..... xi",
    "lamp xi",
    "lamp12",
    "lamp, 12345",
    "12, 13",
  ].map((l) => lines(9, () => l)),
  ...[7, 8].map((n) => lines(n, () => "lamp, 12")),
  ...[3, 4, 5].map((n) => mixed("lamp, 12", n, 10)),
  ...["lamp . xi", "lamp .. xi", "lamp ...xi", "lamp\u00A012", "lamp 12 ", " lamp, 12"].map((l) => lines(9, () => l)),
  // an index or prose: long lines, lines without a page number, whole sentences
  ...[2, 3].flatMap((n) => [
    `${INDEX}\n${lines(n, () => "x".repeat(61))}\n${SENTENCE} ${SENTENCE}`,
    `${INDEX}\n${lines(n, () => "y".repeat(21))}\n${SENTENCES}`,
    `${INDEX}\n${lines(n, () => "y".repeat(21))}, 12\n${SENTENCES}`,
    `${INDEX}\n${lines(3, () => "z".repeat(17 + n))}\n${SENTENCES}`,
    `${INDEX}\n${lines(n, () => "Chapter of the many lamps")}\n${lines(1, () => "y".repeat(21))}\n${SENTENCES}`,
    `${INDEX}\n${lines(n, () => "A chapter of many lamps")}\n${SENTENCES}`,
  ]),
  ...[
    SENTENCE,
    "One two three four five. One two three four five.",
    "One two three four. One two three four.",
    "One two three four five? “One two, three four five!”",
    "(One two three four five.) ‘One two three four five.’",
    "One two  three four five. One’s two-fold three four five.",
    "One two three 4 five six. One two three four five.",
    "One two three four five, One two three four five;",
    "One two three four five.1 One two three four five.",
    "“One two three four five.” /One two three four five.",
  ].map((words) => `${INDEX}\n${UNMARKED}\n${words.replaceAll(" ", "\n")}`),
  ...["Moor (2020)", "Moor (1499)", "Moor (1999a)", "pp. 3", "doi:10.1", "arXiv:20", "Moor 2020", "https://a.b"].map(
    (l) => lines(5, () => l),
  ),
  ...[3, 4].map((n) => mixed("Moor (2020)", n, 5)),
  ...[4, 5].map((n) => mixed("Moor (2020)", n, 15)),
  ...["References", "Bibliography.", "Список літератури", "Reference Architecture"].map(
    (h) => `${h}\n${lines(5, () => "Moor (2020)")}`,
  ),
  "All rights reserved",
  "ISBN 978",
  "ISBNs",
  "Printed in Romania",
  "Library of Congress",
  "Все права защищены",
];
const SECTION_TITLES = [
  "Lamps",
  "Index",
  "Subject Index",
  "Предметний покажчик",
  "Indexing",
  "References",
  "Література",
];

/** Each text at places around the limits, once in every section: the section spans the whole Book. */
const KIND_BOOKS: SampleBook[] = SECTION_TITLES.map((title) => ({
  ...pdf(
    [`The Lamp\n${prose(9990)}`, "\n", "\n"],
    outline(item("All", 1), outline(item(title, 1), outline(item("A", 1)))),
  ),
  chunks: [0, 990, 1000, 1010, 5000, 8500, 8503, 8510, 9900].flatMap((charStart) =>
    CHUNK_TEXTS.map((text) => ({ charStart, charEnd: charStart + 50, text })),
  ),
}));
/** Chunks across the end of the Front matter, which is at 125. */
const ACROSS: SampleBook = {
  ...pdfOf(["Cover", "Contents", "Lamps", "Oil", "Fog", "Storm"]),
  chunks: [0, 30, 90, 91, 92, 93, 94, 120].map((charStart) => ({
    charStart,
    charEnd: charStart + 200,
    text: prose(200),
  })),
};

/** The families, by the part of the rules they run through. */
export const SAMPLE_BOOKS: Record<string, SampleBook[]> = {
  "titles of a PDF outline": [...FRONT_TITLES, ...NEAR_FRONT_TITLES, ...CHAPTER_TITLES].flatMap((t) => [
    pdfOf(ledBy(t)),
    pdfOf(followedBy(t)),
  ]),
  "placing a PDF outline": PDF_XML.map((xml) => pdf(PAGES, xml)),
  "nesting a PDF outline": WRAPPED.map((b) =>
    pdfOf(
      b.map(([t]) => t),
      b.map(([, l]) => l),
    ),
  ),
  "nesting an EPUB table of contents": WRAPPED.map((b) =>
    epubOf(
      b.map(([t]) => t),
      b.map(([, l]) => l),
    ),
  ),
  "the end of an EPUB section": SECTION_ENDS,
  "reading and placing an EPUB table of contents": [
    ...OPFS.map((opf) => epub(opf, { nav: NAV, ncx: NCX })),
    epub(OPF, { nav: PLAIN_NAV, ncx: NCX }),
    epub(OPF, { nav: "<nav/>", ncx: BARE_NCX }),
    epub(OPF, { nav: NAV, ncx: NCX }, CONTAINER.replaceAll('"', "'")),
    epub(OPF.replace(/<itemref idref="d1"\/>(.*)<itemref idref="gone"\/>/, '$1<itemref idref="d1"/>'), {
      nav: NAV,
      ncx: NCX,
    }),
  ],
  "chapter headings in a text": [
    ...TEXTS,
    ...CODE_TEXTS,
    ...[...CHAPTER_TITLES, ...LONG_TITLES].map((t) => plain(`${heading(t, 900)}${heading("Chapter 9: Storm", 900)}`)),
  ],
  "Front matter in a text": [
    ...FRONT_TEXTS,
    // as the first chapter, as the second one, as a section of its own
    ...[...FRONT_TITLES, ...NEAR_FRONT_TITLES, ...CHAPTER_TITLES, ...LONG_TITLES].flatMap((t) => [
      book(...LEAD, [`# ${t}`, 3000], ["# 2 Oil", 300], ["# Fog", 24_000]),
      book(...LEAD, ["# 1 Lamps", 2000], [`# ${t}`, 300], ["# Fog", 24_000]),
      book(["# The Lamp", 90], [`# ${t}`, 400], ["# Fog", 200], ["# Storm", 9000]),
    ]),
  ],
  "Matter kinds": [...KIND_BOOKS, ACROSS],
};
