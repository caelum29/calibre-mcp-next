// Builds EPUB files for tests: well-formed ones, and ones broken at the container, the package,
// the table of contents, the markup or the encryption record. The zip is written by hand
// (zip.ts), so entry order and compression are under the test's control.
import { zip, type ZipEntry } from "./zip.js";
import { chapters as defaultChapters, type Chapter } from "./text.js";
import { pngImage } from "./image.js";

export interface EpubOptions {
  id?: string;
  title?: string;
  author?: string;
  language?: string;
  chapters?: Chapter[];
  /** Which table of contents to write; default `both`. */
  toc?: "nav" | "ncx" | "both" | "none";
  /** `cyrillic` puts spaces and Cyrillic in the chapter file names, raw in the zip and percent-encoded in the OPF. */
  fileNames?: "plain" | "cyrillic";
  /**
   * `figures` adds a PNG to every chapter: a `figure` with `figcaption` and an `img` without `alt`.
   * `pages` makes every chapter a single page image with no text: a scan packed as an EPUB.
   */
  images?: "figures" | "pages" | undefined;
  /** Rewrite each chapter's XHTML, to break the markup. */
  markup?: (xhtml: string) => string;
  /** Rewrite the zip entries, to break the container. */
  entries?: (entries: ZipEntry[]) => ZipEntry[];
}

const escapeXml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function chapterBody(chapter: Chapter, index: number, images: EpubOptions["images"]): string {
  const image = `images/fig${index + 1}.png`;
  if (images === "pages") {
    return `<img src="${image}"/>`;
  }
  const text = [`<h1>${escapeXml(chapter.title)}</h1>`, ...chapter.paragraphs.map((p) => `<p>${escapeXml(p)}</p>`)];
  if (images === "figures") {
    text.push(
      `<figure><img src="${image}" alt="Figure ${index + 1}"/><figcaption>Figure ${index + 1}. ${escapeXml(chapter.title)}</figcaption></figure>`,
      `<p><img src="${image}"/></p>`,
    );
  }
  return text.join("\n");
}

const chapterXhtml = (chapter: Chapter, index: number, o: Pick<EpubOptions, "images"> & { language: string }): string =>
  `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${o.language}">
<head><title>${escapeXml(chapter.title)}</title></head>
<body>
${chapterBody(chapter, index, o.images)}
</body>
</html>
`;

interface Names {
  file: string;
  href: string;
}

function chapterNames(count: number, style: "plain" | "cyrillic"): Names[] {
  return Array.from({ length: count }, (_, i) => {
    const file = style === "cyrillic" ? `Глава ${i + 1}.xhtml` : `chapter${i + 1}.xhtml`;
    return { file, href: encodeURIComponent(file) };
  });
}

function opf(
  o: Required<Pick<EpubOptions, "id" | "title" | "author" | "language">> & Pick<EpubOptions, "images">,
  names: Names[],
  toc: string,
): string {
  const nav = toc === "nav" || toc === "both";
  const ncx = toc === "ncx" || toc === "both";
  const manifest = [
    ...(nav ? ['<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'] : []),
    ...(ncx ? ['<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'] : []),
    ...names.map((n, i) => `<item id="c${i + 1}" href="${n.href}" media-type="application/xhtml+xml"/>`),
    ...(o.images
      ? names.map((_, i) => `<item id="i${i + 1}" href="images/fig${i + 1}.png" media-type="image/png"/>`)
      : []),
  ];
  return `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">urn:test:${o.id}</dc:identifier>
<dc:title>${escapeXml(o.title)}</dc:title>
<dc:creator>${escapeXml(o.author)}</dc:creator>
<dc:language>${o.language}</dc:language>
<meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
</metadata>
<manifest>
${manifest.join("\n")}
</manifest>
<spine${ncx ? ' toc="ncx"' : ""}>
${names.map((_, i) => `<itemref idref="c${i + 1}"/>`).join("\n")}
</spine>
</package>
`;
}

const navXhtml = (chapters: Chapter[], names: Names[]): string =>
  `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Contents</title></head>
<body><nav epub:type="toc"><ol>
${chapters.map((c, i) => `<li><a href="${names[i]?.href}">${escapeXml(c.title)}</a></li>`).join("\n")}
</ol></nav></body>
</html>
`;

const ncx = (id: string, chapters: Chapter[], names: Names[]): string =>
  `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="urn:test:${id}"/></head>
<docTitle><text>Test</text></docTitle>
<navMap>
${chapters.map((c, i) => `<navPoint id="p${i + 1}" playOrder="${i + 1}"><navLabel><text>${escapeXml(c.title)}</text></navLabel><content src="${names[i]?.href}"/></navPoint>`).join("\n")}
</navMap>
</ncx>
`;

