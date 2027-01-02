// Use-case: the status report. Asks the Content Server what it serves and folds a failure into
// the report instead of failing the tool: a status check that errors out when Calibre is down
// would hide exactly the fact it exists to report. Write access is probed once, against the Content
// Server's own default Library, whatever the Write gate says: the probe writes nothing, and with the gate off it tells the
// user whether turning it on would work (#223). Domain + ports only.
import { isAtLeast } from "../domain/content-server/calibre-version.js";
import { describeContentServerError, serverAnswered } from "../domain/content-server/content-server-error.js";
import type { WriteAccess } from "../domain/content-server/write-access.js";
import { chooseDefaultLibrary, unservedSetting } from "../domain/library/library-choice.js";
import type { LibraryInfo } from "../domain/library/library.js";
import { converterWarnings } from "../domain/diagnosis/converters.js";
import { confirmationPath, type ClientCapabilities } from "../domain/diagnosis/client-capabilities.js";
import type { ProtocolEra } from "../domain/diagnosis/protocol-era.js";
import type { FullTextSearch, LibraryStatus, StatusReport } from "../domain/diagnosis/status.js";
import type { ContentServer } from "./ports/content-server.js";
import type { ConverterLookup } from "./ports/converters.js";
import type { ServerLog } from "./ports/log.js";
import type { RuntimeInfo, Settings } from "./ports/runtime.js";

type StatusServer = Pick<ContentServer, "ftsEnabled" | "libraryInfo" | "writeAccess">;

export interface StatusPorts {
  server: StatusServer;
  settings: Settings;
  runtime: RuntimeInfo;
  converters: ConverterLookup;
  /** Read only: use-cases never write to the Server log (ADR-0020). */
  log: Pick<ServerLog, "snapshot">;
}

