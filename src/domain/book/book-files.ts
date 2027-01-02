// What calibre_get_book offers to download of one Book (#183): a Content Server link per Format and
// one for the cover, never carrying the login, and the Data files Calibre keeps beside its Formats.
// Pure: the use-case asks Calibre whether the Book has a cover and lists its Data files.
import type { ContentServerError } from "../content-server/content-server-error.js";
import type { BookCover } from "./book.js";
import { oneLine } from "../kernel/one-line.js";
import { DASH, downloadLink, serverBase, type BookDetails, type LongTexts } from "./book-details.js";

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

/** A Format of a Book as Calibre stores it: its upper-case name and the size of its file in bytes (#489). */
export interface FormatSize {
  format: string;
  size: number;
  /** When the file was last changed, as Calibre gives it with the Book's record (#915); absent after an upload. */
  mtime?: string;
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

/** The two sizes of a cover image a caller can ask calibre_get_book for (#474). */
export type CoverSize = "thumbnail" | "large";

/**
 * Width and height Calibre is asked to fit each size in. The thumbnail is twice the cover board's
 * 134x178 tile, sharp on a Retina screen; the large one is for small print, which the thumbnail loses.
 */
export const COVER_SIZES: Record<CoverSize, string> = { thumbnail: "268x356", large: "600x800" };

/** The cover image a caller asked for: the image, or why there is none. */
export type CoverImage =
  | { state: "shown"; cover: BookCover }
  | { state: "none" }
  | { state: "unavailable"; code: ContentServerError["code"] };

/** What calibre_get_book gives of one Book: its details, its download links, its Data files and its long text. */
export interface BookDetailsWithFiles extends BookDetails, BookFiles {
  longTexts: LongTexts;
  /** Absent when the caller asked for no cover image. */
  coverImage?: CoverImage;
}

/** The Book a download link names: its Library, its id and the Formats it has. */
export interface DownloadSource {
  libraryId: string;
  bookId: number;
  formats: readonly string[];
}

/** What the links are built from: the Book and whether Calibre says it has a cover. */
export interface LinkSource extends DownloadSource {
  hasCover: boolean;
}

/**
 * The oldest Calibre calibre_get_book asks for Data files, and calibre_merge_books adds them on: 9.18, as the ticket set
 * it, decided with Artem on 2026-12-07 in #183, though the upload route came in 7.23: it fails for a Book without any
 * Data file before 9.13 (#489).
 */
export const DATA_FILES_SINCE = "9.18";

/** The Calibre that first listed Data files: an older one answers as if no Book had any (#177). */
export const DATA_FILES_LISTED_SINCE = "7.23";

/** A download link per Format, which the Book card and calibre_get_book share (#183). */
export function formatDownloads(serverUrl: string, { libraryId, bookId, formats }: DownloadSource): FormatDownload[] {
  return formats.map((format) => ({
    format: format.toUpperCase(),
    url: downloadLink(serverUrl, { libraryId, bookId, format }),
  }));
}

/** The download links of one Book, from the Content Server URL without its login. */
export function bookLinks(serverUrl: string, source: LinkSource): BookLinks {
  const { libraryId, bookId, hasCover } = source;
  return {
    downloads: formatDownloads(serverUrl, source),
    // `/get/cover` answers a Book without a cover with a generated image (#177), so none is offered
    cover: hasCover ? `${serverBase(serverUrl)}/get/cover/${bookId}/${encodeURIComponent(libraryId)}` : null,
  };
}

/** The Calibre search that finds the Book only when it has no cover. */
export const withoutCoverQuery = (bookId: number): string => `id:${bookId} and cover:false`;

/** One download line per Format, as the Book card writes them too. */
export const downloadLines = (downloads: readonly FormatDownload[]): string[] =>
  downloads.map((d) => `Download ${d.format}: ${d.url}`);

function dataFilesLine(dataFiles: readonly DataFile[]): string {
  const listed = dataFiles.map((file) => `${oneLine(file.name)} (${file.size} bytes)`);
  return `Data files: ${listed.length > 0 ? listed.join(", ") : DASH}`;
}

/** Why a cover image asked for is not in the result; no line when it is, or none was asked. */
function coverImageLines(image: CoverImage | undefined): string[] {
  if (image?.state === "none") return ["No cover image: the Book has none"];
  return image?.state === "unavailable" ? [`No cover image: Calibre could not send it (${image.code})`] : [];
}

/**
 * The text lines of the links and the Data files, and why a cover image asked for is missing: none for
 * Data files Calibre could not list.
 */
export function bookFilesLines(files: BookFiles & Pick<BookDetailsWithFiles, "coverImage">): string[] {
  return [
    ...downloadLines(files.downloads),
    `Cover: ${files.cover ?? DASH}`,
    ...coverImageLines(files.coverImage),
    ...(files.dataFiles === null ? [] : [dataFilesLine(files.dataFiles)]),
  ];
}
