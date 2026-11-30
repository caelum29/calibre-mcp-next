// A Calibre search expression read the way Calibre's own parser reads it (#172): a `template:`
// search can run code inside Calibre before 9.2.1, so the Content Server adapter refuses one
// before it sends anything. Pure: a string in, a yes or no out.

/** True when `query` holds a `template:` search anywhere, as Calibre would read it. */
export function isTemplateSearch(query: string): boolean {
  throw new Error(`not implemented: isTemplateSearch(${query.length} chars)`);
}
