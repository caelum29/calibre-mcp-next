/*@ Reader JS (#714, ADR-0051): host handshake, the PDF's bytes through calibre_reader_bytes, one page at a
   time drawn by pdf.js (the pdfjsLib global of the script before this one), and the header and Outline
   sidebar from calibre_reader (#716). No innerHTML, no console; every text lands via textContent. @*/
"use strict";
(function () {
// {{include ../shared/rpc.js}}
  var CHUNK = __CHUNK__; // the most one calibre_reader_bytes call serves
  var RESIZE_PAUSE_MS = 150;
  var WIDE = 600; // the narrowest view the Outline starts open in, beside the page
  var el = function (id) { return document.getElementById(id); };
  var handle = null; // of the file calibre_show_book opened
  var pdf = null;
  var shownPage = 0; // the page in the box; 0 until the PDF is open
  var drawing = null; // the pdf.js render under way
  var lostChunk = false; // pdf.js never asks for a chunk twice, so a page that needs this one never comes
  var drawnWidth = 0;
  var sections = []; // the sidebar's entries, each with the page its section starts on
  var picked = null; // the one the human clicked: it is the marked one while its page is shown
  var unsized = false; // the Outline came before the host gave the view a width to decide by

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
    if (m.method === "ui/notifications/host-context-changed") applyHostContext((m.params && m.params.hostContext) || m.params);
  });

  /* ================= what a result says =================
     structuredContent on spec hosts, the text lines on a host that strips it (calibre-mcp #21). A long
     title stands in the text before our own lines, so the last match is ours. */
  function lastInText(res, re) {
    var text = ((res && res.content) || []).map(function (c) { return (c && c.type === "text" && c.text) || ""; }).join("\n");
    var all = Array.from(text.matchAll(re));
    return all.length ? all[all.length - 1][1] : null;
  }

  function onToolResult(res) {
    if (handle) return; // a view belongs to one call: the host sent its result again
    var sc = (res && res.structuredContent) || {};
    var token = sc.widget_handle || lastInText(res, /^Widget handle: (\S+)$/gm);
    var page = sc.page || Number(lastInText(res, /^PDF page (\d+)/gm)) || 1;
    if (!token) { fail(); return; }
    handle = token;
    openBook(page).catch(fail);
    // without its header and Outline the Book still reads, so a failure here says nothing
    rpcRequest("tools/call", { name: "calibre_reader", arguments: { handle: handle } }).then(showBook).catch(function () {});
  }

  /* ================= the file's bytes ================= */
  async function readChunk(start, length) {
    var res = await rpcRequest("tools/call", { name: "calibre_reader_bytes", arguments: { handle: handle, start: start, length: length } });
    var block = ((res && res.content) || []).find(function (c) { return c && c.type === "resource"; });
    if (!block || res.isError) throw new Error("no bytes in the result");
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

  async function openBook(page) {
    var first = await readChunk(0, CHUNK);
    var range = new pdfjsLib.PDFDataRangeTransport(first.totalSize, first.bytes, first.bytes.length >= first.totalSize);
    range.requestDataRange = function (begin, end) {
      readRange(begin, end).then(
        function (bytes) { range.onDataRange(begin, bytes); },
        function () { lostChunk = true; fail(); }
      );
    };
    pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([el("pdfWorker").textContent], { type: "text/javascript" }));
    pdf = await pdfjsLib.getDocument({
      range: range,
      rangeChunkSize: CHUNK,
      disableStream: true, // else pdf.js waits for a stream and never fetches the rest in the background
      BinaryDataFactory: InlinedData
    }).promise;
    el("pageCount").textContent = String(pdf.numPages);
    el("pageNo").disabled = false;
    goTo(Math.min(picked ? picked.page : page, pdf.numPages)); // a section clicked while the PDF loaded
  }

  /* ================= the header and the Outline ================= */
  function showBook(res) {
    var content = (res && res.content) || [];
    var block = content.find(function (c) { return c && c.type === "resource"; });
    if (!block || res.isError) return;
    var book = JSON.parse(block.resource.text.split("\n")[1]); // the line between the Untrusted fence's two
    el("title").textContent = book.title;
    el("authors").textContent = book.authors.join(", ");
    var image = content.find(function (c) { return c && c.type === "image"; });
    if (image) {
      var img = document.createElement("img");
      img.alt = "";
      img.src = "data:" + image.mimeType + ";base64," + image.data;
      el("cover").appendChild(img); // over the placeholder
    }
    el("head").hidden = false;
    if (book.sections.length) showOutline(book.sections);
  }

  function showOutline(list) {
    var items = list.map(function (section) {
      var entry = document.createElement("button");
      entry.type = "button";
      entry.className = "entry";
      entry.textContent = section.title;
      entry.dataset.level = String(section.level);
      entry.style.setProperty("--depth", String(section.level - 1));
      var at = { page: section.page, entry: entry };
      sections.push(at);
      entry.addEventListener("click", function () {
        picked = at;
        goTo(at.page);
      });
      var item = document.createElement("li");
      item.appendChild(entry);
      return item;
    });
    el("sections").replaceChildren.apply(el("sections"), items);
    el("outlineToggle").hidden = false;
    unsized = true;
    openByWidth();
  }

  /** The Outline starts open beside the page in a view wide enough for both; once, then the button decides. */
  function openByWidth() {
    var width = el("reader").clientWidth;
    if (!unsized || !width) return;
    unsized = false;
    openOutline(width >= WIDE);
  }

  function openOutline(open) {
    el("outline").hidden = !open;
    el("outlineToggle").setAttribute("aria-expanded", String(open));
    markSection(); // a hidden list could not be scrolled to it
  }

  /** The section of the page: the one clicked, else the last one that starts on it or before. */
  function markSection() {
    if (shownPage && picked && picked.page !== shownPage) picked = null; // no page shown yet: the click still waits
    var current = picked;
    if (!current) sections.forEach(function (s) { if (s.page <= shownPage) current = s; });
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
      shownPage = page;
      el("reader").dataset.state = lostChunk ? "error" : "loading";
      draw().catch(fail);
    }
    el("pageNo").value = String(shownPage); // a number the Book has no page for goes back to the shown one
    el("prev").disabled = shownPage <= 1;
    el("next").disabled = shownPage >= pdf.numPages;
    markSection();
  }

  async function draw() {
    var wanted = shownPage;
    var sheet = el("sheet");
    if (drawing) { drawing.cancel(); drawing = null; }
    drawnWidth = sheet.clientWidth;
    if (!drawnWidth) return; // the host has not laid the view out yet: the ResizeObserver draws it then
    var page = await pdf.getPage(wanted);
    if (wanted !== shownPage) return; // the human paged on while it loaded
    var viewport = page.getViewport({ scale: drawnWidth / page.getViewport({ scale: 1 }).width });
    var density = window.devicePixelRatio || 1;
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
    box.appendChild(canvas);
    box.appendChild(text);
    sheet.replaceChildren(box);
    el("reader").dataset.state = "loaded";
    markSection(); // the sidebar is as tall as the page, so only now can it be scrolled to the marked entry
    // without its text the page still reads as printed, so a failure here costs only the selection
    await new pdfjsLib.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport: viewport }).render().catch(function () {});
  }

  function fail() { el("reader").dataset.state = "error"; }

  el("prev").addEventListener("click", function () { goTo(shownPage - 1); });
  el("next").addEventListener("click", function () { goTo(shownPage + 1); });
  el("pageNo").addEventListener("change", function () { goTo(Number(el("pageNo").value)); });
  el("outlineToggle").addEventListener("click", function () { openOutline(el("outline").hidden); });

  /* ================= size ================= */
  var lastHeight = 0, resized = null;
  var sizes = new ResizeObserver(function () {
    var height = document.documentElement.scrollHeight;
    if (height !== lastHeight) {
      lastHeight = height;
      rpcNotify("ui/notifications/size-changed", { height: height, width: document.documentElement.scrollWidth });
    }
    openByWidth();
    if (!shownPage || el("sheet").clientWidth === drawnWidth) return;
    clearTimeout(resized);
    resized = setTimeout(function () { draw().catch(fail); }, RESIZE_PAUSE_MS);
  });
  sizes.observe(document.body);
  sizes.observe(el("sheet")); // the sidebar narrows the page without changing the body's size

  /* ================= boot ================= */
  rpcRequest("ui/initialize", {
    protocolVersion: "2026-01-26",
    appCapabilities: { availableDisplayModes: ["inline"] },
    // appInfo (not the client-info field name): the host zod-validates this shape (spike #21)
    appInfo: { name: "calibre-reader", version: "__VERSION__" }
  }).then(function (r) {
    applyHostContext(r && r.hostContext);
    rpcNotify("ui/notifications/initialized", {});
  }).catch(fail);
})();
