// Which pages of a PDF a bounded extraction converts (#233): the add path's ISBN scan needs the
// front and back matter only, so a long PDF is read as its first and last pages.

/** Pages from the start and from the end of a document. */
export interface PageBound {
  first: number;
  last: number;
}

/** A 1-based, inclusive page range, as pdftotext's `-f` and `-l` take it. */
export type PageRange = readonly [from: number, to: number];

/**
 * The page ranges to convert, front before back; undefined means the whole document: its page
 * count is unknown, or it is short enough that the two ranges would meet and read a page twice.
 */
export function boundedPageRanges(pageCount: number | undefined, bound: PageBound): PageRange[] | undefined {
  if (pageCount === undefined || pageCount <= bound.first + bound.last) return undefined;
  return [
    [1, bound.first],
    [pageCount - bound.last + 1, pageCount],
  ];
}

/** The `Pages:` count of a pdfinfo report; undefined when it has none. */
export function pdfPageCount(report: string): number | undefined {
  const pages = /^Pages:\s*(\d+)\s*$/m.exec(report)?.[1];
  return pages === undefined ? undefined : Number(pages);
}
