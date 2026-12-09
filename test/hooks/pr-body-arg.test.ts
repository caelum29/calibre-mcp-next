// Retro 15: the #266 body check read 1 of 7 real `gh pr create`/`gh pr edit` calls, because six passed
// the body file through a shell variable and one read the file before gh. The parser expands the
// command's own variables and skips a body file only when the command writes it first (#279).
import { describe, expect, it } from "vitest";
import { prBodyArgument } from "../../.claude/hooks/lib/pr-body-arg.mjs";

const ENV = { HOME: "/home/artem", TMPDIR: "/var/tmp/" };
const parse = (command: string) => prBodyArgument(command, { cwd: "/repo", env: ENV });
const escape = (text: string) => text.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);
/** `{ unchecked }` with a reason that holds `parts` in order. */
const unchecked = (...parts: string[]) => ({
  unchecked: expect.stringMatching(new RegExp(parts.map(escape).join(String.raw`[\s\S]*`))),
});

describe("prBodyArgument: variables in the body file path (#279)", () => {
  it.each([
    ["a ; assignment, quoted use", 'F=/tmp/x/pr.md; gh pr create --body-file "$F"'],
    ["an && assignment, unquoted use", "F=/tmp/x/pr.md && gh pr create --body-file $F"],
    ["braces", 'F=/tmp/x/pr.md; gh pr edit 3 --body-file "${F}"'],
    ["an export", "export F=/tmp/x/pr.md\ngh pr create -F $F"],
    ["a single-quoted value", "F='/tmp/x/pr.md'; gh pr create --body-file \"$F\""],
    ["a double-quoted value", 'F="/tmp/x/pr.md"; gh pr create --body-file "$F"'],
    ["a directory variable and a file name", 'S=/tmp/x; gh pr create --body-file "$S/pr.md"'],
    ["a value built from another variable", 'D=/tmp/x; F="$D/pr.md"; gh pr create --body-file "$F"'],
    ["the last of two assignments", 'F=/tmp/y/pr.md; F=/tmp/x/pr.md; gh pr create --body-file "$F"'],
    ["an assignment that wins over the environment", 'HOME=/tmp/x; gh pr create --body-file "$HOME/pr.md"'],
    ["the = form of the flag", 'F=/tmp/x/pr.md; gh pr create --body-file="$F"'],
  ])("expands %s", (_label, command) => {
    expect(parse(command)).toEqual({ file: "/tmp/x/pr.md" });
  });

  it.each([
    ['gh pr create --body-file "$HOME/pr.md"', "/home/artem/pr.md"],
    ["gh pr create --body-file ${TMPDIR}pr.md", "/var/tmp/pr.md"],
  ])("expands a variable the command does not set from the hook's environment: %j", (command, file) => {
    expect(parse(command)).toEqual({ file });
  });

  it.each([
    ["a variable set nowhere", 'gh pr create --body-file "$NOPE/pr.md"', "$NOPE"],
    ["a command substitution", 'F=$(mktemp); gh pr create --body-file "$F"', "$F"],
    ["a value with a command substitution", 'F="$(mktemp -d)/pr.md"; gh pr create --body-file "$F"', "$F"],
    ["a variable set only for another command", 'F=/tmp/x/pr.md node a.mjs && gh pr create --body-file "$F"', "$F"],
    ["a special parameter", 'gh pr create --body-file "/tmp/$$/pr.md"', "$$"],
    ["a command substitution in the path", 'gh pr create --body-file "$(mktemp)"', "$(mktemp)"],
  ])("leaves %s unchecked", (_label, command, variable) => {
    expect(parse(command)).toEqual(unchecked(variable, "cannot expand"));
  });
});

