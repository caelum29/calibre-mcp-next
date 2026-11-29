// HTTP login for the Content Server (ADR-0007): Calibre's `--auth-mode auto` answers 401 with a
// Digest challenge on plain HTTP and Basic over SSL, so both are supported. Node's fetch does
// neither by itself. Pure apart from the random client nonce.
import { createHash, randomBytes } from "node:crypto";

export interface Credentials {
  username: string;
  password: string;
}

/** A parsed `WWW-Authenticate` challenge, or undefined when it is neither Digest nor Basic. */
export type Challenge =
  | { scheme: "basic" }
  | { scheme: "digest"; realm: string; nonce: string; qop: boolean; opaque?: string; stale: boolean };

const md5 = (text: string): string => createHash("md5").update(text).digest("hex");

function params(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, key, quoted, bare] of text.matchAll(/(\w+)=(?:"([^"]*)"|([^\s,]+))/g)) {
    out.set((key ?? "").toLowerCase(), quoted ?? bare ?? "");
  }
  return out;
}

/** Read a `WWW-Authenticate` header value; MD5 digest with `qop=auth` is what Calibre sends. */
export function parseChallenge(header: string | null): Challenge | undefined {
  if (!header) return undefined;
  if (/^basic\b/i.test(header)) return { scheme: "basic" };
  if (!/^digest\b/i.test(header)) return undefined;
  const p = params(header.slice("digest".length));
  const realm = p.get("realm");
  const nonce = p.get("nonce");
  if (realm === undefined || nonce === undefined) return undefined;
  const algorithm = (p.get("algorithm") ?? "MD5").toUpperCase();
  if (algorithm !== "MD5") return undefined;
  const opaque = p.get("opaque");
  const challenge: Challenge = {
    scheme: "digest",
    realm,
    nonce,
    qop: (p.get("qop") ?? "")
      .split(",")
      .map((q) => q.trim())
      .includes("auth"),
    stale: p.get("stale")?.toLowerCase() === "true",
  };
  if (opaque !== undefined) challenge.opaque = opaque;
  return challenge;
}

export function basicHeader({ username, password }: Credentials): string {
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}

/** A Digest session: counts how often one server nonce was used, since Digest requires a rising `nc`. */
export interface DigestSession {
  /** `Authorization` header value for a request of `method` to `uri` (path plus query). */
  header(credentials: Credentials, method: string, uri: string): string;
}

export function createDigestSession(challenge: Extract<Challenge, { scheme: "digest" }>): DigestSession {
  let uses = 0;
  return {
    header(credentials, method, uri) {
      const { realm, nonce, qop, opaque } = challenge;
      const ha1 = md5(`${credentials.username}:${realm}:${credentials.password}`);
      // Calibre computes HA2 from the request's own method (ADR-0025).
      const ha2 = md5(`${method}:${uri}`);
      const fields = [
        `username="${credentials.username}"`,
        `realm="${realm}"`,
        `nonce="${nonce}"`,
        `uri="${uri}"`,
        'algorithm="MD5"',
      ];
      let response = md5(`${ha1}:${nonce}:${ha2}`);
      if (qop) {
        uses += 1;
        const nc = uses.toString(16).padStart(8, "0");
        const cnonce = randomBytes(8).toString("hex");
        response = md5(`${ha1}:${nonce}:${nc}:${cnonce}:auth:${ha2}`);
        fields.push("qop=auth", `nc=${nc}`, `cnonce="${cnonce}"`);
      }
      fields.push(`response="${response}"`);
      if (opaque !== undefined) fields.push(`opaque="${opaque}"`);
      return `Digest ${fields.join(", ")}`;
    },
  };
}
