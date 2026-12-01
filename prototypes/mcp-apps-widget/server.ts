// PROTOTYPE, throwaway (#24 Read 10): does Claude Desktop render an MCP Apps widget served through
// @nestjs/mcp 0.0.5 when the server declares NO MCP Apps extension capability? One tool whose
// definition and result carry `_meta.ui.resourceUri`, one `ui://` resource with a tiny HTML page.
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { McpModule, McpStdioServer, Resource, Tool } from "@nestjs/mcp";
import process from "node:process";
import { z } from "zod";

const WIDGET_URI = "ui://proto/hello.html";
const MCP_APP_MIME = "text/html;profile=mcp-app";
// Same shape ext-apps' registerAppTool produces: the nested key plus the older flat key.
const UI_META = { ui: { resourceUri: WIDGET_URI }, "ui/resourceUri": WIDGET_URI };

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>proto widget</title>
<style>
  body { font: 14px system-ui, sans-serif; margin: 0; padding: 12px; background: #fde68a; color: #111; }
  h1 { font-size: 18px; margin: 0 0 6px; }
  pre { white-space: pre-wrap; font-size: 12px; background: #fff8; padding: 6px; margin: 6px 0 0; }
</style></head>
<body>
  <h1>MCP Apps widget rendered</h1>
  <div>Static HTML from ui://proto/hello.html (calibre-mcp-next prototype).</div>
  <div id="status">handshake: not started</div>
  <pre id="log"></pre>
<script>
  const log = (m) => { document.getElementById("log").textContent += m + "\\n"; resize(); };
  const status = (m) => { document.getElementById("status").textContent = "handshake: " + m; };
  const send = (msg) => window.parent.postMessage(Object.assign({ jsonrpc: "2.0" }, msg), "*");
  function resize() {
    send({ method: "ui/notifications/size-changed",
      params: { width: document.body.scrollWidth, height: document.body.scrollHeight } });
  }
  window.addEventListener("message", (e) => {
    const m = e.data;
    if (!m || m.jsonrpc !== "2.0") return;
    if (m.id === 1 && m.result) {
      status("ok, host " + JSON.stringify(m.result.hostInfo || {}));
      send({ method: "ui/notifications/initialized", params: {} });
    } else if (m.id === 1 && m.error) {
      status("error " + JSON.stringify(m.error));
    } else if (m.method === "ui/notifications/tool-result") {
      log("tool-result: " + JSON.stringify(m.params).slice(0, 400));
    } else if (m.method === "ui/notifications/tool-input") {
      log("tool-input: " + JSON.stringify(m.params).slice(0, 200));
    } else if (m.method) {
      log("host -> " + m.method);
    }
  });
  status("sent ui/initialize");
  send({ id: 1, method: "ui/initialize", params: {
    protocolVersion: "2026-01-26",
    appInfo: { name: "calibre-mcp-next-proto", version: "0.0.0" },
    appCapabilities: {},
  } });
  resize();
</script>
</body></html>`;

@Injectable()
class ProtoProvider {
  @Tool({
    name: "proto_show_widget",
    title: "Prototype: show widget",
    description:
      "Prototype tool for an MCP Apps check. Returns a greeting and asks the host to render a small " +
      "yellow widget. Call it when the user asks to test the widget.",
    inputSchema: z.object({ name: z.string().optional() }),
    _meta: UI_META,
  })
  showWidget({ name }: { name?: string }) {
    return {
      content: [{ type: "text", text: `Hello ${name ?? "Artem"}: the widget should render above or below this text.` }],
      structuredContent: { greeting: `Hello ${name ?? "Artem"}`, at: new Date().toISOString() },
      _meta: UI_META,
    };
  }

  @Resource({ uri: WIDGET_URI, name: "proto_widget", mimeType: MCP_APP_MIME, description: "Prototype widget page." })
  widget() {
    return { contents: [{ uri: WIDGET_URI, mimeType: MCP_APP_MIME, text: HTML }] };
  }
}

@Module({
  imports: [
    McpModule.forRoot({ name: "calibre-proto-widget", version: "0.0.0", path: false, stdio: { legacy: "serve" } }),
  ],
  providers: [ProtoProvider],
})
class ProtoModule {}

// Nest logs to stderr only; stdout is the JSON-RPC stream.
const app = await NestFactory.createApplicationContext(ProtoModule, { logger: ["error", "warn"] });
await app.get(McpStdioServer).listen({ stdin: process.stdin, stdout: process.stdout });
await app.close();