/** What the status report is asked for. */
export interface StatusRequest {
  /** The protocol era of this connection, which the report names. */
  era: ProtocolEra;
  /** What the connection's client declared, which decides how a destructive write is confirmed. */
  clientCapabilities: ClientCapabilities;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Basic auth sends the password base64-encoded, not encrypted: fine on this machine, not across a network. */
function basicOverPlainHttp(serverUrl: string, info: LibraryInfo): string[] {
  const { protocol, hostname } = new URL(serverUrl);
  const remote = !LOCAL_HOSTS.has(hostname) && !hostname.endsWith(".localhost");
  if (info.authScheme !== "basic" || protocol !== "http:" || !remote) return [];
  return [
    `The Content Server at ${serverUrl} uses basic authentication over plain http://, so the password travels in almost clear text. Use https:// or put a TLS reverse proxy in front of Calibre.`,
  ];
}

// The first Calibre whose Content Server refuses template searches itself.
const TEMPLATES_REFUSED_FROM = "9.2.1";

/** Before 9.2.1 Calibre runs template searches, which can be python: code (#172); this server sends none. */
function templatesRunInCalibre(info: LibraryInfo): string[] {
  const version = info.calibreVersion;
  if (version === "unknown" || isAtLeast(version, TEMPLATES_REFUSED_FROM)) return [];
  return [
    `Calibre ${version.text} runs template searches, which can run code inside Calibre. This server never sends one, but anything else that can reach the Content Server can. Update Calibre to ${TEMPLATES_REFUSED_FROM} or newer.`,
  ];
}

// Calibre lists only the Libraries a login may open, so one probe stands for the login.
const notProbed = (reachable: boolean): WriteAccess => ({
  access: "unknown",
  reason: reachable ? "the Content Server did not give its Libraries" : "the Content Server is unreachable",
});

/** The Write gate lists every write tool and Calibre refuses each of them: the user should know first. */
function writesWillFail(writeGate: StatusReport["writeGate"], writeAccess: WriteAccess): string[] {
  if (writeGate !== "on" || writeAccess.access !== "refused") return [];
  return [
    `The Write gate is on (CALIBRE_MCP_ENABLE_WRITE), but Calibre refuses writes from this login: ${writeAccess.reason}. Every write tool will fail with write_access_denied until the user grants write access in Calibre: "Allow un-authenticated local connections to make changes" (Preferences > Sharing over the net) for a Calibre on this machine without a login, or write access for the user account in Preferences > Sharing over the net > User accounts.`,
  ];
}

/** A mistyped setting fails every read that names no Library: the user should know before one does. */
function settingNamesNoLibrary(setting: string | undefined, info: LibraryInfo): string[] {
  if (setting === undefined || chooseDefaultLibrary(info, setting).ok) return [];
  const known = info.libraries.map((library) => library.id).join(", ");
  return [
    `${unservedSetting(setting)}, so a read that names no Library is refused. Library IDs served: ${known || "none"}. Fix or remove it and restart this server.`,
  ];
}

async function describeLibraries(
  server: StatusServer,
  info: LibraryInfo,
  setting: string | undefined,
): Promise<LibraryStatus[]> {
  const chosen = chooseDefaultLibrary(info, setting);
  const defaultId = chosen.ok ? chosen.value : undefined;
  return Promise.all(
    info.libraries.map(async (library) => {
      const fts = await server.ftsEnabled(library.id);
      const fullTextSearch: FullTextSearch = !fts.ok ? "unknown" : fts.value ? "enabled" : "disabled";
      return { id: library.id, name: library.name, isDefault: library.id === defaultId, fullTextSearch };
    }),
  );
}

export async function getStatus(ports: StatusPorts, request: StatusRequest): Promise<StatusReport> {
  const { server, settings, runtime } = ports;
  const converters = ports.converters.converters();
  const base = {
    server: { name: runtime.serverName(), version: runtime.serverVersion() },
    protocolEra: request.era,
    writeGate: settings.writeEnabled ? ("on" as const) : ("off" as const),
    clientCapabilities:
      request.clientCapabilities === "unknown" ? ("unknown" as const) : request.clientCapabilities.names,
    confirmationPath: confirmationPath(request.clientCapabilities),
    converters,
  };
  const info = await server.libraryInfo();
  if (!info.ok) {
    const problem = {
      code: info.error.code,
      retryable: info.error.retryable,
      message: describeContentServerError(info.error),
    };
    const reachable = serverAnswered(info.error);
    return {
      ...base,
      contentServer: { url: settings.serverUrl, reachable, problem },
      calibreVersion: "unknown",
      libraries: "unknown",
      login: "unknown",
      writeAccess: notProbed(reachable),
      // the converters are local, so they are known without the Content Server
      warnings: converterWarnings(converters),
      serverLog: ports.log.snapshot(),
    };
  }
  const { value } = info;
  const [libraries, writeAccess] = await Promise.all([
    describeLibraries(server, value, settings.library),
    server.writeAccess(value.defaultLibraryId),
  ]);
  return {
    ...base,
    contentServer: { url: settings.serverUrl, reachable: true, problem: null },
    calibreVersion: value.calibreVersion === "unknown" ? "unknown" : value.calibreVersion.text,
    libraries,
    login: value.authScheme,
    writeAccess,
    warnings: [
      ...settingNamesNoLibrary(settings.library, value),
      ...basicOverPlainHttp(settings.serverUrl, value),
      ...templatesRunInCalibre(value),
      ...writesWillFail(base.writeGate, writeAccess),
      ...converterWarnings(converters),
    ],
    // After asking Calibre, so the retries of this very check are counted too.
    serverLog: ports.log.snapshot(),
  };
}

/** getStatus bound to its ports: what the tool injects (ADR-0021). */
export type GetStatus = (request: StatusRequest) => Promise<StatusReport>;

/** Binds getStatus to its ports; the Slice module calls it through provideOverPorts. */
export const createGetStatus =
  (ports: StatusPorts): GetStatus =>
  (request) =>
    getStatus(ports, request);

/** DI token for {@link GetStatus}. */
export const GET_STATUS = Symbol("GetStatus");
