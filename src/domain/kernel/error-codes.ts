// Closed set of error codes a tool result may carry. A new failure mode gets a new member here,
// never a free-form string, so the model's next step can key off it.
export type ErrorCode =
  | "internal"
  /** The Content Server asks for a login and none is configured (HTTP 401, no credentials). */
  | "login_required"
  /** The Content Server refused the configured login, or bans this address after too many failed ones. */
  | "login_refused"
  /** No answer within the request timeout, after the allowed retries. Retryable. */
  | "timeout"
  /** Nothing listens at the configured Content Server URL (connection refused, DNS). Retryable. */
  | "unreachable"
  /** The Content Server answered 5xx, after the allowed retries. Retryable. */
  | "server_error"
  /** The Content Server answered something this server cannot read (unexpected status or body). */
  | "bad_response"
  /** Calibre lists the Format, but its file is gone from the disk (its 404 of a Format download). */
  | "format_file_missing"
  /** Calibre could not parse the search expression (HTTP 400 from a search). Fix the expression. */
  | "invalid_query"
  /** A write was sent and no answer came, or the answer was 5xx: it may be applied. Check, don't retry. */
  | "write_unconfirmed"
  /** Calibre refused the write before applying it (HTTP 403): a read-only or restricted user. */
  | "write_access_denied"
  /** Calibre refused the upload as larger than its `max_request_body_size` (HTTP 413). */
  | "upload_too_large"
  /** Calibre full-text search is off for the Library (HTTP 428). Only the human can turn it on. */
  | "fts_disabled"
  /** The call names a Library the Content Server does not serve, or none when there is no default. */
  | "library_not_found"
  /** A cursor this server did not issue, one of another tool, or one for a different search, Book, Format or text. */
  | "invalid_cursor"
  /**
   * A widget_handle this server did not issue, one changed since, or a Book card's naming more than one Book (#24); or
   * a Figure handle that is none, or that names another Figure since the PDF changed.
   */
  | "invalid_handle"
  /** The Book has no Format to open or read, or not the one the call named (#24, #867). */
  | "format_not_found"
  /** Nothing on this computer opens calibre:// links: the Calibre viewer could not be launched (#24). */
  | "viewer_unavailable"
  /** The place to read a Book text from is not one: outside the text, both cursor and offset, or an until not after it. */
  | "invalid_position"
  /** A regex this server refuses or cannot compile: malformed, too long, or prone to backtracking. */
  | "invalid_pattern"
  /** A regex that ran past its time limit on this Book text. Simplify the pattern. */
  | "pattern_timeout"
  /** A local path outside every Add root (CALIBRE_MCP_ADD_ROOTS), judged by its real location (ADR-0047). */
  | "path_not_allowed"
  /** A folder inside an Add root that cannot be walked: nothing there, a file, or no permission (ADR-0047). */
  | "folder_unreadable"
  /** A file that is there and cannot be read: no permission, a failed read, or too large to read whole. Not retryable. */
  | "file_unreadable"
  /** Well-formed arguments the call cannot use: no Field to set, a custom column the Book lacks. */
  | "invalid_input"
  /**
   * A Confirmation that does not apply: not issued by this server, past its expiry, for another
   * call, or for Books that changed since its Preview. Nothing was written; make a new Preview.
   */
  | "confirmation_invalid"
  /** The Library has no Book with the id or uuid the call gave. Look the id up with a search. */
  | "book_not_found"
  /** No Book of the Library carries a Category item of that name in that Field. Look it up with a search. */
  | "category_item_not_found"
  /** The Library has no Category of that name. The message lists the ones it has, with their item counts. */
  | "category_not_found"
  /** The Calibre behind the Content Server lacks the command the call needs. Only the human can update it. */
  | "calibre_too_old"
  /** The Book has no Format text can be extracted from (only spreadsheets, archives, images). */
  | "no_extractable_format"
  /** The Format converted to no text: a scanned PDF (Calibre has no OCR) or image-only pages. */
  | "no_text_layer"
  /** The Format is password-protected or DRM-locked; no converter can read it. Not retryable. */
  | "file_encrypted"
  /** The Format file is damaged (cut short, not the format its name says). Not retryable. */
  | "file_corrupted"
  /** The converter failed for another reason; its last error line says why. Retryable when it was converting a Book text and was killed or did not start. */
  | "extraction_failed"
  /** The converter ran past its time limit. Retryable: a finished conversion is cached. */
  | "conversion_timeout"
  /** The conversion was stopped before it ended: the server is shutting down. Retryable. Also a download or a model run of a cancelled call. */
  | "conversion_aborted"
  /** The converter for this Format (pdftotext, ebook-convert) is not installed. */
  | "converter_missing"
  /** The images of Figures are made on macOS only, and this server runs elsewhere. Listing them still works. */
  | "image_conversion_unavailable"
  /** A model file could not be fetched: no connection, a cut one, or a folder that takes no file. */
  | "download_failed"
  /** A file of a search model is not in the models folder. */
  | "models_missing"
  /** A model file fails its check: it is not the pinned one. Or the model does not load or run. */
  | "models_unusable"
  /** The disk has no room for what is to be written. */
  | "disk_full"
  /** No Index was built for the Library. */
  | "index_missing"
  /** The Index is of another schema, model or Library ID. Only the human can delete its file. */
  | "index_incompatible"
  /** The file of the Index is not a readable Index. Only the human can delete it. */
  | "index_damaged"
  /** Another process holds the Writer's claim of the Index, or a lock on its file. Retryable. */
  | "index_busy";
