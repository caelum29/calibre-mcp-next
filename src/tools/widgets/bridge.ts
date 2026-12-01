// The browser side every Widget view shares (SEP-1865): the ui/initialize handshake with the host,
// host theme variables, size reports, tools/call and ui/open-link, and finding the Widget handle in a
// tool result. Claude Desktop sends a view only the result's text (calibre-mcp#21), so the handle is
// read from structuredContent first and from its "Widget handle:" line otherwise. Plain ES2020, no build.

/** JavaScript for a view's <script>; it defines `calibre.start(onHandle)` and the helpers the views use. */
export const BRIDGE_JS = String.raw`
var calibre = (function () {
  var nextId = 1;
  var pending = {};
  var shown;
  function post(message) { window.parent.postMessage(Object.assign({ jsonrpc: "2.0" }, message), "*"); }
  function request(method, params) {
    var id = nextId++;
    post({ id: id, method: method, params: params });
    return new Promise(function (resolve, reject) { pending[id] = { resolve: resolve, reject: reject }; });
  }
  function notify(method, params) { post({ method: method, params: params }); }
  function applyTheme(context) {
    if (!context) return;
    if (context.theme) document.documentElement.dataset.theme = context.theme;
    var vars = context.styles && context.styles.variables;
    if (vars) Object.keys(vars).forEach(function (k) { if (vars[k]) document.documentElement.style.setProperty(k, vars[k]); });
  }
  function handleOf(result) {
    var structured = result && result.structuredContent;
    if (structured && typeof structured.widget_handle === "string") return structured.widget_handle;
    var blocks = (result && result.content) || [];
    for (var i = 0; i < blocks.length; i++) {
      var match = blocks[i].type === "text" && /^Widget handle: (\S+)$/m.exec(blocks[i].text || "");
      if (match) return match[1];
    }
    return undefined;
  }
  function reportSize() {
    notify("ui/notifications/size-changed", { width: document.body.scrollWidth, height: document.body.scrollHeight });
  }
  function start(onHandle, onNone) {
    window.addEventListener("message", function (event) {
      // only the host frame speaks to a view
      if (event.source !== window.parent) return;
      var m = event.data;
      if (!m || m.jsonrpc !== "2.0") return;
      if (m.id !== undefined && pending[m.id]) {
        var p = pending[m.id];
        delete pending[m.id];
        if (m.error) p.reject(m.error); else p.resolve(m.result);
        return;
      }
      if (m.method === "ui/notifications/tool-result") {
        var result = (m.params && m.params.result) || m.params || {};
        var handle = result.isError ? undefined : handleOf(result);
        // a host may reuse the view for a later result: a new handle loads again
        if (handle && handle !== shown) { shown = handle; onHandle(handle); }
        else if (!handle) onNone();
      } else if (m.method === "ui/notifications/host-context-changed") {
        applyTheme((m.params && m.params.hostContext) || m.params);
      } else if (m.method === "ui/notifications/tool-cancelled") {
        onNone();
      }
    });
    new ResizeObserver(reportSize).observe(document.body);
    request("ui/initialize", {
      appInfo: { name: "calibre-mcp-next", version: "1" },
      appCapabilities: {},
      protocolVersion: "2026-01-26",
    }).then(function (init) {
      applyTheme(init && init.hostContext);
      notify("ui/notifications/initialized", {});
    });
  }
  function callTool(name, args) { return request("tools/call", { name: name, arguments: args }); }
  function openLink(url) { return request("ui/open-link", { url: url }).catch(function () { return undefined; }); }
  function images(result) {
    return ((result && result.content) || []).filter(function (c) { return c.type === "image"; }).map(function (c) {
      return "data:" + c.mimeType + ";base64," + c.data;
    });
  }
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function status(text) {
    var main = document.getElementById("main");
    main.replaceChildren(el("p", "status", text));
  }
  return { start: start, callTool: callTool, openLink: openLink, images: images, el: el, status: status, reportSize: reportSize };
})();
`;

/** The styles every view shares, over the host's theme variables with fallbacks of their own. */
export const BASE_CSS = String.raw`
:root {
  color-scheme: light dark;
  --bg: var(--color-background-primary, #ffffff);
  --fg: var(--color-text-primary, #1f1f1f);
  --muted: var(--color-text-secondary, #6b6b6b);
  --line: var(--color-border-primary, #dddddd);
  --tile: var(--color-background-secondary, #f2f2f2);
  font-family: var(--font-sans, system-ui, sans-serif);
}
:root[data-theme="dark"] {
  --bg: var(--color-background-primary, #1f1f1f);
  --fg: var(--color-text-primary, #f2f2f2);
  --muted: var(--color-text-secondary, #a0a0a0);
  --line: var(--color-border-primary, #3a3a3a);
  --tile: var(--color-background-secondary, #2a2a2a);
}
body { margin: 0; background: var(--bg); color: var(--fg); font-size: 13px; }
.status { color: var(--muted); padding: 8px; margin: 0; }
.cover { width: 100%; aspect-ratio: 3 / 4; object-fit: cover; border-radius: 4px; background: var(--tile); display: block; }
.placeholder { display: flex; align-items: center; justify-content: center; text-align: center; padding: 6px; box-sizing: border-box; color: var(--muted); }
.title { font-weight: 600; }
.authors { color: var(--muted); }
button.link { all: unset; cursor: pointer; }
button.link:focus-visible { outline: 2px solid var(--line); }
`;

/** A whole view page: shared styles and bridge, then the view's own styles and script. */
export function viewPage(view: { title: string; css: string; js: string }): string {
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    `<title>${view.title}</title>`,
    `<style>${BASE_CSS}${view.css}</style>`,
    '</head><body><main id="main"><p class="status">Loading…</p></main>',
    `<script>${BRIDGE_JS}${view.js}</script>`,
    "</body></html>",
  ].join("\n");
}
