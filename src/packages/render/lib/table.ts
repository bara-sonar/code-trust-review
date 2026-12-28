// A sortable table with a filter on every column (see picker.ts).
import { commas, escapeHtml as esc, general, round, str } from "../../compat/python.ts";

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

/** A column heading with the button that opens its filter. */
const heading = (title: string, header: string, kind: string) =>
  `<th scope='col' data-type='${kind}'><span class='head-name'>${esc(header)}</span> <button type='button' class='pick noprint' aria-haspopup='dialog' ` +
  `aria-expanded='false' aria-label='Filter ${esc(title)} by ${esc(header)}'>▾<span class='on-count' hidden></span></button></th>`;

/** Cells carry data-v for sorting. */
export function table(title: string, cols: Column[], rows: readonly object[], note = ""): string {
  const records = rows as Record<string, unknown>[];
  const cells = records.map((r) => cols.map(([, key, kind]) => shownValue(r[key], kind)));
  const kinds = cols.map(([, , kind]) => (kind === "pct" ? "num" : kind));
  const head = cols.map(([h], i) => heading(title, h, kinds[i])).join("");
  const body = records.map((r, n) => "<tr>" + cols.map(([, key], i) =>
    `<td class='${kinds[i] === "num" ? "n" : ""}' data-v='${esc(str(r[key] ?? -1))}'>${esc(cells[n][i])}</td>`).join("") + "</tr>").join("");
  return `<div class='datatable' data-table='${esc(title)}'><h3 style='margin-top:22px'>${esc(title)}</h3>` + (note ? `<p class='note'>${esc(note)}</p>` : "") +
    `<div class='note tabletools'><span class='count' role='status'>${rows.length} of ${rows.length} rows</span>` +
    `<button type='button' class='clear noprint' aria-label='Clear filters for ${esc(title)}'>Clear filters</button></div><p class='printfilters note'></p>` +
    `<div class='card scroll'><table class='sortable'><thead><tr>${head}</tr><tr class='chiprow' hidden><td colspan='${cols.length}'></td></tr></thead>` +
    `<tbody>${body}</tbody></table></div></div>`;
}
