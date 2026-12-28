// Answering saves on its own, and the page is updated in place: nothing reloads, scrolls or takes the focus.
// Runs in the browser, for the served report and the saved one; only how an answer is kept differs.
/// <reference lib="dom" />
import type { PageUpdate } from "./page.ts";

export type Values = Record<string, string | boolean> & { ref: string; reset: boolean };
export type Saved = { update?: PageUpdate; error?: string };

declare function wire(root: Element): void;

const PAUSE = 600;
const SECTIONS = ["overview", "maturity", "domains", "plan"] as const;

export function autosave(save: (values: Values) => Promise<Saved>) {
  const kept = new Map<string, string>(); // what was last saved per question, so that nothing is saved twice
  const waiting = new Map<HTMLFormElement, ReturnType<typeof setTimeout>>();
  let queue: Promise<unknown> = Promise.resolve(); // one save at a time, in the order typed
  let score = document.querySelector<HTMLElement>(".headline")?.dataset.score;
  let fade: ReturnType<typeof setTimeout>;

  const part = <T extends Element = HTMLElement>(form: Element, selector: string) => form.querySelector<T>(selector)!;

  function read(form: HTMLFormElement, reset: boolean): Values {
    const values: Values = { ref: form.dataset.ref!, reset };
    if (!reset) for (const e of [...form.elements] as HTMLInputElement[]) if (e.name) values[e.name] = e.value;
    return values;
  }

  function status(form: Element, text: string, error = "") {
    part(form, "[data-save]").textContent = text;
    part(form, "[data-retry]").hidden = !error;
    part(form, ".err").textContent = error;
  }

  function send(form: HTMLFormElement, reset = false) {
    clearTimeout(waiting.get(form));
    waiting.delete(form);
    if (reset) for (const e of [...form.elements] as HTMLInputElement[]) if (e.name) e.value = "";
    status(form, "Saving…");
    queue = queue.then(async () => {
      const values = read(form, reset);
      const written = JSON.stringify(values);
      if (kept.get(values.ref) !== written) {
        const { update, error } = await save(values);
        if (update) apply(update);
        if (error) return status(form, "Not saved,", error);
        kept.set(values.ref, written);
      }
      status(form, "Saved");
    }).catch(() => status(form, "Not saved,", "Something went wrong. Reload the page and try again."));
  }

  /** Change only what an answer can change. The forms stay as they are, with their focus and what is typed. */
  function apply(update: PageUpdate) {
    const focused = document.activeElement;
    const before = focused?.getBoundingClientRect().top;
    for (const id of SECTIONS) {
      const filters = [...document.getElementById(id)!.querySelectorAll<HTMLInputElement>(".colfilters input,.colfilters select")].map((c) => c.value);
      document.getElementById(id)!.outerHTML = update.sections[id];
      const section = document.getElementById(id)!;
      section.querySelectorAll<HTMLInputElement>(".colfilters input,.colfilters select").forEach((c, i) => (c.value = filters[i] ?? ""));
      wire(section);
    }
    document.querySelector("footer")!.outerHTML = update.sections.footer;
    document.getElementById("results")!.textContent = update.data;
    for (const [domain, html] of Object.entries(update.heads)) document.querySelector(`[data-head="${domain}"]`)!.innerHTML = html;
    for (const [ref, item] of Object.entries(update.items)) {
      const box = document.getElementById("q-" + ref);
      if (!box) continue;
      box.dataset.s = item.status;
      // A finding and a question still to answer show different parts.
      const set = (selector: string, change: (e: HTMLElement) => void) => {
        const e = box.querySelector<HTMLElement>(selector);
        if (e) change(e);
      };
      set("[data-chip]", (e) => (e.innerHTML = item.chip));
      set("[data-source]", (e) => (e.textContent = item.source));
      set("[data-evidence]", (e) => (e.innerHTML = item.evidence));
      set("[data-seen]", (e) => (e.innerHTML = item.seen));
      set("[data-answered]", (e) => (e.hidden = !item.answered));
      set("[data-reset]", (e) => (e.hidden = !item.reset));
      set("[data-advice]", (e) => {
        const open = e.querySelector("details")?.open;
        e.innerHTML = item.advice;
        const details = e.querySelector("details");
        if (open && details) details.open = true;
      });
    }
    // Content above the cursor may have grown or shrunk: keep the control being used where it is on screen.
    if (focused && before !== undefined) scrollBy({ top: focused.getBoundingClientRect().top - before, behavior: "instant" });
    flag(update.score);
  }

  /** Said in the bar under the headline, which stays on screen, instead of going there. */
  function flag(now: string) {
    const note = document.querySelector<HTMLElement>("[data-flash]")!;
    if (score !== undefined && score !== now) {
      note.textContent = `Now ${now} (was ${score})`;
      note.hidden = false;
      clearTimeout(fade);
      fade = setTimeout(() => (note.hidden = true), 6000);
    }
    score = now;
  }

  const formOf = (target: EventTarget | null) => (target as Element).closest<HTMLFormElement>("form.edit");

  // "change" is a choice being made, or a typed field being left.
  document.addEventListener("change", (e) => {
    const form = formOf(e.target);
    if (form) send(form);
  });
  document.addEventListener("input", (e) => {
    const form = formOf(e.target);
    if (!form || (e.target as HTMLInputElement).name === "answer") return;
    clearTimeout(waiting.get(form));
    waiting.set(form, setTimeout(() => send(form), PAUSE));
  });
  document.addEventListener("keydown", (e) => {
    const form = formOf(e.target);
    if (!form || e.key !== "Enter" || (e.target as Element).closest("[data-reset],[data-retry]")) return;
    e.preventDefault();
    send(form);
  });
  document.addEventListener("submit", (e) => formOf(e.target) && e.preventDefault());
  document.addEventListener("click", (e) => {
    const reset = (e.target as Element).closest("[data-reset]");
    const button = reset ?? (e.target as Element).closest("[data-retry]");
    const form = button && formOf(button);
    if (form) send(form, Boolean(reset));
  });
  addEventListener("pagehide", () => [...waiting.keys()].forEach((form) => send(form)));
}
