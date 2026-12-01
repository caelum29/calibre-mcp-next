// The Book card view (ADR-0012): one Book's cover, details and a download button per Format, beside a
// calibre_get_book result. It resolves the result's Widget handle with calibre_book_card; the links
// open in the user's browser, which asks for the Content Server's login itself. Text, never markup.
import { viewPage } from "./bridge.js";

const CSS = String.raw`
.card { display: grid; grid-template-columns: 120px 1fr; gap: 14px; padding: 10px; }
.card .title { font-size: 15px; }
.facts { margin: 6px 0; display: grid; grid-template-columns: max-content 1fr; gap: 2px 10px; }
.facts dt { color: var(--muted); }
.facts dd { margin: 0; }
.actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.actions button { border: 1px solid var(--line); border-radius: 6px; padding: 4px 10px; background: var(--tile); color: var(--fg); cursor: pointer; }
`;

const JS = String.raw`
function fact(list, name, value) {
  if (value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) return;
  list.append(calibre.el("dt", "", name), calibre.el("dd", "", Array.isArray(value) ? value.join(", ") : String(value)));
}

function action(label, url) {
  var button = calibre.el("button", "", label);
  button.addEventListener("click", function () { calibre.openLink(url); });
  return button;
}

function render(result) {
  var card = result && result.structuredContent;
  if (!card || result.isError) { calibre.status("The book card could not be loaded."); return; }
  var book = card.book;
  var cover = calibre.images(result)[0];
  var side = cover ? calibre.el("img", "cover") : calibre.el("div", "cover placeholder", book.title);
  if (cover) { side.src = cover; side.alt = book.title; }
  var facts = calibre.el("dl", "facts");
  fact(facts, "Series", book.series ? book.series.name + " #" + book.series.index : null);
  fact(facts, "Tags", book.tags);
  fact(facts, "Rating", book.rating === null ? null : book.rating + " / 5");
  fact(facts, "Publisher", book.publisher);
  fact(facts, "Published", book.published ? book.published.slice(0, 10) : null);
  fact(facts, "Library", card.library_id);
  var actions = calibre.el("div", "actions");
  actions.append(action("Open in Calibre", card.link));
  card.downloads.forEach(function (d) { actions.append(action("Download " + d.format, d.url)); });
  var body = calibre.el("div", "");
  body.append(calibre.el("div", "title", book.title), calibre.el("div", "authors", book.authors.join(", ")), facts, actions);
  var root = calibre.el("div", "card");
  root.append(side, body);
  document.getElementById("main").replaceChildren(root);
}

calibre.start(
  function (handle) {
    calibre.callTool("calibre_book_card", { handle: handle }).then(render, function () {
      calibre.status("The book card could not be loaded.");
    });
  },
  function () { document.getElementById("main").replaceChildren(); calibre.reportSize(); },
);
`;

/** The Book card's HTML, served as `ui://calibre/book-card.html`. */
export const BOOK_CARD_HTML = viewPage({ title: "Book card", css: CSS, js: JS });
