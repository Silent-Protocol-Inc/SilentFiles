// Reads Word, Excel and PowerPoint files (docx, xlsx, pptx) for looking at them. They are ZIP files with XML inside. The
// files are untrusted: text becomes text nodes, colors and sizes are checked, links lead to the web or to mail only, and
// nothing is fetched from outside.
import { h } from "./dom.js";

/** A problem that can be told to people as it is */
export class Unreadable extends Error {}

const LARGEST_PART = 80e6;
const LARGEST = 300e6;
const damaged = () => new Unreadable("This file is damaged, so it can't be shown.");
const tooLarge = () => new Unreadable("This file is too large to show here.");

// The ZIP file

async function inflate(bytes, most) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw damaged();
    });
    if (done) break;
    size += value.length;
    if (size > most) {
      reader.cancel().catch(() => {});
      throw tooLarge();
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) all.set(part, at), (at += part.length);
  return all;
}

/** Finds the parts of a ZIP file. They are unpacked when they are asked for. */
function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let end = bytes.length - 22;
  const first = Math.max(0, end - 65535);
  while (end >= first && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < first) throw damaged();
  const places = new Map();
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw damaged();
    const [name, extra, note] = [28, 30, 32].map((offset) => view.getUint16(at + offset, true));
    const path = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name)).replaceAll("\\", "/").replace(/^\//, "");
    places.set(path.toLowerCase(), { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), start: view.getUint32(at + 42, true) });
    at += 46 + name + extra + note;
  }
  let left = LARGEST;
  return {
    has: (path) => places.has(path.toLowerCase()),
    async read(path) {
      const place = places.get(path.toLowerCase());
      if (!place) return undefined;
      if (place.start + 30 > bytes.length || view.getUint32(place.start, true) !== 0x04034b50) throw damaged();
      const from = place.start + 30 + view.getUint16(place.start + 26, true) + view.getUint16(place.start + 28, true);
      const packed = bytes.subarray(from, from + place.size);
      if (packed.length < place.size || ![0, 8].includes(place.method)) throw damaged();
      const part = place.method ? await inflate(packed, Math.min(left, LARGEST_PART)) : packed;
      left -= part.length;
      return part;
    },
  };
}

// XML. Names are compared without their prefix, because programs choose those freely.

const kids = (node, name) => (node ? [...node.children].filter((one) => !name || one.localName === name) : []);
const kid = (node, ...path) => path.reduce((at, name) => at && [...at.children].find((one) => one.localName === name), node);
const attr = (node, name) => {
  if (!node) return undefined;
  for (const one of node.attributes) if (one.localName === name && one.prefix !== "xmlns") return one.value;
};
/** The id of a relation. Slides have an `id` of their own beside it. */
const link = (node, name = "id") => [...(node?.attributes ?? [])].find((one) => one.localName === name && /relationships$/.test(one.namespaceURI ?? ""))?.value;
const val = (node) => attr(node, "val");
const number = (text, other) => (text === undefined || text === null || !Number.isFinite(Number(text)) ? other : Number(text));
const isOn = (node) => Boolean(node) && !["0", "false", "off", "none"].includes(val(node) ?? "1");
const deep = (node, name) => (node ? [...node.getElementsByTagNameNS("*", name)] : []);

async function open(bytes) {
  const zip = unzip(bytes);
  const seen = new Map();
  const xml = async (path) => {
    const part = await zip.read(path);
    if (!part) return undefined;
    const wide = part[0] === 0xff && part[1] === 0xfe ? "utf-16le" : part[0] === 0xfe && part[1] === 0xff ? "utf-16be" : "utf-8";
    const document = new DOMParser().parseFromString(new TextDecoder(wide).decode(part), "application/xml");
    if (document.getElementsByTagName("parsererror").length) throw damaged();
    return document.documentElement;
  };
  const shelf = {
    has: zip.has,
    /** A part is read once. */
    xml: (path) => (seen.has(path) || seen.set(path, xml(path)), seen.get(path)),
    /** What the ids in a part stand for: {id: {type, target, outside}} */
    async links(path) {
      const cut = path.lastIndexOf("/") + 1;
      const folder = path.slice(0, cut);
      const list = await shelf.xml(`${folder}_rels/${path.slice(cut)}.rels`);
      return Object.fromEntries(
        kids(list, "Relationship").map((one) => {
          const outside = attr(one, "TargetMode") === "External";
          const target = attr(one, "Target") ?? "";
          return [attr(one, "Id"), { type: (attr(one, "Type") ?? "").split("/").at(-1), outside, target: outside ? target : resolve(folder, target) }];
        }),
      );
    },
    async picture(path) {
      const bytes = await zip.read(path);
      const kind = bytes && kindOf(bytes);
      if (!kind) return undefined;
      return new Promise((done, failed) => {
        const reader = new FileReader();
        reader.onload = () => done(reader.result);
        reader.onerror = failed;
        reader.readAsDataURL(new Blob([bytes], { type: kind }));
      });
    },
  };
  return shelf;
}

function resolve(folder, target) {
  if (target.startsWith("/")) return target.slice(1);
  const path = folder.split("/").filter(Boolean);
  for (const step of target.split("/")) step === ".." ? path.pop() : step !== "." && path.push(step);
  return path.join("/");
}

/** Only pictures that every browser shows, told by their first bytes */
function kindOf(bytes) {
  const start = String.fromCharCode(...bytes.subarray(0, 12));
  if (start.startsWith("\x89PNG")) return "image/png";
  if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (start.startsWith("GIF8")) return "image/gif";
  if (start.startsWith("BM")) return "image/bmp";
  if (start.startsWith("RIFF") && start.endsWith("WEBP")) return "image/webp";
}

/** An empty frame that takes its picture when that is unpacked */
function image(shelf, target, label, style) {
  const frame = h("img", { alt: label ?? "", style });
  if (!target || target.outside) return missing(style, "Picture on another site");
  shelf.picture(target.target).then(
    (source) => (source ? (frame.src = source) : frame.replaceWith(missing(style, "Picture of an unknown kind"))),
    () => frame.replaceWith(missing(style, "Damaged picture")),
  );
  return frame;
}
const missing = (style, what) => h("span", { class: "not-shown", style }, what);

function anchor(target, ...children) {
  const isSafe = target?.outside && /^(https?:\/\/|mailto:)/i.test(target.target);
  return isSafe ? h("a", { href: target.target, target: "_blank", rel: "noopener noreferrer" }, ...children) : h("span", {}, ...children);
}

const css = (values) =>
  Object.entries(values)
    .filter(([, value]) => value !== undefined && value !== false && value !== "")
    .map(([name, value]) => `${name}: ${value}`)
    .join("; ") || undefined;
const hex = (text) => (/^[0-9a-f]{6}$/i.test(text ?? "") ? `#${text}` : undefined);
const font = (name) => {
  if (!name) return undefined;
  if (/courier|consolas|mono|menlo/i.test(name)) return "var(--mono)";
  return /times|cambria|georgia|garamond|roman|serif(?!.*sans)|book antiqua|palatino/i.test(name) && !/sans/i.test(name) ? "Georgia, 'Times New Roman', serif" : "Arial, Helvetica, sans-serif";
};