describe("prBodyArgument: a body file the command writes or reads before gh (#279)", () => {
  it.each([
    [
      "the CI check run on it",
      'F=/tmp/x/pr.md; BODY="$(cat "$F")" node scripts/pr-body-check.mjs && gh pr edit 1 --body-file "$F"',
    ],
    ["cat", "cat /tmp/x/pr.md && gh pr create --body-file /tmp/x/pr.md"],
    ["an input redirect", "wc -l < /tmp/x/pr.md; gh pr create --body-file /tmp/x/pr.md"],
    ["an argument", "node scripts/pr-body-check.mjs /tmp/x/pr.md && gh pr create --body-file /tmp/x/pr.md"],
    ["a write to another file", "echo hi > /tmp/x/notes.md && gh pr create --body-file /tmp/x/pr.md"],
    ["a copy from it", "cp /tmp/x/pr.md /tmp/x/old.md && gh pr create --body-file /tmp/x/pr.md"],
    ["stderr joined to stdout", "pnpm check 2>&1 && gh pr create --body-file /tmp/x/pr.md"],
    ["a quoted > before it", "echo 'a > /tmp/x/pr.md' && gh pr create --body-file /tmp/x/pr.md"],
  ])("reads a body file the command only reads or names first: %s", (_label, command) => {
    expect(parse(command)).toEqual({ file: "/tmp/x/pr.md" });
  });

  it.each([
    [
      "an unquoted heredoc into a variable path",
      'F=/tmp/x/pr.md\ncat > "$F" <<EOF\n## Summary\nEOF\ngh pr create --body-file "$F"',
    ],
    ["an appending redirect", "echo more >> /tmp/x/pr.md && gh pr create --body-file /tmp/x/pr.md"],
    ["a redirect without a space", "echo x >/tmp/x/pr.md && gh pr create --body-file /tmp/x/pr.md"],
    ["a relative redirect to the same file", "echo x > pr.md && gh pr create --body-file /repo/pr.md"],
    ["tee", "printf x | tee /tmp/x/pr.md && gh pr create --body-file /tmp/x/pr.md"],
    ["tee -a after another file", "printf x | tee -a log.txt /tmp/x/pr.md; gh pr create --body-file /tmp/x/pr.md"],
    ["cp onto it", "cp draft.md /tmp/x/pr.md && gh pr create --body-file /tmp/x/pr.md"],
    ["mv onto it", "mv -f draft.md /tmp/x/pr.md && gh pr create --body-file /tmp/x/pr.md"],
    ["cp into its directory", "cp drafts/pr.md /tmp/x/ && gh pr create --body-file /tmp/x/pr.md"],
    [
      "a redirect to a path the hook cannot expand",
      'echo x > "$(mktemp -d)/pr.md"; gh pr create --body-file /tmp/x/pr.md',
    ],
  ])("leaves a body file unchecked when the command writes it first: %s", (_label, command) => {
    expect(parse(command)).toEqual(unchecked("writes", "before gh runs"));
  });

  it("keeps leaving a relative body file after a cd unchecked", () => {
    expect(parse("cd sub && gh pr create --body-file pr.md")).toEqual(unchecked("changes directory", "pr.md"));
  });
});

describe("prBodyArgument: every body flag it cannot read is unchecked (#279)", () => {
  it.each([
    ["a variable", 'gh pr create --body "$B"', "--body"],
    ["a command substitution", 'gh pr create --body "$(cat f.md)"', "--body"],
    ["an unquoted variable after -b", "gh pr edit 2 -b $B", "-b"],
    ["the = form with a variable", 'gh pr create --body="$B"', "--body"],
    ["a backtick", 'gh pr create --body "`cat f.md`"', "--body"],
  ])("leaves --body with %s unchecked", (_label, command, flag) => {
    expect(parse(command)).toEqual(unchecked(flag, "the shell expands"));
  });

  it("leaves a body from stdin unchecked", () => {
    expect(parse("gh pr create --body-file - < /tmp/x/pr.md")).toEqual(unchecked("stdin"));
  });

  it.each([
    ["no body flag", "gh pr edit 5 --add-label x"],
    ["a title-only edit", "gh pr edit 5 --title 'fix: x'"],
    ["--fill", "gh pr create --fill --draft"],
    ["a body flag inside the title", 'gh pr create --title "x --body $B y" --fill'],
    ["a body flag of the next command", "gh pr create --fill; grep -F $X notes.txt"],
  ])("finds no body in %s", (_label, command) => {
    expect(parse(command)).toBeUndefined();
  });

  it.each([
    ["an unquoted word", "gh pr create --body hello", "hello"],
    ["an empty quoted body", "gh pr create --body ''", ""],
    ["a double-quoted body", 'gh pr create --body "Closes #5"', "Closes #5"],
  ])("reads %s as the body", (_label, command, text) => {
    expect(parse(command)).toEqual({ text });
  });
});

