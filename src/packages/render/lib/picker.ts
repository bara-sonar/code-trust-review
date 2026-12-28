// The filter popover of each table column, the chips it leaves, and the rows they hide. Runs in the browser.
/// <reference lib="dom" />
import { escapeHtml as esc } from "../../compat/python.ts";
import { add, contains, decode, distinct, empty, encode, excluded, held, label, PAGE, passes, picked, range, toggle,
  type ColumnFilter, type Kind } from "./filter.ts";

type Open = { table: string; column: number; search: string; page: number };

/** Wire every table of the page. Returns what to call after some tables were drawn again. */
export function tableFilters(): { refresh: () => void } {
  const state = decode(location.hash);
  let open: Open | null = null;
  let popover: HTMLElement | null = null;

  const all = (root: Element | Document, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)];
  const boxes = () => all(document, ".datatable");
  const box = (table: string) => boxes().find((b) => b.dataset.table === table)!;
  const heads = (b: Element) => all(b, "th");
  const headName = (th: Element) => th.querySelector(".head-name")!.textContent!;
  const kind = (th: HTMLElement) => th.dataset.type as Kind;
  const rows = (b: Element) => all(b, "tbody tr");
  const values = (b: Element, column: number) => rows(b).map((r) => r.querySelectorAll("td")[column].textContent!);
  const filterOf = (table: string, column: string): ColumnFilter => ((state[table] ??= {})[column] ??= empty());
  const current = () => {
    const b = box(open!.table);
    const th = heads(b)[open!.column];
    return { b, th, name: headName(th), filter: filterOf(open!.table, headName(th)) };
  };
  const control = (selector: string) => popover!.querySelector<HTMLButtonElement>(selector)!;

  /** Hide the rows that do not pass, and show what is filtered: count, badges, chips and the line for print. */
  function paint(b: HTMLElement) {
    const columns = heads(b).map((th) => ({ th, name: headName(th), kind: kind(th), filter: state[b.dataset.table!]?.[headName(th)] ?? empty() }));
    let shown = 0;
    for (const row of rows(b)) {
      const cells = row.querySelectorAll("td");
      row.hidden = !columns.every((c, i) => passes(cells[i].textContent!, c.filter, c.kind));
      if (!row.hidden) shown += 1;
    }
    b.querySelector(".count")!.textContent = `${shown} of ${rows(b).length} rows`;
    const chips: { column: number; chip: number; text: string }[] = [];
    columns.forEach((c, i) => {
      const mine = c.filter.chips.map((chip, n) => ({ column: i, chip: n, text: label(c.name, chip) }));
      const expression = c.filter.expression.trim();
      if (expression && (c.kind !== "num" || range(expression))) mine.push({ column: i, chip: -1, text: `${c.name}: ${expression}` });
      chips.push(...mine);
      const badge = c.th.querySelector<HTMLElement>(".on-count")!;
      badge.textContent = String(mine.length);
      badge.hidden = !mine.length;
    });
    const row = b.querySelector<HTMLElement>(".chiprow")!;
    row.hidden = !chips.length;
    row.querySelector("td")!.innerHTML = chips.map((c) =>
      `<button type='button' class='pickchip' data-column='${c.column}' data-remove='${c.chip}' aria-label='Remove filter ${esc(c.text)}'>` +
      `${esc(c.text)} <span aria-hidden='true'>✕</span></button>`).join("");
    b.querySelector(".printfilters")!.textContent = chips.length ? "Filtered by: " + chips.map((c) => c.text).join("; ") : "";
  }

  function remember() {
    const first = location.hash.slice(1).split("&")[0];
    const anchor = first.startsWith("f=") ? "" : first;
    try {
      history.replaceState(null, "", "#" + [anchor, encode(state)].filter(Boolean).join("&"));
    } catch {
      // some viewers of saved files do not allow it: the filters then last as long as the page
    }
  }

  function changed(b: HTMLElement) {
    paint(b);
    remember();
  }

  const found = () => distinct(values(current().b, open!.column)).filter(([value]) => contains(open!.search)(value));

  function option(value: string, n: number, at: number, filter: ColumnFilter, focus: number): string {
    const on = picked(value, filter.chips);
    const locked = held(value, filter.chips) ? " aria-disabled='true' title='Left out by a filter chip: remove the chip to bring it back'" : "";
    const tab = at === focus ? 0 : -1;
    return `<li role='option' tabindex='${tab}' data-at='${at}' aria-selected='${on}' aria-checked='${on}'${locked}>` +
      `<span class='box' aria-hidden='true'>${on ? "☑" : "☐"}</span><span class='value'>${esc(value)}</span><span class='n'>${n}</span></li>`;
  }

  /** The values, their pages and the two buttons: what a search or a pick changes. */
  function list(focus = -1) {
    const { filter } = current();
    const matching = found();
    const last = Math.max(0, Math.ceil(matching.length / PAGE) - 1);
    open!.page = Math.min(open!.page, last);
    const from = open!.page * PAGE;
    const shown = matching.slice(from, from + PAGE);
    const listbox = popover!.querySelector<HTMLElement>("[role=listbox]")!;
    listbox.innerHTML = shown.map(([value, n], i) => option(value, n, i, filter, Math.max(focus, 0))).join("");
    control(".shown").textContent = matching.length ? `Showing ${from + 1}–${from + shown.length} of ${matching.length}` : "No matching values";
    control("[data-act=prev]").disabled = open!.page === 0;
    control("[data-act=next]").disabled = open!.page === last;
    for (const act of ["include", "exclude"]) control(`[data-act=${act}]`).disabled = !open!.search.trim();
    if (focus >= 0) all(listbox, "[role=option]")[focus]?.focus();
  }

  function close(returnFocus: boolean) {
    if (!open) return;
    const button = box(open.table)?.querySelectorAll<HTMLElement>(".pick")[open.column];
    popover!.remove();
    button?.setAttribute("aria-expanded", "false");
    if (returnFocus) button?.focus();
    [open, popover] = [null, null];
  }

  function show(button: HTMLElement) {
    const b = button.closest<HTMLElement>(".datatable")!;
    const column = all(b, ".pick").indexOf(button);
    close(false);
    open = { table: b.dataset.table!, column, search: "", page: 0 };
    const { th, name, filter } = current();
    const num = kind(th) === "num";
    const expression = `<label>${num ? "Range" : "Rows containing"}<input type='text' data-expr autocomplete='off' value='${esc(filter.expression)}' ` +
      `placeholder='${num ? "&gt;100, &lt;30 or 10-50" : "text"}'></label>`;
    popover = document.createElement("div");
    popover.className = "popover card noprint";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", `Filter ${open.table} by ${name}`);
    popover.innerHTML = (num ? expression : "") +
      `<input type='search' data-search autocomplete='off' placeholder='Search values (* is a wildcard)' aria-label='Search values of ${esc(name)}'>` +
      "<div class='acts'><button type='button' data-act='include'>Include matching</button><button type='button' data-act='exclude'>Exclude matching</button></div>" +
      `<ul role='listbox' aria-multiselectable='true' aria-label='Values of ${esc(name)}'></ul>` +
      "<div class='pages'><button type='button' data-act='prev'>Prev</button><span class='shown' role='status'></span><button type='button' data-act='next'>Next</button></div>" +
      (num ? "" : expression);
    document.body.appendChild(popover);
    // Under its button, floating over the page, and never past the right edge.
    const at = button.getBoundingClientRect();
    popover.style.top = `${at.bottom + scrollY + 4}px`;
    popover.style.left = `${Math.max(8, Math.min(at.left, innerWidth - 308)) + scrollX}px`;
    button.setAttribute("aria-expanded", "true");
    list();
    popover.querySelector<HTMLElement>(num ? "[data-expr]" : "[data-search]")!.focus();
  }

  function tick(chosen: HTMLElement) {
    const { b, filter } = current();
    const at = Number(chosen.dataset.at);
    const [value] = found()[open!.page * PAGE + at];
    if (held(value, filter.chips)) return;
    filter.chips = toggle(filter.chips, value, excluded(value, filter.chips) || !picked(value, filter.chips));
    changed(b);
    list(at);
  }

  function act(name: string) {
    const { b, filter } = current();
    if (name === "include" || name === "exclude") {
      filter.chips = add(filter.chips, { include: name === "include", pattern: open!.search.trim(), exact: false });
      changed(b);
    } else open!.page += name === "next" ? 1 : -1;
    list();
  }

  function inPopover(target: HTMLElement) {
    const button = target.closest<HTMLElement>("[data-act]");
    const chosen = target.closest<HTMLElement>("[role=option]");
    if (button) act(button.dataset.act!);
    else if (chosen) tick(chosen);
  }

  /** A chip's cross, or "Clear filters". */
  function remove(target: HTMLElement) {
    const b = target.closest<HTMLElement>(".datatable");
    const chip = target.closest<HTMLElement>("[data-remove]");
    if (b && chip) {
      const filter = filterOf(b.dataset.table!, headName(heads(b)[Number(chip.dataset.column)]));
      if (chip.dataset.remove === "-1") filter.expression = "";
      else filter.chips.splice(Number(chip.dataset.remove), 1);
      changed(b);
    } else if (b && target.closest(".clear")) {
      delete state[b.dataset.table!];
      changed(b);
    }
  }

  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    if (popover && target.closest(".popover")) return inPopover(target);
    const pick = target.closest<HTMLElement>(".pick");
    if (pick) {
      const same = open && box(open.table).querySelectorAll(".pick")[open.column] === pick;
      return same ? close(true) : show(pick);
    }
    close(false);
    remove(target);
  });

  document.addEventListener("input", (e) => {
    const target = e.target as HTMLInputElement;
    if (!open || !target.closest(".popover")) return;
    if (target.matches("[data-search]")) {
      open.search = target.value;
      open.page = 0;
      list();
    } else if (target.matches("[data-expr]")) {
      const { b, th, filter } = current();
      filter.expression = target.value;
      target.setAttribute("aria-invalid", String(kind(th) === "num" && Boolean(target.value.trim()) && !range(target.value)));
      changed(b);
    }
  });

  /** Arrows move among the values, starting from the search box. */
  function move(target: HTMLElement, by: number): boolean {
    const options = all(popover!, "[role=option]");
    const from = options.indexOf(target.closest<HTMLElement>("[role=option]")!);
    if (!options.length || (from < 0 && !(by > 0 && target.matches("[data-search]")))) return false;
    const next = options[from < 0 ? 0 : Math.max(0, Math.min(options.length - 1, from + by))];
    for (const o of options) o.setAttribute("tabindex", o === next ? "0" : "-1");
    next.focus();
    return true;
  }

  const STEPS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };
  document.addEventListener("keydown", (e) => {
    if (!open) return;
    const target = e.target as HTMLElement;
    const chosen = target.closest<HTMLElement>("[role=option]");
    if (e.key === "Escape") close(true);
    else if (chosen && (e.key === "Enter" || e.key === " ")) tick(chosen);
    else if (!(e.key in STEPS && move(target, STEPS[e.key]))) return;
    e.preventDefault();
  });

  // A link to another part of the page replaces the address: put the filters back beside it.
  addEventListener("hashchange", () => {
    if (!location.hash.includes("f=")) remember();
  });

  const refresh = () => {
    close(false);
    boxes().forEach(paint);
  };
  refresh();
  scrollToAnchor();
  return { refresh };
}

/** An address that names a part of the page and filters is not one the browser can jump to by itself. */
function scrollToAnchor() {
  const [anchor, saved] = location.hash.slice(1).split("&");
  if (saved) document.getElementById(anchor)?.scrollIntoView();
}