const LETTERS = (n) => {
  let text = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) text = String.fromCharCode(65 + ((n - 1) % 26)) + text;
  return text;
};
const ROMAN = [["m", 1000], ["cm", 900], ["d", 500], ["cd", 400], ["c", 100], ["xc", 90], ["l", 50], ["xl", 40], ["x", 10], ["ix", 9], ["v", 5], ["iv", 4], ["i", 1]];
const roman = (n) => ROMAN.reduce((text, [sign, worth]) => ((text += sign.repeat(Math.floor(n / worth))), (n %= worth), text), "");
function counted(n, format = "") {
  if (/roman/i.test(format)) return /^(upper|romanUc)/.test(format) ? roman(n).toUpperCase() : roman(n);
  if (/letter|alpha/i.test(format)) return /^upper|Uc/.test(format) ? LETTERS(n) : LETTERS(n).toLowerCase();
  return format === "decimalZero" ? String(n).padStart(2, "0") : String(n);
}

// Word

async function word(shelf, main) {
  const [root, styles, numbering, links] = await Promise.all([shelf.xml(main), part(shelf, main, "styles"), part(shelf, main, "numbering"), shelf.links(main)]);
  const body = kid(root, "body");
  if (!body) throw damaged();
  const named = new Map(kids(styles, "style").map((one) => [attr(one, "styleId"), one]));
  const usual = kids(styles, "style").find((one) => attr(one, "type") === "paragraph" && ["1", "true"].includes(attr(one, "default")));
  /** The style and all it is based on, the nearest first */
  const chain = (id) => {
    const list = [];
    for (let one = named.get(id); one && list.length < 20 && !list.includes(one); one = named.get(val(kid(one, "basedOn")))) list.push(one);
    return list;
  };
  const defaults = kid(styles, "docDefaults");

  const lists = new Map(kids(numbering, "abstractNum").map((one) => [attr(one, "abstractNumId"), one]));
  const numbers = new Map(kids(numbering, "num").map((one) => [attr(one, "numId"), lists.get(val(kid(one, "abstractNumId")))]));
  const counts = new Map();
  function label(id, level) {
    const list = numbers.get(id);
    const at = (n) => kids(list, "lvl").find((one) => number(attr(one, "ilvl")) === n);
    const mine = at(level);
    if (!mine) return undefined;
    const format = val(kid(mine, "numFmt"));
    const place = kid(mine, "pPr", "ind");
    const start = (n) => number(val(kid(at(n), "start")), 1);
    const count = counts.get(list) ?? counts.set(list, []).get(list);
    count.length = Math.min(count.length, level + 1);
    count[level] = (count[level] ?? start(level) - 1) + 1;
    if (format === "bullet") return { text: "•", place };
    const text = (val(kid(mine, "lvlText")) ?? "").replace(/%(\d)/g, (_, n) => counted(count[n - 1] ?? start(n - 1), val(kid(at(n - 1), "numFmt"))));
    return { text, place };
  }

  /** The first of these that says something about `name` */
  const said = (sources, name) => sources.map((one) => kid(one, name)).find(Boolean);
  function runStyle(sources) {
    const on = (name) => isOn(said(sources, name));
    const size = number(val(said(sources, "sz")));
    const lines = [on("u") && "underline", (on("strike") || on("dstrike")) && "line-through"].filter(Boolean).join(" ");
    const raised = val(said(sources, "vertAlign"));
    const mark = val(said(sources, "highlight"));
    const letters = said(sources, "rFonts");
    return css({
      "font-weight": on("b") && 700,
      "font-style": on("i") && "italic",
      "text-decoration": lines,
      color: hex(val(said(sources, "color"))),
      "font-size": size && `${Math.min(size, 400) / 2}pt`,
      "font-family": font(attr(letters, "ascii") ?? attr(letters, "hAnsi")),
      "text-transform": on("caps") && "uppercase",
      "font-variant": on("smallCaps") && "small-caps",
      background: hex(attr(said(sources, "shd"), "fill")) ?? (/^[a-z]+$/i.test(mark ?? "") && mark !== "none" ? mark : undefined),
      "vertical-align": raised === "superscript" ? "super" : raised === "subscript" ? "sub" : undefined,
    });
  }

  function run(node, around) {
    const own = kid(node, "rPr");
    const sources = [own, ...chain(val(kid(own, "rStyle"))).map((one) => kid(one, "rPr")), ...around];
    if (isOn(said(sources, "vanish"))) return [];
    const children = kids(node).flatMap((one) => {
      switch (one.localName) {
        case "t": return one.textContent;
        case "tab": return h("span", { class: "tab-stop" }, "\t");
        case "br": return attr(one, "type") === "page" ? h("i", { class: "tear", "aria-hidden": "true" }) : h("br");
        case "cr": return h("br");
        case "noBreakHyphen": return "\u2011";
        case "sym": return "•";
        case "drawing": case "pict": case "object": return drawing(one);
        case "AlternateContent": return kids(kid(one, "Choice") ?? kid(one, "Fallback")).flatMap(drawing);
        case "footnoteReference": case "endnoteReference": return h("sup", {}, attr(one, "id") ?? "");
        default: return [];
      }
    });
    return children.length ? h("span", { style: runStyle([own, ...sources.slice(1)]) }, children) : [];
  }

  function drawing(node) {
    const boxes = deep(node, "txbxContent");
    if (boxes.length) return h("div", { class: "text-box" }, blocks(boxes[0]));
    const size = deep(node, "extent")[0];
    const style = css({ width: size && `${number(attr(size, "cx"), 0) / 12700}pt`, "aspect-ratio": size && `${number(attr(size, "cx"), 1)} / ${number(attr(size, "cy"), 1)}` });
    const about = attr(deep(node, "docPr")[0], "descr");
    const id = link(deep(node, "blip")[0], "embed") ?? link(deep(node, "imagedata")[0]);
    if (id) return image(shelf, links[id], about, style);
    return deep(node, "chart").length ? missing(style, "Chart, only in the file itself") : [];
  }

  /** Text, links and whatever else stands in a line */
  const inline = (node, around) =>
    kids(node).flatMap((one) => {
      switch (one.localName) {
        case "r": return run(one, around);
        case "hyperlink": return anchor(links[link(one)], inline(one, around));
        case "ins": case "smartTag": case "fldSimple": case "customXml": return inline(one, around);
        case "sdt": return inline(kid(one, "sdtContent"), around);
        case "oMath": case "oMathPara": return h("i", {}, deep(one, "t").map((text) => text.textContent).join(""));
        default: return [];
      }
    });

  function paragraph(node) {
    const own = kid(node, "pPr");
    const family = chain(val(kid(own, "pStyle")) ?? attr(usual, "styleId"));
    const sources = [own, ...family.map((one) => kid(one, "pPr")), kid(defaults, "pPrDefault", "pPr")];
    const around = [...family.map((one) => kid(one, "rPr")), kid(defaults, "rPrDefault", "rPr")];
    const listed = said(sources, "numPr");
    const id = val(kid(listed, "numId"));
    const mark = id && id !== "0" ? label(id, number(val(kid(listed, "ilvl")), 0)) : undefined;
    const side = (name) => [said([own], "ind"), mark?.place, said(sources, "ind")].map((one) => attr(one, name) ?? attr(one, { left: "start", right: "end" }[name])).find((one) => one !== undefined);
    const room = (name) => sources.map((one) => attr(kid(one, "spacing"), name)).find((one) => one !== undefined);
    const points = (text) => (text === undefined ? undefined : `${Math.max(-200, Math.min(500, number(text, 0) / 20))}pt`);
    const hanging = side("hanging");
    const line = number(room("line"));
    const outline = number(val(said(sources, "outlineLvl")), 9);
    const place = { center: "center", right: "right", end: "right", both: "justify", distribute: "justify" }[val(said(sources, "jc"))];
    const style = css({
      "text-align": place,
      "margin-left": points(side("left")),
      "margin-right": points(side("right")),
      "margin-top": points(room("before")) ?? 0,
      "margin-bottom": points(room("after")) ?? 0,
      "text-indent": hanging ? points(-hanging) : points(side("firstLine")),
      "line-height": line && !["exact", "atLeast"].includes(room("lineRule")) ? Math.min(4, (line / 240) * 1.2).toFixed(2) : undefined,
      background: hex(attr(said(sources, "shd"), "fill")),
    });
    const wide = hanging ? points(hanging) : "1.5em";
    const tag = outline < 6 ? `h${outline + 1}` : "p";
    const content = inline(node, around);
    const isRight = isOn(said(sources, "bidi"));
    return [
      isOn(said([own], "pageBreakBefore")) && h("i", { class: "tear", "aria-hidden": "true" }),
      h(tag, { style, dir: isRight ? "rtl" : undefined }, mark && h("span", { class: "mark", style: css({ "min-width": wide }) }, mark.text), content.length ? content : h("br")),
    ];
  }

  function table(node) {
    const about = kid(node, "tblPr");
    const style = chain(val(kid(about, "tblStyle"))).map((one) => kid(one, "tblPr", "tblBorders"));
    const lines = [kid(about, "tblBorders"), ...style].find(Boolean);
    const rows = kids(node, "tr").map((row) => {
      let column = number(val(kid(row, "trPr", "gridBefore")), 0);
      return kids(row, "tc").map((cell) => {
        const props = kid(cell, "tcPr");
        const span = Math.min(100, Math.max(1, number(val(kid(props, "gridSpan")), 1)));
        const merge = kid(props, "vMerge");
        const place = { cell, props, span, column, goesOn: merge && val(merge) !== "restart", down: 1 };
        column += span;
        return place;
      });
    });
    rows.forEach((row, y) => row.forEach((one) => {
      if (!one.goesOn) return;
      for (let up = y - 1; up >= 0; up--) {
        const above = rows[up].find((other) => other.column === one.column);
        if (!above) return;
        if (!above.goesOn) return above.down++;
      }
    }));
    const widths = kids(kid(node, "tblGrid"), "gridCol").map((one) => number(attr(one, "w"), 0));
    const all = widths.reduce((sum, one) => sum + one, 0);
    return h(
      "div",
      { class: "table-scroll" },
      h(
        "table",
        { class: kids(lines).some((one) => !["nil", "none"].includes(val(one))) ? "ruled" : undefined, style: css({ width: all ? `${all / 20}pt` : undefined }) },
        all > 0 && h("colgroup", {}, widths.map((one) => h("col", { style: `width: ${((one / all) * 100).toFixed(2)}%` }))),
        h("tbody", {}, rows.map((row) => h("tr", {}, row.filter((one) => !one.goesOn).map((one) => h("td", {
          colspan: one.span > 1 ? one.span : undefined,
          rowspan: one.down > 1 ? one.down : undefined,
          style: css({ background: hex(attr(kid(one.props, "shd"), "fill")), "vertical-align": { center: "middle", bottom: "bottom" }[val(kid(one.props, "vAlign"))] }),
        }, blocks(one.cell)))))),
      ),
    );
  }

  const blocks = (node) =>
    kids(node).flatMap((one) => {
      switch (one.localName) {
        case "p": return paragraph(one);
        case "tbl": return table(one);
        case "sdt": return blocks(kid(one, "sdtContent"));
        case "ins": case "customXml": return blocks(one);
        default: return [];
      }
    });

  const page = kid(body, "sectPr") ?? deep(body, "sectPr")[0];
  const wide = Math.min(1600, Math.max(200, number(attr(kid(page, "pgSz"), "w"), 11906) / 20));
  const edge = Math.min(200, Math.max(0, number(attr(kid(page, "pgMar"), "left"), 1440) / 20));
  const notes = await part(shelf, main, "footnotes");
  const written = kids(notes, "footnote").filter((one) => !attr(one, "type"));
  return {
    kind: "word",
    sheets: [{ draw: () => h("article", { class: "typed", style: `--page: ${wide}pt; --edge: ${((edge / wide) * 100).toFixed(1)}%` }, blocks(body), written.length > 0 && h("section", { class: "footnotes" }, h("hr"), written.map((one) => h("div", {}, h("sup", {}, attr(one, "id")), blocks(one))))) }],
  };
}