describe("prBodyArgument: edges (#279 mutants)", () => {
  it.each([
    ["no gh pr command", "git status"],
    ["gh pr view", "gh pr view 3 --json body"],
  ])("finds no body in %s", (_label, command) => {
    expect(parse(command)).toBeUndefined();
  });

  it.each([
    ["a body file before the next command", "gh pr create --body-file /tmp/x/pr.md; echo done"],
    ["two spaces before the file", "gh pr create --body-file  /tmp/x/pr.md"],
    ["a write after gh", "gh pr create --body-file /tmp/x/pr.md && echo x > /tmp/x/pr.md"],
    ["a cp with one operand", "cp /tmp/x/pr.md; gh pr create --body-file /tmp/x/pr.md"],
    ["a cp from an unknown file", 'cp "$NOPE" /tmp/x/ ; gh pr create --body-file /tmp/x/pr.md'],
    [
      "a redirect target then an argument",
      "cat > /tmp/x/copy.md /tmp/x/pr.md && gh pr create --body-file /tmp/x/pr.md",
    ],
    ["a relative write of the same name elsewhere", "echo x > pr.md && gh pr create --body-file /tmp/x/pr.md"],
    [
      "a write the hook cannot place, of another name",
      'echo x > "$NOPE/log.txt"; gh pr create --body-file /tmp/x/pr.md',
    ],
  ])("reads the body file with %s", (_label, command) => {
    expect(parse(command)).toEqual({ file: "/tmp/x/pr.md" });
  });

  it("reads a relative body file when the command does not change directory", () => {
    expect(parse("gh pr create --body-file pr.md")).toEqual({ file: "pr.md" });
  });

  it.each([
    [
      "a cp of several files into its directory",
      "cp a.md drafts/pr.md /tmp/x/ && gh pr create --body-file /tmp/x/pr.md",
    ],
    [
      "a cp into a directory the hook cannot expand",
      'cp drafts/pr.md "$(mktemp -d)" && gh pr create --body-file /tmp/x/pr.md',
    ],
    ["a relative write after a cd", "cd /tmp/x && echo x > pr.md && gh pr create --body-file /tmp/x/pr.md"],
  ])("leaves the body file unchecked after %s", (_label, command) => {
    expect(parse(command)).toEqual(unchecked("writes", "before gh runs"));
  });

  it("leaves a body file flag with no file unchecked", () => {
    expect(parse("gh pr create --body-file")).toEqual(unchecked("no file"));
  });

  it("reads a heredoc --body as its text", () => {
    expect(parse('gh pr create --body "$(cat <<\'EOF\'\nCloses #5 "now"\nEOF\n)"')).toEqual({
      text: 'Closes #5 "now"',
    });
  });
});

describe("prBodyArgument: shell words (#279 mutants)", () => {
  it.each([
    [
      'gh pr create --body-file "$NOPE/pr.md"',
      '"$NOPE/pr.md" uses $NOPE, which the hook cannot expand: name the body file by its literal path',
    ],
    [
      'gh pr create --body-file "$(mktemp)"',
      '"$(mktemp)" uses a command substitution, which the hook cannot expand: name the body file by its literal path',
    ],
    [
      "gh pr create --body-file /tmp/$$/pr.md",
      "/tmp/$$/pr.md uses $$, which the hook cannot expand: name the body file by its literal path",
    ],
  ])("names what it cannot expand in %j", (command, reason) => {
    expect(parse(command)).toEqual({ unchecked: reason });
  });

  it("keeps the environment's value after an assignment made only for another command", () => {
    expect(parse('HOME=/tmp/y node a.mjs && gh pr create --body-file "$HOME/pr.md"')).toEqual({
      file: "/home/artem/pr.md",
    });
  });

  it("does not fall back to the environment after an assignment it cannot read", () => {
    expect(parse('HOME=$(dirname $(mktemp)); gh pr create --body-file "$HOME/pr.md"')).toEqual(
      unchecked("$HOME", "cannot expand"),
    );
  });

  it.each([
    ["an escaped $", String.raw`gh pr create --body "costs \$5"`, "costs $5"],
    ["a line continuation", 'gh pr create --body "a\\\nb"', "ab"],
  ])("undoes %s inside a double-quoted body", (_label, command, text) => {
    expect(parse(command)).toEqual({ text });
  });
});

