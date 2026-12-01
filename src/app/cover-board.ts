// Use-case: the Cover board of a Widget handle (ADR-0012). Stub for the RED commit of #24.
import type { BookCover } from "../domain/book/book.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { InvalidHandle } from "../domain/widget/widget-handle.js";
import type { ContentServer, ContentServerSettings } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Signer } from "./ports/runtime.js";

export interface CoverBoardPorts {
  server: ContentServer;
  libraries: LibraryResolver;
  signer: Signer;
  settings: Pick<ContentServerSettings, "serverUrl">;
}

export interface CoverBoardRequest {
  handle: string;
}

/** One Book on the board. */
export interface BoardBook {
  id: number;
  title: string;
  authors: string[];
  link: string;
  cover: BookCover | null;
}

/** The Books a Handle names, in its order. */
export interface CoverBoard {
  libraryId: string;
  label: string | null;
  books: BoardBook[];
}

export type CoverBoardError = InvalidHandle | LibraryNotFound | ContentServerError | InLibrary<ContentServerError>;

/** coverBoard bound to its ports: what the tool injects (ADR-0021). */
export type CoverBoardOf = (request: CoverBoardRequest) => Promise<Result<CoverBoard, CoverBoardError>>;

/** Binds coverBoard to its ports. */
export const createCoverBoard =
  (ports: CoverBoardPorts): CoverBoardOf =>
  () => {
    throw new Error(`not implemented: cover board over ${ports.settings.serverUrl}`);
  };

/** DI token for {@link CoverBoardOf}. */
export const COVER_BOARD = Symbol("CoverBoard");
