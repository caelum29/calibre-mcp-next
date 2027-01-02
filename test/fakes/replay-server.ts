// A local node:http server that replays the recorded Content Server responses (ADR-0015), so
// adapter tests exercise real URLs, headers and login without a Calibre. Every test file starts
// its own on port 0, so vitest can run files in parallel.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { WRITE_SERVER_FLAGS, type WriteServer } from "./record-targets.js";
import { bodyBytes, bodyHash, type Recording } from "./recording.js";

const FIXTURES = join(import.meta.dirname, "..", "fixtures", "content-server");
const HOP_HEADERS = new Set(["content-length", "connection", "keep-alive", "transfer-encoding"]);

export interface Login {
  scheme: "digest" | "basic";
  username: string;
  password: string;
}

/** A canned answer a test substitutes for the recording of one request. */
export interface Canned {
  status?: number;
  body?: string;
  /** The body in chunks, sent as they come, in place of `body`: one that never ends keeps the connection open (#959). */
  chunks?: AsyncIterable<string>;
  /** Headers sent with it, such as a fresh `www-authenticate` challenge. */
  headers?: Record<string, string>;
  /** Never answer: the request ends only when the client gives up (see ManualClock). */
  hold?: true;
  /** Read the request, then drop the connection without an answer. */
  drop?: true;
}

export interface ReceivedRequest {
  method: string;
  target: string;
  /** Hex sha-256 of the body (canonical JSON for `application/json`); absent without a body. */
  bodyHash: string | undefined;
  authorization: string | undefined;
  contentType: string | undefined;
  /** The `Range` header as sent (#712); absent without one. */
  range: string | undefined;
  /** The request body as sent; empty for a GET. */
  body: Uint8Array;
}

export interface ReplayOptions {
  /** Require this login, answering with the challenge recorded from a real Calibre. */
  login?: Login;
  /** Decide per request; `attempt` counts requests for the same target from 1. */
  intercept?: (target: string, attempt: number, method: string) => Canned | undefined;
  /** Hand-made recordings served next to the committed ones, such as a write no one recorded yet. */
  extraRecordings?: readonly Recording[];
  /**
   * The recorder's write server whose tagged recordings answer (`<server>--…`, #223): a request
   * recorded on two servers gets the answer of this one. `local-write` when absent.
   */
  writeServer?: WriteServer;
}

export interface ReplayServer {
  url: string;
  requests: ReceivedRequest[];
  close(): Promise<void>;
}

interface Recordings {
  /** By {@link requestKey}: a write answers only its own method, target and body (ADR-0025). */
  open: Map<string, Recording>;
  /** Recordings tagged by the write server they were made on, by {@link requestKey}. */
  tagged: Map<string, Map<string, Recording>>;
  digest: Recording;
  basic: Recording;
}

// built from the recorder's servers, so a new one is replayed without a second edit here
const WRITE_SERVER_TAG = new RegExp(`^(${Object.keys(WRITE_SERVER_FLAGS).join("|")})--`);

/** What a request is matched on: its method, target, body hash and, for a byte-range GET (#712), its Range. */
interface MatchedRequest {
  method: string;
  target: string;
  hash: string | undefined;
  range: string | undefined;
}

const requestKey = ({ method, target, hash, range }: MatchedRequest): string =>
  `${method} ${target} ${hash ?? ""} ${range ?? ""}`;

const recordingKey = (recording: Recording): string =>
  requestKey({
    method: recording.method ?? "GET",
    target: recording.target,
    hash: recording.request && bodyHash(recording.request),
    range: recording.range,
  });

/**
 * The hash a recording of this body carries. A JSON body is hashed as canonical JSON, so its key
 * order does not matter; one that does not parse is hashed as bytes and matches no JSON recording.
 */
function receivedBodyHash(contentType: string | undefined, body: Uint8Array): string | undefined {
  if (body.length === 0) return undefined;
  if (contentType?.startsWith("application/json")) {
    try {
      return bodyHash({ json: JSON.parse(new TextDecoder().decode(body)) });
    } catch {
      // not JSON after all: hashed as bytes below
    }
  }
  return bodyHash({ bytes: body });
}

function loadRecordings(extra: readonly Recording[]): Recordings {
  const open = new Map<string, Recording>(extra.map((recording) => [recordingKey(recording), recording]));
  const tagged = new Map<string, Map<string, Recording>>();
  const challenge: Partial<Record<"digest" | "basic", Recording>> = {};
  for (const file of readdirSync(FIXTURES).filter((f) => f.endsWith(".json"))) {
    const recording: unknown = JSON.parse(readFileSync(join(FIXTURES, file), "utf8"));
    if (!isRecording(recording)) throw new Error(`${file} is not a recording`);
    const tag = /^(digest|basic)--/.exec(file)?.[1];
    const server = WRITE_SERVER_TAG.exec(file)?.[1];
    if (tag === "digest" || tag === "basic") challenge[tag] = recording;
    else if (server) {
      const byKey = tagged.get(server) ?? new Map<string, Recording>();
      tagged.set(server, byKey.set(recordingKey(recording), recording));
    } else open.set(recordingKey(recording), recording);
  }
  if (!challenge.digest || !challenge.basic) throw new Error("fixtures lack the digest/basic challenge recordings");
  return { open, tagged, digest: challenge.digest, basic: challenge.basic };
}

