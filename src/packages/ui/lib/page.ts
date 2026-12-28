// The setup and progress page. Self-contained, in the dashboard's style.
import { escapeHtml as esc } from "../../compat/python.ts";
import { NO_SIGNAL, PROMPTS } from "../../content/sheet.ts";
import { CSS } from "../../render/style.ts";
import { NOTE_HINTS } from "../../scoring/sheet.ts";
import { BODY, FORM_CSS, JS } from "./pageText.ts";

/** One collapsed group per domain with a compact control and a note for each question the API cannot answer. */
function questionFields(): string {
  return [...new Set(NO_SIGNAL.map((q) => q[1]))].map((domain) => {
    const questions = NO_SIGNAL.filter((q) => q[1] === domain);
    const fields = questions.map(([ref]) => {
      const { question, looks } = PROMPTS[ref]!;
      return `<label for="q-${ref}">${ref} ${esc(question)}</label><p class="help" id="y-${ref}">What a Yes looks like: ${esc(looks)}</p>` +
      `<select data-q="${ref}" id="q-${ref}" aria-describedby="y-${ref}"><option value="">Skip</option><option>Yes</option>` +
      "<option>Partial</option><option>No</option><option>N/A</option></select>" +
      `<input class="note" data-note="${ref}" maxlength="500" placeholder="${esc(NOTE_HINTS[ref] ?? "Note (optional)")}" aria-label="Note for ${ref}">` +
        `<div class="save" role="status"><span data-state="${ref}"></span> <button type="button" data-retry="${ref}" hidden>retry</button></div>` +
        `<div class="err" role="alert" data-error="${ref}"></div>`;
    });
    return `<details><summary>${esc(domain)} (${questions.length})</summary>${fields.join("")}</details>`;
  }).join("");
}

export const SETUP_PAGE = "<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>" +
  `<title>Code Trust Review</title><style>${CSS}${FORM_CSS}</style></head><body><main>${BODY.replace("__QUESTIONS__", () => questionFields())}</main><script>${JS}</script></body></html>`;

/** Shown above the report when this tool serves it (both arguments already escaped). */
export function reportBar(folder: string, warning: string): string {
  const note = warning ? `<div>${warning}</div>` : "";
  return "<div class='card noprint' style='margin-bottom:18px'>" +
    `<div>Files saved in <code>${folder}</code></div>${note}` +
    "<div class='toolbar' style='margin-bottom:0'><a class='btn' href='/'>Run another review</a>" +
    "<button id='finish'>Finish</button></div></div>" +
    "<script>document.getElementById('finish').onclick=()=>fetch('/api/finish',{method:'POST'," +
    "headers:{'Content-Type':'application/json'},body:'{}'}).then(()=>{document.getElementById('finish').textContent=" +
    "'Stopped. You can close this tab.'},()=>{document.getElementById('finish').textContent='Already stopped'})</script>";
}
