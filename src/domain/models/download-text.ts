// The texts of `models download`: what a human reads in the terminal (#991, ADR-0067).
import type { Downloaded, DownloadStep, ModelDownloadError } from "./download.js";
import type { ModelFile } from "./model-file.js";

/** What the command works with: a terminal has not the settings of the MCP client (ADR-0067). */
export interface CommandSetting {
  contentServer: string;
  dataDir: string;
  modelsDir: string;
}

function size(bytes: number): string {
  return bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.ceil(bytes / 1e3)} kB`;
}

const total = (files: readonly ModelFile[]): number => files.reduce((sum, file) => sum + file.bytes, 0);

/** The first lines of the command: where it works, and the two models with their sizes. */
export function describeStart(setting: CommandSetting, files: readonly ModelFile[]): string {
  const models = new Map<string, ModelFile[]>();
  for (const file of files) models.set(file.repository, [...(models.get(file.repository) ?? []), file]);
  return [
    `Content Server: ${setting.contentServer}`,
    `Data directory: ${setting.dataDir}`,
    `Models folder: ${setting.modelsDir}`,
    `The two search models, ${size(total(files))} in all:`,
    ...[...models].map(([repository, own]) => `  ${repository}, ${size(total(own))}`),
  ].join("\n");
}

export function describeStep(step: DownloadStep): string {
  if (step.kind === "replacing") return `${step.path} fails its check and is downloaded again.`;
  if (step.kind === "received") return `  ${size(step.done)} of ${size(step.total)}`;
  const { file, number, of } = step;
  return `Downloading ${number} of ${of}: ${file.repository}/${file.path} (${size(file.bytes)})`;
}

export function describeDownloaded({ downloaded }: Downloaded, folder: string): string {
  return downloaded === 0
    ? `Both models are already in ${folder} and pass their checks: nothing to download.`
    : `Both models are ready in ${folder}.`;
}

function whatFailed(error: ModelDownloadError): string {
  if (error.code === "disk_full") {
    return error.free === undefined
      ? `The disk is full: ${error.folder} takes no more.`
      : `Not enough room in ${error.folder}: the download needs ${size(error.needed)} and ${size(error.free)} are free.`;
  }
  const arrived = `${error.received} of ${error.expected} bytes arrived`;
  if (error.code === "download_failed") return `Could not download ${error.path}: ${error.reason}; ${arrived}.`;
  return error.received < error.expected
    ? `The download of ${error.path} ended early: ${arrived}. Nothing was kept under that name.`
    : `The download of ${error.path} does not match its checksum. Nothing was kept under that name.`;
}

/** What failed, and the whole command that goes on with the missing files. */
export function describeDownloadError(error: ModelDownloadError, command: string): string {
  const next = error.code === "disk_full" ? "Free some space, then run" : "To go on with the missing files, run";
  return `${whatFailed(error)}\n${next}:\n  ${command}`;
}

/** What an unknown command gets: the two commands. */
export function describeUsage(commands: { download: string; build: string }): string {
  return [
    "The commands are:",
    `  ${commands.download}`,
    "    downloads the two search models and checks them",
    `  ${commands.build}`,
    "    builds the Index; not there yet",
  ].join("\n");
}
