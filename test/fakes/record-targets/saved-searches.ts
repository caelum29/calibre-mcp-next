// Record targets of the Saved searches capability (#497): the Test library's one Saved search as a
// search and as a Category page, and Calibre's `saved_searches` command with and without write access.
import { command, LIBRARY, onBothServers, search, type WriteTarget } from "./shared.js";

const SAVED_SEARCHES = `/cdb/cmd/saved_searches/0?library_id=${LIBRARY}`;

/** The Category of Saved searches, addressed by its lookup name `search` in hex. */
const CATEGORY = `/ajax/category/${Buffer.from("search").toString("hex")}/${LIBRARY}`;

/**
 * What the Saved searches capability reads. `/ajax/categories` lists their Category, so its own
 * recording is the Categories capability's.
 */
export const SAVED_SEARCH_OPEN_TARGETS: readonly string[] = [
  `${CATEGORY}?num=50&sort=name&sort_order=asc`,
  search('search:"=Detective stories"'),
  // `search:` ignores case and needs no `=`
  search('search:"detective stories"'),
  // an unknown name: the bare 500 with no reason (#446)
  search('search:"=NoSuchName"'),
];

/**
 * The `saved_searches` command: `list` of the Library as it is, then one story on a `Probe` search,
 * which it removes again. An `add` of an existing name replaces it, which the search after it shows.
 * A refusal of Calibre's is a 200 with `err`; without write access even `list` is a 403.
 */
export const SAVED_SEARCH_TARGETS: readonly WriteTarget[] = [
  // saved searches need write access even to list them (ADR-0024); notes, annotations and the
  // trash give the same refusal (docs/research/write-path.md, "Live probe")
  ...onBothServers(command(SAVED_SEARCHES, "list")),
  command(SAVED_SEARCHES, "add", "Probe", 'tags:"=Fantasy"'),
  command(SAVED_SEARCHES, "add", "Probe", 'tags:"=Romance"'),
  { method: "GET", target: search('search:"=Probe"') },
  // a one-word name needs no quotes
  { method: "GET", target: search("search:Probe") },
  command(SAVED_SEARCHES, "remove", "Probe"),
  // a name the Library lacks is removed without a word
  command(SAVED_SEARCHES, "remove", "NoSuchName"),
  command(SAVED_SEARCHES, "add", "Probe template", 'template:"{title}#@#:t:a"'),
  command(SAVED_SEARCHES, "add", "Probe broken", "(tags:detective"),
  command(SAVED_SEARCHES, "add", "Probe unknown", 'search:"=NoSuchName"'),
  // the refusals without write access, each with a body of its own
  { ...command(SAVED_SEARCHES, "add", "Refused", "tags:x"), server: "read-only" },
  { ...command(SAVED_SEARCHES, "remove", "Refused"), server: "read-only" },
];
