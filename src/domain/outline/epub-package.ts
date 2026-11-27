// EPUB package paths: container.xml → OPF → spine, and zip-internal href resolution, scanned in
// linear time (markup-tags.ts). Ported from
// calibre-mcp src/domain/figures/epub.ts (only these three functions; figures are not ported yet).
import { markupTags, openTags } from "./markup-tags.js";

/** Resolve `META-INF/container.xml` to the OPF path. */
export function parseContainerRootfile(xml: string): string | null {
  const rootfile = openTags(markupTags(xml), "rootfile")[0];
  // either quote: real container.xml files use both
  const m = rootfile && /\bfull-path=(?:"([^"]+)"|'([^']+)')/.exec(rootfile.attrs);
  return m?.[1] ?? m?.[2] ?? null;
}

/** Percent-decoded, or as written when the escape is malformed (a real file must not throw). */
function safeDecode(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

/**
 * Parse the OPF: manifest id→href plus spine idref order → spine doc hrefs,
 * resolved relative to the OPF's own directory (zip-internal, posix).
 */
export function parseOpfSpine(opfXml: string, opfPath: string): string[] {
  const tags = markupTags(opfXml);
  const hrefById = new Map<string, string>();
  for (const item of openTags(tags, "item")) {
    const id = /\bid="([^"]+)"/.exec(item.attrs)?.[1];
    const href = /\bhref="([^"]+)"/.exec(item.attrs)?.[1];
    if (id && href) hrefById.set(id, safeDecode(href));
  }
  const opfDir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/")) : "";
  const spine: string[] = [];
  for (const ref of openTags(tags, "itemref")) {
    const href = hrefById.get(/\bidref="([^"]+)"/.exec(ref.attrs)?.[1] ?? "");
    if (href) spine.push(resolveHref(opfDir, href));
  }
  return spine;
}

/** Resolve a relative href against a zip-internal directory (posix, no fs). */
export function resolveHref(fromDir: string, href: string): string {
  const parts = (fromDir ? `${fromDir}/${href}` : href).split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}
