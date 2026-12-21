/*@ The Reader state (#719, ADR-0051, GLOSSARY): what the Reader tells the model through
   ui/update-model-context of where the human is and what they selected, once they pause. Book text goes
   only inside an Untrusted fence built as the server's is (src/domain/book-text/untrusted-fence.ts);
   test/tools/widgets/reader-state.test.ts compares the two. A fragment of the Reader's IIFE. @*/
  /* ================= the Reader state ================= */
  var STATE_PAUSE_MS = 1000; // told once nothing has changed for this long: not every page turned or mouse move
  var MAX_SELECTED = 2000; // characters of a selection the model gets
  var AROUND_SELECTED = 200; // and of the page before and after it
  var LONG_VALUE = __LONG_VALUE__; // a title over this many characters is fenced, as in a tool result
  var FENCE_LEGEND = __FENCE_LEGEND__;
  var opened = null; // what calibre_show_book said: the Library, the Book, and the place it opened
  var pageStarts = []; // where each PDF page starts in the Book text, once calibre_reader has answered
  var selected = null; // the text the human selected on the shown page, with what stands around it
  var noticed = null; // the state after the last change, as JSON
  var told = null; // the one the model has
  var telling = null; // the timer of the pause

  /** `text` without the server's Untrusted fence around it. */
  function unfenced(text) {
    var inside = /^\[untrusted ([0-9a-f]+)\]\n([\s\S]*)\n\[\/untrusted \1\]$/.exec(text);
    return inside ? inside[2] : text;
  }

  /** Keeps what the result says of the Book and its place; the text lines say it on a host that strips structuredContent. */
  function rememberOpened(res, page) {
    var sc = (res && res.structuredContent) || {};
    var text = textOfResult(res);
    // Book text (a long title or author, the section, the quote) may read like one of our lines, so they are read without it
    var ours = text.replace(/\[untrusted ([0-9a-f]+)\]\n[\s\S]*?\n\[\/untrusted \1\]/g, "");
    var library = /^Showing in the Reader, Library (.*):$/m.exec(ours);
    var book = /^- Book (\d+):/m.exec(ours);
    var start = /^PDF page \d+ of \d+\. Its text runs from offset (\d+) /m.exec(ours);
    // a title is one line, so none of them can stand for a label and a fence under it
    var section = /^Section:\n(\[untrusted ([0-9a-f]+)\]\n[\s\S]*?\n\[\/untrusted \2\])$/m.exec(text);
    opened = {
      library: sc.library_id || (library && library[1]),
      id: sc.book_id || (book && Number(book[1])),
      title: sc.title ? unfenced(sc.title) : null, // the text line cuts it: calibre_reader gives it whole
      page: page,
      start: typeof sc.page_start === "number" ? sc.page_start : start && Number(start[1]),
      section: sc.section ? unfenced(sc.section) : section && unfenced(section[1])
    };
  }

  /** What the model is to know, as plain values: two equal ones are the same state. */
  function readerState() {
    var here = shownPage === opened.page; // of any other page only calibre_reader knows the place
    var start = pageStarts[shownPage - 1];
    var section = sections.length ? currentSection() : null;
    return {
      page: shownPage,
      start: start !== undefined ? start : here ? opened.start : null,
      title: opened.title,
      section: section ? section.title : !sections.length && here ? opened.section : null,
      search: found && {
        text: found.typed,
        total: found.hits.length,
        at: found.hits.indexOf(found.current) + 1,
        done: found.scanned >= pdf.numPages
      },
      highlight: highlight && { page: highlight.page, status: el("reader").dataset.highlight },
      selected: selected
    };
  }

  /** Called after every change: one that changes the state starts the pause again. */
  function noteState() {
    if (!shownPage) return; // no page yet
    var now = JSON.stringify(readerState());
    if (now === noticed) return;
    noticed = now;
    clearTimeout(telling);
    telling = setTimeout(tellState, STATE_PAUSE_MS);
  }

  function tellState() {
    if (noticed === told) return; // the human is back where they were
    if (typeof crypto === "undefined") return; // no nonce, no fence: Book text never goes out without one
    told = noticed;
    var content = [{ type: "text", text: stateText(JSON.parse(noticed), freshFence()) }];
    // a host that does not take it costs the model the state, the human nothing
    rpcRequest("ui/update-model-context", { content: content }).catch(function () {});
  }

  /** The server's Untrusted fence with a nonce of its own: puts a text inside, every copy of the nonce in it replaced. */
  function freshFence() {
    var nonce = Array.from(crypto.getRandomValues(new Uint8Array(4)), function (byte) {
      return byte.toString(16).padStart(2, "0");
    }).join("");
    var copies = new RegExp(nonce, "gi");
    return function (text) {
      return "[untrusted " + nonce + "]\n" + text.replace(copies, "?") + "\n[/untrusted " + nonce + "]";
    };
  }

  function stateText(state, fence) {
    var title = state.title && state.title.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim();
    var long = !!title && Array.from(title).length > LONG_VALUE;
    var lines = ["- Book " + opened.id + (title ? ": " + (long ? fence(title) : title) : "")];
    lines.push(
      "PDF page " + state.page + " of " + pdf.numPages + "." +
        (state.start === null ? "" : " calibre_read_book with format=PDF and offset=" + state.start + " reads it.")
    );
    if (state.section) lines.push("Section:", fence(state.section));
    else lines.push("Section: not known."); // no Outline, not here yet, or a page before its first section
    lines.push(searchLine(state.search), highlightLine(state.highlight));
    if (state.selected) lines = lines.concat(selectedLines(state.selected, fence));
    else lines.push("Selected text: none.");
    var fenced = long || state.section || state.selected;
    return ["Reader state, Library " + opened.library + ": where the human is in the Reader now. It replaces any earlier one."]
      .concat(fenced ? [FENCE_LEGEND] : [], lines)
      .join("\n");
  }

  /** The words are the human's own, so they need no fence; quoted, a line break in them stays inside. */
  function searchLine(search) {
    if (!search) return "Search: none.";
    var matches = search.total ? "match " + search.at + " of " + search.total : "no matches";
    var end = search.done ? "." : " so far: not every PDF page has been searched.";
    return "Search: " + JSON.stringify(search.text) + ", " + matches + end;
  }

  function highlightLine(highlight) {
    if (!highlight) return "Highlight: none.";
    var page = "PDF page " + highlight.page;
    if (highlight.status === "found") return "Highlight: marked on " + page + ".";
    if (highlight.status === "not found") return "Highlight: not found on " + page + ".";
    if (highlight.status === "not marked") return "Highlight: " + page + " holds it, but the Reader could not mark it.";
    return "Highlight: not known yet whether " + page + " holds it."; // the page's text has not been read
  }

  function selectedLines(chosen, fence) {
    var cut = chosen.total > MAX_SELECTED ? ", the first " + MAX_SELECTED + " of its " + chosen.total + " characters" : "";
    var lines = ["Selected text" + cut + ":", fence(chosen.text)];
    if (chosen.before) lines.push("Before it on the PDF page:", fence(chosen.before));
    if (chosen.after) lines.push("After it on the PDF page:", fence(chosen.after));
    return lines;
  }

  /** What the human selected in the shown page's text layer; null for nothing, or for text outside it. */
  function readSelection() {
    var selection = window.getSelection();
    if (!layer || layer.page !== shownPage || !selection.rangeCount) return null;
    var whole = document.createRange(); // the page's text
    whole.selectNodeContents(layer.text);
    var range = selection.getRangeAt(0).cloneRange();
    // a selection that runs in from the header or out past the page keeps the page's own part
    if (range.compareBoundaryPoints(range.START_TO_START, whole) < 0) range.setStart(whole.startContainer, whole.startOffset);
    if (range.compareBoundaryPoints(range.END_TO_END, whole) > 0) range.setEnd(whole.endContainer, whole.endOffset);
    var chars = Array.from(textIn(range));
    if (!chars.join("").trim()) return null;
    var before = whole.cloneRange();
    before.setEnd(range.startContainer, range.startOffset);
    var after = whole.cloneRange();
    after.setStart(range.endContainer, range.endOffset);
    return {
      text: chars.slice(0, MAX_SELECTED).join(""),
      total: chars.length,
      before: Array.from(textIn(before)).slice(-AROUND_SELECTED).join(""),
      after: Array.from(textIn(after)).slice(0, AROUND_SELECTED).join("")
    };
  }

  /** The range's text as printed: pdf.js ends a line with a <br>, which Range.toString() leaves out, gluing two words. */
  function textIn(range) {
    var walk = function (node) {
      if (node.nodeType === 3) return node.data;
      return node.nodeName === "BR" ? "\n" : Array.from(node.childNodes, walk).join("");
    };
    return walk(range.cloneContents());
  }

  // captured, since the event is fired at the document and need not bubble to the window
  window.addEventListener("selectionchange", function () {
    selected = readSelection();
    noteState();
  }, true);

