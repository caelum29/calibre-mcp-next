// The Signer port over HMAC-SHA256 (ADR-0019): the key comes from CALIBRE_MCP_SECRET, else from a
// key file generated in the Data directory (mode 0600) on first use, so every server process on one
// Data directory verifies what another signed. Nothing touches the disk before the first token.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Signer } from "../../app/ports/runtime.js";
import type { DataDir } from "../../app/ports/storage.js";

/** Where the key comes from: the environment, else the Data directory. */
export interface HmacSignerInputs {
  env: NodeJS.ProcessEnv;
  dataDir: DataDir;
}

const KEY_FILE = "signer.key";
// 256 bits, as hex: the key length HMAC-SHA256 is built for.
const KEY_HEX = /^[0-9a-f]{64}$/;

/** A {@link Signer} over HMAC-SHA256 with the key `inputs` name. */
export function createHmacSigner(inputs: HmacSignerInputs): Signer {
  const secret = inputs.env["CALIBRE_MCP_SECRET"]?.trim();
  let key: Buffer | undefined = secret ? Buffer.from(secret, "utf8") : undefined;
  // Read or made on first use: with no token signed yet, the Data directory stays untouched.
  const keyOf = (): Buffer => (key ??= storedKey(inputs.dataDir.root()));
  const sign = (payload: string): string => createHmac("sha256", keyOf()).update(payload).digest("base64url");
  return {
    sign,
    verify(payload, signature) {
      const expected = Buffer.from(sign(payload));
      const given = Buffer.from(signature);
      return given.length === expected.length && timingSafeEqual(given, expected);
    },
  };
}

/** The key file's key, made first when there is none; two processes starting at once end with one key. */
function storedKey(root: string): Buffer {
  const file = join(root, KEY_FILE);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  try {
    return parseKey(file, readFileSync(file, "utf8"));
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  // Written aside, then linked into place: link fails when another process won, and nobody ever reads half a key.
  const draft = join(root, `${KEY_FILE}.${process.pid}.${randomBytes(4).toString("hex")}`);
  writeFileSync(draft, randomBytes(32).toString("hex"), { mode: 0o600 });
  try {
    linkSync(draft, file);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  } finally {
    rmSync(draft, { force: true });
  }
  return parseKey(file, readFileSync(file, "utf8"));
}

function parseKey(file: string, text: string): Buffer {
  const hex = text.trim();
  if (!KEY_HEX.test(hex)) {
    throw new Error(`${file} does not hold a signing key; delete it and the server makes a new one.`);
  }
  return Buffer.from(hex, "hex");
}

const isMissing = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "ENOENT";
