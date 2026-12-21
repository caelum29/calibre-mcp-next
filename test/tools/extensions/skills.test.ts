// The Skills extension (#738): the real AppModule serves skills/calibre/ over MCP from every server
// instance, on both eras. A skill folder that is missing or invalid fails the connection, and the
// Server log names it.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { skillsExtension } from "../../../src/tools/extensions/skills.js";
import { connectStdio, type Connected, type Mode, type PortOverrides } from "../../helpers.js";

const ROOT = join(import.meta.dirname, "../../..");
const SKILL_URI = "skill://calibre/SKILL.md";

const SKILL = z.object({ uri: z.string(), frontmatter: z.object({ name: z.string(), description: z.string() }) });
const LISTED = z.object({ skills: z.array(SKILL) });
const GOT = z.object({ skill: SKILL });
// one Server log record, as an agent reads it (ADR-0020)
const LINE = z.object({ lvl: z.string(), msg: z.string() });

const manifest = (name: string): string => `---\nname: ${name}\ndescription: A test skill.\n---\n\nBody.\n`;

const open: Connected[] = [];
const temps: string[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function connect(mode: Mode, ports: PortOverrides = {}): Promise<Connected["client"]> {
  const connected = await connectStdio(mode, [], ports);
  open.push(connected);
  return connected.client;
}

/** A temp skills root holding `files` (path under the root → text). */
function skillsRoot(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "skills-"));
  temps.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const listSkills = (client: Connected["client"]) => client.request({ method: "skills/list", params: {} }, LISTED);

/** The shipped skill, its expected frontmatter read from the file itself. */
function shipped(): { text: string; frontmatter: { name: string; description: string } } {
  const text = readFileSync(join(ROOT, "skills/calibre/SKILL.md"), "utf8");
  const description = /^description: "?(.+?)"?$/m.exec(text)?.[1] ?? "no description line";
  return { text, frontmatter: { name: "calibre", description } };
}

describe.each([
  { mode: { pin: "2026-07-28" } as Mode, era: "modern" },
  { mode: "legacy" as Mode, era: "legacy" },
])("Skills over MCP, $era era", ({ mode }) => {
  it("advertises the skills capability", async () => {
    const client = await connect(mode);
    expect(client.getServerCapabilities()?.extensions?.["io.modelcontextprotocol/skills"]).toEqual({
      directoryRead: true,
    });
  });

  it("lists and gets the calibre skill with its frontmatter's name and description", async () => {
    const client = await connect(mode);
    const { frontmatter } = shipped();
    expect((await listSkills(client)).skills).toEqual([{ uri: SKILL_URI, frontmatter }]);
    const got = await client.request({ method: "skills/get", params: { uri: SKILL_URI } }, GOT);
    expect(got.skill).toEqual({ uri: SKILL_URI, frontmatter });
  });

  it("serves the exact bytes of SKILL.md", async () => {
    const client = await connect(mode);
    const { contents } = await client.readResource({ uri: SKILL_URI });
    expect(contents).toEqual([expect.objectContaining({ uri: SKILL_URI, text: shipped().text })]);
  });

  it("serves a bundled reference file", async () => {
    const client = await connect(mode);
    const uri = "skill://calibre/references/find-a-topic.md";
    const { contents } = await client.readResource({ uri });
    const text = readFileSync(join(ROOT, "skills/calibre/references/find-a-topic.md"), "utf8");
    expect(contents).toEqual([expect.objectContaining({ uri, text })]);
  });

  it("still connects and lists the tools", async () => {
    const client = await connect(mode);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain("calibre_status");
  });

  it("loads the catalog once and attaches it to every server", async () => {
    const root = skillsRoot({ "calibre/SKILL.md": manifest("calibre") });
    const extensions = [skillsExtension(root)];
    const first = await connect(mode, { extensions });
    expect((await listSkills(first)).skills).toHaveLength(1);
    // gone from disk: only a catalog that is already loaded can still list it
    rmSync(root, { recursive: true });
    const second = await connect(mode, { extensions });
    expect((await listSkills(second)).skills).toHaveLength(1);
  });

  it.each([
    { folder: "a missing folder", root: () => join(skillsRoot({}), "nope") },
    { folder: "a folder with no skill", root: () => skillsRoot({}) },
    { folder: "an invalid skill", root: () => skillsRoot({ "calibre/SKILL.md": manifest("other") }) },
  ])("fails the connection over $folder, and the error names its path", async ({ root }) => {
    const path = root();
    const lines: string[] = [];
    const listed = connect(mode, {
      extensions: [skillsExtension(path)],
      logWriter: (line) => void lines.push(line),
    }).then((client) => client.listTools());
    await expect(listed).rejects.toThrow();
    const records = lines.map((line) => LINE.parse(JSON.parse(line.slice(line.indexOf("{")))));
    expect(records).toContainEqual(expect.objectContaining({ lvl: "error", msg: expect.stringContaining(path) }));
  });

  it("fails the connection over one invalid skill beside a valid one, never serving the rest", async () => {
    const root = skillsRoot({ "calibre/SKILL.md": manifest("calibre"), "notes/SKILL.md": manifest("other") });
    const listed = connect(mode, { extensions: [skillsExtension(root)] }).then(listSkills);
    await expect(listed).rejects.toThrow();
  });

  it("writes the catalog's warnings to the Server log", async () => {
    const root = skillsRoot({ "calibre/SKILL.md": manifest("calibre"), "notes/skill.md": "not a manifest\n" });
    const lines: string[] = [];
    const client = await connect(mode, {
      extensions: [skillsExtension(root)],
      logWriter: (line) => void lines.push(line),
    });
    await listSkills(client);
    const records = lines.map((line) => LINE.parse(JSON.parse(line.slice(line.indexOf("{")))));
    expect(records).toContainEqual(
      expect.objectContaining({ lvl: "warn", msg: expect.stringContaining("notes/skill.md: did you mean SKILL.md?") }),
    );
  });
});

describe("the published package", () => {
  it("ships the skills folder", () => {
    const manifestJson: unknown = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(z.object({ files: z.array(z.string()) }).parse(manifestJson).files).toContain("skills");
  });
});