describe("prBodyArgument: review findings (#279 review)", () => {
  it.each([
    ["gh pr create --body-file ~/pr.md", "/home/artem/pr.md"],
    ["HOME=/tmp/x; gh pr create -F ~/pr.md", "/tmp/x/pr.md"],
    ["F=~/pr.md; gh pr create -F $F", "/home/artem/pr.md"],
  ])("expands a leading ~ to $HOME: %j", (command, file) => {
    expect(parse(command)).toEqual({ file });
  });

  it.each([
    ["a quoted ~", "gh pr create --body-file '~/pr.md'", "~/pr.md"],
    ["a ~ inside a path", "gh pr create --body-file a~/pr.md", "a~/pr.md"],
  ])("keeps %s as written", (_label, command, file) => {
    expect(parse(command)).toEqual({ file });
  });

  it("leaves ~ unchecked when HOME is set nowhere", () => {
    expect(prBodyArgument("gh pr create --body-file ~/pr.md", { cwd: "/repo", env: {} })).toEqual(
      unchecked("~/pr.md uses ~, which the hook cannot expand"),
    );
  });

  it("leaves a body file unchecked when git mv writes it first", () => {
    expect(parse("git mv draft.md /tmp/x/pr.md && gh pr create --body-file /tmp/x/pr.md")).toEqual(
      unchecked("writes", "before gh runs"),
    );
  });
});

// Retro 18: five of eight PR sessions wrote the body in the gh command and typed it again through Write.
// A quoted heredoc is the body's exact text, so the hook checks it instead of refusing (#346).
describe("prBodyArgument: a quoted heredoc the command writes to the body file (#346)", () => {
  const BODY = "## Summary\n\nCosts $5, `x > y` and it's fine";
  const HEREDOC = `cat > /tmp/x/pr.md <<'EOF'\n${BODY}\nEOF\n`;
  const GH = "gh pr create --title 'fix: x' --body-file /tmp/x/pr.md";

  it.each([
    ["a single-quoted delimiter", `${HEREDOC}${GH}`],
    ["a double-quoted delimiter", `cat > /tmp/x/pr.md <<"BODY"\n${BODY}\nBODY\n${GH}`],
    ["the redirect after the delimiter", `cat <<'EOF' > /tmp/x/pr.md\n${BODY}\nEOF\n${GH}`],
    ["no space after >", `cat >/tmp/x/pr.md <<'EOF'\n${BODY}\nEOF\n${GH}`],
    ["gh pr edit -F", `${HEREDOC}gh pr edit 3 -F /tmp/x/pr.md`],
    ["a quoted path", `cat > "/tmp/x/pr.md" <<'EOF'\n${BODY}\nEOF\n${GH}`],
    ["the same variable", `F=/tmp/x/pr.md\ncat > "$F" <<'EOF'\n${BODY}\nEOF\ngh pr create --body-file "$F"`],
    ["a relative path to the same file", `cat > pr.md <<'EOF'\n${BODY}\nEOF\ngh pr create --body-file /repo/pr.md`],
    ["another command before it", `mkdir -p /tmp/x; ${HEREDOC}${GH}`],
    ["an absolute path after a cd", `cd /repo\n${HEREDOC}${GH}`],
    ["another command after it", `${HEREDOC}git push -u origin fix/x && ${GH}`],
    ["another heredoc to another file", `cat > /tmp/x/log.txt <<'EOF'\nhi\nEOF\n${HEREDOC}${GH}`],
  ])("reads the heredoc as the body: %s", (_label, command) => {
    expect(parse(command)).toEqual({ text: BODY });
  });

  it.each([
    ["an unquoted heredoc", `cat > /tmp/x/pr.md <<EOF\n${BODY}\nEOF\n${GH}`],
    ["a tab-stripping heredoc", `cat > /tmp/x/pr.md <<-'EOF'\n${BODY}\nEOF\n${GH}`],
    ["printf", `printf '## Summary' > /tmp/x/pr.md; ${GH}`],
    ["tee", `tee /tmp/x/pr.md <<'EOF'\n${BODY}\nEOF\n${GH}`],
    ["an append", `cat >> /tmp/x/pr.md <<'EOF'\n${BODY}\nEOF\n${GH}`],
    ["a pipe", `cat <<'EOF' | sed s/a/b/ > /tmp/x/pr.md\n${BODY}\nEOF\n${GH}`],
    ["another file joined to it", `cat > /tmp/x/pr.md head.md - <<'EOF'\n${BODY}\nEOF\n${GH}`],
    ["a command other than cat", `sort > /tmp/x/pr.md <<'EOF'\n${BODY}\nEOF\n${GH}`],
    ["a write before it", `echo x > /tmp/x/pr.md\n${HEREDOC}${GH}`],
    ["an append after it", `${HEREDOC}echo more >> /tmp/x/pr.md\n${GH}`],
    ["a second heredoc", `${HEREDOC}${HEREDOC}${GH}`],
    ["an edit in place after it", `${HEREDOC}sed -i '' s/a/b/ /tmp/x/pr.md\n${GH}`],
    [
      "an edit in place through the variable",
      `F=/tmp/x/pr.md\ncat > "$F" <<'EOF'\n${BODY}\nEOF\nsed -i '' s/a/b/ "\${F}"\ngh pr create --body-file "$F"`,
    ],
    [
      "an edit in place through the variable gh reads",
      `F=/tmp/x/pr.md\n${HEREDOC}sed -i '' s/a/b/ "$F"\ngh pr create --body-file "$F"`,
    ],
    ["a cd in between", `${HEREDOC}cd /repo && ${GH}`],
    ["a relative write after a cd", `cd /tmp/x\ncat > pr.md <<'EOF'\n${BODY}\nEOF\n${GH}`],
    ["a write that may not run: ||", `test -f /tmp/x/a || ${HEREDOC}${GH}`],
    ["a write that may not run: && and a newline", `test -f /tmp/x/a &&\n${HEREDOC}${GH}`],
    ["a write that may not run: if", `if test -f /tmp/x/a; then\n${HEREDOC}fi\n${GH}`],
    ["a write inside a function", `save() {\n${HEREDOC}}\n${GH}`],
    ["gh on the delimiter line", `cat > /tmp/x/pr.md <<'EOF' && ${GH}\n${BODY}\nEOF`],
    [
      "a variable that named another file at the write",
      `F=/tmp/y/a.md\ncat > "$F" <<'EOF'\n${BODY}\nEOF\nF=/tmp/x/pr.md\ngh pr create --body-file "$F"`,
    ],
    [
      "a heredoc that is only text of another one",
      `cat > /tmp/x/notes.md <<'END'\n${HEREDOC}END\necho x > /tmp/x/pr.md\n${GH}`,
    ],
  ])("keeps refusing %s", (_label, command) => {
    expect(parse(command)).toEqual(unchecked("writes", "before gh runs"));
  });

  it("keeps refusing a relative body file when the command changes directory in between", () => {
    const command = "cat > pr.md <<'EOF'\nx\nEOF\ncd sub\ngh pr create --body-file pr.md";
    expect(parse(command)).toEqual(unchecked("changes directory", "pr.md"));
  });
});

