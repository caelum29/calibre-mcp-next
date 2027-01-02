// The Full text capability of the ContentServer port (ADR-0046): Calibre's `/fts/search`, which
// `within` restricts to the Books a Search expression selects (#467), and `/fts/snippets`. Calibre
// answers 428 when the Library has full-text search off and 422 to a query FTS5 cannot parse;
// neither is retried. Markers and snippet size stay Calibre's defaults.
import type { ContentServer } from "../../app/ports/content-server.js";
import { isTemplateSearch } from "../../domain/book/search-expression.js";
import { templateSearchRefused, type ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { InvalidWithin } from "../../domain/full-text/full-text-matches.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { AdapterReads } from "./adapter-reads.js";
import { parseFtsMatches, parseFtsSnippets } from "./fts-json.js";
import { reasonOf, serverError, type Answer, type Transport } from "./http/transport.js";

const targetOf = (path: string, libraryId: string, query: string): string =>
  `${path}?library_id=${encodeURIComponent(libraryId)}&query=${encodeURIComponent(query)}`;

/**
 * The port's full-text calls, sent through `transport`; a restricted search counts its `within`
 * with the shared search in `reads`, refusals and all.
 */
export function fullTextOver(
  transport: Transport,
  { countAlone, jsonOf, unreadable, invalidQuery }: AdapterReads,
): Pick<ContentServer, "ftsSearch" | "ftsSnippets"> {
  const url = transport.url;

  /** The JSON of an answered full-text GET, or what its status says. */
  function answered(libraryId: string, query: string, answer: Answer): Result<unknown, ContentServerError> {
    const { status, text } = answer;
    if (status === 428) return err({ code: "fts_disabled", retryable: false, url, libraryId });
    if (status === 422) return invalidQuery(query, reasonOf(text));
    const res = jsonOf(answer);
    return res.ok ? ok(res.value.json) : res;
  }

  /**
   * Calibre answers 500, with no body, to a restriction it cannot parse, so the expression is counted
   * alone: it is to blame only when that search refuses it too, from 9.22 on with a reason (#1020).
   */
  async function restrictedFailure(
    libraryId: string,
    within: string,
    status: number,
  ): Promise<Result<never, ContentServerError | InvalidWithin>> {
    const counted = await countAlone(libraryId, within);
    if (counted.ok) return err(serverError(url, status));
    const { error, calibreReason } = counted.error;
    if (error.code !== "invalid_query") return err(error);
    const invalid: InvalidWithin = { code: "invalid_input", reason: "unparsable_within", within };
    if (error.unknownName) return err({ ...invalid, unknownName: error.unknownName });
    return err({ ...invalid, ...(calibreReason !== undefined && { calibreReason }) });
  }

  return {
    async ftsSearch(libraryId, query, within) {
      // Calibre refuses a template in a restriction too; none is sent at all (#172).
      if (within !== undefined && isTemplateSearch(within)) return err(templateSearchRefused(url, within));
      const restriction = within === undefined ? "" : `&restriction=${encodeURIComponent(within)}`;
      const target = targetOf("/fts/search", libraryId, query) + restriction;
      // As for a search: a 5xx to an expression is not retried but looked into.
      const outcome = await transport.read({ method: "GET", target }, within === undefined);
      if (!outcome.ok) return outcome;
      if (within !== undefined && outcome.value.status >= 500) {
        return restrictedFailure(libraryId, within, outcome.value.status);
      }
      const res = answered(libraryId, query, outcome.value);
      if (!res.ok) return res;
      const parsed = parseFtsMatches(res.value);
      return parsed ? ok(parsed) : unreadable();
    },
    async ftsSnippets(libraryId, bookId, query) {
      // One Book per call: Calibre holds the Library's lock while it builds snippets.
      const target = targetOf(`/fts/snippets/${bookId}`, libraryId, query);
      const outcome = await transport.read({ method: "GET", target });
      if (!outcome.ok) return outcome;
      const res = answered(libraryId, query, outcome.value);
      if (!res.ok) return res;
      const parsed = parseFtsSnippets(res.value, bookId);
      return parsed ? ok(parsed) : unreadable();
    },
  };
}
