// Record targets of the expressions Calibre refuses, as Calibre 9.22 answers them (#1020): a 400 with its
// reason, where 9.21 and older answer the same request with a bare 500. Those older answers are targets of
// the capabilities, so each of these is tagged by its server and records beside them.
import { command, LIBRARY, q, search, type WriteTarget } from "./shared.js";

const on922 = (write: WriteTarget): WriteTarget => ({ ...write, server: "calibre-9-22", taggedByServer: true });
const get = (target: string): WriteTarget => on922({ method: "GET", target });
const searchOf = (query: string, num: number): string => `/ajax/search/${LIBRARY}?query=${q(query)}&num=${num}`;

/** Names the Library lacks, in the forms the ContentServer contract asks for. */
const UNKNOWN_NAMES = ['search:"=NoSuchName"', 'vl:"NoSuchName"', 'vl:"leisure reading"', 'vl:"=Leisure reading"'];

const SAVED_SEARCHES = `/cdb/cmd/saved_searches/0?library_id=${LIBRARY}`;

/** What the `calibre-9-22` server is asked; the commands come last, as they change the Library. */
export const REFUSED_EXPRESSION_TARGETS: readonly WriteTarget[] = [
  ...UNKNOWN_NAMES.map((query) => get(search(query))),
  get(search("(tags:detective")),
  get(searchOf("id:18..21", 100)),
  // a full-text search within one: still a bare 500, so the expression is counted alone
  ...['search:"=NoSuchName"', "(tags:detective"].flatMap((within) => [
    get(`/fts/search?library_id=${LIBRARY}&query=darcy&restriction=${q(within)}`),
    get(searchOf(within, 0)),
  ]),
  // a Saved search the Library has, which names one it lacks: `add` refuses one, so the inner goes after
  on922(command(SAVED_SEARCHES, "add", "Probe nested", 'search:"=Detective stories"')),
  on922(command(SAVED_SEARCHES, "remove", "Detective stories")),
  get(search('search:"=Probe nested"')),
];
