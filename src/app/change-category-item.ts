// Use-case: rename or remove one Category item on every Book that carries it (#240, ADR-0037), behind
// calibre_rename_category_item and calibre_remove_category_item. A call without a Confirmation finds the
// Books and makes the Preview; a call with an accepted one finds them again: the same Books get one
// `items` write, other Books a new Preview. One read checks a lost answer (ADR-0027). Domain + ports only.
import type { BookSnapshot } from "../domain/book/book.js";
import { webUiLink } from "../domain/book/book-details.js";
import { isTemplateSearch, isWholeExpression } from "../domain/book/search-expression.js";
import { searchHintsOf } from "../domain/book/search-hints-of.js";
import { templateSearchRefused, type ContentServerError } from "../domain/content-server/content-server-error.js";
import { carriersQuery, type CategoryField } from "../domain/library/category-item.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { BoundToOtherLibrary } from "../domain/library/library-choice.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { authorRenameOf, isAuthorRename, leavesOtherBooks } from "../domain/write/author-rename.js";
import {
  canonicalItemChange,
  namesBuiltIn,
  planItemChange,
  supportedField,
  type ItemAction,
  type ItemChangeCall,
  type ItemChangeInvalid,
  type ItemChangePlan,
} from "../domain/write/category-item-change.js";
import {
  changesCase,
  itemChangeOf,
  isItemChanged,
  itemsCommandOf,
  LISTED_BOOKS,
  listedBook,
  type AuthorRenamePreview,
  type CategoryItemNotFound,
  type ItemChange,
  type ItemChangeReport,
  type ItemChangeUnconfirmed,
} from "../domain/write/category-item-report.js";
import {
  callDigest,
  carriersHeld,
  issueBinding,
  OTHER_CALL,
  readBinding,
  type ConfirmationRefused,
} from "../domain/write/confirmation.js";
import type { CategoryItems } from "./ports/category-items.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { LibraryResolutionError, LibraryResolver } from "./ports/library-resolver.js";
import type { Clock, Settings, Signer } from "./ports/runtime.js";

type ChangeCategoryItemServer = Pick<ContentServer, "bookSummaries" | "search" | "searchTerms">;

/** The ports changeCategoryItem reads, writes and signs through. */
export interface ChangeCategoryItemPorts {
  server: ChangeCategoryItemServer;
  writes: Pick<ContentServerWrites, "changeCategoryItem">;
  libraries: LibraryResolver;
  /** The Library's spelling of the item and of its new name (ADR-0039). */
  items: CategoryItems;
  signer: Signer;
  clock: Clock;
  /** The Content Server URL, for the web UI links (ADR-0003 point 5). */
  settings: Pick<Settings, "serverUrl">;
}

/** One call: the change, its Library, and the human's answer to a Preview. */
export interface ChangeCategoryItemRequest extends ItemChangeCall {
  /** Library ID or display name; omitted = the only Library or the Confirmation's (ADR-0026). */
  library?: string | undefined;
  /** The Confirmation token of the Preview and whether the human accepted it; absent = make a Preview. */
  confirmation?: { token: string; accepted: boolean } | undefined;
}

/** Why a change fails once its Library is resolved. */
type ChangeFailure = ContentServerError | ItemChangeInvalid | CategoryItemNotFound | ItemChangeUnconfirmed;

/** Every way the call can fail; after the Library is resolved, a failure names it (#138). */
export type ChangeCategoryItemError =
  | ItemChangeInvalid
  // A Confirmation bound to another Library is refused as other_call, in the Confirmation's terms.
  | Exclude<LibraryResolutionError, BoundToOtherLibrary>
  | ConfirmationRefused
  | InLibrary<ChangeFailure>;

type Outcome<E> = Promise<Result<ItemChangeReport, E>>;

/** The purpose of each action's Confirmation, so a remove's never renames. */
const PURPOSES = {
  rename: "rename_category_item",
  remove: "remove_category_item",
} as const satisfies Record<ItemAction, string>;

/** A checked call with the digest its Confirmation binds. */
interface DigestedPlan {
  plan: ItemChangePlan;
  call: string;
}

