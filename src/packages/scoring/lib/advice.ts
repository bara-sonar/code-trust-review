import { lines } from "../../compat/python.ts";

/** advice.md: one '## <ref> <title>' heading per question; a 'why:' line (neutral rationale) and free advice text underneath. */
export function parseAdvice(text: string) {
  const sections: Record<string, { title: string; why: string; advice: string[] }> = {};
  let ref: string | null = null;
  for (const line of lines(text)) {
    const m = /^##\s+(\d+\.\d+)(?![\p{L}\p{N}_])\s*(.*)$/u.exec(line);
    if (m) {
      ref = m[1];
      sections[ref] = { title: m[2].trim(), why: "", advice: [] };
    } else if (line.startsWith("# ")) ref = null;
    else if (ref && line.toLowerCase().startsWith("why:")) sections[ref].why = line.slice(4).trim();
    else if (ref) sections[ref].advice.push(line);
  }
  const pick = (value: (s: { title: string; why: string; advice: string[] }) => string) =>
    Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, value(v)])) as Record<string, string>;
  // advice: shown when a question scores below full marks; why: shown under Still to answer
  return { advice: pick((s) => s.advice.join("\n").trim()), why: pick((s) => s.why), titles: pick((s) => s.title) };
}
