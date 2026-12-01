// Use-case: open a Book in the local Calibre viewer (#24). Stub for the RED commit.
import type { BookNotFound } from "../domain/book/book-details.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { BookViewer, ViewerUnavailable } from "./ports/runtime.js";

export interface OpenInViewerPorts {
  server: ContentServer;
  libraries: LibraryResolver;
  viewer: BookViewer;
}

export interface OpenInViewerRequest {
  bookId: number;
  library?: string | undefined;
  format?: string | undefined;
}

/** The Book has no Format to open, or not the one asked for. */
export interface FormatNotFound {
  code: "format_not_found";
  bookId: number;
  format: string | null;
  formats: string[];
}

/** What was opened. */
export interface OpenedBook {
  libraryId: string;
  bookId: number;
  format: string;
  url: string;
}

export type OpenInViewerError =
  | ContentServerError
  | LibraryNotFound
  | InLibrary<ContentServerError | BookNotFound | FormatNotFound | ViewerUnavailable>;

export function openInViewer(
  ports: OpenInViewerPorts,
  _request: OpenInViewerRequest,
): Promise<Result<OpenedBook, OpenInViewerError>> {
  throw new Error(`not implemented: open in ${typeof ports.viewer}`);
}
