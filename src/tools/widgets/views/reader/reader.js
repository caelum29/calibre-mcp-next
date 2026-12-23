/*@ Reader JS (#714, ADR-0051): host handshake, the PDF's bytes through calibre_reader_bytes, one page at a
   time drawn by pdf.js (the pdfjsLib global of the script before this one), and from calibre_reader the header,
   the Outline sidebar and the place to open (#716, #778), search, zoom, the pane and the failure messages
   (#717), the quote marked on the page it opened (#718), and in chat a short window on the page until "Show
   more" (#787). Of calibre_show_book's result it reads the Handle
   alone (ADR-0054). What it tells the model of all this is in reader-state.js (#719). No innerHTML, no console;
   every text lands via textContent. @*/
"use strict";
(function () {
// {{include ../shared/rpc.js}}
  var CHUNK = __CHUNK__; // the most one calibre_reader_bytes call serves
  var RESIZE_PAUSE_MS = 150;
  var el = function (id) { return document.getElementById(id); };
  var handle = null; // of the file calibre_show_book opened
  var answer = null; // what calibre_reader said of the Book and the place: the Reader does not open without it
  var loaded = null; // pdf.js's document, once it is open
  var pdf = null; // the same, once the Reader has both
  var unanswered = false; // calibre_reader failed
  var unopened = false; // the file's first chunk, or pdf.js on it, failed
  var shownPage = 0; // the page in the box; 0 until the PDF is open
  var drawing = null; // the pdf.js render under way
  var range = null; // pdf.js's transport: a chunk it asked for and did not get is handed to it by hand
  var lost = []; // ranges pdf.js asked for and did not get (it never asks twice): the retry button fetches them again
  var changed = false; // the Handle was refused (a file that changed): no retry, the Book has to be opened again
  var settled = false; // the shown page is drawn
  var ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]; // of the width of the view; 1 is "fit to width"
  var MAX_PIXELS = 16 * 1024 * 1024; // the largest canvas a page is drawn on
  var zoom = 1;
  var modes = []; // the display modes the host lists
  var displayMode = "inline";
  var texts = {}; // page number -> its text as the search reads it, once read
  var reading = {}; // page number -> the promise of texts[n]
  var found = null; // the search under way: its query, the matches in the order of the Book, the one shown
  var finding = 0; // which search the pages being read belong to: a newer one drops the older
  var layer = null; // the text layer of the page drawn: its page, its element, its spans and which of them carry marks
  var drawnWidth = 0;
  var pageHeight = 0; // of the page drawn
  var expanded = false; // "Show more" was pressed: the Reader is never short again
  var growing = false; // and the host has not yet made the frame taller for it
  var turned = false; // the page shown once is not the one shown now: the quote no longer says what the window shows
  var unseen = false; // the mark the window is for has moved, and is not yet brought into sight
  var sidebarOpen = false; // as the human left the Outline; the short view shows none
  var sections = []; // the sidebar's entries, each with the page its section starts on
  var picked = null; // the one the human clicked: it is the marked one while its page is shown
  var openedSection; // opened at an offset: the entry of the section holding it (null for none), undefined once the human turns the page or clicks
  var highlight = null; // the quote to mark, whether it is the Reader's own, the page it was opened on, where that page holds it (undefined until read, null if nowhere), and whether its status was settled

  window.addEventListener("message", function (ev) {
    if (ev.source !== window.parent) return; // only the host frame speaks to a view
    var m = ev.data;
    if (!m || m.jsonrpc !== "2.0") return;
    if (m.id !== undefined && m.method === undefined) {
      var p = pending[m.id];
      if (p) { delete pending[m.id]; if (m.error) p.reject(m.error); else p.resolve(m.result); }
      return;
    }
    if ((m.method === "ping" || m.method === "ui/resource-teardown") && m.id !== undefined) { rpcRespond(m.id, {}); return; }
    if (m.method === "ui/notifications/tool-result") { onToolResult((m.params && m.params.result) || m.params || {}); return; }
    if (m.method === "ui/notifications/tool-cancelled") { fail(); return; }
    if (m.method === "ui/notifications/host-context-changed") onHostContext((m.params && m.params.hostContext) || m.params);
  });

  /* ================= what a result says =================
     structuredContent on spec hosts, the text lines on a host that strips it (calibre-mcp #21). */
  function lastInText(res, re) {
    var all = Array.from(ownText(res).matchAll(re));
    return all.length ? all[all.length - 1][1] : null;
  }

  function textOfResult(res) {
    return ((res && res.content) || []).map(function (c) { return (c && c.type === "text" && c.text) || ""; }).join("\n");
  }

  /** The result's own lines: Book text (a long title or author, the section, the quote) may read like one, so its fences are left out. */
  function ownText(res) {
    return textOfResult(res).replace(/\[untrusted ([0-9a-f]+)\]\n[\s\S]*?\n\[\/untrusted \1\]/g, "");
  }

  /** The Handle is all the view takes from calibre_show_book's result: the rest it asks the server for (ADR-0054). */
  function onToolResult(res) {
    if (handle) return; // a view belongs to one call: the host sent its result again
    var sc = (res && res.structuredContent) || {};
    var token = sc.widget_handle || lastInText(res, /^Widget handle: (\S+)$/gm);
    if (!token) { fail(); return; }
    handle = token;
    // neither waits for the other
    askReader();
    openFile();
  }

  /** A call of ours that got no answer; `refused` for a file that changed or a Handle this server never issued, where asking again cannot help. */
  function refusal(res) {
    var e = new Error("no answer in the result");
    var said = ((res && res.content) || []).find(function (c) { return c && c.type === "text"; });
    e.refused = !!said && said.text.indexOf("[invalid_handle]") === 0;
    return e;
  }

  /* ================= the file's bytes ================= */
  async function readChunk(start, length) {
    var res = await rpcRequest("tools/call", { name: "calibre_reader_bytes", arguments: { handle: handle, start: start, length: length } });
    var block = ((res && res.content) || []).find(function (c) { return c && c.type === "resource"; });
    if (!block || res.isError) throw refusal(res);
    var sc = res.structuredContent || {};
    return {
      bytes: bytesOf(block.resource.blob),
      totalSize: sc.total_size || Number(lastInText(res, /^\d+ bytes from byte \d+ of (\d+):/gm))
    };
  }

  function bytesOf(base64) {
    return Uint8Array.from(atob(base64), function (c) { return c.charCodeAt(0); });
  }

  /** A range of the file as one array, whatever number of calls it takes: pdf.js joins chunks it misses into one range. */
  async function readRange(begin, end) {
    var starts = [];
    for (var at = begin; at < end; at += CHUNK) starts.push(at);
    var chunks = await Promise.all(starts.map(function (start) { return readChunk(start, Math.min(CHUNK, end - start)); }));
    var whole = new Uint8Array(end - begin);
    chunks.forEach(function (chunk, i) { whole.set(chunk.bytes, starts[i] - begin); });
    return whole;
  }

  /** pdf.js's image decoders and the two symbol fonts, inlined: the view loads nothing from the network. */
  class InlinedData {
    async fetch(wanted) {
      var base64 = JSON.parse(el("pdfData").textContent)[wanted.filename];
      if (!base64) throw new Error("not inlined: " + wanted.filename);
      return bytesOf(base64);
    }
  }

  async function openBook() {
    var first = await readChunk(0, CHUNK);
    range = new pdfjsLib.PDFDataRangeTransport(first.totalSize, first.bytes, first.bytes.length >= first.totalSize);
    range.requestDataRange = fetchRange;
    pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([el("pdfWorker").textContent], { type: "text/javascript" }));
    loaded = await pdfjsLib.getDocument({
      range: range,
      rangeChunkSize: CHUNK,
      disableStream: true, // else pdf.js waits for a stream and never fetches the rest in the background
      BinaryDataFactory: InlinedData
    }).promise;
    openReader();
  }

  /** Opens the file; a first chunk that fails for want of an answer gets the retry button. */
  function openFile() {
    openBook().catch(function (e) { unopened = true; fail(e); });
  }

  /** The Reader opens once it has the file and calibre_reader's answer: only then is a page drawn, or a state told. */
  function openReader() {
    if (!loaded || !answer || pdf) return;
    pdf = loaded;
    el("pageCount").textContent = String(pdf.numPages);
    if (highlight) highlight.page = Math.min(answer.page, pdf.numPages);
    el("pageNo").disabled = false;
    goTo(Math.min(picked ? picked.page : answer.page, pdf.numPages)); // a section clicked while the PDF loaded
  }

  /** One range for pdf.js; a range that fails is kept for the retry button, since pdf.js asks for it only once. */
  function fetchRange(begin, end) {
    return readRange(begin, end).then(
      function (bytes) { range.onDataRange(begin, bytes); },
      function (e) {
        if (!(e && e.refused)) lost.push({ begin: begin, end: end });
        fail(e);
      }
    );
  }

  function retryLost() {
    var wanted = lost;
    lost = [];
    Promise.all(wanted.map(function (r) { return fetchRange(r.begin, r.end); })).then(function () {
      if (!broken()) el("reader").dataset.state = pageState(); // a page that waited for them draws itself
    });
  }

  /** A part did not load: what needs it never comes until it is asked for again. */
  function missing() { return unanswered || unopened || lost.length > 0; }

  function broken() { return changed || missing(); }

  /** What the view shows of the page: the error while a part is missing, else loaded once the page is drawn. */
  function pageState() { return broken() ? "error" : settled ? "loaded" : "loading"; }

  /* ================= the header and the Outline ================= */
  function askReader() {
    rpcRequest("tools/call", { name: "calibre_reader", arguments: { handle: handle } })
      .then(showBook)
      .then(openReader)
      .catch(function (e) { unanswered = true; fail(e); });
  }

  function showBook(res) {
    var content = (res && res.content) || [];
    var block = content.find(function (c) { return c && c.type === "resource"; });
    if (!block || res.isError) throw refusal(res);
    var book = JSON.parse(block.resource.text.split("\n")[1]); // the line between the Untrusted fence's two
    el("title").textContent = book.title;
    el("authors").textContent = book.authors.join(", ");
    // both are cut to one line each, so the hint has them whole
    el("title").title = [book.title, book.authors.join(", ")].filter(Boolean).join("\n");
    var image = content.find(function (c) { return c && c.type === "image"; });
    if (image) {
      var img = document.createElement("img");
      img.alt = "";
      img.src = "data:" + image.mimeType + ";base64," + image.data;
      el("cover").appendChild(img); // over the placeholder
    }
    el("head").hidden = false;
    takeQuote(book);
    if (book.sections.length) showOutline(book.sections);
    if (book.offset !== null) openedSection = sections[book.section_index] || null;
    markSection();
    answer = book;
  }

  function showOutline(list) {
    var items = list.map(function (section) {
      var entry = document.createElement("button");
      entry.type = "button";
      entry.className = "entry";
      entry.textContent = section.title;
      entry.title = section.title;
      entry.dataset.level = String(section.level);
      entry.style.setProperty("--depth", String(section.level - 1));
      var at = { page: section.page, title: section.title, entry: entry };
      sections.push(at);
      entry.addEventListener("click", function () {
        openedSection = undefined;
        picked = at;
        goTo(at.page);
        if (!pdf) markSection(); // goTo marks nothing before the PDF is open
      });
      var item = document.createElement("li");
      item.appendChild(entry);
      return item;
    });
    el("sections").replaceChildren.apply(el("sections"), items);
    showView();
  }

  function openOutline(open) {
    sidebarOpen = open; // closed until the human asks: the page gets the width
    showView();
  }

  /** The section of the page: the one clicked, else the one holding the offset opened at, else the last one that starts on it or before. */
  function currentSection() {
    if (picked) return picked;
    if (openedSection !== undefined) return openedSection;
    var current = null;
    sections.forEach(function (s) { if (s.page <= shownPage) current = s; });
    return current;
  }

  function markSection() {
    if (shownPage && picked && picked.page !== shownPage) picked = null; // no page shown yet: the click still waits
    var current = currentSection();
    sections.forEach(function (s) { s.entry.setAttribute("aria-current", s === current ? "location" : "false"); });
    if (current) reveal(current.entry);
  }

  /** Scrolls the sidebar alone: scrollIntoView would move the host's page too. */
  function reveal(entry) {
    var list = el("sections");
    var top = entry.offsetTop;
    var bottom = top + entry.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }

  /* ================= one page at a time ================= */
  function goTo(page) {
    if (!pdf) return;
    if (Number.isInteger(page) && page >= 1 && page <= pdf.numPages && page !== shownPage) {
      if (shownPage) {
        openedSection = undefined; // the human turned the page
        turned = true;
      }
      shownPage = page;
      settled = false;
      selected = null;
      el("reader").dataset.state = pageState();
      draw().catch(fail);
    }
    el("pageNo").value = String(shownPage); // a number the Book has no page for goes back to the shown one
    el("prev").disabled = shownPage <= 1;
    el("next").disabled = shownPage >= pdf.numPages;
    markSection();
    noteState();
  }

  var drawCount = 0; // the newest draw: an older one that ends late leaves its page's text layer alone
  async function draw(onResize) {
    var wanted = shownPage;
    var mine = ++drawCount;
    var sheet = el("sheet");
    if (drawing) { drawing.cancel(); drawing = null; }
    drawnWidth = sheet.clientWidth;
    if (!drawnWidth) return; // the host has not laid the view out yet: the ResizeObserver draws it then
    var page = await pdf.getPage(wanted);
    if (wanted !== shownPage) return; // the human paged on while it loaded
    var viewport = page.getViewport({ scale: zoom * drawnWidth / page.getViewport({ scale: 1 }).width });
    // a canvas past MAX_PIXELS fails to draw in some browsers: a zoomed page is drawn less sharp instead
    var density = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (viewport.width * viewport.height)));
    var canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width * density);
    canvas.height = Math.floor(viewport.height * density);
    canvas.style.width = viewport.width + "px";
    canvas.style.height = viewport.height + "px";
    if (drawing) drawing.cancel(); // the same page at another width
    var render = drawing = page.render({ canvas: canvas, viewport: viewport, transform: [density, 0, 0, density, 0, 0] });
    try { await render.promise; } catch (e) { if (render !== drawing) return; throw e; } // cancelled by a later page
    if (render !== drawing) return;
    drawing = null;
    var text = document.createElement("div");
    text.className = "textLayer";
    var box = document.createElement("div");
    box.className = "page";
    box.style.setProperty("--total-scale-factor", String(viewport.scale));
    box.style.setProperty("--scale-round-x", "1px");
    box.style.setProperty("--scale-round-y", "1px");
    box.style.width = viewport.width + "px"; // a zoomed page is wider than the sheet, which scrolls to it
    box.appendChild(canvas);
    box.appendChild(text);
    if (!layer || layer.page !== wanted) sheet.scrollTop = 0; // a page turned to starts at its top
    layer = null; // the spans of the page it replaces are gone
    selected = null; // and what was selected in them
    sheet.replaceChildren(box);
    settled = true;
    el("reader").dataset.state = pageState();
    pageHeight = viewport.height;
    offerMore();
    markSection(); // the sidebar is as tall as the page, so only now can it be scrolled to the marked entry
    // without its text the page still reads as printed, so a failure here costs only the selection
    var spans = new pdfjsLib.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport: viewport });
    await spans.render().catch(function () {});
    if (mine !== drawCount) return;
    layer = { page: wanted, text: text, spans: spans.textDivs || [], marked: {}, mark: null, current: null };
    if (highlight && highlight.page === wanted && highlight.range === undefined) {
      // a page whose text cannot be read stays unknown: the next draw asks again
      await pageText(wanted).then(function (info) { highlight.range = locate(info); }, function () {});
      if (mine !== drawCount) return;
    }
    markHits();
    if (settleHighlight()) unseen = true;
    if (unseen || (isShort() && !onResize)) sight();
    else if (isShort()) reaim(); // a redrawn window has lost its place
    noteState();
  }

  /* ================= the highlight ================= */
  /** The quote calibre_reader answers, to mark on the page the Reader opens at: the model's, or (`own_quote`) the Book text at the offset. */
  function takeQuote(book) {
    var quote = book.quote || "";
    // the model's excerpt is cut with an ellipsis the page does not have; the Book text is as the page has it
    var words = book.own_quote ? quote : trimEllipsis(quote);
    var share = typeof book.offset_share === "number" ? book.offset_share : null;
    highlight = quote.trim() === "" ? null
      : { quote: words, own: book.own_quote === true, share: share, page: 0, range: undefined, settled: false }; // the page once open
  }

  /** How many characters at `at`, walking by `step`, are white space, `…` or a run of three or more dots. */
  function ellipsisSpan(text, at, step) {
    var n = 0;
    while (text.charAt(at + n * step) !== "" && at + n * step >= 0) {
      var ch = text.charAt(at + n * step);
      if (/[\s\u2026]/.test(ch)) { n += 1; continue; }
      var dots = 0;
      while (text.charAt(at + (n + dots) * step) === "." && at + (n + dots) * step >= 0) dots += 1;
      if (dots < 3) break;
      n += dots;
    }
    return n;
  }

  /** A Passage excerpt is cut with `…` (or `...`) at each end and the page has none there: the quote without them and the white space beside them; one inside stays. */
  function trimEllipsis(text) {
    var from = ellipsisSpan(text, 0, 1);
    var to = text.length - ellipsisSpan(text, text.length - 1, -1);
    return from >= to ? "" : text.slice(from, to);
  }

  /**
   * What a quote and a page's text are compared by (ADR-0054): letters and digits alone, NFKC and
   * case-folded. `from` and `to` say which characters of the text each character of the key stands for.
   */
  function keyOf(text) {
    var key = "", from = [], to = [];
    var unit = /\P{M}\p{M}*|\p{M}+/gu; // a letter with the marks on it, so that NFKC can compose them
    for (var m = unit.exec(text); m; m = unit.exec(text)) {
      // upper case first: it folds what lower case alone keeps apart, as "ß" and "SS"
      var folded = m[0].normalize("NFKC").toUpperCase().toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
      key += folded;
      for (var i = 0; i < folded.length; i += 1) { from.push(m.index); to.push(m.index + m[0].length); }
    }
    return { key: key, from: from, to: to };
  }

  /** Punctuation as the Reader compares it at a quote's edge: straight quotes, one kind of hyphen, no white space. */
  function edgeOf(text) {
    return text.normalize("NFKC").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
      .replace(/\u2010/g, "-").replace(/[\s\u00ad]/g, ""); // NFKC has made U+2011 a U+2010
  }

  /** Where a mark ending at `at` ends (`step` 1), or one starting there starts (-1), with the punctuation of `edge` the text also has there. */
  function withEdge(text, at, edge, step) {
    var rest = edge, mark = at;
    for (var i = step > 0 ? at : at - 1; rest && i >= 0 && i < text.length; i += step) {
      var ch = edgeOf(text.charAt(i));
      if (!ch) continue;
      if (step > 0 ? rest.indexOf(ch) !== 0 : !rest.endsWith(ch)) break;
      rest = step > 0 ? rest.slice(ch.length) : rest.slice(0, -ch.length);
      mark = step > 0 ? i + 1 : i;
    }
    return mark;
  }

  /** Where `key` stands in the page's key nearest to the share of it before the offset; the first place without one; -1 for none. */
  function nearest(page, key) {
    if (!key) return -1;
    var wanted = highlight.share === null ? 0 : highlight.share * page.length;
    var best = -1;
    for (var at = page.indexOf(key); at >= 0; at = page.indexOf(key, at + 1)) {
      if (best < 0 || Math.abs(at - wanted) < Math.abs(best - wanted)) best = at;
    }
    return best;
  }

  var START_CHARS = 40; // the letters and digits looked for when the whole quote is not on the page

  /** The place in the page's text to mark for the quote, `startOnly` when only its start is there; null when neither is. */
  function locate(info) {
    var quote = keyOf(highlight.quote), page = keyOf(info.text);
    var sought = quote.key, letters = Array.from(quote.key);
    var at = nearest(page.key, sought);
    var startOnly = at < 0 && letters.length > START_CHARS;
    if (startOnly) { sought = letters.slice(0, START_CHARS).join(""); at = nearest(page.key, sought); }
    if (at < 0) return null;
    var from = withEdge(info.text, page.from[at], edgeOf(highlight.quote.slice(0, quote.from[0])), -1);
    var to = page.to[at + sought.length - 1];
    // the start of a quote ends inside it, where it has no edge
    if (!startOnly) to = withEdge(info.text, to, edgeOf(highlight.quote.slice(quote.to[quote.to.length - 1])), 1);
    return { from: from, to: to, startOnly: startOnly };
  }

  /** Once the page holding the quote is drawn: says whether a mark was put on it; true that one time. */
  function settleHighlight() {
    if (!highlight || highlight.settled || highlight.range === undefined || highlight.page !== layer.page) return false;
    highlight.settled = true;
    // a page whose text holds the quote but whose spans pdf.js dropped cannot be marked: not "not found"
    el("reader").dataset.highlight = layer.mark ? (highlight.range.startOnly ? "start" : "found") : highlight.range ? "not marked" : "not found";
    return true;
  }

  /* ================= the short view ================= */
  // in chat alone: the side panel always shows the whole page
  function isShort() { return !expanded && displayMode === "inline"; }

  /** What follows from the display mode and "Show more": the window, the Outline and its button. */
  function showView() {
    var brief = isShort();
    var sidebar = !brief && sidebarOpen;
    el("reader").dataset.view = brief ? "short" : "whole";
    el("outlineToggle").hidden = brief || !sections.length;
    el("outline").hidden = !sidebar;
    el("outlineToggle").setAttribute("aria-expanded", String(sidebar));
    markSection(); // a hidden list could not be scrolled to it
    offerMore();
  }

  /** "Show more" is there while the short window cuts part of the page off. */
  function offerMore() {
    el("more").hidden = !(isShort() && pageHeight > el("sheet").clientHeight + 1); // a whole pixel of rounding
  }

  /** The search's current match, when it stands on the page drawn. */
  function hitHere() {
    return found && found.current && found.current.page === layer.page ? found.current : null;
  }

  /** The mark the window is for: the current match, else the quote until the page is turned; null for the top. */
  function aimed() {
    if (!layer) return null;
    if (hitHere()) return layer.current;
    return turned ? null : layer.mark;
  }

  /** A redraw the human did not ask for: the window finds its place again, and the chat stays where they left it. */
  function reaim() {
    var sheet = el("sheet"), mark = aimed();
    if (!mark || !mark.getBoundingClientRect) { sheet.scrollTop = 0; return; }
    var below = mark.getBoundingClientRect().top - sheet.getBoundingClientRect().top; // of the window's top edge
    sheet.scrollTop += below - (sheet.clientHeight - mark.offsetHeight) / 2;
  }

  /** Brings the window to its mark, else to the top of the page. Where the chat has to move for it, it does. */
  function sight(block) {
    unseen = false;
    var mark = aimed();
    if (!mark) el("sheet").scrollTop = 0;
    else if (typeof mark.scrollIntoView === "function") mark.scrollIntoView({ block: block || "center", inline: "nearest" });
  }

  /* ================= failures ================= */
  var COULD_NOT_OPEN = "Couldn't load the book's pages.";
  var CHANGED = "The book's file changed: ask Claude to open it again";
  var COULD_NOT_LOAD = "Couldn't load part of the book. Check that Calibre is running, then try again.";

  /** The message for what failed; the button asks again for every part that did not load. */
  function fail(e) {
    if (e && e.refused) changed = true; // and stays so, whatever fails later
    var again = !changed && missing();
    el("reader").dataset.state = "error";
    el("failedText").textContent = changed ? CHANGED : again ? COULD_NOT_LOAD : COULD_NOT_OPEN;
    el("retry").hidden = !again;
  }

  el("retry").addEventListener("click", function () {
    el("retry").hidden = true;
    el("reader").dataset.state = "loading";
    if (unanswered) { unanswered = false; askReader(); }
    if (unopened) { unopened = false; openFile(); }
    if (lost.length) retryLost();
  });

  /* ================= zoom ================= */
  function zoomTo(next) {
    zoom = next;
    el("zoomLevel").textContent = zoom === 1 ? "Fit" : Math.round(zoom * 100) + "%";
    el("zoomOut").disabled = zoom <= ZOOMS[0];
    el("zoomLevel").disabled = zoom === 1; // a click goes back to Fit: at Fit there is nowhere to go
    el("zoomIn").disabled = zoom >= ZOOMS[ZOOMS.length - 1];
    if (shownPage) draw().catch(fail); // kept while paging: goTo draws at the same zoom
  }

  el("zoomIn").addEventListener("click", function () {
    var up = ZOOMS.filter(function (z) { return z > zoom; });
    if (up.length) zoomTo(up[0]);
  });
  el("zoomOut").addEventListener("click", function () {
    var down = ZOOMS.filter(function (z) { return z < zoom; });
    if (down.length) zoomTo(down[down.length - 1]);
  });
  el("zoomLevel").addEventListener("click", function () { if (zoom !== 1) zoomTo(1); });

  /* ================= the pane ================= */
  /** Takes what the host says of itself: the theme, the display modes it lists, the one the view is in. */
  function onHostContext(ctx) {
    applyHostContext(ctx);
    if (!ctx) return;
    if (Array.isArray(ctx.availableDisplayModes)) modes = ctx.availableDisplayModes;
    onDisplayMode(ctx.displayMode);
    el("pane").hidden = modes.indexOf("fullscreen") < 0; // a host that lists no fullscreen has no pane to open
    var open = displayMode === "fullscreen";
    var label = open ? "Back to the chat" : "Open in a pane";
    el("pane").setAttribute("aria-label", label);
    el("pane").setAttribute("title", label);
    el("pane").setAttribute("aria-pressed", String(open));
  }

  /** A change of display mode changes the view; back in the short one, the window finds its place again. */
  function onDisplayMode(mode) {
    if (typeof mode !== "string" || mode === displayMode) return;
    displayMode = mode;
    showView();
    if (isShort()) sight();
  }

  el("pane").addEventListener("click", function () {
    var want = displayMode === "fullscreen" ? "inline" : "fullscreen";
    rpcRequest("ui/request-display-mode", { mode: want }).then(function (r) {
      onHostContext({ displayMode: (r && r.mode) || want });
    }).catch(function () {});
  });

  /* ================= search ================= */
  /** One page's text as the search reads it: its items joined, a line end as a space, lowercased for the match. */
  function pageText(n) {
    if (!reading[n]) {
      reading[n] = pdf.getPage(n).then(function (page) { return page.getTextContent(); }).then(function (content) {
        var strs = [], starts = [], text = "";
        content.items.forEach(function (item) {
          if (typeof item.str !== "string") return; // marked-content items carry none
          strs.push(item.str);
          starts.push(text.length);
          text += item.str + (item.hasEOL ? " " : "");
        });
        var lower = text.toLowerCase();
        // a letter whose lower case is longer would shift every mark after it: that page is searched as written
        texts[n] = { strs: strs, starts: starts, text: lower.length === text.length ? lower : text };
        return texts[n];
      }, function (e) { delete reading[n]; throw e; });
    }
    return reading[n];
  }

  /** Searches the pages from the one shown to the last, then from the first: the matches near the reader come first. */
  async function scan(run, which) {
    var from = Math.max(shownPage, 1);
    for (var i = 0; i < pdf.numPages; i += 1) {
      var n = (from - 1 + i) % pdf.numPages + 1;
      var info = await pageText(n);
      if (which !== finding) return;
      var fresh = [];
      for (var at = info.text.indexOf(run.query); at >= 0; at = info.text.indexOf(run.query, at + run.query.length)) {
        fresh.push({ page: n, from: at, to: at + run.query.length });
      }
      run.scanned += 1;
      if (fresh.length) {
        run.hits = run.hits.concat(fresh).sort(function (a, b) { return a.page - b.page || a.from - b.from; });
        if (!run.current) { run.current = fresh[0]; showHit(); }
      }
      showFind();
    }
  }

  function startFind() {
    finding += 1;
    var typed = el("findInput").value.trim();
    var query = typed.toLowerCase();
    found = query && pdf ? { query: query, typed: typed, hits: [], current: null, scanned: 0, stopped: false } : null;
    markHits();
    showFind();
    if (isShort()) sight(); // no match of this query yet: back to the quote or the top
    if (!found) return;
    var which = finding;
    scan(found, which).catch(function () {
      if (which !== finding) return;
      found.stopped = true;
      showFind();
    });
  }

  /** The count and what the search is still doing. */
  function showFind() {
    var total = found ? found.hits.length : 0;
    var done = found && found.scanned >= pdf.numPages;
    el("findCount").textContent = total ? (found.hits.indexOf(found.current) + 1) + " / " + total : done ? "No matches" : "";
    var stopped = !!found && found.stopped;
    el("findNote").dataset.stopped = String(stopped); // then a line of its own, under the count of what was found
    el("findNote").textContent = stopped ? "The search stopped: couldn't read the pages."
      : found && !done ? "Searching\u2026 " + found.scanned + " of " + pdf.numPages + " pages" : "";
    noteState();
  }

  /** On to the next match (or back), round from the last to the first. */
  function stepFind(by) {
    if (!found || !found.hits.length) return;
    var at = found.hits.indexOf(found.current) + by + found.hits.length;
    found.current = found.hits[at % found.hits.length];
    showHit();
  }

  function showHit() {
    goTo(found.current.page);
    markHits();
    unseen = true;
    if (layer && layer.page === found.current.page) sight(); // else the draw of that page does
    showFind();
  }

  /** Marks the matches on the drawn page in its text layer, the shown one apart; the rest of the text is left alone. */
  function markHits() {
    if (!layer) return;
    var info = texts[layer.page];
    var pieces = {};
    var quoted = highlight && highlight.range && highlight.page === layer.page ? highlight.range : null;
    var runs = [];
    (found ? found.hits : []).forEach(function (hit) {
      if (hit.page !== layer.page) return;
      var className = hit === found.current ? "hit current" : "hit";
      // the quote keeps its place: a match over it marks only what lies outside it
      if (!quoted || hit.to <= quoted.from || hit.from >= quoted.to) runs.push({ from: hit.from, to: hit.to, className: className });
      else {
        if (hit.from < quoted.from) runs.push({ from: hit.from, to: quoted.from, className: className });
        if (hit.to > quoted.to) runs.push({ from: quoted.to, to: hit.to, className: className });
      }
    });
    if (quoted) runs.push({ from: quoted.from, to: quoted.to, className: "quote", quote: true });
    if (!info || layer.spans.length !== info.strs.length) return; // not read by the search, or spans dropped by pdf.js (a page with too many): none is certain
    runs.forEach(function (run) {
      info.starts.forEach(function (begin, k) {
        var lo = Math.max(run.from, begin);
        var hi = Math.min(run.to, begin + info.strs[k].length);
        if (lo < hi) (pieces[k] = pieces[k] || []).push({ from: lo - begin, to: hi - begin, className: run.className, quote: run.quote });
      });
    });
    layer.mark = layer.current = null; // the first mark of the quote and the one of the current match, rebuilt below
    var hit = hitHere();
    layer.spans.forEach(function (span, k) {
      if (!pieces[k] && !layer.marked[k]) return;
      var str = info.strs[k];
      var nodes = [], at = 0;
      (pieces[k] || []).sort(function (a, b) { return a.from - b.from; }).forEach(function (piece) {
        if (piece.from > at) nodes.push(document.createTextNode(str.slice(at, piece.from)));
        var mark = document.createElement("mark");
        mark.className = piece.className;
        mark.textContent = str.slice(piece.from, piece.to);
        nodes.push(mark);
        if (piece.quote && !layer.mark) layer.mark = mark;
        // a match inside the quote has no mark of its own: the quote's mark on its line stands for it
        var holds = hit && (piece.quote || piece.className === "hit current") &&
          info.starts[k] + piece.from < hit.to && info.starts[k] + piece.to > hit.from;
        if (holds && !layer.current) layer.current = mark;
        at = piece.to;
      });
      nodes.push(document.createTextNode(str.slice(at)));
      span.replaceChildren.apply(span, nodes);
      layer.marked[k] = !!pieces[k];
    });
  }

  function toggleFind() {
    var open = el("findBar").hidden;
    el("findBar").hidden = !open;
    el("findToggle").setAttribute("aria-expanded", String(open));
    if (open) { el("findInput").focus(); return; }
    el("findInput").value = ""; // closing ends the search and takes its marks off
    startFind();
  }

  el("findToggle").addEventListener("click", toggleFind);
  el("findInput").addEventListener("input", startFind);
  el("findInput").addEventListener("keydown", function (ev) {
    if (ev.key === "Enter") { ev.preventDefault(); stepFind(ev.shiftKey ? -1 : 1); }
    else if (ev.key === "Escape" && !el("findBar").hidden) toggleFind();
  });
  el("findNext").addEventListener("click", function () { stepFind(1); });
  el("findPrev").addEventListener("click", function () { stepFind(-1); });

  el("prev").addEventListener("click", function () { goTo(shownPage - 1); });
  el("next").addEventListener("click", function () { goTo(shownPage + 1); });
  el("pageNo").addEventListener("change", function () { goTo(Number(el("pageNo").value)); });
  el("outlineToggle").addEventListener("click", function () { openOutline(el("outline").hidden); });
  // built here, not in the markup: its words are on it, so it has no hover hint as the icon buttons do (#787)
  var moreButton = document.createElement("button");
  moreButton.type = "button";
  moreButton.textContent = "Show more";
  el("more").appendChild(moreButton);
  el("more").addEventListener("click", function () {
    expanded = true;
    growing = true;
    showView();
  });
  // the frame grows after "Show more" is pressed: only then can the chat be moved to keep the mark in sight
  var frameTimer = null;
  window.addEventListener("resize", function () {
    if (!growing) return;
    clearTimeout(frameTimer);
    frameTimer = setTimeout(function () {
      growing = false;
      sight("nearest");
    }, RESIZE_PAUSE_MS);
  });

// {{include reader-state.js}}
  /* ================= size ================= */
  var lastHeight = 0, resized = null;
  var sizes = new ResizeObserver(function () {
    var height = contentHeight();
    if (height !== lastHeight) {
      lastHeight = height;
      rpcNotify("ui/notifications/size-changed", { height: height, width: document.documentElement.scrollWidth });
    }
    offerMore(); // the window may have changed with the top or the width
    if (!shownPage || el("sheet").clientWidth === drawnWidth) return;
    clearTimeout(resized);
    resized = setTimeout(function () { draw(true).catch(fail); }, RESIZE_PAUSE_MS);
  });
  sizes.observe(document.body);
  sizes.observe(el("sheet")); // the sidebar narrows the page without changing the body's size

  /* ================= boot ================= */
  rpcRequest("ui/initialize", {
    protocolVersion: "2026-01-26",
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
    // appInfo (not the client-info field name): the host zod-validates this shape (spike #21)
    appInfo: { name: "calibre-reader", version: "__VERSION__" }
  }).then(function (r) {
    onHostContext(r && r.hostContext);
    rpcNotify("ui/notifications/initialized", {});
  }).catch(fail);
  showView();
  zoomTo(1); // the label and the buttons for the width of the view
})();
