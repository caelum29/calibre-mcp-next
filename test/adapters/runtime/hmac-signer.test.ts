// The Signer port over HMAC-SHA256 (ADR-0019, #34): the key from CALIBRE_MCP_SECRET, else one
// generated into the Data directory with mode 0600 on first use and shared by every server process
// on that directory, so a Confirmation one process signed verifies in another.
import { createHmac } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHmacSigner } from "../../../src/adapters/runtime/hmac-signer.js";
import type { DataDir } from "../../../src/app/ports/storage.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A fresh Data directory that does not exist yet, as on a first run. */
function freshDataDir(): DataDir {
  const parent = mkdtempSync(join(tmpdir(), "signer-"));
  dirs.push(parent);
  const root = join(parent, "calibre-mcp-next");
  return { root: () => root };
}

describe("HMAC Signer", () => {
  it("verifies its own signature and refuses the same signature on another payload", () => {
    const signer = createHmacSigner({ env: {}, dataDir: freshDataDir() });
    const signature = signer.sign("payload");
    expect([signer.verify("payload", signature), signer.verify("payload2", signature)]).toEqual([true, false]);
  });

  it("signs with URL-safe text", () => {
    expect(createHmacSigner({ env: {}, dataDir: freshDataDir() }).sign("payload")).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("refuses rather than throws on a signature of any other length or alphabet", () => {
    const signer = createHmacSigner({ env: {}, dataDir: freshDataDir() });
    expect([signer.verify("payload", ""), signer.verify("payload", "é".repeat(43))]).toEqual([false, false]);
  });

  it("generates a key into the Data directory on first use, readable only by its owner", () => {
    const dataDir = freshDataDir();
    createHmacSigner({ env: {}, dataDir }).sign("payload");
    const files = readdirSync(dataDir.root());
    expect(files).toEqual(["signer.key"]);
    expect(statSync(join(dataDir.root(), "signer.key")).mode & 0o777).toBe(0o600);
  });

  it("touches no disk before its first use", () => {
    const dataDir = freshDataDir();
    createHmacSigner({ env: {}, dataDir });
    expect(() => readdirSync(dataDir.root())).toThrow();
  });

  it("verifies what a second server process on the same Data directory signed", () => {
    const dataDir = freshDataDir();
    const first = createHmacSigner({ env: {}, dataDir });
    const signature = first.sign("payload");
    expect(createHmacSigner({ env: {}, dataDir }).verify("payload", signature)).toBe(true);
  });

  it("does not verify what a process on another Data directory signed", () => {
    const signature = createHmacSigner({ env: {}, dataDir: freshDataDir() }).sign("payload");
    expect(createHmacSigner({ env: {}, dataDir: freshDataDir() }).verify("payload", signature)).toBe(false);
  });

  it("uses CALIBRE_MCP_SECRET when it is set, so processes on different Data directories agree", () => {
    const env = { CALIBRE_MCP_SECRET: "a shared secret for every client" };
    const signature = createHmacSigner({ env, dataDir: freshDataDir() }).sign("payload");
    const other = freshDataDir();
    expect(createHmacSigner({ env, dataDir: other }).verify("payload", signature)).toBe(true);
    expect(() => readdirSync(other.root())).toThrow();
  });

  it("does not verify a signature made with another CALIBRE_MCP_SECRET", () => {
    const dataDir = freshDataDir();
    const signature = createHmacSigner({ env: { CALIBRE_MCP_SECRET: "one" }, dataDir }).sign("payload");
    expect(createHmacSigner({ env: { CALIBRE_MCP_SECRET: "two" }, dataDir }).verify("payload", signature)).toBe(false);
  });

  it("treats a blank CALIBRE_MCP_SECRET as unset", () => {
    const dataDir = freshDataDir();
    createHmacSigner({ env: { CALIBRE_MCP_SECRET: "   " }, dataDir }).sign("payload");
    expect(readdirSync(dataDir.root())).toEqual(["signer.key"]);
  });

  it("refuses to sign with a damaged key file instead of signing with a short key", () => {
    const dataDir = freshDataDir();
    createHmacSigner({ env: {}, dataDir }).sign("payload");
    writeFileSync(join(dataDir.root(), "signer.key"), "abc");
    expect(() => createHmacSigner({ env: {}, dataDir }).sign("payload")).toThrow(/signer\.key/);
  });

  it("keeps the Data directory it creates readable only by its owner", () => {
    const dataDir = freshDataDir();
    createHmacSigner({ env: {}, dataDir }).sign("payload");
    expect(statSync(dataDir.root()).mode & 0o777).toBe(0o700);
  });

  it("signs with the key file's key, read as hex, a trailing newline allowed", () => {
    const dataDir = freshDataDir();
    const hex = "ab".repeat(32);
    mkdirSync(dataDir.root(), { recursive: true });
    writeFileSync(join(dataDir.root(), "signer.key"), `${hex}\n`);
    const expected = createHmac("sha256", Buffer.from(hex, "hex")).update("payload").digest("base64url");
    expect(createHmacSigner({ env: {}, dataDir }).sign("payload")).toBe(expected);
  });

  it("leaves only the key file behind, never a draft of one", () => {
    const dataDir = freshDataDir();
    createHmacSigner({ env: {}, dataDir }).sign("payload");
    createHmacSigner({ env: {}, dataDir }).sign("payload");
    expect(readdirSync(dataDir.root())).toEqual(["signer.key"]);
  });
});