function isRecording(value: unknown): value is Recording {
  if (typeof value !== "object" || value === null) return false;
  return "target" in value && "status" in value && ("json" in value || "body" in value);
}

const md5 = (text: string): string => createHash("md5").update(text).digest("hex");

/** Parse `Digest a="b", c=d` into a map. */
function digestParams(header: string): Map<string, string> {
  const params = new Map<string, string>();
  for (const [, key, quoted, bare] of header.matchAll(/(\w+)=(?:"([^"]*)"|([^\s,]+))/g)) {
    params.set(key ?? "", quoted ?? bare ?? "");
  }
  return params;
}

/** A verifier of RFC 7616 `Authorization: Digest` headers (MD5, qop=auth) for requests of `method`. */
export function digestCheck(method: string): (authorization: string, login: Login, nonce: string) => boolean {
  return (authorization, login, nonce) => {
    if (!authorization.startsWith("Digest ")) return false;
    const p = digestParams(authorization.slice("Digest ".length));
    const ha1 = md5(`${login.username}:${p.get("realm")}:${login.password}`);
    // Calibre hashes the request's own method into HA2.
    const ha2 = md5(`${method}:${p.get("uri")}`);
    const expected = md5(`${ha1}:${nonce}:${p.get("nc")}:${p.get("cnonce")}:${p.get("qop")}:${ha2}`);
    return p.get("username") === login.username && p.get("nonce") === nonce && p.get("response") === expected;
  };
}

/** The digest check for a GET, which every read test sends. */
export const digestValid = digestCheck("GET");

function basicValid(authorization: string, login: Login): boolean {
  const expected = Buffer.from(`${login.username}:${login.password}`).toString("base64");
  return authorization === `Basic ${expected}`;
}

function send(res: ServerResponse, recording: Recording): void {
  const body = bodyBytes(recording);
  const kept = Object.entries(recording.headers).filter(([name]) => !HOP_HEADERS.has(name));
  res.writeHead(recording.status, Object.fromEntries([...kept, ["content-length", String(body.length)]]));
  res.end(body);
}

/** Answer with a canned response, hold the request open, or drop its connection. */
function answerCanned(req: IncomingMessage, res: ServerResponse, canned: Canned): void {
  if (canned.hold) return;
  if (canned.drop) {
    req.socket.destroy();
    return;
  }
  res.writeHead(canned.status ?? 200, { "content-type": "text/plain", ...canned.headers });
  if (canned.chunks) void sendChunks(res, canned.chunks);
  else res.end(canned.body ?? "");
}

/** Send each chunk as it comes; a client that gave up ends it. */
async function sendChunks(res: ServerResponse, chunks: AsyncIterable<string>): Promise<void> {
  for await (const chunk of chunks) {
    if (res.destroyed) return;
    res.write(chunk);
  }
  res.end();
}

function authorized(req: IncomingMessage, login: Login, challenge: Recording): boolean {
  const header = req.headers.authorization;
  if (!header) return false;
  if (login.scheme === "basic") return basicValid(header, login);
  const nonce = digestParams(challenge.headers["www-authenticate"] ?? "").get("nonce") ?? "";
  return digestCheck(req.method ?? "GET")(header, login, nonce);
}

/** Start a replay server; call `close()` in `afterAll`. */
export async function startReplayServer(options: ReplayOptions = {}): Promise<ReplayServer> {
  const recordings = loadRecordings(options.extraRecordings ?? []);
  const requests: ReceivedRequest[] = [];
  const attempts = new Map<string, number>();
  const handle = (req: IncomingMessage, res: ServerResponse, body: Uint8Array): void => {
    const method = req.method ?? "GET";
    const target = req.url ?? "/";
    const attempt = (attempts.get(target) ?? 0) + 1;
    attempts.set(target, attempt);
    const contentType = req.headers["content-type"];
    const hash = receivedBodyHash(contentType, body);
    const { authorization, range } = req.headers;
    requests.push({ method, target, bodyHash: hash, authorization, contentType, range, body });
    const canned = options.intercept?.(target, attempt, method);
    if (canned) return answerCanned(req, res, canned);
    const { login } = options;
    const challenge = login && recordings[login.scheme];
    if (login && challenge && !authorized(req, login, challenge)) return send(res, challenge);
    const key = requestKey({ method, target, hash, range });
    const recording = recordings.tagged.get(options.writeServer ?? "local-write")?.get(key) ?? recordings.open.get(key);
    if (recording) return send(res, recording);
    res.writeHead(404, { "content-type": "text/plain" }).end(`no recording for ${method} ${target}`);
  };
  // The body is read in full first: a test checks what was sent, and the recording to answer
  // with depends on its hash.
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => handle(req, res, new Uint8Array(Buffer.concat(chunks))));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("replay server has no TCP address");
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        // a held request may still be open; close() alone would wait for it
        server.closeAllConnections();
      }),
  };
}
