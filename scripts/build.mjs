// Writes dist/code-trust-review.mjs, the committed single file. Needs Node 22.13+ (the file itself runs on Node 20+).
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { cliBundle } from "../src/packages/bundler/bundle.ts";

const out = fileURLToPath(new URL("../dist/code-trust-review.mjs", import.meta.url));
mkdirSync(fileURLToPath(new URL("../dist", import.meta.url)), { recursive: true });
writeFileSync(out, cliBundle());
chmodSync(out, 0o755);
console.log(`dist/code-trust-review.mjs: ${(Buffer.byteLength(cliBundle()) / 1024).toFixed(0)} KB`);
