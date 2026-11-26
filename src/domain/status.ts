// The status report of the `calibre_status` tool and its plain-text rendering. Pure: the use-case
// in app/status.ts gathers the facts. Clients may drop structuredContent, so formatStatus carries
// every fact in the report (ADR-0010).
import type { ErrorCode } from "./error-codes.js";
import type { AuthScheme } from "./library.js";
import type { ProtocolEra } from "./protocol-era.js";

export type FullTextSearch = "enabled" | "disabled" | "unknown";

export type LibraryStatus = {
  id: string;
  name: string;
  isDefault: boolean;
  fullTextSearch: FullTextSearch;
};

export type StatusProblem = { code: ErrorCode; retryable: boolean; message: string };

export type StatusReport = {
  server: { name: string; version: string };
  protocolEra: ProtocolEra;
  contentServer: { url: string; reachable: boolean; problem: StatusProblem | null };
  /** `9.19.0`, or `unknown` when the server is unreachable or sent no `Server: calibre X` header. */
  calibreVersion: string;
  /** `unknown` when the Content Server could not be asked. */
  libraries: LibraryStatus[] | "unknown";
  /** The login scheme that worked; `unknown` when the Content Server could not be asked. */
  login: AuthScheme | "unknown";
  writeGate: "on" | "off";
  /** Things the user should fix, each a full sentence. */
  warnings: string[];
};

function renderLibrary(library: LibraryStatus): string {
  const marks = [library.isDefault ? "default" : undefined, `full-text search ${library.fullTextSearch}`];
  return `- ${library.name} (Library ID ${library.id}; ${marks.filter(Boolean).join(", ")})`;
}

/** The report as text: every fact of the structured form, in reading order. */
export function formatStatus(report: StatusReport): string {
  const { contentServer: cs } = report;
  const lines = [
    `${report.server.name} ${report.server.version}, protocol era ${report.protocolEra}.`,
    cs.reachable
      ? `Content Server at ${cs.url}: reachable. Calibre version ${report.calibreVersion}. Login: ${report.login}.`
      : `Content Server at ${cs.url}: unreachable. ${cs.problem?.message ?? ""} Calibre version unknown. Libraries unknown.`,
    `Write gate: ${report.writeGate} (write tools are ${report.writeGate === "on" ? "listed" : "not listed"}).`,
  ];
  if (report.libraries !== "unknown") {
    lines.push(`Libraries (${report.libraries.length}):`, ...report.libraries.map(renderLibrary));
  }
  for (const warning of report.warnings) lines.push(`Warning: ${warning}`);
  return lines.join("\n");
}
