// Record targets of the Virtual libraries capability (#497): the Test library's one Virtual library
// as a search, and Calibre's `virtual_libraries` command with and without write access.
import { command, LIBRARY, onBothServers, search, type WriteTarget } from "./shared.js";

const VIRTUAL_LIBRARIES = `/cdb/cmd/virtual_libraries/0?library_id=${LIBRARY}`;

/** What the Virtual libraries capability reads. Their names come with `/interface-data/init`. */
export const VIRTUAL_LIBRARY_OPEN_TARGETS: readonly string[] = [
  search('vl:"Leisure reading"'),
  // a Saved search scopes inside a Virtual library
  search('vl:"Leisure reading" and search:"=Detective stories"'),
  // `vl:` matches the name's case and takes no `=`: each of these is the bare 500 of an unknown name
  search('vl:"leisure reading"'),
  search('vl:"=Leisure reading"'),
  search('vl:"NoSuchName"'),
];

/**
 * The `virtual_libraries` command: `list` of the Library as it is, then one story on a `Probe`
 * Virtual library, which it removes again. Calibre refuses in the result, as `[false, <reason>]`;
 * without write access even `list` is a 403. `add` takes `replace` as its third argument.
 */
export const VIRTUAL_LIBRARY_TARGETS: readonly WriteTarget[] = [
  ...onBothServers(command(VIRTUAL_LIBRARIES, "list")),
  command(VIRTUAL_LIBRARIES, "add", "Probe", "tags:Fantasy", false),
  command(VIRTUAL_LIBRARIES, "add", "Probe", "tags:History", false),
  command(VIRTUAL_LIBRARIES, "add", "Probe", "tags:History", true),
  // a one-word name needs no quotes
  { method: "GET", target: search("vl:Probe") },
  command(VIRTUAL_LIBRARIES, "rename", "Probe", "Probe renamed"),
  command(VIRTUAL_LIBRARIES, "rename", "Probe renamed", "Leisure reading"),
  command(VIRTUAL_LIBRARIES, "rename", "NoSuchName", "Other"),
  command(VIRTUAL_LIBRARIES, "remove", "Probe renamed"),
  command(VIRTUAL_LIBRARIES, "remove", "NoSuchName"),
  command(VIRTUAL_LIBRARIES, "add", "Probe template", 'template:"{title}#@#:t:a"', false),
  command(VIRTUAL_LIBRARIES, "add", "Probe broken", "(tags:detective", false),
  command(VIRTUAL_LIBRARIES, "add", "Probe unknown", 'search:"=NoSuchName"', false),
  // the refusals without write access, each with a body of its own
  { ...command(VIRTUAL_LIBRARIES, "add", "Refused", "tags:x", false), server: "read-only" },
  { ...command(VIRTUAL_LIBRARIES, "rename", "Refused", "Other"), server: "read-only" },
  { ...command(VIRTUAL_LIBRARIES, "remove", "Refused"), server: "read-only" },
];
