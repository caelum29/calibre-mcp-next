// `pnpm deviation-shadow` (#599) with stand-ins for `gh` and `age` on PATH: `fetch` writes the decrypted label
// files into the named folder, and the report reads the merged PRs through `gh` and exits 0 on any verdict.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { env, ROOT, script, tempDir, write } from "../hooks/temp-repo.js";

const CLI = join(ROOT, "scripts/deviation-shadow.mjs");

// answers each `gh` call from the JSON in FAKE_GH; `run download` writes the artifact's two ciphertexts
const FAKE_GH = String.raw`#!/usr/bin/env node
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
const fake = JSON.parse(process.env.FAKE_GH);
const line = args.join(" ");
const lines = (values) => values.map((value) => JSON.stringify(value)).join("\n");
if (line.startsWith("run download")) {
  const name = args[args.indexOf("-n") + 1];
  const dir = args[args.indexOf("-D") + 1];
  mkdirSync(dir, { recursive: true });
  for (const [model, record] of Object.entries(fake.records[name])) {
    writeFileSync(join(dir, model + ".json.age"), "SEALED:" + JSON.stringify(record));
  }
} else if (line.includes("actions/artifacts")) process.stdout.write(lines(fake.artifacts));
else if (line.startsWith("pr list")) process.stdout.write(JSON.stringify(fake.merged));
else if (line.includes("graphql")) {
  const number = /number=(\d+)/.exec(line)[1];
  process.stdout.write(JSON.stringify({ data: { repository: { pullRequest: fake.prs[number] } } }));
} else if (/pulls\/\d+\/files/.test(line)) process.stdout.write("src/a.ts\n");
else process.exitCode = 1;
`;
// "decrypts" the stand-in's ciphertext, only with the identity file the test names
const FAKE_AGE = String.raw`#!/usr/bin/env node
const { readFileSync } = require("node:fs");
const args = process.argv.slice(2);
const identity = args[args.indexOf("-i") + 1];
if (!args.includes("--decrypt") || readFileSync(identity, "utf8") !== "KEY") process.exit(1);
process.stdout.write(readFileSync(args.at(-1), "utf8").replace(/^SEALED:/, ""));
`;

const record = (pr: number, headSha: string, labelledAt: string) => ({
  pr,
  headSha,
  model: "opus",
  labelledAt,
  attempts: [],
  verdicts: [{ item: "D1", kind: "deviation", label: "critical", rule: "D-OPEN", why: headSha }],
});
const artifact = (name: string, createdAt: string, run: number) => ({
  name,
  created_at: createdAt,
  expired: false,
  run,
});
const pair = (pr: number, headSha: string, labelledAt: string) => ({
  opus: record(pr, headSha, labelledAt),
  sonnet: { ...record(pr, headSha, labelledAt), model: "sonnet" },
});

const FAKE = {
  artifacts: [
    artifact("deviation-shadow-5-new", "2026-12-12T11:00:00Z", 2),
    artifact("deviation-shadow-5-old", "2026-12-12T10:00:00Z", 1),
    artifact("parity-deviation-shadow-6-par", "2026-12-12T11:00:00Z", 3),
    artifact("other", "2026-12-12T11:00:00Z", 4),
  ],
  records: {
    "deviation-shadow-5-new": pair(5, "new", "2026-12-12T11:00:00.000Z"),
    "deviation-shadow-5-old": pair(5, "old", "2026-12-12T10:00:00.000Z"),
  },
};

/** A temp folder with the stand-ins, the identity file and an empty labels folder. */
function setup() {
  const root = tempDir();
  script(root, "bin/gh", FAKE_GH);
  script(root, "bin/age", FAKE_AGE);
  write(root, "identity.txt", "KEY");
  return { root, labels: join(root, "labels"), identity: join(root, "identity.txt") };
}

/** Runs the command with the stand-ins answering from `fake`. */
function run(
  root: string,
  args: string[],
  { fake = FAKE, extra = {} }: { fake?: object; extra?: NodeJS.ProcessEnv } = {},
) {
  const { DEVIATION_SHADOW_AGE_IDENTITY: _identity, ...base } = env;
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...base, ...extra, PATH: `${join(root, "bin")}:${env["PATH"] ?? ""}`, FAKE_GH: JSON.stringify(fake) },
  });
}

