import { escapeHtml as esc, lines } from "../../compat/python.ts";

/** Just enough Markdown for advice.md: paragraphs, '-' bullets, **bold**, `code`, [links](url). */
export function md(text: string): string {
  const inline = (s: string) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(/\[([^\[\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const out: string[] = [];
  const para: string[] = [];
  const items: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.splice(0).join(" "))}</p>`);
    if (items.length) out.push(`<ul>${items.splice(0).map((i) => `<li>${inline(i)}</li>`).join("")}</ul>`);
  };
  for (const line of lines(text)) {
    const s = line.trim();
    if (s.startsWith("- ") || s.startsWith("* ")) {
      if (para.length) flush();
      items.push(s.slice(2));
    } else if (!s) flush();
    else {
      if (items.length) flush();
      para.push(s);
    }
  }
  flush();
  return out.join("");
}
