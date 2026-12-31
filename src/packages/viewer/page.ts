// The opening screen of dist/code-trust-review.html: the command to run, then pick or drop the data file it wrote and the
// dashboard replaces this page. Nothing is sent anywhere: the file is read and scored in the browser.
/// <reference lib="dom" />
import { guidedFlow } from "./lib/flow.ts";
import { openReview, type Opened } from "./lib/open.ts";

export function start() {
  guidedFlow();
  const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const picker = byId<HTMLInputElement>("file");
  const say = (text: string) => (byId("status").textContent = text);
  const count = (id: string) => Math.max(0, Math.trunc(Number(byId<HTMLInputElement>(id).value))) || null;

  const show = ({ page }: Opened) => {
    document.open();
    document.write(page);
    document.close();
  };

  async function load(file: File | undefined) {
    if (!file) return;
    say("Reading…");
    try {
      const opened = await openReview(await file.text(),
        { customer: byId<HTMLInputElement>("customer").value, developers: count("developers"), repos: count("repos") });
      if (!opened.missed) return show(opened);
      say(`${opened.missed} answers the review asks for are not in this file, so some questions may be left open.`);
      const go = byId("continue");
      go.hidden = false;
      go.onclick = () => show(opened);
    } catch (e) {
      say(e instanceof RangeError ? e.message : `The file could not be read (${(e as Error).name}).`);
    }
    picker.value = "";
  }

  // load() reports its own errors on the page, so nothing waits on it.
  picker.onchange = () => void load(picker.files?.[0]);
  document.addEventListener("dragover", (e) => e.preventDefault());
  document.addEventListener("drop", (e) => {
    e.preventDefault();
    void load(e.dataTransfer?.files[0]);
  });
}

if (typeof document !== "undefined") start();