/** Preview the change `request` asks for, or apply the one its Confirmation accepted. */
export async function changeCategoryItem(
  ports: ChangeCategoryItemPorts,
  request: ChangeCategoryItemRequest,
): Outcome<ChangeCategoryItemError> {
  // Checked before any request, so a refused call never reaches the Content Server.
  const checked = checkedPlan(ports.settings.serverUrl, request);
  if (!checked.ok) return checked;
  const plan = checked.value;
  const digested = { plan, call: callDigest(ports.signer, { change: canonicalItemChange(plan) }) };
  const { library: requested, confirmation } = request;
  if (confirmation) return answered(ports, digested, { library: requested, confirmation });
  // A write may not fall back on the Default Library while more than one is served (ADR-0026).
  const library = await ports.libraries.resolve({ requested, purpose: "write" });
  if (!library.ok) return library;
  return inLibrary(library.value, await preview({ ports, libraryId: library.value }, digested));
}

/** The plan of a call that needs no Library to be refused: its names, its query and a built-in Field's separator. */
function checkedPlan(
  url: string,
  request: ItemChangeCall,
): Result<ItemChangePlan, ItemChangeInvalid | ContentServerError> {
  const planned = planItemChange(request);
  if (!planned.ok) return planned;
  const plan = planned.value;
  const refused = plan.query === undefined ? undefined : queryRefused(url, plan.query);
  if (refused) return err(refused);
  const field = namesBuiltIn(plan) ? supportedField(plan, []) : undefined;
  return field?.ok === false ? field : planned;
}

/** A query that can run code in Calibre (#172), or would not mean the same beside the item's own search. */
function queryRefused(url: string, query: string): ContentServerError | undefined {
  if (isTemplateSearch(query)) return templateSearchRefused(url, query);
  if (isWholeExpression(query)) return undefined;
  return { code: "invalid_query", retryable: false, url, query, reason: "its quotes or parentheses do not close" };
}

/** The human's answer to an earlier Preview, and the Library the call names. */
interface HumanAnswer {
  library?: string | undefined;
  confirmation: { token: string; accepted: boolean };
}

/** A call that brings the human's answer: the accepted change, a new Preview, or the human's no. */
async function answered(
  ports: ChangeCategoryItemPorts,
  digested: DigestedPlan,
  { library: requested, confirmation }: HumanAnswer,
): Outcome<ChangeCategoryItemError> {
  const { plan, call } = digested;
  const read = readBinding(ports.signer, confirmation.token, {
    purpose: PURPOSES[plan.action],
    call,
    now: ports.clock.now(),
  });
  if (!read.ok) return read;
  const binding = read.value;
  // The Confirmation names its Library, so the confirming call counts as naming it (ADR-0026).
  const library = await ports.libraries.resolve({ requested, boundLibraryId: binding.libraryId, purpose: "write" });
  if (!library.ok) return library.error.code === "bound_to_other_library" ? err(OTHER_CALL) : err(library.error);
  if (!confirmation.accepted) return ok({ outcome: "declined", libraryId: library.value, plan });
  const scope = { ports, libraryId: library.value };
  const found = await findChange(scope, plan);
  if (!found.ok) return inLibrary(library.value, found);
  const { change, bookIds } = found.value;
  // Renamed to the new name since the Preview: reportFound says there is nothing to change.
  const held = change.newName !== change.item && carriersHeld(ports.signer, binding, bookIds);
  const done = held
    ? await apply(scope, found.value)
    : // The human's yes was for other Books: they are shown these, and nothing is written (ADR-0037).
      await reportFound(scope, found.value, { ...digested, changedSincePreview: true });
  return inLibrary(library.value, done);
}

/** The ports and the Library a call resolved: what every step after the resolution works in. */
interface Scope {
  ports: ChangeCategoryItemPorts;
  libraryId: string;
}

async function preview(scope: Scope, digested: DigestedPlan): Outcome<ChangeFailure> {
  const found = await findChange(scope, digested.plan);
  return found.ok ? reportFound(scope, found.value, { ...digested, changedSincePreview: false }) : found;
}

/** The change as the Library spells it, and every Book it reaches now. */
interface FoundChange {
  change: ItemChange;
  /** In Calibre's default order. */
  bookIds: number[];
  /** Books that carry the item outside the query. */
  otherBookCount: number;
}

