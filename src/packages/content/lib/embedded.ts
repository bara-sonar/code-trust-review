// Run from source, the texts are read from the repository. The bundle replaces this whole module with constants
// (see bundler/lib/bundle.ts), so dist/ needs no file lookups.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { editBundle, pageBundle } from "../../bundler/bundle.ts";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../../../../${name}`, import.meta.url)), "utf8").replaceAll("\r\n", "\n");

export const SHEET_TEXT: string = file("assess/sheet.psv");
export const SHEET_YOU_TEXT: string = file("assess/sheet-you.psv");
export const ADVICE_TEXT: string = file("advice.md");
export const pageScript = (): string => pageBundle();
export const editScript = (): string => editBundle();
