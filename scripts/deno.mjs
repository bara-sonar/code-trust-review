// Where the deno binary is, as an absolute path: nothing is started by a bare name that PATH could resolve elsewhere.
import { existsSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

/** null when Deno is not on the PATH. Relative PATH entries are ignored. */
export function findDeno() {
  const name = process.platform === "win32" ? "deno.exe" : "deno";
  return (process.env.PATH ?? "").split(delimiter).filter((folder) => isAbsolute(folder)).map((folder) => join(folder, name)).find((file) => existsSync(file)) ?? null;
}
