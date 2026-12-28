// Paths taken from the command line must stay inside the repository.
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

export function inside(typed) {
  const path = resolve(typed);
  if (path !== ROOT && !path.startsWith(ROOT + sep)) {
    console.error(`${typed}: not inside the repository`);
    process.exit(1);
  }
  return path;
}
