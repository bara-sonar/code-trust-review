// Only in the copy the app serves: each answer is posted to the app, which saves it and scores the review again.
/// <reference lib="dom" />
import { autosave } from "./lib/autosave.ts";

/** Wire up the page. Called on load in the browser. */
export function start() {
  const folder = document.getElementById("served")!.dataset.folder;

  autosave(async (values) => {
    try {
      const sent = await fetch("/api/edit", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder, ...values }) });
      return await sent.json();
    } catch {
      return { error: "The tool is no longer running. Start it again, and open this review from the address it prints." };
    }
  });
}

if (typeof document !== "undefined") start();
