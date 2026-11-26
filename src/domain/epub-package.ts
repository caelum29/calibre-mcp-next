// EPUB package paths: container.xml → OPF → spine, and zip-internal href resolution. Ported from
// calibre-mcp src/domain/figures/epub.ts (only these three functions; figures are not ported yet).

/** Resolve `META-INF/container.xml` to the OPF path. */
export function parseContainerRootfile(xml: string): string | null {
  const m = /<rootfile[^>]*full-path="([^"]+)"/.exec(xml);
  return m?.[1] ?? null;
}

/**
 * Parse the OPF: manifest id→href plus spine idref order → spine doc hrefs,
 * resolved relative to the OPF's own directory (zip-internal, posix).
 */
export function parseOpfSpine(opfXml: string, opfPath: string): string[] {
  const hrefById = new Map<string, string>();
  for (const item of opfXml.matchAll(/<item\b[^>]*>/g)) {
    const tag = item[0];
    const id = /\bid="([^"]+)"/.exec(tag)?.[1];
    const href = /\bhref="([^"]+)"/.exec(tag)?.[1];
    if (id && href) hrefById.set(id, decodeURIComponent(href));
  }
  const opfDir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/")) : "";
  const spine: string[] = [];
  for (const ref of opfXml.matchAll(/<itemref\b[^>]*\bidref="([^"]+)"[^>]*>/g)) {
    const href = hrefById.get(ref[1] ?? "");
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