/** The part of this type that belongs to `main` */
async function part(shelf, main, type) {
  const found = Object.values(await shelf.links(main)).find((one) => one.type === type && !one.outside);
  return found && shelf.xml(found.target);
}

// Excel

const BUILT_IN = { 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%", 11: "0.00E+00", 14: "yyyy-mm-dd", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "yyyy-mm-dd h:mm", 37: "#,##0;(#,##0)", 38: "#,##0;(#,##0)", 39: "#,##0.00;(#,##0.00)", 40: "#,##0.00;(#,##0.00)", 45: "mm:ss", 46: "[h]:mm:ss", 47: "mm:ss.0", 48: "##0.0E+0", 49: "@" };
const spoken = (options) => new Intl.DateTimeFormat(undefined, { timeZone: "UTC", ...options });
const NAMES = { mmmm: spoken({ month: "long" }), mmm: spoken({ month: "short" }), dddd: spoken({ weekday: "long" }), ddd: spoken({ weekday: "short" }) };
const general = (value) => (Math.abs(value) >= 1e11 || (value && Math.abs(value) < 1e-9) ? value.toExponential(5).replace("e", "E") : String(Number(value.toPrecision(11))));

/** Writes a number the way the format of its cell asks for. What it does not know is written plainly. */
export function formatted(value, code = "General", since1904 = false) {
  if (!Number.isFinite(value)) return String(value);
  const parts = code.match(/(?:"[^"]*"|\\.|\[[^\]]*\]|[^;])+/g) ?? ["General"];
  let format = value < 0 && parts.length > 1 ? parts[1] : value === 0 && parts.length > 2 ? parts[2] : parts[0];
  const amount = value < 0 && parts.length > 1 ? -value : value;
  if (/^\s*general\s*$/i.test(format)) return general(amount);
  format = format.replace(/\[\$([^\]-]*)[^\]]*\]/g, '"$1"').replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, "").replace(/_./g, " ").replace(/\*./g, "");
  const bare = format.replace(/"[^"]*"|\\./g, "");
  if (/[ymdhs]/i.test(bare.replace(/e[+-]/gi, ""))) return dated(amount, format, since1904);
  const pattern = /[#0?][#0?,]*(?:\.[#0?]*)?(?:E[+-][0#]+)?/i;
  const literal = (text) => text.replace(/"([^"]*)"|\\(.)/g, "$1$2");
  const shape = pattern.exec(bare);
  if (!shape) return /@/.test(bare) ? general(amount) : literal(format);
  if (/[#0?]\s*\/\s*[#0?\d]/.test(bare)) return general(amount);
  const [mask] = shape;
  let digits = amount * 100 ** (bare.match(/%/g) ?? []).length;
  const [, scale] = /(,*)$/.exec(mask.replace(/\..*/, ""));
  digits /= 1000 ** scale.length;
  const [, decimals = ""] = /\.([#0?]*)/.exec(mask) ?? [];
  let text;
  if (/E/i.test(mask)) {
    text = digits.toExponential(Math.min(20, decimals.length)).replace(/e([+-])(\d)$/, "E$10$2").replace("e", "E");
  } else {
    const least = decimals.replace(/[^0]/g, "").length;
    text = new Intl.NumberFormat("en-US", { minimumFractionDigits: Math.min(20, least), maximumFractionDigits: Math.min(20, decimals.length), minimumIntegerDigits: Math.max(1, Math.min(20, mask.replace(/[.E].*/i, "").replace(/[^0]/g, "").length)), useGrouping: /,[#0?]/.test(mask) }).format(digits);
  }
  // The digits take the place of the pattern; quoted text around it may hold signs that look like one.
  const pieces = format.split(/("[^"]*"|\\.)/);
  const at = pieces.findIndex((piece, i) => i % 2 === 0 && pattern.test(piece));
  return pieces.map((piece, i) => (i === at ? piece.replace(pattern, () => text) : literal(piece))).join("").trim();
}

function dated(value, format, since1904) {
  if (value < 0 || value > 2958466) return general(value);
  // Excel believes that 1900 was a leap year.
  const days = since1904 ? value + 1462 : value < 60 ? value + 1 : value;
  const date = new Date(Math.round((days - 25569) * 86400) * 1000);
  const half = /am\/pm|a\/p/i.test(format);
  const two = (n) => String(n).padStart(2, "0");
  const tokens = format.match(/"[^"]*"|\\.|\[[hms]+\]|am\/pm|a\/p|y+|m+|d+|h+|s+(?:\.0+)?|./gi) ?? [];
  const isTime = (token) => /^\[?[hs]/i.test(token ?? "");
  const words = tokens.filter((token) => /^[ymdhs[]/i.test(token));
  let seen = -1;
  return tokens
    .map((token) => {
      const low = token.toLowerCase();
      if (/^[ymdhs[]/.test(low)) seen++;
      if (token.startsWith('"')) return token.slice(1, -1);
      if (token.startsWith("\\")) return token[1];
      if (low === "am/pm" || low === "a/p") return date.getUTCHours() < 12 ? "AM" : "PM";
      if (low.startsWith("[h")) return String(Math.floor(value * 24 + 1e-9));
      if (low.startsWith("[m")) return String(Math.floor(value * 1440 + 1e-9));
      if (low.startsWith("[s")) return String(Math.round(value * 86400));
      if (low.startsWith("y")) return low.length > 2 ? String(date.getUTCFullYear()) : two(date.getUTCFullYear() % 100);
      if (low.startsWith("d")) return low.length > 2 ? NAMES[low.length > 3 ? "dddd" : "ddd"].format(date) : low.length > 1 ? two(date.getUTCDate()) : String(date.getUTCDate());
      if (low.startsWith("h")) {
        const hour = half ? date.getUTCHours() % 12 || 12 : date.getUTCHours();
        return low.length > 1 ? two(hour) : String(hour);
      }
      if (low.startsWith("s")) return low.length > 1 ? two(date.getUTCSeconds()) : String(date.getUTCSeconds());
      if (low.startsWith("m")) {
        // Minutes stand beside hours or seconds, months anywhere else.
        if (low.length < 3 && (isTime(words[seen - 1]) || /^\[?s/i.test(words[seen + 1] ?? ""))) return low.length > 1 ? two(date.getUTCMinutes()) : String(date.getUTCMinutes());
        return low.length > 2 ? NAMES[low.length > 3 ? "mmmm" : "mmm"].format(date) : low.length > 1 ? two(date.getUTCMonth() + 1) : String(date.getUTCMonth() + 1);
      }
      return token;
    })
    .join("");
}

const MORE = 500; // Rows that are drawn at once
const MOST_COLUMNS = 200;
const MOST_ROWS = 1_048_576;
const spot = (name) => {
  const [, letters, row] = /^([A-Z]{1,3})(\d{1,7})$/i.exec(name ?? "") ?? [];
  return letters && { x: [...letters.toUpperCase()].reduce((sum, one) => sum * 26 + one.charCodeAt(0) - 64, 0) - 1, y: Number(row) - 1 };
};

async function excel(shelf, main) {
  const [book, links, strings, styles, theme] = await Promise.all([shelf.xml(main), shelf.links(main), part(shelf, main, "sharedStrings"), part(shelf, main, "styles"), part(shelf, main, "theme")]);
  const textOf = (node) => (kid(node, "r") ? kids(node, "r").map((one) => kid(one, "t")?.textContent ?? "").join("") : (kid(node, "t")?.textContent ?? ""));
  const shared = kids(strings, "si").map(textOf);
  const palette = themeColors(theme);
  const order = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6"];
  const color = (node) => {
    const tone = hex(attr(node, "rgb")?.slice(-6)) ?? palette[order[number(attr(node, "theme"), -1)]];
    const tint = number(attr(node, "tint"), 0);
    return tone && tint ? shift(tone, (light) => (tint < 0 ? light * (1 + tint) : light * (1 - tint) + tint)) : tone;
  };
  const formats = new Map(kids(kid(styles, "numFmts")).map((one) => [attr(one, "numFmtId"), attr(one, "formatCode")]));
  const [fonts, fills, borders] = ["fonts", "fills", "borders"].map((name) => kids(kid(styles, name)));
  const looks = kids(kid(styles, "cellXfs"), "xf").map((one) => {
    const letters = fonts[number(attr(one, "fontId"), 0)];
    const fill = kid(fills[number(attr(one, "fillId"), 0)], "patternFill");
    const lines = borders[number(attr(one, "borderId"), 0)];
    const place = kid(one, "alignment");
    const size = number(val(kid(letters, "sz")));
    const across = attr(place, "horizontal");
    const id = attr(one, "numFmtId");
    return {
      code: formats.get(id) ?? BUILT_IN[id] ?? "General",
      across,
      style: css({
        "font-weight": isOn(kid(letters, "b")) && 700,
        "font-style": isOn(kid(letters, "i")) && "italic",
        "text-decoration": [isOn(kid(letters, "u")) && "underline", isOn(kid(letters, "strike")) && "line-through"].filter(Boolean).join(" "),
        "font-size": size && size !== 11 ? `${(Math.min(size, 96) / 11).toFixed(2)}em` : undefined,
        color: color(kid(letters, "color")),
        background: attr(fill, "patternType") === "solid" ? color(kid(fill, "fgColor")) : undefined,
        "text-align": ["left", "center", "right", "justify"].includes(across) ? across : undefined,
        "vertical-align": { top: "top", center: "middle" }[attr(place, "vertical")],
        "white-space": attr(place, "wrapText") === "1" ? "pre-wrap" : undefined,
        ...Object.fromEntries(["top", "right", "bottom", "left"].filter((side) => attr(kid(lines, side), "style")).map((side) => [`border-${side}`, `${/medium|thick/.test(attr(kid(lines, side), "style")) ? 2 : 1}px solid ${color(kid(lines, side, "color")) ?? "#222"}`])),
      }),
    };
  });
  const since1904 = ["1", "true"].includes(attr(kid(book, "workbookPr"), "date1904"));

  function cell(node) {
    const look = looks[number(attr(node, "s"), 0)];
    const type = attr(node, "t") ?? "n";
    const raw = kid(node, "v")?.textContent;
    if (type === "inlineStr") return { text: textOf(kid(node, "is")), look };
    if (raw === undefined) return { text: "", look };
    if (type === "s") return { text: shared[Number(raw)] ?? "", look };
    if (type === "b") return { text: raw === "1" ? "TRUE" : "FALSE", look, side: "center" };
    if (type !== "n") return { text: raw, look };
    return { text: raw === "" ? "" : formatted(Number(raw), look?.code, since1904), look, side: "right" };
  }

  async function draw(path) {
    const sheet = await shelf.xml(path);
    if (!sheet) throw damaged();
    const rows = kids(kid(sheet, "sheetData"), "row").filter((row) => attr(row, "hidden") !== "1");
    const merged = new Map();
    const covered = new Set();
    for (const one of kids(kid(sheet, "mergeCells")).slice(0, 5000)) {
      const [from, to] = (attr(one, "ref") ?? "").split(":").map(spot);
      if (!from || !to || to.x < from.x || to.y < from.y) continue;
      merged.set(`${from.x},${from.y}`, { across: Math.min(MOST_COLUMNS, to.x - from.x + 1), down: Math.min(MORE, to.y - from.y + 1) });
      for (let y = from.y; y <= Math.min(to.y, from.y + MORE); y++) for (let x = from.x; x <= Math.min(to.x, from.x + MOST_COLUMNS); x++) if (x !== from.x || y !== from.y) covered.add(`${x},${y}`);
    }
    let columns = 1;
    let full = 1;
    for (const row of rows) {
      const last = row.lastElementChild;
      full = Math.max(full, (spot(attr(last, "r"))?.x ?? row.children.length - 1) + 1);
    }
    columns = Math.min(MOST_COLUMNS, full);
    const widths = Array(columns).fill(64);
    for (const one of kids(kid(sheet, "cols"))) {
      const wide = attr(one, "hidden") === "1" ? 0 : Math.min(600, Math.round(number(attr(one, "width"), 8.43) * 7 + 5));
      for (let x = number(attr(one, "min"), 1) - 1; x < Math.min(columns, number(attr(one, "max"), 0)); x++) widths[x] = wide;
    }
    const cols = widths.map(() => h("col"));
    const table = h("table", {});
    const body = h("tbody", {});
    let at = 0; // Of `rows`
    let line = 0; // Of the sheet: empty rows are not in the file.
    const more = h("button", { type: "button", class: "more-rows", onclick: () => print() }, "Print more rows");
    function print() {
      for (let drawn = 0; drawn < MORE && at < rows.length; drawn++) {
        const row = rows[at];
        const place = Math.min(MOST_ROWS, number(attr(row, "r"), line + 1) - 1);
        const cells = [];
        if (place <= line) {
          let x = 0;
          for (const one of kids(row, "c")) {
            x = spot(attr(one, "r"))?.x ?? x;
            if (x < columns) cells[x] = cell(one);
            x++;
          }
          at++;
        } else if (place - line > 100) line = place - 3; // A long empty stretch is left out.
        body.append(
          h("tr", {}, h("th", { scope: "row" }, line + 1), Array.from({ length: columns }, (_, x) => {
            const name = `${x},${line}`;
            if (covered.has(name)) return undefined;
            const span = merged.get(name);
            const one = cells[x];
            // A number that is cut off would read as another number, so its column makes room.
            if (one?.side === "right" && !span && widths[x]) widths[x] = Math.max(widths[x], Math.min(240, one.text.length * 8 + 14));
            return h("td", { colspan: span?.across > 1 ? span.across : undefined, rowspan: span?.down > 1 ? span.down : undefined, class: one?.side && !one.look?.style?.includes("text-align") ? one.side : undefined, style: one?.look?.style }, one?.text ?? "");
          }), h("td", { class: "rest" })),
        );
        line++;
      }
      more.hidden = at >= rows.length;
      cols.forEach((one, x) => (one.style.width = `${widths[x]}px`));
      table.style.width = `${widths.reduce((sum, one) => sum + one, 48)}px`;
    }
    print();
    return h(
      "div",
      { class: "listing" },
      (table.append(h("colgroup", {}, h("col", { style: "width: 48px" }), cols, h("col")), h("thead", {}, h("tr", {}, h("td", {}), widths.map((_, x) => h("th", { scope: "col" }, LETTERS(x + 1))), h("td", { class: "rest" }))), body), table),
      more,
      full > columns && h("p", { class: "cut" }, `Only the first ${columns} of ${full.toLocaleString()} columns are shown.`),
    );
  }

  const sheets = kids(kid(book, "sheets"))
    .filter((one) => !/hidden/i.test(attr(one, "state") ?? "") && links[link(one)]?.type === "worksheet")
    .map((one) => ({ name: attr(one, "name") ?? "Sheet", draw: () => draw(links[link(one)].target) }));
  if (!sheets.length) throw damaged();
  return { kind: "excel", sheets };
}

// Colors of a theme

const themeColors = (theme) =>
  Object.fromEntries(kids(kid(theme, "themeElements", "clrScheme")).map((one) => [one.localName, hex(val(kid(one, "srgbClr")) ?? attr(kid(one, "sysClr"), "lastClr"))]));

/** The same color, lighter or darker */
function shift(color, change) {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16) / 255);
  const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
  const light = (most + least) / 2;
  const span = most - least;
  const strong = span ? span / (1 - Math.abs(2 * light - 1)) : 0;
  const hue = !span ? 0 : most === r ? ((g - b) / span + 6) % 6 : most === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return `hsl(${(hue * 60).toFixed(1)} ${(strong * 100).toFixed(1)}% ${(Math.min(1, Math.max(0, change(light))) * 100).toFixed(1)}%)`;
}

// PowerPoint

async function powerpoint(shelf, main) {
  const [show, links] = await Promise.all([shelf.xml(main), shelf.links(main)]);
  const size = kid(show, "sldSz");
  const [wide, high] = [number(attr(size, "cx"), 12192000), number(attr(size, "cy"), 6858000)].map((one) => Math.min(6e7, Math.max(1e5, one)));
  const slides = kids(kid(show, "sldIdLst")).map((one) => links[link(one)]).filter((one) => one && !one.outside);
  if (!slides.length) throw new Unreadable("There are no slides in this file.");

  const pt = (emu) => `${(number(emu, 0) / 12700).toFixed(2)}pt`;
  const LEVEL = (node, level) => kid(node, `lvl${level + 1}pPr`);

  async function draw({ target }, position) {
    const [slide, own] = await Promise.all([shelf.xml(target), shelf.links(target)]);
    const follow = async (from, type) => {
      const found = Object.values(from).find((one) => one.type === type);
      return found ? { node: await shelf.xml(found.target), links: await shelf.links(found.target) } : { links: {} };
    };
    const layout = await follow(own, "slideLayout");
    const master = await follow(layout.links, "slideMaster");
    const palette = themeColors((await follow(master.links, "theme")).node);
    const map = kid(master.node, "clrMap");

    function color(node) {
      const one = kids(node).find((child) => /Clr$/.test(child.localName));
      if (!one) return undefined;
      const name = val(one);
      const tone = one.localName === "schemeClr" ? palette[attr(map, name) ?? name] : hex(one.localName === "sysClr" ? attr(one, "lastClr") : name);
      if (!tone) return undefined;
      const part = (what) => number(val(kid(one, what)), undefined) / 100000;
      const [mod, off, tint, shade, alpha] = ["lumMod", "lumOff", "tint", "shade", "alpha"].map(part);
      let result = tone;
      if (mod || off) result = shift(tone, (light) => light * (Number.isNaN(mod) ? 1 : mod) + (off || 0));
      else if (tint) result = shift(tone, (light) => light * tint + 1 - tint);
      else if (shade) result = shift(tone, (light) => light * shade);
      return Number.isNaN(alpha) ? result : `color-mix(in srgb, ${result} ${(alpha * 100).toFixed(1)}%, transparent)`;
    }
    function fill(node) {
      if (!node) return undefined;
      const solid = kid(node, "solidFill");
      if (solid) return color(solid);
      const stops = kids(kid(node, "gradFill", "gsLst")).map((one) => [color(one), number(attr(one, "pos"), 0) / 1000]).filter(([tone]) => tone);
      if (stops.length < 2) return stops[0]?.[0];
      const angle = number(attr(kid(node, "gradFill", "lin"), "ang"), 5400000) / 60000 + 90;
      return `linear-gradient(${angle}deg, ${stops.sort((a, b) => a[1] - b[1]).map(([tone, at]) => `${tone} ${at}%`).join(", ")})`;
    }

    /** The empty places of the layout and the master that this shape fills */
    function models(node) {
      const mark = deep(kids(node)[0], "ph")[0];
      if (!mark) return [];
      const [type, index] = [attr(mark, "type") ?? "body", attr(mark, "idx")];
      const same = { ctrTitle: "title", subTitle: "body" };
      const find = (root, byIndex) => {
        const all = kids(kid(root, "cSld", "spTree"), "sp").map((shape) => ({ shape, ph: deep(kids(shape)[0], "ph")[0] })).filter(({ ph }) => ph);
        const typed = all.find(({ ph }) => (attr(ph, "type") ?? "body") === type) ?? all.find(({ ph }) => (attr(ph, "type") ?? "body") === (same[type] ?? type));
        return ((byIndex && index && all.find(({ ph }) => attr(ph, "idx") === index)) || typed)?.shape;
      };
      const [near, far] = [find(layout.node, true), find(master.node, false)];
      const group = /title/i.test(type) ? "titleStyle" : ["body", "subTitle", "obj"].includes(type) ? "bodyStyle" : "otherStyle";
      return Object.assign([near, far].filter(Boolean), { group });
    }

    function text(body, like, plain, relations) {
      const given = like.map((one) => kid(one, "txBody"));
      const own = [kid(body, "lstStyle"), ...given.map((one) => kid(one, "lstStyle"))];
      const styles = [...own, kid(master.node, "txStyles", like.group ?? "otherStyle"), kid(show, "defaultTextStyle")];
      const box = [kid(body, "bodyPr"), ...given.map((one) => kid(one, "bodyPr"))];
      const setting = (name) => box.map((one) => attr(one, name)).find((one) => one !== undefined);
      const shrink = number(attr(kid(box[0], "normAutofit"), "fontScale"), 100000) / 100000;
      const counts = [];
      const lines = kids(body, "p").map((line) => {
        const about = kid(line, "pPr");
        const level = Math.min(8, Math.max(0, number(attr(about, "lvl"), 0)));
        const levels = [about, ...styles.map((one) => LEVEL(one, level))];
        const first = (find) => levels.map(find).find((one) => one !== undefined);
        const letters = levels.map((one) => kid(one, "defRPr"));
        const bullet = first((one) => kids(one).find((child) => /^bu(None|Char|AutoNum|Blip)$/.test(child.localName)));
        const hasText = kids(line, "r").length > 0;
        let mark;
        if (bullet && hasText && bullet.localName !== "buNone") {
          counts.length = level + 1;
          counts[level] = (counts[level] ?? number(attr(bullet, "startAt"), 1) - 1) + 1;
          const type = attr(bullet, "type") ?? "";
          mark = bullet.localName === "buAutoNum" ? `${counted(counts[level], type)}${/Period/.test(type) ? "." : ")"}` : (attr(bullet, "char") ?? "•").replace(/[\uf000-\uf0ff]/g, "•");
        }
        const style = (props) => {
          const sources = [props, ...letters];
          const at = (name) => sources.map((one) => attr(one, name)).find((one) => one !== undefined);
          const size = number(at("sz"), 1800) / 100;
          return css({
            "font-size": `${(Math.min(400, Math.max(1, size)) * shrink).toFixed(1)}pt`,
            "font-weight": ["1", "true"].includes(at("b")) && 700,
            "font-style": ["1", "true"].includes(at("i")) && "italic",
            "text-decoration": [(at("u") ?? "none") !== "none" && "underline", /Strike$/.test(at("strike") ?? "") && at("strike") !== "noStrike" && "line-through"].filter(Boolean).join(" "),
            "text-transform": at("cap") === "all" && "uppercase",
            "font-family": font(sources.map((one) => attr(kid(one, "latin"), "typeface")).find((one) => one && !one.startsWith("+"))),
            // The style of a shape comes after what is said for this text, and before what the whole file has as its usual.
            color: [...sources.slice(0, own.length + 2).map((one) => color(kid(one, "solidFill"))), plain, ...sources.slice(own.length + 2).map((one) => color(kid(one, "solidFill")))].find(Boolean),
          });
        };
        const hanging = number(first((one) => attr(one, "indent")), 0);
        const spacing = first((one) => attr(kid(one, "lnSpc", "spcPct"), "val"));
        const gap = first((one) => attr(kid(one, "spcBef", "spcPts"), "val"));
        const parts = kids(line).flatMap((one) => {
          if (one.localName === "br") return h("br");
          if (one.localName !== "r" && one.localName !== "fld") return [];
          const words = h("span", { style: style(kid(one, "rPr")) }, one.localName === "fld" && attr(one, "type") === "slidenum" ? String(position) : (kid(one, "t")?.textContent ?? ""));
          const goes = link(kid(one, "rPr", "hlinkClick"));
          return goes ? anchor(relations[goes], words) : words;
        });
        return h(
          "p",
          {
            style: css({
              "text-align": { ctr: "center", r: "right", just: "justify" }[first((one) => attr(one, "algn"))],
              "margin-left": pt(first((one) => attr(one, "marL"))),
              "text-indent": mark || hanging > 0 ? pt(hanging) : undefined,
              "margin-top": gap ? `${number(gap, 0) / 100}pt` : undefined,
              "line-height": spacing ? ((number(spacing, 100000) / 100000) * 1.2).toFixed(2) : undefined,
            }),
          },
          mark && h("span", { class: "mark", style: `${style(kid(kid(line, "r"), "rPr")) ?? ""}; min-width: ${pt(Math.abs(hanging) || 228600)}` }, mark),
          parts.length ? parts : h("span", { style: style(kid(line, "endParaRPr")) }, h("br")),
        );
      });
      const inset = [["tIns", 45720], ["rIns", 91440], ["bIns", 45720], ["lIns", 91440]].map(([name, usual]) => pt(setting(name) ?? usual)).join(" ");
      return h("div", { class: "slide-words", style: css({ padding: inset, "justify-content": { ctr: "center", b: "flex-end" }[setting("anchor")] }) }, lines);
    }

    /** The place of a shape, in the measure of the group around it */
    function placed(node, group) {
      const [off, ext] = [kid(node, "off"), kid(node, "ext")];
      if (!off || !ext) return undefined;
      const [x, y, w, height] = [attr(off, "x"), attr(off, "y"), attr(ext, "cx"), attr(ext, "cy")].map((one) => number(one, 0));
      return { x: (x - group.x) * group.sx + group.left, y: (y - group.y) * group.sy + group.top, w: w * group.sx, h: height * group.sy, turn: number(attr(node, "rot"), 0) / 60000, flips: [attr(node, "flipH") === "1", attr(node, "flipV") === "1"] };
    }
    const at = ({ x, y, w, h: tall, turn }) => ({ left: pt(x), top: pt(y), width: pt(w), height: pt(tall), rotate: turn ? `${turn}deg` : undefined });

    function outline(node, place) {
      const line = kid(node, "ln");
      const tone = line && !kid(line, "noFill") && fill(line);
      return { tone: tone && /^linear/.test(tone) ? undefined : tone, wide: Math.max(0.5, number(attr(line, "w"), 9525) / 12700), place };
    }
    /** Shapes that are more than a box are drawn as a path. */
    function drawn(props, place, back) {
      const NS = "http://www.w3.org/2000/svg";
      const { tone, wide: thick } = outline(props, place);
      const svg = document.createElementNS(NS, "svg");
      const add = (box, d, inner) => {
        const path = document.createElementNS(NS, "path");
        svg.setAttribute("viewBox", box);
        for (const [name, value] of Object.entries({ d, fill: inner ?? "none", stroke: tone ?? "none", "stroke-width": `${thick}pt`, "vector-effect": "non-scaling-stroke" })) path.setAttribute(name, value);
        svg.append(path);
      };
      svg.setAttribute("preserveAspectRatio", "none");
      svg.setAttribute("aria-hidden", "true");
      const kind = attr(kid(props, "prstGeom"), "prst");
      if (/^(line|straightConnector1|bentConnector|curvedConnector)/.test(kind ?? "")) {
        const [flipX, flipY] = place.flips;
        add("0 0 100 100", flipX !== flipY ? "M100 0L0 100" : "M0 0L100 100");
        return svg;
      }
      const SHAPES = { triangle: "M50 0L100 100H0z", rtTriangle: "M0 0L100 100H0z", diamond: "M50 0L100 50L50 100L0 50z", rightArrow: "M0 25H60V0L100 50L60 100V75H0z", leftArrow: "M100 25H40V0L0 50L40 100V75H100z", downArrow: "M25 0V60H0L50 100L100 60H75V0z", upArrow: "M25 100V40H0L50 0L100 40H75V100z", chevron: "M0 0H70L100 50L70 100H0L30 50z", homePlate: "M0 0H70L100 50L70 100H0z", parallelogram: "M25 0H100L75 100H0z", trapezoid: "M25 0H75L100 100H0z", hexagon: "M25 0H75L100 50L75 100H25L0 50z" };
      if (SHAPES[kind]) return add("0 0 100 100", SHAPES[kind], /^linear/.test(back ?? "") ? undefined : back), svg;
      const paths = kids(kid(props, "custGeom", "pathLst"), "path");
      if (!paths.length) return undefined;
      for (const path of paths) {
        const point = (node) => `${number(attr(node, "x"), 0)} ${number(attr(node, "y"), 0)}`;
        const d = kids(path).map((step) => {
          const points = kids(step, "pt").map(point).join(" ");
          return { moveTo: `M${points}`, lnTo: `L${points}`, cubicBezTo: `C${points}`, quadBezTo: `Q${points}`, close: "z" }[step.localName] ?? "";
        }).join("");
        add(`0 0 ${number(attr(path, "w"), 0) || place.w} ${number(attr(path, "h"), 0) || place.h}`, d, attr(path, "fill") === "none" || /^linear/.test(back ?? "") ? undefined : back);
      }
      return svg;
    }

    function shape(node, group, relations) {
      const like = models(node);
      const props = kid(node, "spPr");
      const place = [props, ...like.map((one) => kid(one, "spPr"))].map((one) => placed(kid(one, "xfrm"), group)).find(Boolean);
      if (!place) return [];
      const back = kid(props, "noFill") ? undefined : (fill(props) ?? (kid(props, "gradFill") ? undefined : color(kid(node, "style", "fillRef"))) ?? like.map((one) => fill(kid(one, "spPr"))).find(Boolean));
      const picture = link(kid(props, "blipFill", "blip"), "embed");
      const path = drawn(props, place, back);
      const kind = attr(kid(props, "prstGeom"), "prst");
      const { tone, wide: thick } = outline(props, place);
      const body = kid(node, "txBody");
      return h(
        "div",
        { style: css({ ...at(place), background: path ? undefined : back, "border-radius": kind === "ellipse" ? "50%" : kind === "roundRect" ? pt(Math.min(place.w, place.h) / 6) : undefined, outline: !path && tone ? `${thick}pt solid ${tone}` : undefined }) },
        picture && image(shelf, relations[picture], "", "width: 100%; height: 100%"),
        path,
        body && text(body, like, color(kid(node, "style", "fontRef")), relations),
      );
    }

    function photo(node, group, relations) {
      const place = placed(kid(node, "spPr", "xfrm"), group);
      if (!place) return [];
      const crop = kid(node, "blipFill", "srcRect");
      const [l, t, r, b] = ["l", "t", "r", "b"].map((side) => Math.min(0.95, Math.max(-1, number(attr(crop, side), 0) / 100000)));
      const [across, down] = [Math.max(0.05, 1 - l - r), Math.max(0.05, 1 - t - b)];
      const style = css({ position: "absolute", width: `${100 / across}%`, height: `${100 / down}%`, left: `${(-l / across) * 100}%`, top: `${(-t / down) * 100}%`, scale: place.flips.some(Boolean) ? place.flips.map((one) => (one ? -1 : 1)).join(" ") : undefined });
      const about = attr(kid(kids(node)[0], "cNvPr"), "descr");
      const round = attr(kid(node, "spPr", "prstGeom"), "prst");
      return h("div", { style: css({ ...at(place), overflow: "hidden", "border-radius": round === "ellipse" ? "50%" : undefined }) }, image(shelf, relations[link(kid(node, "blipFill", "blip"), "embed")], about, style));
    }

    function frame(node, group, relations) {
      const place = placed(kid(node, "xfrm"), group);
      const table = kid(node, "graphic", "graphicData", "tbl");
      if (!place) return [];
      if (!table) return h("div", { style: css(at(place)) }, missing("width: 100%; height: 100%", deep(node, "chart").length ? "Chart, only in the file itself" : "Drawing, only in the file itself"));
      const widths = kids(kid(table, "tblGrid")).map((one) => number(attr(one, "w"), 0));
      const about = kid(table, "tblPr");
      const isHeaded = attr(about, "firstRow") === "1";
      // The tables that PowerPoint makes by itself: a dark first row, then two light tones of the same color.
      const isUsual = kid(about, "tableStyleId")?.textContent === "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}" && palette.accent1;
      const tone = (y) => (isHeaded && y === 0 ? palette.accent1 : isUsual ? shift(isUsual, (light) => 1 - (1 - light) * ((y - isHeaded) % 2 ? 0.2 : 0.4)) : undefined);
      return h(
        "table",
        { class: "ruled", style: css({ ...at(place), height: undefined }) },
        h("colgroup", {}, widths.map((one) => h("col", { style: `width: ${pt(one * group.sx)}` }))),
        h("tbody", {}, kids(table, "tr").map((row, y) => h("tr", { style: `height: ${pt(number(attr(row, "h"), 0) * group.sy)}` }, kids(row, "tc").filter((one) => attr(one, "hMerge") !== "1" && attr(one, "vMerge") !== "1").map((one) => {
          const back = fill(kid(one, "tcPr")) ?? tone(y);
          return h("td", { colspan: attr(one, "gridSpan"), rowspan: attr(one, "rowSpan"), style: css({ background: back }) }, text(kid(one, "txBody"), [], isHeaded && y === 0 ? "#fff" : palette.dk1, relations));
        })))),
      );
    }

    const parts = (tree, group, relations, isModel) =>
      kids(tree).flatMap((node) => {
        // The empty places of a layout are for its author only.
        if (isModel && deep(kids(node)[0], "ph").length) return [];
        switch (node.localName) {
          case "sp": case "cxnSp": return shape(node, group, relations);
          case "pic": return photo(node, group, relations);
          case "graphicFrame": return frame(node, group, relations);
          case "AlternateContent": return parts(kid(node, "Fallback") ?? kid(node, "Choice"), group, relations, isModel);
          case "grpSp": {
            const own = kid(node, "grpSpPr", "xfrm");
            const place = placed(own, group);
            const [off, ext] = [kid(own, "chOff"), kid(own, "chExt")];
            if (!place || !ext) return parts(node, group, relations, isModel);
            const [w, tall] = [number(attr(ext, "cx"), 0) || 1, number(attr(ext, "cy"), 0) || 1];
            return parts(node, { x: number(attr(off, "x"), 0), y: number(attr(off, "y"), 0), sx: place.w / w, sy: place.h / tall, left: place.x, top: place.y }, relations, isModel);
          }
          default: return [];
        }
      });
    const whole = { x: 0, y: 0, sx: 1, sy: 1, left: 0, top: 0 };
    const tree = (node) => kid(node, "cSld", "spTree");
    const ground = [[slide, own], [layout.node, layout.links], [master.node, master.links]].map(([node, relations]) => ({ back: kid(node, "cSld", "bg"), relations })).find(({ back }) => back);
    const paper = kid(ground?.back, "bgPr");
    const picture = link(kid(paper, "blipFill", "blip"), "embed");
    const isBare = attr(slide, "showMasterSp") === "0";
    return h(
      "section",
      { class: "slide-sheet", "aria-label": `Slide ${position}`, style: css({ width: pt(wide), height: pt(high), background: fill(paper) ?? color(kid(ground?.back, "bgRef")) ?? "#fff", color: palette[attr(map, "tx1") ?? "dk1"] ?? "#000" }) },
      picture && image(shelf, ground.relations[picture], "", "position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover"),
      !isBare && attr(layout.node, "showMasterSp") !== "0" && parts(tree(master.node), whole, master.links, true),
      !isBare && parts(tree(layout.node), whole, layout.links, true),
      parts(tree(slide), whole, own, false),
    );
  }
  return { kind: "powerpoint", wide: (wide / 12700) * (96 / 72), high: (high / 12700) * (96 / 72), sheets: slides.map((one, i) => ({ name: `Slide ${i + 1}`, draw: () => draw(one, i + 1) })) };
}

/**
 * Reads the file. The answer has its kind and its sheets: one for Word, every table of Excel, every slide of PowerPoint.
 * `draw` of a sheet makes the node for it, or a promise of one.
 */
export async function readOffice(bytes) {
  // Files with a password are not ZIP files any more, but the older container that Office wraps around them.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11) throw new Unreadable("This file is locked with a password. Download it and open it in its own program.");
  const shelf = await open(bytes);
  const main = Object.values(await shelf.links("")).find((one) => one.type === "officeDocument")?.target;
  const root = main && (await shelf.xml(main));
  const read = { document: word, workbook: excel, presentation: powerpoint }[root?.localName];
  if (!read) throw damaged();
  return read(shelf, main);
}