/** A quoted heredoc command that writes `file`. */
const heredocTo = (file: string) => `cat > ${file} <<'EOF'\n## Summary\nEOF\n`;

// each names the one check that refuses it: the heredoc is not the write of the body file (#346 mutants)
describe("prBodyArgument: a quoted heredoc that is not the body file's write (#346 mutants)", () => {
  it.each([
    [
      "a heredoc to another file after the write",
      `echo x > /tmp/x/pr.md\n${heredocTo("/tmp/x/a.md")}gh pr create --body-file /tmp/x/pr.md`,
    ],
    [
      "a variable reassigned from another one after the heredoc",
      `G=/tmp/x/pr.md\nF=/tmp/y/a.md\n${heredocTo('"$F"')}F=$G\ngh pr create --body-file "$F"`,
    ],
    [
      "a relative heredoc after a cd, and the body at the old directory",
      `cd /tmp/x\n${heredocTo("pr.md")}gh pr create --body-file /repo/pr.md`,
    ],
    ["a path the hook cannot expand", `${heredocTo('"$NOPE/pr.md"')}gh pr create --body-file /tmp/x/pr.md`],
    [
      "a heredoc inside the text tee writes",
      `echo x > /tmp/x/pr.md\ntee /tmp/x/notes.md <<'END'\n${heredocTo("/tmp/x/pr.md")}END\ngh pr create --body-file /tmp/x/pr.md`,
    ],
  ])("keeps refusing %s", (_label, command) => {
    expect(parse(command)).toEqual(unchecked("writes", "before gh runs"));
  });
});

