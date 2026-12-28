// The few parts of a browser page that the report's scripts touch, for running them in node:vm.

/** An element that remembers what was set on it. A selector always finds the same child, made on first use. */
export class FakeElement {
  textContent = "";
  innerHTML = "";
  outerHTML = "";
  value = "";
  name = "";
  hidden = false;
  open = false;
  onclick: (() => void) | null = null;
  dataset: Record<string, string> = {};
  elements: FakeElement[] = [];
  found = new Map<string, FakeElement>();
  form: FakeElement | null = null;

  querySelector(selector: string): FakeElement {
    let element = this.found.get(selector);
    if (!element) this.found.set(selector, (element = new FakeElement()));
    return element;
  }
  querySelectorAll(): FakeElement[] {
    return [];
  }
  closest(selector: string): FakeElement | null {
    if (selector === "form.edit") return this.form;
    return selector.includes("data-") && this.dataset[/\[data-([\w-]+)\]/.exec(selector)![1]] !== undefined ? this : null;
  }
  getBoundingClientRect() {
    return { top: 0 };
  }
  removeAttribute() {
    // nothing reads attributes of the fake elements
  }
}

/** A page: the globals a script needs, and what it did with them. */
export function fakePage(extra: Record<string, unknown> = {}) {
  const document = new FakeElement();
  const listeners: Record<string, ((event: unknown) => void)[]> = {};
  const reloads: string[] = [];
  const byId = (id: string) => document.querySelector("#" + id);
  const globals = {
    document: Object.assign(document, { activeElement: null, getElementById: byId,
      addEventListener: (type: string, fn: (event: unknown) => void) => { (listeners[type] ??= []).push(fn); } }),
    location: { hash: "", reload: () => reloads.push("reload"), assign: (to: string) => reloads.push(to) },
    addEventListener() {}, wire() {}, scrollBy() {}, setTimeout, clearTimeout, ...extra,
  };

  /** An answer form of the report with its controls. */
  const form = (ref: string, names = ["answer", "notes"]) => {
    const made = byId("form-" + ref);
    made.dataset.ref = ref;
    made.elements = names.map((name) => Object.assign(new FakeElement(), { name, form: made }));
    const control = (name: string) => made.elements.find((e) => e.name === name)!;
    const retry = made.querySelector("[data-retry]");
    Object.assign(retry, { hidden: true, form: made, dataset: { retry: "" } });
    const reset = made.querySelector("[data-reset]");
    Object.assign(reset, { hidden: true, form: made, dataset: { reset: "" } });
    return { element: made, control, retry, reset, status: () => made.querySelector("[data-save]").textContent };
  };
  const fire = (type: string, target: FakeElement, event: Record<string, unknown> = {}) =>
    (listeners[type] ?? []).forEach((fn) => fn({ target, preventDefault() {}, ...event }));
  return { globals, byId, form, fire, reloads };
}

/** Run one of the report's browser scripts from its source, with this page as its globals. */
export function load(start: () => void, globals: Record<string, unknown>) {
  for (const [name, value] of Object.entries(globals)) {
    if (name !== "setTimeout" && name !== "clearTimeout") Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  start();
}

export const settle = (ms = 20) => new Promise<void>((done) => setTimeout(done, ms));
