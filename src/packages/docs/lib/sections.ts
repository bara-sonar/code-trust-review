// The generated sections of the Markdown files: the endpoints from the collection plan, the pipelines from the commands
// of the viewer's opening screen. Pure: "npm run docs:endpoints" writes them.
import { PLAN, type Step } from "../../plan/plan.ts";
import { guide } from "../../viewer/commands.ts";

export type Section = { file: string; name: string; content: string };

const PRODUCTS = { server: "Server", cloud: "Cloud" };
/** Refs that are not a question of the review. */
const FACTS = ["license", "misc"];

const byNumber = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

function row(path: string, steps: Step[]) {
  const products = (["server", "cloud"] as const).filter((p) => steps.some((s) => !s.only || s.only === p));
  const refs = [...new Set(steps.flatMap((s) => s.refs.split(",")).filter(Boolean))];
  const questions = refs.filter((r) => !FACTS.includes(r)).sort(byNumber);
  if (refs.some((r) => FACTS.includes(r))) questions.push("facts shown in the dashboard");
  const name = path.startsWith("@") ? `\`${path.slice(1)}\` (API host)` : `\`${path}\``;
  return `| ${name} | ${products.map((p) => PRODUCTS[p]).join(", ")} | ${[...new Set(steps.map((s) => s.why))].join("; ")} | ` +
    `${questions.join(", ") || "none: needed to run"} |`;
}

function endpoints() {
  const paths = new Map<string, Step[]>();
  for (const step of PLAN) paths.set(step.path, [...(paths.get(step.path) ?? []), step]);
  return ["| Endpoint (all `GET`) | Product | Why it is asked | Questions |", "| --- | --- | --- | --- |",
    ...[...paths].map(([path, steps]) => row(path, steps))].join("\n");
}

function pipelines() {
  const made = guide({ product: "server", region: "eu", address: "sonarqube.example.com", org: "", os: "unix" });
  if ("problem" in made) throw new Error(made.problem);
  return made.methods.find((m) => m.id === "unattended")!.blocks.filter((b) => b.id !== "host")
    .map((b) => `**${b.title}**\n\n\`\`\`${b.id === "jenkins" ? "groovy" : "yaml"}\n${b.code}\n\`\`\``).join("\n\n");
}

export const generated = (): Section[] => [
  { file: "SECURITY.md", name: "endpoints", content: endpoints() },
  { file: "README.md", name: "pipelines", content: pipelines() },
];

/** The text with what is between <!-- generated:name --> and <!-- /generated:name --> replaced. */
export function withSection(text: string, name: string, content: string): string {
  const open = `<!-- generated:${name} -->`;
  const close = `<!-- /generated:${name} -->`;
  const from = text.indexOf(open);
  const to = text.indexOf(close);
  if (from < 0 || to < from) throw new Error(`no markers for the generated section ${name}`);
  return `${text.slice(0, from + open.length)}\n${content}\n${text.slice(to)}`;
}
