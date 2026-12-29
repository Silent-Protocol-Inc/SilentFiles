// Shows Markdown as a page. It builds every node itself and never hands text to the browser as HTML, so nothing in a
// file can run. HTML in the text is left out, its words stay.
import { GFM, parser } from "@lezer/markdown";

const TAGS = { Paragraph: "p", Blockquote: "blockquote", BulletList: "ul", OrderedList: "ol", ListItem: "li", Emphasis: "em", StrongEmphasis: "strong", Strikethrough: "del", TableCell: "td" };
const markdown = parser.configure(GFM);

function make(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) if (value !== undefined && value !== false) node.setAttribute(name, value === true ? "" : value);
  node.append(...children);
  return node;
}
const all = (node, name) => {
  const found = [];
  for (let child = node.firstChild; child; child = child.nextSibling) if (!name || child.name === name) found.push(child);
  return found;
};
const entity = (text) => (/^&#?\w+;$/.test(text) ? new DOMParser().parseFromString(text, "text/html").documentElement.textContent : text);

/**
 * `find` gets an address from the text and returns `{ href, path }` for a link, or nothing when it leads nowhere; `picture`
 * does the same for the address of an image.
 */
export function formatted(text, { find, picture }) {
  const tree = markdown.parse(text);
  const read = (node) => text.slice(node.from, node.to);
  const places = {};
  const named = (label) => label.replace(/\s+/g, " ").toLowerCase();
  tree.iterate({
    enter({ name, node }) {
      if (name !== "LinkReference") return;
      const [label, url] = [node.getChild("LinkLabel"), node.getChild("URL")];
      if (label && url) places[named(read(label))] ??= read(url);
    },
  });
  const used = {};
  const anchor = (words) => {
    const id = words.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
    used[id] = (used[id] ?? -1) + 1;
    return used[id] ? `${id}-${used[id]}` : id;
  };

  /** The text of a node with everything in it, without the marks around it. */
  function inside(node, from = node.from, to = node.to) {
    const out = [];
    let at = from;
    const words = (until) => until > at && out.push(text.slice(at, until));
    for (const child of all(node)) {
      if (child.from < from || child.to > to) continue;
      words(child.from);
      at = child.to;
      const made = one(child, node);
      if (made) out.push(made);
    }
    words(to);
    return out;
  }

  function address(node) {
    const url = node.getChild("URL");
    if (url) return read(url).replace(/^<|>$/g, "");
    const label = node.getChild("LinkLabel");
    const whole = read(node).replace(/^!/, "");
    return places[named(label && read(label) !== "[]" ? read(label) : whole.replace(/\[\]$/, ""))];
  }

  function link(node, url, children) {
    const target = url && find(url.replace(/\\([^\w\s])/g, "$1"));
    if (!target) return make("span", {}, children);
    const outside = target.path === undefined && !target.href.startsWith("#");
    return make("a", { href: target.href, "data-path": target.path, target: outside && "_blank", rel: outside && "noopener noreferrer" }, children);
  }

  function one(node, parent) {
    const { name } = node;
    const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(name);
    if (heading) {
      const children = inside(node);
      const made = make(`h${heading[1]}`, {}, children);
      made.textContent.trim() && (made.id = `md-${anchor(made.textContent)}`);
      return made;
    }
    if (TAGS[name]) {
      const props = {};
      if (name === "OrderedList") props.start = parseInt(read(node.firstChild), 10) || 1;
      const made = make(TAGS[name], props, name.endsWith("List") ? all(node).map((child) => one(child, node)).filter(Boolean) : inside(node));
      if (name === "ListItem" && node.getChild("Task")) made.className = "task";
      return made;
    }
    switch (name) {
      case "Document":
        return make("div", {}, all(node).map((child) => one(child, node)).filter(Boolean));
      case "Task":
        return make("span", {}, inside(node));
      case "TaskMarker":
        return make("input", { type: "checkbox", disabled: true, checked: /x/i.test(read(node)), "aria-label": /x/i.test(read(node)) ? "Done" : "Not done" });
      case "HorizontalRule":
        return make("hr");
      case "HardBreak":
        return make("br");
      case "InlineCode": {
        const marks = all(node, "CodeMark");
        return make("code", {}, [text.slice(marks[0].to, marks.at(-1).from).replace(/\n/g, " ")]);
      }
      case "FencedCode":
      case "CodeBlock":
        return make("pre", { tabindex: "0" }, [make("code", {}, all(node, "CodeText").map((part, i, parts) => (i && !read(parts[i - 1]).endsWith("\n") && name === "CodeBlock" ? "\n" : "") + read(part)))]);
      case "Escape":
        return read(node).slice(1);
      case "Entity":
        return entity(read(node));
      case "Link": {
        const marks = all(node, "LinkMark");
        return link(node, address(node), inside(node, marks[0].to, marks[1].from));
      }
      case "Image": {
        const marks = all(node, "LinkMark");
        const alt = text.slice(marks[0].to, marks[1].from);
        const url = address(node);
        const src = url && picture(url);
        return src ? make("img", { src, alt, loading: "lazy" }) : link(node, url, [`Picture: ${alt || url}`]);
      }
      case "Autolink":
        return link(node, read(node.getChild("URL")), [read(node.getChild("URL"))]);
      case "URL":
        return parent.name === "Link" || parent.name === "Image" ? undefined : link(node, /^[\w.+-]+@/.test(read(node)) ? `mailto:${read(node)}` : read(node).replace(/^www\./, "https://www."), [read(node)]);
      case "Table": {
        const sides = [...read(node.getChild("TableDelimiter") ?? node).matchAll(/(:?)-+(:?)/g)].map(([, left, right]) => (right ? (left ? "center" : "right") : undefined));
        const row = (line, tag) => {
          // Empty cells have no node, so the marks between cells are counted.
          const cells = sides.map(() => []);
          let at = read(line).startsWith("|") ? -1 : 0;
          for (const part of all(line)) part.name === "TableDelimiter" ? at++ : (cells[at] = inside(part));
          return make("tr", {}, cells.map((cell, i) => make(tag, { class: sides[i] }, cell)));
        };
        const head = node.getChild("TableHeader");
        return make("div", { class: "wide", tabindex: "0" }, [make("table", {}, [make("thead", {}, [row(head, "th")]), make("tbody", {}, all(node, "TableRow").map((line) => row(line, "td")))])]);
      }
      case "HTMLBlock": {
        const words = read(node).replace(/<(style|script)\b[\s\S]*?(<\/\1>|$)/gi, "").replace(/<[^>]*>/g, "").trim();
        return words ? make("p", {}, [words]) : undefined;
      }
      default:
        return undefined; // Marks, comments and HTML tags
    }
  }
  return one(tree.topNode, undefined);
}
