// Rewrites the generated sections of SECURITY.md (endpoints) and README.md (pipelines). Needs Node 22.18+.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { generated, withSection } from "../src/packages/docs/docs.ts";

for (const { file, name, content } of generated()) {
  const path = fileURLToPath(new URL(`../${file}`, import.meta.url));
  writeFileSync(path, withSection(readFileSync(path, "utf8").replaceAll("\r\n", "\n"), name, content));
  console.log(`${file}: ${name}`);
}
