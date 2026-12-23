/*@ Board core JS — MCP plumbing + shared render/action helpers. Each variant file supplies
   renderShelf/renderFlow (etc.) and its interactions; declarations hoist, so the core may call them.
   A fragment of the IIFE in board.html: no template literals, no innerHTML, no console.
   Ported from calibre-mcp (#24): the data comes from calibre_cover_board with the result's widget_handle
   (no cache, no second search), covers arrive as image blocks. @*/

// {{include ../shared/rpc.js}}
  /* ================= widget state ================= */
  var w = document.getElementById("w"), pos = document.getElementById("pos");
  var S = {
    state: "loading", variant: w.dataset.variant || "shelf",
    rendered: { shelf: false, coverflow: false },
    count: 0, selected: null, focusIdx: 0
  };
  var ready = false;          // ui/initialize handshake done
  var afterReady = [];        // thunks queued until then
  var toolArgs = null;        // from ui/notifications/tool-input
  var sawResult = false;      // tool-result notification arrived
  var payload = null;         // board being rendered: {query, libraryId, books[{bookId,title,authors,link,cover}]}
  var shownHandle = null;     // the widget_handle the board shows; a later result's new one reloads

  function whenReady(fn) { if (ready) fn(); else afterReady.push(fn); }

  /* ================= host messages ================= */
  window.addEventListener("message", function (ev) {
    if (ev.source !== window.parent) return; // only the host frame speaks to a view
    var m = ev.data;
    if (!m || m.jsonrpc !== "2.0") return;
    if (m.id !== undefined && m.method === undefined) {
      var p = pending[m.id];
      if (p) { delete pending[m.id]; if (m.error) p.reject(m.error); else p.resolve(m.result); }
      return;
    }
    if (m.method === "ping" && m.id !== undefined) { rpcRespond(m.id, {}); return; }
    if (m.method === "ui/resource-teardown" && m.id !== undefined) { rpcRespond(m.id, {}); return; }
    if (m.method === "ui/notifications/tool-input-partial") return; // ~80 empties precede tool-input
    if (m.method === "ui/notifications/tool-input") {
      toolArgs = (m.params && m.params.arguments) || m.params || null;
      // Board is bound at the tool level, so calls without a book list render it too
      // (per-call suppression is not spec-legal, issue #24) — collapse to zero height instead.
      if (isNoBoardCall(toolArgs)) collapse();
      return;
    }
    if (m.method === "ui/notifications/tool-result") {
      onToolResult((m.params && m.params.result) || m.params || {});
      return;
    }
    if (m.method === "ui/notifications/tool-cancelled") { setState("error"); return; }
    if (m.method === "ui/notifications/host-context-changed") {
      applyHostContext((m.params && m.params.hostContext) || m.params);
      return;
    }
  });

  // calibre_find_books with limit 0 gives only the count: no Books to show. Checked as a string
  // too: hosts forward raw args uncoerced (calibre-mcp #67).
  function isNoBoardCall(a) {
    if (!a) return false;
    return a.limit === 0 || a.limit === "0";
  }

  function collapse() {
    document.body.dataset.collapsed = "1";
    reportSize();
  }

  /* ================= data flow =================
     The result names its Books by a widget_handle (ADR-0012): structuredContent on spec hosts,
     the "Widget handle:" text line on Claude Desktop, which strips structuredContent and _meta from
     the notification (calibre-mcp #21). The board pulls the Books and covers with a widget-initiated
     tools/call to the app-only calibre_cover_board; nothing is searched again. A result without a
     handle (no Books, limit 0, no signing key) has nothing to draw: the board collapses. */
  function onToolResult(res) {
    sawResult = true;
    if (document.body.dataset.collapsed === "1") return;
    if (res && res.isError) { setState("error"); return; }
    var handle = handleOf(res);
    if (!handle) { collapse(); return; }
    if (handle === shownHandle) return;
    shownHandle = handle;
    pullData();
  }

  function handleOf(res) {
    var sc = res && res.structuredContent;
    if (sc && typeof sc.widget_handle === "string") return sc.widget_handle;
    var blocks = (res && res.content) || [];
    for (var i = 0; i < blocks.length; i++) {
      var m = blocks[i] && blocks[i].type === "text" && /^Widget handle: (\S+)$/m.exec(String(blocks[i].text || ""));
      if (m) return m[1];
    }
    return null;
  }

  function pullData() {
    whenReady(function () {
      if (!shownHandle) { setState("error"); return; }
      rpcRequest("tools/call", { name: "calibre_cover_board", arguments: { handle: shownHandle } })
        .then(function (r) {
          var sc = r && r.structuredContent;
          if (sc && sc.books && !r.isError) gotPayload(toPayload(r));
          else setState("error");
        })
        .catch(function () { setState("error"); });
    });
  }

  // calibre_cover_board's result as the board renders it: covers pair with has_cover in order.
  function toPayload(r) {
    var sc = r.structuredContent;
    var images = (r.content || []).filter(function (c) { return c.type === "image"; });
    var next = 0;
    return {
      query: sc.label || "",
      libraryId: sc.library_id,
      books: sc.books.map(function (b) {
        var img = b.has_cover ? images[next++] : null;
        return {
          bookId: b.book_id, title: b.title, authors: b.authors, link: b.link,
          cover: img ? "data:" + img.mimeType + ";base64," + img.data : ""
        };
      })
    };
  }

  function gotPayload(p) {
    payload = p;
    renderQueryLabel(p);
    if (!p.books || p.books.length === 0) {
      document.getElementById("emptyQ").textContent = p.query || (toolArgs && toolArgs.query) || "";
      setState("empty");
      return;
    }
    w.dataset.mode = p.books.some(function (b) { return typeof b.score === "number"; }) ? "semantic" : "keyword";
    w.dataset.lowconf = p.lowConfidence ? "1" : "0";
    // A single identified book gets the card-like hero, not a one-book shelf (issue #71).
    // Gate on total too — a limit:1 page of many results must still render the strip.
    if (p.books.length === 1 && (p.total === undefined || p.total === 1)) {
      renderHero();
      setState("hero");
      return;
    }
    // New payload — force a fresh render of whichever variant is active (and re-render the
    // other lazily the first time it becomes active).
    S.rendered = { shelf: false, coverflow: false };
    setState("results");
  }

  /* ================= query label — what the model searched for ================= */
  var MODE_LABEL = { meta: "metadata", fts: "full-text", hybrid: "semantic", vector: "semantic \u00b7 vector", keyword: "keyword" };
  function renderQueryLabel(p) {
    var text = payloadQuery() || describeAllBooks(p.libraryId);
    var label = document.getElementById("qLabel");
    label.classList.add("has-q");
    label.classList.remove("expanded");
    document.getElementById("qText").textContent = text;
    // Older servers send no searchMode — fall back to the semantic/keyword kind.
    var parts = [MODE_LABEL[p.searchMode] || (p.kind === "semantic" ? "semantic" : "")];
    if (p.filter) parts.push("in " + p.filter);
    if (p.exclusionsApplied && p.exclusionsApplied.length) parts.push("minus " + p.exclusionsApplied.join(", "));
    var mode = parts.filter(Boolean).join(" \u00b7 ");
    document.getElementById("qMode").textContent = mode;
    label.title = text + (mode ? " (" + mode + ")" : ""); // full text when the row is clamped
  }
  // A search without a query has no text of its own, so the row names it from the tool call (#527).
  // For the row only: "Search inside" keeps payloadQuery(), the Search expression.
  function describeAllBooks(libraryId) {
    var parts = ["all Books"];
    // A cursor call may omit the sort its page is in: leave it out rather than name the default one.
    if (toolArgs && (toolArgs.sort || !toolArgs.cursor)) parts.push(sortWords(toolArgs.sort));
    parts.push("Library " + libraryId);
    return parts.join(" \u00b7 ");
  }
  function sortWords(sort) {
    var written = String(sort || "").trim();
    if (written === "newest") return "newest first";
    return written === "" || written === "title" ? "by title" : written;
  }
  // Mark the query clickable only when the 2-line clamp actually cuts it (needs layout, so
  // it runs after the label is visible and on resize).
  function updateClamp() {
    var label = document.getElementById("qLabel"), qt = document.getElementById("qText");
    if (label.classList.contains("expanded")) return;
    label.classList.toggle("clamped", qt.scrollHeight > qt.clientHeight + 1);
  }
  document.getElementById("qText").addEventListener("click", function () {
    var label = document.getElementById("qLabel");
    if (!label.classList.contains("clamped") && !label.classList.contains("expanded")) return;
    label.classList.toggle("expanded");
    updateClamp();
    reportSize();
  });

  /* ================= hero (single result, issue #71) ================= */
  function heroBook() { return payload && payload.books && payload.books[0]; }
  function renderHero() {
    var b = heroBook();
    document.getElementById("hCover").replaceChildren(buildCover(b));
    document.getElementById("hTitle").textContent = String(b.title || "book " + b.bookId);
    document.getElementById("hAuthors").textContent = (b.authors || []).join(", ");
    reportSize();
  }
  document.getElementById("hCover").addEventListener("click", function () {
    var b = heroBook(); if (b) onCardClick(b.bookId);
  });
  document.getElementById("hOpen").addEventListener("click", function () {
    var b = heroBook(); if (b) openBook(b.bookId);
  });
  document.getElementById("hSearch").addEventListener("click", function () {
    var b = heroBook(); if (b) onSearchInside(b.bookId);
  });

  /* ================= MCP actions ================= */
  function payloadQuery() {
    return (payload && payload.query) || (toolArgs && toolArgs.query) || "";
  }
  function bookById(id) {
    var books = (payload && payload.books) || [];
    for (var i = 0; i < books.length; i++) if (books[i].bookId === id) return books[i];
    return null;
  }

  // Cover click → ui/message ("Show me book …") so the host renders the book card as a new
  // chat turn (#130). A widget-initiated tools/call result never reaches the chat in Desktop,
  // so that path stays only as the fallback for hosts without ui/message.
  function onCardClick(bookId) {
    if (document.body.dataset.nomsg === "1") {
      rpcRequest("tools/call", { name: "calibre_get_book", arguments: { book_id: bookId, library_id: payload.libraryId } })
        .then(clearOpening)
        .catch(clearOpening);
      return;
    }
    var b = bookById(bookId);
    var title = String((b && b.title) || "book " + bookId);
    sendMessage('Show me book ' + bookId + ' ("' + title + '")');
    clearOpening();
  }
  function clearOpening() {
    clearTimeout(S._t);
    document.querySelectorAll(".card.is-opening").forEach(function (c) { c.classList.remove("is-opening"); });
  }

  // Open in the local Calibre viewer — a tools/call, never a link, so it never degrades.
  function openBook(bookId) {
    rpcRequest("tools/call", { name: "calibre_open_book", arguments: { book_id: bookId, library_id: payload.libraryId } })
      .catch(function () {});
  }

  // Search-inside → ui/message. A successful send resolves {} (probe 2026-07-21, #72) —
  // a resolve is delivery, never a degrade signal; only method-not-found hides the layer.
  function onSearchInside(bookId) {
    var b = bookById(bookId);
    if (!b) return;
    var title = String(b.title || "book " + bookId);
    sendMessage('Search inside "' + title + '" (book id ' + bookId + ') for: ' + payloadQuery());
  }
  function sendMessage(text) {
    rpcRequest("ui/message", { role: "user", content: [{ type: "text", text: text }] })
      .catch(function (e) { if (e && e.code === -32601) noMsg(); });
  }
  function noMsg() { document.body.dataset.nomsg = "1"; }

  var lastH = 0;
  function reportSize() {
    // not scrollHeight: it is never less than the frame the host gave, so the view could only grow (#785)
    var h = document.body.dataset.collapsed === "1" ? 0
      : Math.ceil(document.documentElement.getBoundingClientRect().height);
    if (h === lastH) return;
    lastH = h;
    rpcNotify("ui/notifications/size-changed", { height: h, width: document.documentElement.scrollWidth });
  }
  new ResizeObserver(reportSize).observe(document.body);

  /* ================= deterministic placeholder ================= */
  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h; }
  function isRaw(t) { return /[\/_]|\.(pdf|dvi|djvu|epub|fb2)$/i.test(t) || /^scan|^\d{6,}/i.test(t); }

  /* ================= rendering helpers (createElement + textContent only) ================= */
  function el(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  var SVGNS = "http://www.w3.org/2000/svg";
  function svgEl(tag, attrs) {
    var n = document.createElementNS(SVGNS, tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }
  function openIcon() {
    var s = svgEl("svg", { class: "i", viewBox: "0 0 24 24" });
    s.appendChild(svgEl("path", { d: "M2 4h7a3 3 0 013 3v13a3 3 0 00-3-3H2zM22 4h-7a3 3 0 00-3 3v13a3 3 0 013-3h7z" }));
    return s;
  }
  function searchIcon() {
    var s = svgEl("svg", { class: "i", viewBox: "0 0 24 24" });
    s.appendChild(svgEl("circle", { cx: "11", cy: "11", r: "7" }));
    s.appendChild(svgEl("path", { d: "M21 21l-4.35-4.35" }));
    return s;
  }

  // The cover-DOM builder — identical for both variants; per-variant dimensions are CSS-only.
  function buildCover(b) {
    var title = String(b.title || "book " + b.bookId);
    var authors = (b.authors || []).join(", ");
    var h = hash(title) % 360, h2 = (h + 38) % 360, v = hash(title) % 3;

    var cover = el("span", "cover");
    cover.style.setProperty("--h", String(h));
    cover.style.setProperty("--h2", String(h2));

    var ph = el("span", "ph");
    ph.dataset.v = String(v);
    ph.appendChild(el("span", "mark"));
    ph.appendChild(el("span", isRaw(title) ? "pt raw" : "pt", title));
    ph.appendChild(el("span", "pa", authors));
    cover.appendChild(ph);

    var img = document.createElement("img");
    img.alt = "";
    img.loading = "lazy";
    img.onerror = function () { img.remove(); }; // no/broken cover → generated placeholder
    if (b.cover) { img.src = b.cover; cover.appendChild(img); } // covers come from this server

    if (typeof b.score === "number") cover.appendChild(el("span", "score", b.score.toFixed(2)));
    cover.appendChild(el("span", "opening", "Opening\u2026"));
    return cover;
  }

  // Shared card selection: reset siblings, mark this one opening, ask the host to show the book.
  function activateCard(root, card) {
    root.querySelectorAll(".card").forEach(function (c) {
      c.setAttribute("aria-pressed", "false"); c.setAttribute("aria-selected", "false"); c.classList.remove("is-opening");
    });
    card.setAttribute("aria-pressed", "true"); card.setAttribute("aria-selected", "true");
    card.classList.add("is-opening"); S.selected = +card.dataset.id;
    clearTimeout(S._t); S._t = setTimeout(function () { card.classList.remove("is-opening"); }, 1400);
    onCardClick(S.selected);
  }

  /* ================= state + variant switching ================= */
  function setState(st) {
    S.state = st;
    w.dataset.state = st;
    if (st === "results") showActive(); else pos.textContent = "";
    updateClamp();
    reportSize();
  }

  // Render the active variant (lazily, once per payload) or refresh its geometry.
  function showActive() {
    var v = S.variant;
    if (!S.rendered[v]) {
      S.rendered[v] = true;
      if (v === "shelf") renderShelf(); else renderFlow();
    } else {
      refreshActive();
    }
  }
  function refreshActive() {
    if (S.variant === "coverflow") {
      frow.style.paddingInline = (fscroll.clientWidth / 2 - FSTEP / 2) + "px";
      layoutFlow();
    } else {
      updateShelfPos();
    }
  }

  function setVariant(v) {
    S.variant = v;
    w.dataset.variant = v; // FIRST — coverflow geometry reads fscroll.clientWidth (zero while hidden)
    document.getElementById("vShelf").setAttribute("aria-pressed", String(v === "shelf"));
    document.getElementById("vFlow").setAttribute("aria-pressed", String(v === "coverflow"));
    if (S.state === "results") showActive();
    reportSize();
  }
  document.getElementById("vShelf").addEventListener("click", function () { setVariant("shelf"); });
  document.getElementById("vFlow").addEventListener("click", function () { setVariant("coverflow"); });

  // One shared resize listener for both variants (replaces the two per-variant ones).
  window.addEventListener("resize", function () {
    updateClamp();
    if (S.state !== "results") return;
    refreshActive();
  });

  document.getElementById("retry").addEventListener("click", function () {
    setState("loading");
    pullData();
  });