// the review found writes the hook took for certain, and edits that do not name the file (#346 review)
describe("prBodyArgument: what may change a heredoc body, or keep it from being written (#346 review)", () => {
  const HEREDOC = heredocTo("/tmp/x/pr.md");
  const GH = "gh pr create --body-file /tmp/x/pr.md";

  it.each([
    ["a space before the delimiter", `cat > /tmp/x/pr.md << 'EOF'\n## Summary\nEOF\n${GH}`],
    ["a git commit and a push with its output joined", `${HEREDOC}git commit -qm "fix: x; y" && git push 2>&1\n${GH}`],
    ["a command substitution before it", `B=$(git branch --show-current)\n${HEREDOC}${GH}`],
    ["a comment line before it", `# the body\n${HEREDOC}${GH}`],
  ])("reads the heredoc as the body with %s", (_label, command) => {
    expect(parse(command)).toEqual({ text: "## Summary" });
  });

  it.each([
    ["an edit through another variable", `F=/tmp/x/pr.md\n${HEREDOC}sed -i '' s/a/b/ "$F"\n${GH}`],
    ["an edit through a glob", `${HEREDOC}sed -i '' s/a/b/ /tmp/x/*.md\n${GH}`],
    ["an edit through xargs", `${HEREDOC}git ls-files | xargs sed -i '' s/a/b/\n${GH}`],
    ["a command other than git after it", `${HEREDOC}pnpm check && ${GH}`],
    ["a git command that names the file", `${HEREDOC}git checkout -- /tmp/x/pr.md\n${GH}`],
    [
      "a git command that names the file through the variable",
      `F=/tmp/x/pr.md\n${heredocTo('"$F"')}git checkout -- "$F"\ngh pr create --body-file "$F"`,
    ],
    ["a heredoc inside quoted text", `echo x > /tmp/x/pr.md\necho "\n${HEREDOC}" && git commit -m "git add"\n${GH}`],
    ["a $( ) inside a git command", `${HEREDOC}git log "$(sed -i '' s/a/b/ /tmp/x/*.md)"\n${GH}`],
    ["a backtick inside a git command", `${HEREDOC}git log \`sed -i '' s/a/b/ /tmp/x/*.md\`\n${GH}`],
    ["a process substitution inside a git command", `${HEREDOC}git diff <(sed -i '' s/a/b/ /tmp/x/*.md)\n${GH}`],
    ["a second heredoc on its line", `git commit -F - <<'A'; cat > /tmp/x/pr.md <<'EOF'\nmsg\nA\nbody\nEOF\n${GH}`],
    ["a heredoc inside a comment", `# note; ${HEREDOC}${GH}`],
    ["a heredoc inside a process substitution", `diff <(\n${HEREDOC}) /dev/null\n${GH}`],
  ])("keeps refusing %s", (_label, command) => {
    expect(parse(command)).toEqual(unchecked("writes", "before gh runs"));
  });
});

// #421: a two-character literal read as a special parameter, so a short path or body went unchecked
describe("prBodyArgument: two-character words (#421)", () => {
  it.each([
    ["gh pr create --body-file ab", "ab"],
    ["gh pr create -F ab", "ab"],
    ['gh pr create --body-file "ab"', "ab"],
    ['D=/tmp/x; gh pr create --body-file "$D/b"', "/tmp/x/b"],
    ["gh pr create --body-file ~/b", "/home/artem/b"],
    ["D=/tmp/x; gh pr create --body-file ab$D", "ab/tmp/x"],
  ])("checks the body file in %j", (command, file) => {
    expect(parse(command)).toEqual({ file });
  });

  it('reads a two-character body in "gh pr create --body "ab""', () => {
    expect(parse('gh pr create --body "ab"')).toEqual({ text: "ab" });
  });

  it.each([
    ['gh pr create --body-file "$1"', "$1"],
    ['gh pr create --body-file "$?"', "$?"],
    ["gh pr create --body-file $NO_SUCH", "$NO_SUCH"],
  ])("still leaves %j unchecked", (command, unknown) => {
    expect(parse(command)).toEqual(unchecked(`uses ${unknown}`, "cannot expand"));
  });
});

describe("prBodyArgument: what stays unknown after two-character words expand (#421 review)", () => {
  it.each([
    ['"$$"', "$$"],
    ['"$#"', "$#"],
    ['"$@"', "$@"],
    ['"$*"', "$*"],
    ['"$!"', "$!"],
    ['"$-"', "$-"],
    ['"$0"', "$0"],
    ['"${D:-x}"', "${"],
    ["`pwd`", "a command substitution"],
  ])("leaves --body-file %s unchecked", (word, unknown) => {
    expect(parse(`gh pr create --body-file ${word}`)).toEqual(unchecked(`uses ${unknown}`, "cannot expand"));
  });
});

