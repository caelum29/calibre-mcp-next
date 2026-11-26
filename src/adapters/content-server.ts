// The Content Server over Node fetch (ADR-0002): every Calibre call goes through here. Owns the
// failure policy for the whole server: a timeout on every request, retries only for idempotent
// GETs and only on timeouts, connection errors and 5xx (with jitter, inside a total deadline), and
// the login of ADR-0007. Retries live here and nowhere above. Expected failures are returned as
// ContentServerError values (ADR-0016).
import { setTimeout as sleep } from "node:timers/promises";
import type { ContentServer, ContentServerSettings } from "../app/ports.js";
import { parseServerHeader } from "../domain/calibre-version.js";
import type { ContentServerError } from "../domain/content-server-error.js";
import type { JsonObject } from "../domain/json.js";
import type { AuthScheme, Library, LibraryInfo } from "../domain/library.js";
import { err, ok, type Result } from "../domain/result.js";
import { basicHeader, createDigestSession, parseChallenge, type Credentials, type DigestSession } from "./http-auth.js";

interface Answer {
  status: number;
  headers: Headers;
  text: string;
}

type Outcome = Result<Answer, ContentServerError>;

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function credentialsOf(settings: ContentServerSettings): Credentials | undefined {
  const { username, password } = settings;
  return username && password ? { username, password } : undefined;
}

export function createContentServer(settings: ContentServerSettings): ContentServer {
  const base = settings.serverUrl.replace(/\/+$/, "");
  const credentials = credentialsOf(settings);
  let scheme: AuthScheme = "none";
  let digest: DigestSession | undefined;

  const authHeader = (target: string): string | undefined => {
    if (!credentials) return undefined;
    if (scheme === "basic") return basicHeader(credentials);
    return scheme === "digest" ? digest?.header(credentials, target) : undefined;
  };

  /** One HTTP round trip; connection problems and timeouts become failed Results. */
  async function roundTrip(target: string, authorization: string | undefined, timeoutMs: number): Promise<Outcome> {
    try {
      const res = await fetch(`${base}${target}`, {
        headers: authorization ? { authorization } : {},
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "manual",
      });
      return ok({ status: res.status, headers: res.headers, text: await res.text() });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      return err(
        timedOut
          ? { code: "timeout", retryable: true, url: base, attempts: 1 }
          : { code: "unreachable", retryable: true, url: base },
      );
    }
  }

  /** A round trip plus the login dance: answer a 401 challenge once, remember what worked. */
  async function withLogin(target: string, timeoutMs: number): Promise<Outcome> {
    const sent = authHeader(target);
    const first = await roundTrip(target, sent, timeoutMs);
    if (!first.ok || first.value.status !== 401) return first;
    if (!credentials) return err({ code: "login_required", retryable: false, url: base });
    const challenge = parseChallenge(first.value.headers.get("www-authenticate"));
    const refused = err<ContentServerError>({
      code: "login_refused",
      retryable: false,
      url: base,
      username: credentials.username,
    });
    if (!challenge || (sent !== undefined && !(challenge.scheme === "digest" && challenge.stale))) return refused;
    scheme = challenge.scheme;
    if (challenge.scheme === "digest") digest = createDigestSession(challenge);
    const second = await roundTrip(target, authHeader(target), timeoutMs);
    return second.ok && second.value.status === 401 ? refused : second;
  }

  /** GET with retries on timeout, connection error and 5xx only, inside the total deadline. */
  async function get(target: string): Promise<Outcome> {
    const started = Date.now();
    for (let attempt = 1; ; attempt += 1) {
      const remaining = settings.totalDeadlineMs - (Date.now() - started);
      const outcome = await withLogin(target, Math.max(1, Math.min(settings.requestTimeoutMs, remaining)));
      const failure = !outcome.ok
        ? outcome.error
        : outcome.value.status >= 500
          ? serverError(outcome.value)
          : undefined;
      // A success, a 4xx or a login problem is final: trying again cannot change it.
      if (!failure?.retryable) return outcome;
      const delay = settings.retryBaseDelayMs * 2 ** (attempt - 1) * (0.5 + Math.random());
      const spent = Date.now() - started;
      if (attempt > settings.maxRetries || spent + delay >= settings.totalDeadlineMs) {
        return err(failure.code === "timeout" ? { ...failure, attempts: attempt } : failure);
      }
      await sleep(delay);
    }
  }

  const serverError = (answer: Answer): ContentServerError => ({
    code: "server_error",
    retryable: true,
    url: base,
    status: answer.status,
  });

  async function getJson(target: string): Promise<Result<{ json: unknown; headers: Headers }, ContentServerError>> {
    const outcome = await get(target);
    if (!outcome.ok) return outcome;
    const { status, headers, text } = outcome.value;
    const bad = err<ContentServerError>({ code: "bad_response", retryable: false, url: base, status });
    if (status !== 200) return bad;
    try {
      const json: unknown = JSON.parse(text);
      return ok({ json, headers });
    } catch {
      return bad;
    }
  }

  return {
    async libraryInfo() {
      const res = await getJson("/ajax/library-info");
      if (!res.ok) return res;
      const info = parseLibraryInfo(res.value.json, res.value.headers, scheme);
      return info ? ok(info) : err({ code: "bad_response", retryable: false, url: base, status: 200 });
    },
    async ftsEnabled(libraryId) {
      const res = await getJson(`/interface-data/init?library_id=${encodeURIComponent(libraryId)}`);
      if (!res.ok) return res;
      const enabled = isRecord(res.value.json) ? res.value.json["fts_enabled"] : undefined;
      return typeof enabled === "boolean"
        ? ok(enabled)
        : err({ code: "bad_response", retryable: false, url: base, status: 200 });
    },
    async bookCount(libraryId) {
      // A search with zero results is the lightest call that reports the Library's total.
      const res = await getJson(`/ajax/search/${encodeURIComponent(libraryId)}?num=0`);
      if (!res.ok) return res;
      const total = isRecord(res.value.json) ? res.value.json["total_num"] : undefined;
      return typeof total === "number" && Number.isInteger(total) && total >= 0
        ? ok(total)
        : err({ code: "bad_response", retryable: false, url: base, status: 200 });
    },
  };
}

/** Map `/ajax/library-info` JSON plus the Server header; undefined when the shape is wrong. */
function parseLibraryInfo(json: unknown, headers: Headers, authScheme: AuthScheme): LibraryInfo | undefined {
  if (!isRecord(json) || !isRecord(json["library_map"]) || typeof json["default_library"] !== "string") {
    return undefined;
  }
  const libraries: Library[] = [];
  for (const [id, name] of Object.entries(json["library_map"])) {
    if (typeof name !== "string") return undefined;
    libraries.push({ id, name });
  }
  return {
    libraries,
    defaultLibraryId: json["default_library"],
    calibreVersion: parseServerHeader(headers.get("server") ?? undefined),
    authScheme,
  };
}