const headOf = (path: string) =>
  z.object({ headSha: z.string() }).parse(JSON.parse(readFileSync(path, "utf8"))).headSha;

describe("deviation-shadow fetch", () => {
  it("writes the newest head's records as <N>.json and sonnet/<N>.json, and prints no label", () => {
    const { root, labels, identity } = setup();
    const done = run(root, ["fetch", "--labels", labels, "--identity", identity]);
    expect(done.status).toBe(0);
    expect(headOf(join(labels, "5.json"))).toBe("new");
    expect(headOf(join(labels, "sonnet/5.json"))).toBe("new");
    expect(readdirSync(labels).toSorted()).toEqual(["5.json", "sonnet"]);
    expect(done.stdout + done.stderr).not.toMatch(/D-OPEN|critical/);
  });

  it("takes the identity from DEVIATION_SHADOW_AGE_IDENTITY and keeps a newer file already there", () => {
    const { root, labels, identity } = setup();
    write(labels, "5.json", JSON.stringify(record(5, "manual", "2026-12-12T11:30:00.000Z")));
    const done = run(root, ["fetch", "--labels", labels], { extra: { DEVIATION_SHADOW_AGE_IDENTITY: identity } });
    expect(done.status).toBe(0);
    expect(headOf(join(labels, "5.json"))).toBe("manual");
    expect(headOf(join(labels, "sonnet/5.json"))).toBe("new");
  });

  it("never replaces a file that holds verdicts with a run that gave none, and does replace the reverse", () => {
    const { root, labels, identity } = setup();
    const failed = { ...record(5, "new", "2026-12-12T11:00:00.000Z"), verdicts: null };
    const fake = { ...FAKE, records: { "deviation-shadow-5-new": { opus: failed } } };
    write(labels, "5.json", JSON.stringify(record(5, "manual", "2026-12-12T10:00:00.000Z")));
    expect(run(root, ["fetch", "--labels", labels, "--identity", identity], { fake }).status).toBe(0);
    expect(headOf(join(labels, "5.json"))).toBe("manual");
    write(labels, "5.json", JSON.stringify({ ...failed, headSha: "null", labelledAt: "2026-12-12T11:30:00.000Z" }));
    expect(run(root, ["fetch", "--labels", labels, "--identity", identity]).status).toBe(0);
    expect(headOf(join(labels, "5.json"))).toBe("new");
  });

  it("fails without writing when age cannot decrypt", () => {
    const { root, labels } = setup();
    write(root, "wrong.txt", "NO");
    const done = run(root, ["fetch", "--labels", labels, "--identity", join(root, "wrong.txt")]);
    expect(done.status).toBe(1);
    expect(existsSync(join(labels, "5.json"))).toBe(false);
  });

  it("refuses a labels folder inside the repository", () => {
    const { root, identity } = setup();
    const done = run(root, ["fetch", "--labels", "reports/shadow", "--identity", identity]);
    expect(done.status).toBe(2);
    expect(done.stderr).toContain("outside the repository");
    expect(existsSync(join(ROOT, "reports/shadow"))).toBe(false);
  });
});

describe("deviation-shadow", () => {
  it("scores the merged PRs' final bodies against the labels folder and exits 0", () => {
    const { root, labels } = setup();
    write(labels, "5.json", JSON.stringify(record(5, "new", "2026-12-12T10:00:00.000Z")));
    const open = "## Deviations\n\n- **One.** x.\n";
    const final = `${open}  Decided by Artem 2026-12-12: (b)\n`;
    const fake = {
      merged: [{ number: 5, mergedAt: "2026-12-12T12:00:00Z" }],
      prs: {
        5: {
          body: final,
          createdAt: "2026-12-12T09:00:00Z",
          userContentEdits: {
            totalCount: 2,
            nodes: [
              { editedAt: "2026-12-12T11:00:00Z", diff: final },
              { editedAt: "2026-12-12T09:00:00Z", diff: open },
            ],
          },
        },
      },
    };
    const done = run(root, ["--labels", labels], { fake });
    expect(done.stderr).toBe("");
    expect(done.status).toBe(0);
    expect(done.stdout).toContain("Overridden Deviations labelled critical: 1 of 1");
  });

  it("exits 2 with the usage when the labels folder is not named", () => {
    const done = run(setup().root, []);
    expect(done.status).toBe(2);
    expect(done.stderr).toContain("usage:");
  });
});
