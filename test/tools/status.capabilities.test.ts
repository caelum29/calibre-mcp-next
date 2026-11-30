// Tool seam (#34, ADR-0003 point 4): calibre_status reports the client capabilities a connection
// declared and which path a destructive write's Confirmation takes on it, in the text and in
// structuredContent. A legacy connection's capabilities are unknown, so it takes the in-band path.
import type { ClientCapabilities } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, type Connected, type Mode } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function status(mode: Mode, clientCapabilities?: ClientCapabilities) {
  const connected = await connectStdio(mode, [], {
    server: new FakeContentServer(),
    ...(clientCapabilities && { clientCapabilities }),
  });
  open.push(connected);
  const result = await connected.client.callTool({ name: "calibre_status", arguments: {} });
  const block = result.content.find((c) => c.type === "text");
  return { structured: result.structuredContent, text: block?.type === "text" ? block.text : "" };
}

describe("calibre_status: client capabilities and the Confirmation path", () => {
  it("names the declared capabilities and the elicitation path for a client with form elicitation", async () => {
    const { structured, text } = await status({ pin: "2026-07-28" }, { elicitation: { form: {} }, roots: {} });
    expect(structured).toMatchObject({
      client_capabilities: ["elicitation", "roots"],
      confirmation_path: "elicitation",
    });
    expect(text).toContain("Client capabilities: elicitation, roots.");
    expect(text).toContain("Destructive writes ask the user through elicitation.");
  });

  it("takes the in-band path for a modern client that declares no elicitation", async () => {
    const { structured, text } = await status({ pin: "2026-07-28" });
    expect(structured).toMatchObject({ client_capabilities: [], confirmation_path: "in_band" });
    expect(text).toContain("Client capabilities: none.");
    expect(text).toContain("Destructive writes are confirmed in-band");
  });

  it("takes the in-band path for a client that declares only URL elicitation", async () => {
    const { structured } = await status({ pin: "2026-07-28" }, { elicitation: { url: {} } });
    expect(structured).toMatchObject({ client_capabilities: ["elicitation"], confirmation_path: "in_band" });
  });

  it("counts an empty elicitation capability as form elicitation, as the spec reads it", async () => {
    const { structured } = await status({ pin: "2026-07-28" }, { elicitation: {} });
    expect(structured).toMatchObject({ confirmation_path: "elicitation" });
  });

  it("reports the capabilities of a legacy connection as unknown, and the in-band path", async () => {
    const { structured, text } = await status("legacy", { elicitation: { form: {} } });
    expect(structured).toMatchObject({ client_capabilities: "unknown", confirmation_path: "in_band" });
    expect(text).toContain("Client capabilities: unknown");
  });
});
