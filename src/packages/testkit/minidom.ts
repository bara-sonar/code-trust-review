// Enough of a browser page to run the table filters on the report's real markup, with no packages: it parses the HTML
// this project writes (every tag closed or void) and supports simple selectors (tag, .class, [attr=value], descendants).

const VOID = new Set(["meta", "input", "br", "img", "circle", "rect"]);
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'", "#39": "'" };
const decode = (text: string) => text.replace(/&(amp|lt|gt|quot|#x27|#39);/g, (_, name) => ENTITIES[name]);

type Node = Element | string;
type Token = { text: string } | { close: boolean; tag: string; rest: string };

/** The words of a descendant selector: split at spaces that are not inside [brackets]. */
function words(selector: string): string[] {
  const out = [""];
  let inside = false;
  for (const c of selector) {
    if (c === "[") inside = true;
    else if (c === "]") inside = false;
    if (!inside && " \t\n".includes(c)) out.push("");
    else out[out.length - 1] += c;
  }
  return out.filter(Boolean);
}

/** Where the tag that goes on at `from` ends: its ">", skipping quoted values. */
function tagEnd(html: string, from: number): number {
  let quote = "";
  for (let at = from; at < html.length; at++) {
    const c = html[at];
    if (quote) quote = c === quote ? "" : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return at;
  }
  return html.length;
}

/** The text and tags of a piece of HTML, read once from left to right. */
function* tokens(html: string): Generator<Token> {
  let at = 0;
  while (at < html.length) {
    if (html[at] !== "<") {
      const next = html.indexOf("<", at);
      const end = next < 0 ? html.length : next;
      yield { text: html.slice(at, end) };
      at = end;
      continue;
    }
    const end = tagEnd(html, at + 1);
    const close = html[at + 1] === "/";
    const body = html.slice(at + (close ? 2 : 1), end);
    const tag = /^[a-zA-Z][\w-]*/.exec(body)?.[0];
    if (tag) yield { close, tag, rest: body.slice(tag.length) };
    at = end + 1;
  }
}
export type Event = { type: string; target: Element; key?: string; defaultPrevented: boolean; preventDefault: () => void };

export class Element {
  tagName: string;
  attributes: Record<string, string> = {};
  childNodes: Node[] = [];
  parent: Element | null = null;
  style: Record<string, string> = {};
  value = "";
  owner: Page;

  constructor(owner: Page, tag: string) {
    this.owner = owner;
    this.tagName = tag.toUpperCase();
  }

  get children(): Element[] {
    return this.childNodes.filter((n): n is Element => n instanceof Element);
  }
  get dataset(): Record<string, string> {
    const attributes = this.attributes;
    const name = (key: string) => "data-" + key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
    return new Proxy({}, { get: (_, key: string) => attributes[name(key)],
      set: (_, key: string, value) => ((attributes[name(key)] = String(value)), true) }) as Record<string, string>;
  }
  get id() {
    return this.attributes.id ?? "";
  }
  get className() {
    return this.attributes.class ?? "";
  }
  set className(value: string) {
    this.attributes.class = value;
  }
  get hidden() {
    return "hidden" in this.attributes;
  }
  set hidden(on: boolean) {
    if (on) this.attributes.hidden = "";
    else delete this.attributes.hidden;
  }
  get disabled() {
    return "disabled" in this.attributes;
  }
  set disabled(on: boolean) {
    if (on) this.attributes.disabled = "";
    else delete this.attributes.disabled;
  }
  get textContent(): string {
    return this.childNodes.map((n) => (n instanceof Element ? n.textContent : n)).join("");
  }
  set textContent(text: string) {
    this.childNodes = [String(text)];
  }
  set innerHTML(html: string) {
    this.childNodes = [];
    this.owner.parse(html, this);
  }

  setAttribute(name: string, value: string) {
    this.attributes[name] = String(value);
  }
  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }
  appendChild(child: Element) {
    child.parent = this;
    this.childNodes.push(child);
    return child;
  }
  remove() {
    if (this.parent) this.parent.childNodes = this.parent.childNodes.filter((n) => n !== this);
    this.parent = null;
  }
  focus() {
    this.owner.document.activeElement = this;
  }
  get isConnected(): boolean {
    return this === this.owner.document.body || Boolean(this.parent?.isConnected);
  }
  scrollIntoView() {
    // there is nothing to scroll: the tests only need the call to work
  }
  getBoundingClientRect() {
    return { top: 100, bottom: 120, left: 40, right: 60 };
  }

  private is(compound: string): boolean {
    const parts = compound.match(/(?:^[a-z0-9]+)|\.[\w-]+|#[\w.-]+|\[[\w-]+(?:=["']?[^\]"']*["']?)?\]/gi) ?? [];
    return parts.every((part) => {
      if (part[0] === ".") return this.className.split(" ").includes(part.slice(1));
      if (part[0] === "#") return this.id === part.slice(1);
      if (part[0] !== "[") return this.tagName === part.toUpperCase();
      const [, name, value] = /^\[([\w-]+)(?:=["']?([^\]"']*)["']?)?\]$/.exec(part)!;
      return name in this.attributes && (value === undefined || this.attributes[name] === value);
    });
  }
  matches(selector: string): boolean {
    return selector.split(",").some((one) => {
      const chain = words(one);
      if (!this.is(chain.pop()!)) return false;
      let up = this.parent;
      while (chain.length && up) {
        if (up.is(chain.at(-1)!)) chain.pop();
        up = up.parent;
      }
      return !chain.length;
    });
  }
  closest(selector: string): Element | null {
    return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null);
  }
  querySelectorAll(selector: string): Element[] {
    return this.children.flatMap((c) => [...(c.matches(selector) ? [c] : []), ...c.querySelectorAll(selector)]);
  }
  querySelector(selector: string): Element | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

export class Page {
  document: { body: Element; activeElement: Element | null; createElement: (tag: string) => Element;
    querySelectorAll: (s: string) => Element[]; querySelector: (s: string) => Element | null;
    getElementById: (id: string) => Element | null; addEventListener: (type: string, fn: (e: Event) => void) => void };
  location = { hash: "" };
  private listeners: Record<string, ((e: Event) => void)[]> = {};
  private onWindow: Record<string, (() => void)[]> = {};

  constructor(html: string, hash = "") {
    const body = new Element(this, "body");
    this.document = { body, activeElement: null, createElement: (tag) => new Element(this, tag),
      querySelectorAll: (s) => body.querySelectorAll(s), querySelector: (s) => body.querySelector(s),
      getElementById: (id) => body.querySelector("#" + id),
      addEventListener: (type, fn) => { (this.listeners[type] ??= []).push(fn); } };
    this.location.hash = hash;
    this.parse(html.replace(/<!doctype[^>]*>|<style>.*?<\/style>|<script[^>]*>.*?<\/script>/gs, ""), body);
  }

  parse(html: string, into: Element) {
    let at = into;
    for (const token of tokens(html)) {
      if ("text" in token) at.childNodes.push(decode(token.text));
      else if (!token.close) at = this.open(at, token.tag, token.rest);
      else if (at !== into && at.tagName === token.tag.toUpperCase()) at = at.parent!;
    }
  }

  /** Add the element of an opening tag, and return where what follows belongs. */
  private open(at: Element, tag: string, rest: string): Element {
    const element = at.appendChild(new Element(this, tag));
    for (const [, name, double, single] of rest.matchAll(/([\w:-]+)(?:=(?:"([^"]*)"|'([^']*)'))?/g)) {
      element.attributes[name] = decode(double ?? single ?? "");
    }
    element.value = element.attributes.value ?? "";
    return VOID.has(tag.toLowerCase()) || rest.endsWith("/") ? at : element;
  }

  private fire(type: string, target: Element, key?: string): Event {
    const event: Event = { type, target, key, defaultPrevented: false, preventDefault: () => { event.defaultPrevented = true; } };
    for (const fn of this.listeners[type] ?? []) fn(event);
    return event;
  }
  /** A click, as a mouse or Enter/Space on a button makes it. */
  click(target: Element) {
    if (target.disabled) return;
    target.focus();
    this.fire("click", target);
  }
  type(target: Element, value: string) {
    target.value = value;
    this.fire("input", target);
  }
  /** A file dropped on the page. */
  drop(file: { text: () => Promise<string> }) {
    const event = { type: "drop", target: this.document.body, defaultPrevented: false, preventDefault: () => {}, dataTransfer: { files: [file] } };
    for (const fn of this.listeners.drop ?? []) fn(event as unknown as Event);
  }
  press(key: string, target: Element | null = this.document.activeElement) {
    return this.fire("keydown", target ?? this.document.body, key);
  }

  /** The globals a script of this page needs. */
  get globals(): Record<string, unknown> {
    return { document: this.document, location: this.location, innerWidth: 1200, scrollX: 0, scrollY: 0,
      history: { replaceState: (_s: unknown, _t: string, url: string) => (this.location.hash = url.startsWith("#") ? url : "") },
      addEventListener: (type: string, fn: () => void) => { (this.onWindow[type] ??= []).push(fn); } };
  }
  /** What the browser does when a link to a part of the page is followed. */
  navigate(hash: string) {
    this.location.hash = hash;
    for (const fn of this.onWindow.hashchange ?? []) fn();
  }
}
