// What calibre_get_book offers to download of one Book (#183): a Content Server link per Format and
// one for the cover, never carrying the login, and the Data files Calibre keeps beside its Formats.
// Pure: the use-case asks Calibre whether the Book has a cover and lists its Data files.
import { oneLine } from "../kernel/one-line.js";
import { downloadLink, serverBase, type BookDetails } from "./book-details.js";

/** A link that downloads one Format from the Content Server. */
export interface FormatDownload {
  format: string;
  url: string;
}

/** A file Calibre stores with a Book besides its Formats (GLOSSARY: Data file), by name and size in bytes. */
export interface DataFile {
  name: string;
  size: number;
}

/** The Book's download links: one per Format, and the cover's; null when the Book has no cover. */
export interface BookLinks {
  downloads: FormatDownload[];
  cover: string | null;
}

/** The links and the Data files; `dataFiles` is null when Calibre could not list them. */
export interface BookFiles extends BookLinks {
  dataFiles: DataFile[] | null;
}

/** What calibre_get_book gives of one Book: its details, its download links and its Data files. */
export interface BookDetailsWithFiles extends BookDetails, BookFiles {}

/** The facts the links are built from. */
export interface LinkedBook {
  libraryId: string;
  bookId: number;
  formats: readonly string[];
  hasCover: boolean;
}

/** Calibre 7.23 put `data_files` in `/interface-data/book-metadata` (#177, calibre commit 0177afafe6). */
export const DATA_FILES_SINCE = "7.23";

/** The download links of one Book, from the Content Server URL without its login. */
export function bookLinks(serverUrl: string, { libraryId, bookId, formats, hasCover }: LinkedBook): BookLinks {
  return {
    downloads: formats.map((format) => ({
      format: format.toUpperCase(),
      url: downloadLink(serverUrl, { libraryId, bookId, format }),
    })),
    // `/get/cover` answers a Book without a cover with a generated image (#177), so none is offered
    cover: hasCover ? `${serverBase(serverUrl)}/get/cover/${bookId}/${encodeURIComponent(libraryId)}` : null,
  };
}

/** The Calibre search that finds the Book only when it has no cover. */
export const withoutCoverQuery = (bookId: number): string => `id:${bookId} and cover:false`;

/** What an empty line shows, as for the Book's Fields. */
const DASH = "—";

/** One download line per Format, as the Book card writes them too. */
export const downloadLines = (downloads: readonly FormatDownload[]): string[] =>
  downloads.map((d) => `Download ${d.format}: ${d.url}`);

function dataFilesLine(dataFiles: readonly DataFile[]): string {
  const listed = dataFiles.map((file) => `${oneLine(file.name)} (${file.size} bytes)`);
  return `Data files: ${listed.length > 0 ? listed.join(", ") : DASH}`;
}

/** The text lines of the links and the Data files: none for Data files Calibre could not list. */
export function bookFilesLines(files: BookFiles): string[] {
  return [
    ...downloadLines(files.downloads),
    `Cover: ${files.cover ?? DASH}`,
    ...(files.dataFiles === null ? [] : [dataFilesLine(files.dataFiles)]),
  ];
}
