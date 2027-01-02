// What a command of the command line works with, in its first lines: a terminal has not the settings of the MCP client
// (ADR-0067).

export interface CommandSetting {
  contentServer: string;
  dataDir: string;
  modelsDir: string;
}

/** The first lines of a command. */
export const describeSetting = ({ contentServer, dataDir, modelsDir }: CommandSetting): string =>
  [`Content Server: ${contentServer}`, `Data directory: ${dataDir}`, `Models folder: ${modelsDir}`].join("\n");
