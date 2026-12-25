// A table of values, CSV or TSV, shown as rows and cells. The text stays the only truth: every cell knows where it stands in
// it, and a changed cell changes just those letters.
import { h, key } from "./dom.js";

const AT_ONCE = 200; // rows

/** The rows of `text`, each cell as {from, to, value}. Quotes may hide separators, line ends and doubled quotes. */
export function parse(text, separator) {
  const rows = [];
  let row = [];
  let at = 0;
  while (at < text.length) {
    const from = at;
    let value;
    if (text[at] === '"') {
      let end = at + 1;
      while (end < text.length && (text[end] !== '"' || text[end + 1] === '"')) end += text[end] === '"' ? 2 : 1;
      value = text.slice(at + 1, end).replaceAll('""', '"');
      at = Math.min(end + 1, text.length);
      // What stands behind the closing quote belongs to the cell too.
      const more = at;
      while (at < text.length && text[at] !== separator && text[at] !== "\n") at++;
      value += text.slice(more, at).replace(/\r$/, "");
    } else {
      while (at < text.length && text[at] !== separator && text[at] !== "\n") at++;
      value = text.slice(from, at).replace(/\r$/, "");
    }
    row.push({ from, to: text[at - 1] === "\r" && at > from ? at - 1 : at, value });
    if (text[at] === separator) {
      at++;
      if (at === text.length || text[at] === "\n") row.push({ from: at, to: at, value: "" });
      if (text[at] !== "\n") continue;
    }
    rows.push(row);
    row = [];
    at++;
  }
  if (row.length) rows.push(row);
  return rows;
}

/** The separator that the first line has most of */
export function separatorOf(text, name) {
  if (/\.tsv$/i.test(name)) return "\t";
  const [first] = text.split("\n", 1);
  return [",", ";", "\t"].reduce((best, one) => (first.split(one).length > first.split(best).length ? one : best));
}

const quoted = (value, separator) => (value.includes(separator) || /["\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

/** `text()` is read again after every change; `change({from, to, insert})` writes. `locked()` tells whether cells can be changed. */
export function createTable({ name, text, change, locked }) {
  const node = h("div", { class: "grid", tabindex: "0", role: "region", "aria-label": `${name} as a table` });
  let shown = AT_ONCE;
  let rows = [];
  let separator = ",";

  function write(cell, value) {
    if (value === cell.value) return;
    change({ from: cell.from, to: cell.to, insert: quoted(value, separator) });
    draw();
  }
  function edit(box, at, column) {
    if (locked() || box.querySelector("input")) return;
    const cell = rows[at][column];
    if (!cell) return; // A short row has no such cell.
    let done = false;
    const end = (keep) => {
      if (done) return;
      done = true;
      if (keep) write(cell, input.value);
      if (input.isConnected) box.replaceChildren(cell.value);
    };
    const input = h("input", {
      value: cell.value, "aria-label": `Row ${at + 1}, column ${column + 1}`, autocomplete: "off", spellcheck: "false",
      onblur: () => end(true),
      onkeydown(event) {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        end(event.key === "Enter");
        focus(at, column);
      },
    });
    box.replaceChildren(input);
    input.focus();
    input.select();
  }
  const focus = (at, column) => node.querySelector(`[data-at="${at}/${column}"]`)?.focus();
  const cellOf = (target) => {
    const box = target.closest?.("[data-at]");
    return box && [box, ...box.dataset.at.split("/").map(Number)];
  };
  node.addEventListener("click", (event) => cellOf(event.target) && edit(...cellOf(event.target)));
  node.addEventListener("keydown", (event) => {
    const found = cellOf(event.target);
    if (!found || event.target.matches("input")) return;
    const [box, at, column] = found;
    const move = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[event.key];
    if (event.key === "Enter" || event.key === "F2") event.preventDefault(), event.stopPropagation(), edit(box, at, column);
    else if (move) event.preventDefault(), event.stopPropagation(), focus(at + move[0], column + move[1]);
  });

  function draw() {
    const now = text();
    separator = separatorOf(now, name);
    rows = parse(now, separator);
    const wide = rows.reduce((most, row) => Math.max(most, row.length), 0);
    const line = (row, at) =>
      h("tr", {}, h("th", { scope: "row" }, String(at + 1)), Array.from({ length: wide }, (_, column) => h(at ? "td" : "th", { scope: at ? undefined : "col", tabindex: "-1", "data-at": `${at}/${column}` }, row[column]?.value ?? "")));
    const { scrollTop, scrollLeft } = node;
    const [head, ...rest] = rows.slice(0, shown);
    node.replaceChildren(
      head ? h("table", {}, h("thead", {}, line(head, 0)), h("tbody", {}, rest.map((row, i) => line(row, i + 1)))) : h("p", { class: "note" }, "This table is empty."),
      rows.length > shown ? key(`Show ${Math.min(AT_ONCE * 5, rows.length - shown).toLocaleString()} more rows`, () => ((shown += AT_ONCE * 5), draw())) : "",
    );
    const first = node.querySelector("[data-at]");
    if (first) first.tabIndex = 0;
    node.scrollTo(scrollLeft, scrollTop);
  }
  return { node, draw, size: () => [rows.length, rows[0]?.length ?? 0] };
}
