// Writes the committed files in dist/: the single-file app, the collector scripts and the offline viewer.
// "--collectors" leaves the app out. Needs Node 22.13+ (the app itself runs on Node 20+).
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { cliBundle } from "../src/packages/bundler/bundle.ts";
import { bashCollector, powershellCollector } from "../src/packages/collectors/collectors.ts";
import { viewerHtml } from "../src/packages/viewer/html.ts";

const outputs = [["collect.sh", bashCollector, true], ["collect.ps1", powershellCollector], ["code-trust-review.html", viewerHtml]];
if (!process.argv.includes("--collectors")) outputs.unshift(["code-trust-review.mjs", cliBundle, true]);

mkdirSync(fileURLToPath(new URL("../dist", import.meta.url)), { recursive: true });
for (const [name, build, executable] of outputs) {
  const file = fileURLToPath(new URL(`../dist/${name}`, import.meta.url));
  const text = build();
  writeFileSync(file, text);
  if (executable) chmodSync(file, 0o755);
  console.log(`dist/${name}: ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB`);
}