const CONTAINER = `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`;

function tocEntries(toc: string, id: string, [book, names]: [Chapter[], Names[]]): ZipEntry[] {
  const nav = { name: "OEBPS/nav.xhtml", data: navXhtml(book, names), deflate: true };
  const ncxFile = { name: "OEBPS/toc.ncx", data: ncx(id, book, names), deflate: true };
  if (toc === "both") {
    return [nav, ncxFile];
  }
  return toc === "nav" ? [nav] : toc === "ncx" ? [ncxFile] : [];
}

/** An EPUB as bytes. Defaults to a well-formed EPUB 3 with a nav and an NCX and three chapters. */
export function buildEpub(options: EpubOptions = {}): Buffer {
  const id = options.id ?? "epub";
  const language = options.language ?? "en";
  const book = options.chapters ?? defaultChapters(id);
  const toc = options.toc ?? "both";
  const names = chapterNames(book.length, options.fileNames ?? "plain");
  const meta = {
    id,
    title: options.title ?? "Test Book",
    author: options.author ?? "Test Author",
    language,
    images: options.images,
  };
  const markup = options.markup ?? ((xhtml: string) => xhtml);
  const entries: ZipEntry[] = [
    { name: "mimetype", data: "application/epub+zip" },
    { name: "META-INF/container.xml", data: CONTAINER, deflate: true },
    { name: "OEBPS/content.opf", data: opf(meta, names, toc), deflate: true },
    ...tocEntries(toc, id, [book, names]),
    ...book.map((c, i) => ({
      name: `OEBPS/${names[i]?.file}`,
      data: markup(chapterXhtml(c, i, { language, images: options.images })),
      deflate: true,
    })),
    ...(options.images ? book.map((_, i) => ({ name: `OEBPS/images/fig${i + 1}.png`, data: pngImage(64, i) })) : []),
  ];
  return zip(options.entries ? options.entries(entries) : entries);
}

// ── container breakage: pass as `entries` ────────────────────────────────────────────

export const withoutMimetype = (entries: ZipEntry[]): ZipEntry[] => entries.filter((e) => e.name !== "mimetype");

/** `mimetype` is there but not the first entry, as a careless zip tool writes it. */
export const mimetypeLast = (entries: ZipEntry[]): ZipEntry[] => [
  ...entries.filter((e) => e.name !== "mimetype"),
  ...entries.filter((e) => e.name === "mimetype"),
];

export const withoutContainer = (entries: ZipEntry[]): ZipEntry[] =>
  entries.filter((e) => e.name !== "META-INF/container.xml");

/** container.xml points to an OPF that is not in the archive. */
export const containerToMissingOpf = (entries: ZipEntry[]): ZipEntry[] =>
  entries.map((e) =>
    e.name === "META-INF/container.xml" ? { ...e, data: CONTAINER.replace("content.opf", "missing.opf") } : e,
  );

/** An `encryption.xml` that encrypts the chapters (DRM) or only obfuscates a font. */
export const withEncryption =
  (kind: "content" | "font-obfuscation") =>
  (entries: ZipEntry[]): ZipEntry[] => {
    const algorithm =
      kind === "content" ? "http://www.w3.org/2001/04/xmlenc#aes128-cbc" : "http://www.idpf.org/2008/embedding";
    const target = kind === "content" ? "OEBPS/chapter1.xhtml" : "OEBPS/fonts/serif.otf";
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
<enc:EncryptedData><enc:EncryptionMethod Algorithm="${algorithm}"/><enc:CipherData><enc:CipherReference URI="${target}"/></enc:CipherData></enc:EncryptedData>
</encryption>
`;
    return [...entries, { name: "META-INF/encryption.xml", data: xml, deflate: true }];
  };

// ── markup breakage: pass as `markup` ────────────────────────────────────────────────

/** Paragraphs never closed. */
export const unclosedParagraphs = (xhtml: string): string => xhtml.replaceAll("</p>", "");

/** Entities XML does not know, a bare ampersand, and nesting that crosses. */
export const sloppyMarkup = (xhtml: string): string =>
  xhtml
    .replaceAll("<h1>", "<h1><b><i>")
    .replaceAll("</h1>", "</b></i></h1>")
    .replaceAll("<p>", "<p>Fish &amp Chips &nosuchentity; &#xZZ; ");

/** A NUL and other control characters XML 1.0 forbids. */
export const controlCharacters = (xhtml: string): string => xhtml.replaceAll("<p>", "<p>\u0000\u0001\u0008");

/** Chapter text without any wrapping element: a bare text body. */
export const bareText = (xhtml: string): string =>
  xhtml.replace(/<body>[\s\S]*<\/body>/, (m) => m.replaceAll(/<\/?(?:p|h1)>/g, ""));
