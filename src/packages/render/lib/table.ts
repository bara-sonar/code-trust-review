// A sortable table with one typed filter per column.
import { commas, compare, escapeHtml as esc, general, round, str } from "../../compat/python.ts";

/** [header, key, kind], kind being text, choice, num or pct. */
export type Column = [string, string, string];

export const pct = (x: number | null) => (x === null ? "n/a" : `${round(x * 100)}%`);

function shownValue(v: unknown, kind: string): string {
  if (v === null || v === undefined || v === "") return "–";
  if (kind === "pct") return pct(v as number);
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (kind === "num" && typeof v === "number") return Number.isInteger(v) ? commas(v) : general(v);
  return str(v);
}

/** The filter control of one column; a choice column lists the values present. */
function columnFilter(title: string, header: string, kind: string, shown: string[]): string {
  const attrs = `aria-label='Filter ${esc(title)} by ${esc(header)}' autocomplete='off'`;
  if (kind === "choice") {
    const options = [...new Set(shown)].sort(compare).map((v) => `<option value='${esc(v)}'>${esc(v)}</option>`).join("");
    return `<select ${attrs}><option value=''>All</option>${options}</select>`;
  }
  return `<input type='text' ${attrs} placeholder='${esc(kind === "num" ? ">9, <9, 1-9" : "contains")}'>`;
}

/** Cells carry data-v for sorting. */
export function table(title: string, cols: Column[], rows: readonly object[], note = ""): string {
  const records = rows as Record<string, unknown>[];
  const cells = records.map((r) => cols.map(([, key, kind]) => shownValue(r[key], kind)));
  const kinds = cols.map(([, , kind]) => (kind === "pct" ? "num" : kind));
  const head = cols.map(([h], i) => `<th scope='col' data-type='${kinds[i]}'>${esc(h)}</th>`).join("");
  const filters = cols.map(([h], i) => `<td>${columnFilter(title, h, kinds[i], cells.map((line) => line[i]))}</td>`).join("");
  const body = records.map((r, n) => "<tr>" + cols.map(([, key], i) =>
    `<td class='${kinds[i] === "num" ? "n" : ""}' data-v='${esc(str(r[key] ?? -1))}'>${esc(cells[n][i])}</td>`).join("") + "</tr>").join("");
  return `<div class='datatable'><h3 style='margin-top:22px'>${esc(title)}</h3>` + (note ? `<p class='note'>${esc(note)}</p>` : "") +
    `<div class='note tabletools'><span class='count' role='status'>${rows.length} of ${rows.length} rows</span>` +
    `<button type='button' class='clear noprint' aria-label='Clear filters for ${esc(title)}'>Clear filters</button></div>` +
    `<div class='card scroll'><table class='sortable'><thead><tr>${head}</tr><tr class='colfilters'>${filters}</tr></thead>` +
    `<tbody>${body}</tbody></table></div></div>`;
}