// A git command piped into tail or head only filters its own output, so the heredoc is still the body (#367).
describe("prBodyArgument: a pipe into tail or head after a git command (#367)", () => {
  const BODY = "## Summary\n\nCosts $5, `x > y` and it's fine";
  const HEREDOC = `cat > /tmp/x/pr.md <<'EOF'\n${BODY}\nEOF\n`;
  const GH = "gh pr create --title 'fix: x' --body-file /tmp/x/pr.md";

  it.each([
    ["tail -3", "git push -u origin x 2>&1 | tail -3"],
    ["tail -n 3", "git push -u origin x 2>&1 | tail -n 3"],
    ["head -5", "git push -u origin x 2>&1 | head -5"],
    ["head -n5", "git push -u origin x | head -n5"],
    ["a tail piped on into head", "git push -u origin x 2>&1 | tail -20 | head -3"],
  ])("reads the heredoc as the body: %s, gh on its own line or after &&", (_label, push) => {
    expect(parse(`${HEREDOC}${push}\n${GH}`)).toEqual({ text: BODY });
    expect(parse(`${HEREDOC}${push} && ${GH}`)).toEqual({ text: BODY });
  });

  it.each([
    ["tail with the body file", "git push 2>&1 | tail /tmp/x/pr.md"],
    ["tail with any file", "git push 2>&1 | tail other.log"],
    ["tail redirected into the body file", "git push 2>&1 | tail -3 > /tmp/x/pr.md"],
    ["tail redirected into another file", "git push 2>&1 | tail -3 > /tmp/x/log"],
    ["tail with a substitution", "git push 2>&1 | tail -$(echo 3)"],
    ["sed", "git push 2>&1 | sed s/a/b/"],
    ["tee", "git push 2>&1 | tee /tmp/x/pr.md"],
    ["tail after a command other than git", "echo hi | tail -3"],
    ["tail after nothing", "tail -3"],
    ["tail after git joined by ;", "git push; tail -3"],
    ["tail after git joined by &&", "git push && tail -3"],
  ])("keeps refusing %s", (_label, between) => {
    expect(parse(`${HEREDOC}${between}\n${GH}`)).toEqual(unchecked("writes", "before gh runs"));
  });
});

// An unquoted heredoc stays refused; the reason names the cure (#367, decided with Artem 2026-12-03).
describe("prBodyArgument: the refusal of an unquoted heredoc names the fix (#367)", () => {
  const BODY = "## Summary\n\nRun `pnpm check`";
  const GH = "gh pr edit 5 --body-file /tmp/x/pr.md";

  it.each([
    ["EOF", "cat > /tmp/x/pr.md <<EOF"],
    ["BODY", "cat > /tmp/x/pr.md <<BODY"],
    ["EOF, the redirect after the delimiter", "cat <<EOF > /tmp/x/pr.md"],
    ["EOF, a space after <<", "cat > /tmp/x/pr.md << EOF"],
  ])("quotes the delimiter %s", (_label, head) => {
    const delimiter = /<<\s*(\w+)/.exec(head)![1];
    expect(parse(`${head}\n${BODY}\n${delimiter}\n${GH}`)).toEqual(
      unchecked("writes /tmp/x/pr.md", "before gh runs", "unquoted heredoc", `<<'${delimiter}'`),
    );
  });

  it.each([
    ["a heredoc into another file", "cat > /tmp/x/other.md <<EOF\nx\nEOF\necho y > /tmp/x/pr.md\n"],
    ["printf", "printf '## Summary' > /tmp/x/pr.md\n"],
    ["two writes", "cat > /tmp/x/pr.md <<EOF\nx\nEOF\necho y >> /tmp/x/pr.md\n"],
    ["a path the hook cannot place", 'cat > "$ELSEWHERE/pr.md" <<EOF\nx\nEOF\n'],
    ["another file joined to it", "cat > /tmp/x/pr.md head.md - <<EOF\nx\nEOF\n"],
  ])("gives no quoting advice for %s", (_label, before) => {
    expect(parse(`${before}${GH}`)).toEqual({
      unchecked: expect.stringMatching(/writes \/tmp\/x\/pr\.md before gh runs$/),
    });
  });

  it("reads the same text with a quoted delimiter", () => {
    expect(parse(`cat > /tmp/x/pr.md <<'EOF'\n${BODY}\nEOF\n${GH}`)).toEqual({ text: BODY });
  });
});
