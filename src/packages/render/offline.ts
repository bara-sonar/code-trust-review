// Runs in the saved report.html: keeps edits in this browser and rescores without any server.
/// <reference lib="dom" />
import { changeText } from "../scoring/score.ts";
import { answersToml } from "../toml/toml.ts";
import { autosave } from "./lib/autosave.ts";
import { pageUpdate } from "./lib/page.ts";
import { edit, loadedAnswers, overridesAfter, rescore, storageKey, type Edits, type Model } from "./lib/rescore.ts";

declare function wire(root: Element): void;
declare function save(name: string, mime: string, text: string): void;

/** Wire up the page. Called on load in the browser. */
export function start() {
  const model: Model = JSON.parse(document.getElementById("model")!.textContent!);
  const key = storageKey(model);

  let edits: Edits = {};
  try {
    edits = JSON.parse(localStorage.getItem(key)!) || {};
  } catch {
    // storage switched off or unreadable: edits last as long as the page is open
  }

  const draw = () => {
    const { parts } = rescore(model, edits);
    for (const id of ["overview", "maturity", "domains", "plan", "findings", "discuss"] as const) {
      document.getElementById(id)!.outerHTML = parts[id];
      wire(document.getElementById(id)!);
    }
    document.querySelector("footer")!.outerHTML = parts.footer;
    document.getElementById("results")!.textContent = parts.data;
  };
  // Edits kept from an earlier visit are drawn once, before anything is being typed.
  if (Object.keys(edits).length) draw();

  const redrawn = autosave(async (values) => {
    const before = rescore(model, edits).summary;
    const text = (name: string) => String(values[name] ?? "");
    edits = edit(model, edits, values.ref, text("answer"), text("notes"));
    const { view, summary } = rescore(model, edits);
    const update = pageUpdate(view);
    try {
      localStorage.setItem(key, JSON.stringify(edits));
    } catch {
      return { update, error: "This browser is not keeping the answer: download answers.toml before closing the page." };
    }
    return { update, message: changeText(before, summary) };
  });

  const picker = document.getElementById("ld-file") as HTMLInputElement;
  const said = document.getElementById("ld-status")!;
  document.getElementById("ld-answers")!.onclick = () => picker.click();
  picker.onchange = async () => {
    const file = picker.files?.[0];
    if (!file) return;
    try {
      edits = loadedAnswers(model, edits, await file.text());
      draw();
      redrawn();
      said.textContent = "Answers loaded.";
      localStorage.setItem(key, JSON.stringify(edits));
    } catch (e) {
      said.textContent = e instanceof RangeError ? e.message : "Answers loaded, but this browser is not keeping them.";
    }
    picker.value = "";
  };
  document.getElementById("dl-toml")!.onclick = () => save("answers.toml", "text/plain", answersToml(overridesAfter(model, edits)));
  document.getElementById("dl-answers")!.onclick = () => save("answers.json", "application/json", JSON.stringify(overridesAfter(model, edits), null, 1));
}

if (typeof document !== "undefined") start();
