// The eval's own server start (#25) hands the model this server's real `instructions` in both Write
// gate states (#743). It starts the server from src/ over stdio; no Content Server is asked.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { connectServer, connectServerWith } from "../../../scripts/lib/tool-eval/server-tools.mjs";

const REPO_ROOT = join(import.meta.dirname, "../../..");
const NO_SERVER = "http://127.0.0.1:1";
const GUIDANCE_START = "Calibre ebook library: the user's Books";

async function instructionsOf(start: ReturnType<typeof connectServer>): Promise<string> {
  const server = await start;
  await server.close();
  return server.instructions ?? "";
}

describe("the eval's server", () => {
  it("has the guidance with writes on", { timeout: 30_000 }, async () => {
    expect((await instructionsOf(connectServer(REPO_ROOT, NO_SERVER))).startsWith(GUIDANCE_START)).toBe(true);
  });

  it("has the writes-off line and then the guidance with writes off", { timeout: 30_000 }, async () => {
    const instructions = await instructionsOf(connectServerWith(REPO_ROOT, NO_SERVER, {}));
    expect(instructions).toContain("Writes are off");
    expect(instructions).toContain(GUIDANCE_START);
  });
});
