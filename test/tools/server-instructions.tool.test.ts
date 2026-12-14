// The server's `instructions` (#36, ADR-0013): with the Write gate off no write tool is listed, so
// they say so and send the agent to calibre_status instead of looking for one. With the gate on
// there are none.
import { afterEach, describe, expect, it } from "vitest";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function instructionsWith(writeEnabled: boolean): Promise<string | undefined> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { settings: { ...fakeSettings, writeEnabled } });
  open.push(connected);
  return connected.client.getInstructions();
}

describe("server instructions", () => {
  it("with the Write gate off, send a write request to calibre_status", async () => {
    expect(await instructionsWith(false)).toBe(
      "Calibre ebook library. Writes are off, so no tool here adds, edits or deletes Books: do not search for one. Call calibre_status and tell the user how it says to turn writes on.",
    );
  });

  it("are not sent with the Write gate on", async () => {
    expect(await instructionsWith(true)).toBeUndefined();
  });
});
