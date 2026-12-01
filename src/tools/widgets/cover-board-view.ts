// The Cover board view (ADR-0012): a grid of the covers of the Books calibre_find_books listed, in the
// order the model saw them. It resolves the result's Widget handle with calibre_cover_board; a click
// opens the Book in Calibre's web UI. Titles are set as text, never as markup.
import { viewPage } from "./bridge.js";

const CSS = String.raw`
.heading { color: var(--muted); padding: 8px 8px 0; margin: 0; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 10px; padding: 8px; }
.book { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.book .title, .book .authors { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;

const JS = String.raw`
function tile(book, cover) {
  var button = calibre.el("button", "link book");
  button.title = book.title;
  if (cover) {
    var img = calibre.el("img", "cover");
    img.alt = book.title;
    img.src = cover;
    button.append(img);
  } else {
    button.append(calibre.el("div", "cover placeholder", book.title));
  }
  button.append(calibre.el("div", "title", book.title), calibre.el("div", "authors", book.authors.join(", ")));
  button.addEventListener("click", function () { calibre.openLink(book.link); });
  return button;
}

function render(result) {
  var board = result && result.structuredContent;
  if (!board || result.isError) { calibre.status("The cover board could not be loaded."); return; }
  var covers = calibre.images(result);
  var next = 0;
  var grid = calibre.el("div", "grid");
  board.books.forEach(function (book) { grid.append(tile(book, book.has_cover ? covers[next++] : undefined)); });
  var heading = (board.label ? board.label + " · " : "") + board.books.length + " in " + board.library_id;
  document.getElementById("main").replaceChildren(calibre.el("p", "heading", heading), grid);
}

calibre.start(
  function (handle) {
    calibre.callTool("calibre_cover_board", { handle: handle }).then(render, function () {
      calibre.status("The cover board could not be loaded.");
    });
  },
  function () { document.getElementById("main").replaceChildren(); calibre.reportSize(); },
);
`;

/** The Cover board's HTML, served as `ui://calibre/cover-board.html`. */
export const COVER_BOARD_HTML = viewPage({ title: "Cover board", css: CSS, js: JS });