/** The item in the Library, its new name's item, and the Books the change reaches. */
async function findChange(
  scope: Scope,
  plan: ItemChangePlan,
): Promise<Result<FoundChange, ContentServerError | ItemChangeInvalid | CategoryItemNotFound>> {
  const named = await fieldOf(scope, plan);
  if (!named.ok) return named;
  const field = named.value;
  const item = await scope.ports.items.lookup(scope.libraryId, { field, name: plan.item });
  if (!item.ok) return item;
  // Nothing to search further: no Book of the Library carries it.
  if (item.value.bookCount === 0) return notFound(plan, 0);
  // A change of case finds the item itself under its new name: there is nothing to merge with.
  const name = changesCase(plan) ? undefined : plan.newName;
  const target = name === undefined ? undefined : await scope.ports.items.lookup(scope.libraryId, { field, name });
  if (target?.ok === false) return target;
  const change = itemChangeOf(scope.libraryId, { ...plan, field }, { item: item.value, target: target?.value });
  const carriers = await carriersOf(scope, change);
  if (!carriers.ok) return carriers;
  const bookIds = carriers.value;
  // The two searches run one after the other, so a Book can come between them.
  const otherBookCount = Math.max(0, item.value.bookCount - bookIds.length);
  if (bookIds.length > 0) return ok({ change, bookIds, otherBookCount });
  return notFound(plan, otherBookCount, await queryHints(scope, change, 0));
}

const notFound = ({ field, item }: ItemChangePlan, elsewhere: number, hints: { hints?: string[] } = {}) =>
  err<CategoryItemNotFound>({ code: "category_item_not_found", field, item, elsewhere, ...hints });

/**
 * The Search hints of the query that limits the change (#639), as the field a report carries. Filler words
 * stay unhinted, as for any write Selection. They are output only, so the Confirmation never binds them.
 */
async function queryHints(
  { ports, libraryId }: Scope,
  { query }: ItemChange,
  total: number,
): Promise<{ hints?: string[] }> {
  if (query === undefined) return {};
  const hints = await searchHintsOf(ports.server, { libraryId, query, total }, { fillerWords: false });
  return hints.length > 0 ? { hints } : {};
}

/** The call's Field; a name that is no built-in one is looked for among the Library's custom columns. */
async function fieldOf(
  { ports, libraryId }: Scope,
  plan: ItemChangePlan,
): Promise<Result<CategoryField, ContentServerError | ItemChangeInvalid>> {
  if (namesBuiltIn(plan)) return supportedField(plan, []);
  // Every Book's metadata holds every custom column of its Library, so any one Book tells them.
  const any = await ports.server.search(libraryId, "", { offset: 0, limit: 1 });
  if (!any.ok) return any;
  const read = await ports.server.bookSummaries(libraryId, any.value.bookIds);
  return read.ok ? supportedField(plan, read.value[0]?.customFields ?? []) : read;
}

/** Ids per page of the carrier search. */
const CARRIERS_PAGE = 1000;

/** The ids of every Book the change reaches, every page of them: there is no cap (ADR-0037). */
async function carriersOf(
  { ports, libraryId }: Scope,
  { field, item, query }: ItemChange,
): Promise<Result<number[], ContentServerError>> {
  const search = carriersQuery({ field, name: item }, query);
  const ids: number[] = [];
  for (;;) {
    // Sequential on purpose: each page starts where the last one ended.
    const page = await ports.server.search(libraryId, search, { offset: ids.length, limit: CARRIERS_PAGE });
    if (!page.ok) return page;
    ids.push(...page.value.bookIds);
    // An empty page ends it too: the search found fewer Books while it was paged.
    if (page.value.bookIds.length === 0 || ids.length >= page.value.total) return ok(ids);
  }
}

/** The Preview of a found change with its signed Confirmation, or that the item has the new name already. */
async function reportFound(
  { ports, libraryId }: Scope,
  { change, bookIds, otherBookCount }: FoundChange,
  { plan, call, changedSincePreview }: DigestedPlan & { changedSincePreview: boolean },
): Outcome<ContentServerError> {
  if (change.newName === change.item) return ok({ outcome: "nothing_to_change", change });
  const read = await carriersRead({ ports, libraryId }, change, { bookIds, otherBookCount });
  if (!read.ok) return read;
  const { first, authorRename } = read.value;
  const binding = { purpose: PURPOSES[plan.action], shape: "carriers", libraryId, call, bookIds } as const;
  const issued = issueBinding(ports.signer, binding, ports.clock.now());
  return ok({
    outcome: "preview",
    change,
    bookCount: bookIds.length,
    books: first.map((book) => listedBook(ports.settings.serverUrl, libraryId, book)),
    otherBookCount,
    ...(plan.query !== undefined && change.query === undefined && { ignoredQuery: plan.query }),
    ...(authorRename && { authorRename }),
    ...(await queryHints({ ports, libraryId }, change, bookIds.length)),
    changedSincePreview,
    confirmation: issued.token,
    expiresAt: new Date(issued.expiresAt).toISOString(),
  });
}

