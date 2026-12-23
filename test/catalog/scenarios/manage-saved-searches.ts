// Catalog scenarios of calibre_manage_saved_searches; the order is the one the catalog property takes (its first is used).
import { definitionCallDigest, issueBinding } from "../../../src/domain/write/confirmation.js";
import { FakeContentServer } from "../../fakes/fake-content-server.js";
import { FakeSigner } from "../../fakes/fake-signer.js";
import { CLOCK_NOW } from "../../helpers.js";
import { MY, myBooks, NOTHING, WRITES_ON } from "../shelves.js";
import type { Scenario } from "./scenario.js";

const RUST = 'tags:"=Rust"';
const LONG = Array.from({ length: 60 }, (_, id) => `id:${id}`).join(" or ");

/** My_Books with Rust, a Saved search and a Virtual library that name it, a long one, and one Calibre cannot run. */
const namedShelf = () =>
  new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    matches: { [myBooks.id]: { [RUST]: [42] } },
    savedSearches: {
      [myBooks.id]: { Broken: 'search:"=Removed"', Fresh: 'search:"=Rust" and rating:>=4', Long: LONG, Rust: RUST },
    },
    virtualLibraries: { [myBooks.id]: { Systems: 'search:"=Rust" or tags:"=C"' } },
  });

const removalConfirmation = issueBinding(
  new FakeSigner(),
  {
    purpose: "remove_saved_search",
    shape: "definition",
    libraryId: myBooks.id,
    call: definitionCallDigest(new FakeSigner(), "rust"),
    name: "Rust",
    expression: RUST,
  },
  CLOCK_NOW,
).token;

const base = { tool: "calibre_manage_saved_searches", settings: WRITES_ON, server: namedShelf, logged: MY };

export const manageSavedSearchesScenarios: Scenario[] = [
  { ...base, title: "the list, one of them broken and one long", args: { action: "list" } },
  {
    ...base,
    title: "a created one that finds no Book, with a Search hint",
    args: { action: "save", name: "Kafka", expression: "tagz:kafka", library_id: "My_Books" },
  },
  {
    ...base,
    title: "a replaced one, its old expression long",
    args: { action: "save", name: "Long", expression: RUST, library_id: "My_Books" },
  },
  {
    ...base,
    title: "an in-band Preview of a removal, with what names it",
    args: { action: "remove", name: "Rust", library_id: "My_Books" },
  },
  {
    ...base,
    title: "a removal confirmed in-band",
    args: { action: "remove", name: "Rust", confirmation: removalConfirmation },
  },
  {
    ...base,
    title: "an expression that names a Saved search the Library lacks",
    args: { action: "save", name: "Go", expression: 'search:"=Rustt"', library_id: "My_Books" },
  },
  { ...base, title: "a new_name, which it does not take", args: { action: "save", new_name: "Go" }, logged: NOTHING },
];
