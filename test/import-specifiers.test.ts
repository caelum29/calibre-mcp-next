// The architecture test's import reader (#265): which tokens are imports, and which strings, templates,
// regexes and comments only look like one.
import { describe, expect, it } from "vitest";
import { importSpecifiers } from "./import-specifiers.js";

describe("importSpecifiers", () => {
  it("finds each import form once, in source order", () => {
    const source = [
      `import { a } from "./a.js";`,
      `import type { B } from '../b.js';`,
      `export { c } from "./c.js";`,
      `export * from "./d.js";`,
      `import "./side.js";`,
      `const e = await import("./e.js");`,
      `import * as f from "node:fs";`,
    ].join("\n");
    expect(importSpecifiers(source)).toEqual([
      "./a.js",
      "../b.js",
      "./c.js",
      "./d.js",
      "./side.js",
      "./e.js",
      "node:fs",
    ]);
  });

  it("reads a dynamic import with space inside the parentheses", () => {
    expect(importSpecifiers(`const m = import ( "./m.js" );`)).toEqual(["./m.js"]);
  });

  it.each([
    ["a string", `const msg = 'A rename has an empty "from" or "to"';`],
    ["a double-quoted string", `const msg = "an import from 'x' here";`],
    ["a template literal", 'const t = `from "x"`;'],
    ["a template literal after a substitution", 'const t = `${a} from "x"`;'],
    ["a template literal after a nested object", 'const t = `${f({ a: 1 })} from "x" ${b} import("y")`;'],
    ["a regex literal", `const re = /from "x"/;`],
    ["a regex literal at the start", `/from "x"/.test(s);`],
    ["a regex literal that starts with =", `const re = /=from "x"/;`],
    ["a template literal inside a substitution after an object", 'const t = `${[{ a: 1 }, `from "x"`]}`;'],
    ["a regex literal after return", `function f() { return /import "x"/.test(s); }`],
    ["a regex literal as an argument", `s.replace(/from "x"/g, "");`],
    ["a line comment", `// import x from "y";`],
    ["a block comment", `/* import x from "y"; */`],
    ["a JSDoc comment", `/** import("y") */`],
    ["an object property", `const rename = { from: "x", to: "y", import: "z" };`],
  ])("finds no import in %s", (_label, source) => {
    expect(importSpecifiers(source)).toEqual([]);
  });

  it("reads a slash after a value as division, not as a regex", () => {
    const source = [
      `const half = total / 2;`,
      `const third = (a + b) / 3;`,
      `const fourth = items[0] / 4;`,
      `export * from "./after.js";`,
    ].join("\n");
    expect(importSpecifiers(source)).toEqual(["./after.js"]);
  });

  // a slash read as a regex here would run to the next slash on the line and hide the import between
  it.each([
    ["a name", `const q = a / b; import "./x.js"; const r = c / d;`],
    ["a number", `const q = 2 / b; import "./x.js"; const r = c / d;`],
    ["a closing parenthesis", `const q = (a) / b; import "./x.js"; const r = c / d;`],
    ["a contextual keyword used as a name", `const q = type / b; import "./x.js"; const r = c / d;`],
    // the first contextual keyword kind, where the range starts
    ["abstract used as a name", `const q = abstract / b; import "./x.js"; const r = c / d;`],
    ["a private field", `const q = this.#n / b; import "./x.js"; const r = c / d;`],
  ])("reads a slash after %s as division", (_label, source) => {
    expect(importSpecifiers(source)).toEqual(["./x.js"]);
  });

  it("finds the imports after a template literal with substitutions", () => {
    const source = ["const t = `a ${b} c ${`d ${e}`} f`;", `import { g } from "./g.js";`].join("\n");
    expect(importSpecifiers(source)).toEqual(["./g.js"]);
  });

  it("finds the imports after a regex literal holding a slash in a class", () => {
    const source = [String.raw`const re = /[/"]from "x"/;`, `import { g } from "./g.js";`].join("\n");
    expect(importSpecifiers(source)).toEqual(["./g.js"]);
  });

  it("finds nothing in an empty source", () => {
    expect(importSpecifiers("")).toEqual([]);
  });
});
