// End to end (#1039): the package as a user gets it. It is built, packed and installed with npm into
// an empty folder outside the repository, and its command must serve what the checkout serves: what
// pnpm does to a dependency of this repository (a patch, an override) does not travel with the package.
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..");
const TMP = mkdtempSync(join(tmpdir(), "cmcp-packed-"));
const PACKAGE = join(TMP, "package");
const INSTALL = join(TMP, "install");
// a build, a pack and an install from the npm registry: far longer than a test, above all under load
const INSTALL_TIMEOUT = 600_000;
const OPTIONS = { timeout: 120_000 };

const run = promisify(execFile);
// `pnpm test` leaves its own npm_config_* settings behind; a user's npm has none of them
const USER_ENV: Record<string, string> = {};
for (const [name, value] of Object.entries(process.env)) {
  if (value !== undefined && !name.toLowerCase().startsWith("npm_")) USER_ENV[name] = value;
}

/** What a client is told at connect and by `tools/list`, from `server`. */
async function served(server: { command: string; args: string[]; cwd: string }, mode: "auto" | "legacy") {
  const client = new Client({ name: "packed-install", version: "0" }, { versionNegotiation: { mode } });
  const env = { ...USER_ENV, CALIBRE_MCP_DATA_DIR: join(TMP, "data") };
  await client.connect(new StdioClientTransport({ ...server, env, stderr: "ignore" }));
  try {
    const { tools } = await client.listTools();
    return {
      extensions: Object.keys(client.getServerCapabilities()?.extensions ?? {}).sort(),
      tools: tools.map((tool) => tool.name).sort(),
    };
  } finally {
    await client.close();
  }
}

describe.skipIf(process.platform === "win32")("the packed package, installed with npm", () => {
  beforeAll(async () => {
    // built into a temporary copy: the checkout's dist/ may be the one Claude Desktop runs
    mkdirSync(PACKAGE);
    mkdirSync(INSTALL);
    const tsc = join(ROOT, "node_modules", ".bin", "tsc");
    await run(tsc, ["-p", "tsconfig.build.json", "--outDir", join(PACKAGE, "dist")], { cwd: ROOT });
    for (const file of ["package.json", "skills", "README.md", "LICENSE"]) {
      cpSync(join(ROOT, file), join(PACKAGE, file), { recursive: true });
    }
    await run("npm", ["pack", "--pack-destination", TMP], { cwd: PACKAGE, env: USER_ENV });
    const tarball = readdirSync(TMP).find((file) => file.endsWith(".tgz")) ?? "no tarball packed";
    await run("npm", ["install", "--no-audit", "--no-fund", join(TMP, tarball)], { cwd: INSTALL, env: USER_ENV });
  }, INSTALL_TIMEOUT);

  afterAll(() => rmSync(TMP, { recursive: true, force: true }));

  it.each(["auto", "legacy"] as const)("serves a %s client what the checkout serves", OPTIONS, async (mode) => {
    const entry = join(ROOT, "src", "main.ts");
    const checkout = await served({ command: process.execPath, args: ["--import", "tsx", entry], cwd: ROOT }, mode);
    const installed = await served(
      { command: join(INSTALL, "node_modules", ".bin", "calibre-mcp-next"), args: [], cwd: INSTALL },
      mode,
    );

    // both lists empty would compare equal and prove nothing
    expect(checkout.extensions).toContain("io.modelcontextprotocol/skills");
    expect(installed).toEqual(checkout);
  });
});
