// Steps 1 to 4 of the opening screen: what was chosen, and the commands for it.
/// <reference lib="dom" />
import { detectOs, guide, type Block, type Choices, type Method } from "./commands.ts";

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function make(tag: string, attributes: Record<string, string> = {}, text = "") {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (text) element.textContent = text;
  return element;
}

function blockElement(block: Block) {
  const element = make("div", { class: "block" });
  const title = make("div", { class: "title" });
  title.appendChild(make("span", {}, block.title));
  title.appendChild(make("button", { type: "button", "data-copy": block.id }, "Copy"));
  const pre = make("pre");
  pre.appendChild(make("code", {}, block.code));
  element.appendChild(title);
  element.appendChild(pre);
  return element;
}

/** Wire up the guided flow. Everything is built as text nodes: what was typed never becomes markup. */
export function guidedFlow() {
  const choices: Choices = { product: "server", region: "eu", address: "", org: "",
    os: detectOs(typeof navigator === "undefined" ? "" : navigator.userAgent) };
  let method: Method["id"] = "quick";

  const pressed = (name: "product" | "region" | "os") => {
    for (const button of document.querySelectorAll<HTMLElement>(`[data-${name}]`)) {
      const on = button.dataset[name] === choices[name];
      button.className = on ? "on" : "";
      button.setAttribute("aria-pressed", String(on));
    }
  };

  const draw = () => {
    pressed("product");
    pressed("region");
    pressed("os");
    const cloud = choices.product === "cloud";
    byId("region").hidden = !cloud;
    byId("cloud-field").hidden = !cloud;
    byId("server-field").hidden = cloud;
    byId("what").textContent = cloud ? "your organization" : "your SonarQube (Administer System)";

    const out = byId("commands");
    const link = byId("token-page");
    out.textContent = "";
    link.textContent = "";
    const made = guide(choices);
    if ("problem" in made) {
      out.appendChild(make("p", { class: "mute" }, made.problem));
      return;
    }
    link.appendChild(make("a", { href: made.tokenPage, target: "_blank", rel: "noopener noreferrer" }, "Open your token page"));
    const tabs = make("div", { class: "choice", role: "group", "aria-label": "Method" });
    for (const { id, title } of made.methods) {
      tabs.appendChild(make("button", { type: "button", "data-method": id, class: id === method ? "on" : "", "aria-pressed": String(id === method) }, title));
    }
    out.appendChild(tabs);
    const chosen = made.methods.find((m) => m.id === method)!;
    for (const block of chosen.blocks) out.appendChild(blockElement(block));
    for (const note of chosen.notes) out.appendChild(make("p", { class: "note" }, note));
  };

  /** The clipboard can be refused (an old browser, a locked-down one): then the text is selected to copy by hand. */
  async function copy(button: HTMLElement) {
    const code = button.closest(".block")!.querySelector("code")!;
    try {
      await navigator.clipboard.writeText(code.textContent!);
      button.textContent = "Copied";
    } catch {
      getSelection()?.selectAllChildren(code);
      button.textContent = "Selected: copy it with the keyboard";
    }
  }

  document.addEventListener("click", (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!button) return;
    const { product, region, os, method: picked, copy: copied } = button.dataset;
    if (copied !== undefined) return void copy(button);
    if (!product && !region && !os && !picked) return;
    if (product) choices.product = product as Choices["product"];
    if (region) choices.region = region as Choices["region"];
    if (os) choices.os = os as Choices["os"];
    if (picked) method = picked as Method["id"];
    draw();
    // the method buttons are drawn again: keep the keyboard where it was
    if (picked) document.querySelector<HTMLElement>(`[data-method=${picked}]`)!.focus();
  });
  document.addEventListener("input", (e) => {
    const field = e.target as HTMLInputElement;
    if (field.id !== "address" && field.id !== "org") return;
    choices[field.id] = field.value;
    draw();
  });
  draw();
}