/** The listed Books of a Preview, and for an author rename what it does to every Book it reaches. */
interface CarriersRead {
  first: BookSnapshot[];
  authorRename?: AuthorRenamePreview;
}

/** The first Books to list; for an author, every Book's authors, read in batches: there is no cap (ADR-0037). */
async function carriersRead(
  { ports, libraryId }: Scope,
  change: ItemChange,
  { bookIds, otherBookCount }: Pick<FoundChange, "bookIds" | "otherBookCount">,
): Promise<Result<CarriersRead, ContentServerError>> {
  const listed = bookIds.slice(0, LISTED_BOOKS);
  if (!isAuthorRename(change)) {
    const first = await ports.server.bookSummaries(libraryId, listed);
    return first.ok ? ok({ first: first.value }) : first;
  }
  const split = leavesOtherBooks(change.query, otherBookCount);
  const carriers = await summariesInBatches({ ports, libraryId }, bookIds);
  if (!carriers.ok) return carriers;
  // In Calibre's order, as the search found them: the first moved Book is the first one listed.
  const byId = new Map(carriers.value.map((book) => [book.id, book]));
  const ordered = bookIds.flatMap((id) => byId.get(id) ?? []);
  const rename = authorRenameOf({ ...change, split }, ordered);
  const moved = rename.firstMovedId;
  const link = moved === undefined ? {} : { firstMovedLink: webUiLink(ports.settings.serverUrl, libraryId, moved) };
  return ok({ first: ordered.filter((book) => listed.includes(book.id)), authorRename: { ...rename, ...link } });
}

/** Ids per Book summaries read: keeps each request's URL short. */
const SUMMARY_BATCH = 100;

/** The Books of `ids` that exist, a batch at a time, never one request per Book. */
async function summariesInBatches(
  { ports, libraryId }: Scope,
  ids: readonly number[],
): Promise<Result<BookSnapshot[], ContentServerError>> {
  const books: BookSnapshot[] = [];
  for (let at = 0; at < ids.length; at += SUMMARY_BATCH) {
    // Sequential on purpose: one request at a time on the Content Server.
    const batch = await ports.server.bookSummaries(libraryId, ids.slice(at, at + SUMMARY_BATCH));
    if (!batch.ok) return batch;
    books.push(...batch.value);
  }
  return ok(books);
}

/** The accepted change: one `items` write, and when no answer came, one read of the item (ADR-0027). */
async function apply(
  scope: Scope,
  { change, bookIds }: FoundChange,
): Outcome<ContentServerError | ItemChangeUnconfirmed> {
  const sent = await scope.ports.writes.changeCategoryItem(scope.libraryId, itemsCommandOf(change));
  const applied = { outcome: "applied", change, bookIds } as const;
  if (sent.ok) return ok({ ...applied, bookCount: sent.value, confirmedByReRead: false });
  if (sent.error.code !== "write_unconfirmed") return sent;
  const bookCount = bookIds.length;
  return (await isApplied(scope, change))
    ? ok({ ...applied, bookCount, confirmedByReRead: true })
    : err({ ...sent.error, change, bookCount });
}

/** Whether one read finds the change applied; a failed read does not. */
async function isApplied({ ports, libraryId }: Scope, change: ItemChange): Promise<boolean> {
  const { field, item, query } = change;
  if (changesCase(change)) {
    // Both names find the item, so its spelling is what tells them apart.
    const now = await ports.items.lookup(libraryId, { field, name: item });
    return now.ok && isItemChanged(change, { spelling: now.value.spelling });
  }
  const search = carriersQuery({ field, name: item }, query);
  const left = await ports.server.search(libraryId, search, { offset: 0, limit: 1 });
  return left.ok && isItemChanged(change, { carriers: left.value.total });
}

/** changeCategoryItem bound to its ports: what both tools inject (ADR-0021). */
export type ChangeCategoryItem = (request: ChangeCategoryItemRequest) => Outcome<ChangeCategoryItemError>;

/** Binds changeCategoryItem to its ports; the Write module calls it through provideOverPorts. */
export const createChangeCategoryItem =
  (ports: ChangeCategoryItemPorts): ChangeCategoryItem =>
  (request) =>
    changeCategoryItem(ports, request);

/** DI token for {@link ChangeCategoryItem}. */
export const CHANGE_CATEGORY_ITEM = Symbol("ChangeCategoryItem");
