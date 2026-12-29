// A small bundler for this repository's own modules, on Node's built-in type stripping (Node 22.13+, build and test only).
// It understands the import and export forms used in src/ and nothing else; anything it cannot rewrite is an error.
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../../..", import.meta.url));
const strip = (code: string): string => (nodeModule as unknown as { stripTypeScriptTypes: (source: string) => string }).stripTypeScriptTypes(code);

const IMPORT = /^import\s+(?!type\s)(?:(\*\s+as\s+\w+)|(\{[^}]*\})|(\w+))\s+from\s+["']([^"']+)["'];?/gm;
const REEXPORT = /^export\s+\{([^}]*)\}\s+from\s+["']([^"']+)["'];?/gm;
const DECLARATION = /^export\s+((?:async\s+)?function\*?|class|const|let)\s+([A-Za-z_$][\w$]*)/gm;

const names = (list: string) => list.replace(/[{}]/g, "").split(",").map((n) => n.trim()).filter((n) => n && !n.startsWith("type "));
/** "a as b" -> ["a", "b"]; "a" -> ["a", "a"]. */
export function aliased(name: string): [string, string] {
  const [local, , alias = local] = name.split(/\s+/);
  return [local, alias];
}
const pattern = (list: string) => names(list).map((n) => {
  const [local, alias] = aliased(n);
  return alias === local ? local : `${local}: ${alias}`;
}).join(", ");

type Options = { replace?: Record<string, string>; allowNode: boolean };

/** Every module of the graph, dependencies first, each wrapped so that its top-level names stay private. */
function link(entry: string, { replace = {}, allowNode }: Options) {
  const ids = new Map<string, string>();
  const builtins = new Map<string, string>();
  const chunks: string[] = [];

  const builtin = (spec: string) => {
    if (!allowNode) throw new Error(`${spec} is imported by a module that runs in the browser`);
    if (!builtins.has(spec)) builtins.set(spec, `__${spec.slice(5).replace(/\W/g, "_")}`);
    return builtins.get(spec)!;
  };

  const visit = (file: string): string => {
    if (ids.has(file)) return ids.get(file)!;
    ids.set(file, "");
    const name = relative(SRC, file).replaceAll("\\", "/");
    const exported: string[] = [];
    const from = (spec: string) => {
      if (spec.startsWith("node:")) return builtin(spec);
      if (!spec.startsWith(".")) throw new Error(`${name}: ${spec} is not a relative or node: import`);
      return visit(resolve(dirname(file), spec));
    };
    let code = name in replace ? replace[name] : readFileSync(file, "utf8").replaceAll("\r\n", "\n");
    if (file.endsWith(".ts")) code = strip(code);
    code = code.replace(IMPORT, (_all, star, list, fallback, spec) => {
      const source = from(spec);
      if (star) return `const ${star.replace(/\*\s+as\s+/, "")} = ${source};`;
      if (fallback) return `const ${fallback} = ${source}.default;`;
      return names(list).length ? `const { ${pattern(list)} } = ${source};` : "";
    });
    code = code.replace(REEXPORT, (_all, list, spec) => {
      const source = from(spec);
      exported.push(...names(list).map((n) => {
        const [local, alias] = aliased(n);
        return `${alias}: ${source}.${local}`;
      }));
      return "";
    });
    code = code.replace(DECLARATION, (_all, kind, local) => {
      exported.push(local);
      return `${kind} ${local}`;
    });
    const left = /^(import\s|export\s)[^\n]*/m.exec(code);
    if (left) throw new Error(`${name}: cannot bundle "${left[0]}"`);
    const id = `__m${chunks.length}`;
    ids.set(file, id);
    chunks.push(`// ---- ${name}\nconst ${id} = (() => {\n${code.replace(/\n{3,}/g, "\n\n").trim()}\nreturn { ${exported.join(", ")} };\n})();\n`);
    return id;
  };

  const main = visit(resolve(SRC, entry));
  const imports = [...builtins].map(([spec, id]) => `import * as ${id} from "${spec}";`).join("\n");
  return { imports, body: chunks.join("\n"), main };
}

const scripts = new Map<string, string>();

function browserScript(entry: string): string {
  if (!scripts.has(entry)) {
    // "</script" inside the code would end the script element early
    scripts.set(entry, `(() => {\n"use strict";\n${link(entry, { allowNode: false }).body}})();\n`.replace(/<\/(script)/gi, "<\\/$1"));
  }
  return scripts.get(entry)!;
}

/** The script of the offline dashboard: the same scoring and rendering code, for the browser. */
export const pageBundle = () => browserScript("packages/render/offline.ts");

/** The script of the dashboard the app serves: saves each answer to the app. */
export const editBundle = () => browserScript("packages/render/served.ts");

const EMBEDDED = "packages/content/lib/embedded.ts";

const text = (name: string) => readFileSync(resolve(SRC, "..", name), "utf8").replaceAll("\r\n", "\n");

/** content/lib/embedded.ts as constants, so that a built file needs no file lookups. */
function embeddedTexts(edit: string): string {
  return [
    `export const SHEET_TEXT = ${JSON.stringify(text("assess/sheet.psv"))};`,
    `export const SHEET_YOU_TEXT = ${JSON.stringify(text("assess/sheet-you.psv"))};`,
    `export const ADVICE_TEXT = ${JSON.stringify(text("advice.md"))};`,
    `const PAGE = ${JSON.stringify(pageBundle())};`,
    "export const pageScript = () => PAGE;",
    `const EDIT = ${JSON.stringify(edit)};`,
    "export const editScript = () => EDIT;",
  ].join("\n");
}

/** The script of dist/code-trust-review.html: the executor's replay, the checks and the dashboard, for the browser. */
export function viewerBundle(): string {
  const replace = { [EMBEDDED]: embeddedTexts(""),
    "packages/client/lib/transport.ts": readFileSync(resolve(SRC, "packages/client/lib/browser-transport.ts"), "utf8").replaceAll("\r\n", "\n") };
  return `(() => {\n"use strict";\n${link("packages/viewer/page.ts", { allowNode: false, replace }).body}})();\n`.replace(/<\/(script)/gi, "<\\/$1");
}

/** dist/code-trust-review.mjs */
export function cliBundle(): string {
  const { imports, body, main } = link("bin.ts", { allowNode: true, replace: { [EMBEDDED]: embeddedTexts(editBundle()) } });
  return `#!/usr/bin/env node
// Code Trust Review. Generated from src/ by "npm run bundle": do not edit.
${imports}

const __node = process.versions.node;
if (Number(__node.split(".")[0]) < 20) {
  console.error("This tool needs Node 20 or newer; you have " + __node + ". Install Node 20+ from nodejs.org, then run: npx github:bara-sonar/code-trust-review");
  process.exit(1);
}

${body}
await ${main}.run();
`;
}
