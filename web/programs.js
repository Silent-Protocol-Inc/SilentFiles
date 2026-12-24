// What the picture tube shows for a file or folder: the thing itself where possible, never made-up content.

import { BARE, FULL, HUBS, HUB_Y, PACK, PANE, hubOf, layersOf, lookOf, paint } from "./cassette.js";
import { CORNER, SHEET, SPINE, face, kindOf, typeOf } from "./files.js";

const WIDTH = 640;
const HEIGHT = 480;
const PAPER = "#f5f2e9";
const INK = "#101114";
const PHOSPHOR = "#c3edaa";

const ready = Promise.all(
  ['700 40px "Barlow Condensed"', '400 40px "Archivo Black"', '500 20px "IBM Plex Mono"'].map((font) => document.fonts.load(font)),
).catch(() => {});

function sheet(background) {
  const canvas = Object.assign(document.createElement("canvas"), { width: WIDTH, height: HEIGHT });
  const pen = canvas.getContext("2d");
  pen.fillStyle = background;
  pen.fillRect(0, 0, WIDTH, HEIGHT);
  return pen;
}

function write(pen, text, x, y, font, color, width = WIDTH) {
  pen.font = font;
  pen.fillStyle = color;
  if (pen.measureText(text).width > width) {
    while (text && pen.measureText(`${text}…`).width > width) text = text.slice(0, -1);
    text += "…";
  }
  pen.fillText(text, x, y);
}

/** A shelf of tapes with the names that are really in the folder. */
function shelf(entries) {
  const pen = sheet("#1d2b2a");
  pen.fillStyle = "#16201f";
  pen.fillRect(0, 0, WIDTH, 70);
  const shown = entries.slice(0, 5);
  shown.forEach((entry, i) => {
    const y = 88 + i * 62;
    const inset = [0, 14, 5, 22, 9][i];
    pen.fillStyle = INK;
    pen.fillRect(70 + inset, y + 5, 420, 54);
    pen.fillStyle = PAPER;
    pen.fillRect(64 + inset, y, 420, 54);
    pen.fillStyle = typeOf(entry.name, entry.dir).color;
    pen.fillRect(64 + inset, y, 34, 54);
    write(pen, entry.name, 112 + inset, y + 39, '700 34px "Barlow Condensed", sans-serif', INK, 355);
  });
  if (!shown.length) {
    pen.strokeStyle = "#5d7471";
    pen.lineWidth = 4;
    pen.setLineDash([14, 12]);
    for (let i = 0; i < 4; i++) pen.strokeRect(66, 100 + i * 74, 420, 54);
  }
  pen.textAlign = "right";
  write(pen, String(entries.length), 596, 424, '400 118px "Archivo Black", sans-serif', "#d6ff3f");
  return pen.canvas;
}

function lines(text) {
  const pen = sheet("#0c1510");
  const rows = text.replaceAll("\t", "  ").split(/\r?\n/).slice(0, 13);
  rows.forEach((row, i) => write(pen, row, 58, 74 + i * 29, '500 21px "IBM Plex Mono", monospace', PHOSPHOR, 530));
  return pen.canvas;
}

/** The same cassette that goes into the player, wound back to the start. */
function cassette({ name, path }) {
  const look = lookOf(path);
  const title = name.replace(/(.)\.[^.]+$/, "$1");
  const { back, front } = layersOf(look);
  const pen = sheet("#3a2030");
  pen.translate(76, 84);
  pen.scale(1.22, 1.22);
  paint(pen, back);
  pen.save();
  if (!look.clear) {
    pen.beginPath();
    pen.roundRect(...PANE, look.round);
    pen.clip();
  }
  HUBS.forEach((x, i) => {
    pen.save();
    pen.translate(x, HUB_Y);
    const size = i ? BARE / FULL : 1;
    pen.scale(size, size);
    paint(pen, PACK);
    pen.restore();
  });
  pen.restore();
  paint(pen, front);
  for (const x of HUBS) {
    pen.save();
    pen.translate(x, HUB_Y);
    paint(pen, hubOf(look));
    pen.restore();
  }
  write(pen, title, 72, 47, '700 28px "Barlow Condensed", sans-serif', INK, 292);
  return pen.canvas;
}

/** The icon of the file, large, on a field of its own color. */
function emblem(name) {
  const type = typeOf(name);
  const pen = sheet(type.color);
  pen.fillStyle = "rgb(16 17 20 / .8)";
  pen.fillRect(0, 0, WIDTH, HEIGHT);
  pen.fillStyle = type.color;
  for (let y = 0; y < 14; y++) for (let x = 0; x < 20; x++) {
    pen.globalAlpha = 0.16;
    pen.beginPath();
    pen.arc(x * 34 + (y % 2) * 17, y * 36, 1 + y * 0.9, 0, 7);
    pen.fill();
  }
  pen.globalAlpha = 1;
  pen.translate(150, 62);
  pen.scale(8.6, 8.6);
  const shape = (path, color) => ((pen.fillStyle = color), pen.fill(new Path2D(path)));
  pen.save();
  pen.translate(1.2, 1.2);
  shape(SHEET, INK);
  pen.restore();
  shape(SHEET, type.color);
  shape(SPINE, "rgb(0 0 0 / .3)");
  shape(CORNER, "rgb(255 255 255 / .55)");
  const { groups, text } = face(type);
  pen.lineCap = pen.lineJoin = "round";
  for (const { x, y, scale, parts } of groups) {
    pen.save();
    pen.translate(x, y);
    pen.scale(scale, scale);
    for (const { d, fill, stroke, width } of parts) {
      if (fill) shape(d, fill);
      if (stroke) (pen.strokeStyle = stroke), (pen.lineWidth = width), pen.stroke(new Path2D(d));
    }
    pen.restore();
  }
  pen.textAlign = "center";
  if (text) write(pen, text.label, text.x, text.y, `700 ${text.size}px "Barlow Condensed", sans-serif`, text.color);
  return pen.canvas;
}

function trash(count) {
  const pen = sheet("#341a1a");
  pen.strokeStyle = "#ff7a70";
  pen.lineWidth = 18;
  pen.lineJoin = "round";
  pen.beginPath();
  pen.moveTo(150, 150);
  pen.lineTo(178, 390);
  pen.lineTo(342, 390);
  pen.lineTo(370, 150);
  pen.moveTo(116, 142);
  pen.lineTo(404, 142);
  pen.moveTo(218, 136);
  pen.lineTo(226, 98);
  pen.lineTo(294, 98);
  pen.lineTo(302, 136);
  pen.stroke();
  pen.textAlign = "right";
  write(pen, String(count), 590, 400, '400 130px "Archivo Black", sans-serif', PAPER);
  return pen.canvas;
}

function photo(source, width, height) {
  const pen = sheet(INK);
  const scale = Math.max(WIDTH / width, HEIGHT / height);
  pen.drawImage(source, (WIDTH - width * scale) / 2, (HEIGHT - height * scale) / 2, width * scale, height * scale);
  return pen.canvas;
}

/** A test card. Its straight lines show the bend of the glass. */
export async function testCard(trouble = false) {
  await ready;
  const pen = sheet("#24505a");
  pen.strokeStyle = "rgb(245 242 233 / .5)";
  pen.lineWidth = 2;
  for (let i = 0; i <= 16; i++) pen.strokeRect(i * 40, -9, 0, 999), pen.strokeRect(-9, i * 40, 999, 0);
  const bars = trouble ? ["#ff665f", "#341a1a", "#ff665f", "#341a1a", "#ff665f", "#341a1a"] : [PAPER, "#e0a83f", "#87dde9", "#c3edaa", "#f29bc1", "#ff665f"];
  pen.save();
  pen.beginPath();
  pen.arc(320, 240, 184, 0, 7);
  pen.fillStyle = INK;
  pen.fill();
  pen.clip();
  bars.forEach((color, i) => {
    pen.fillStyle = color;
    pen.fillRect(136 + i * 62, 40, 62, 110);
  });
  pen.fillStyle = "#d6ff3f";
  pen.fillRect(0, 330, 640, 120);
  pen.restore();
  pen.strokeStyle = PAPER;
  pen.lineWidth = 6;
  pen.beginPath();
  pen.arc(320, 240, 184, 0, 7);
  pen.stroke();
  pen.fillStyle = PAPER;
  pen.translate(236, 158);
  pen.scale(5.2, 5.2);
  pen.fill(new Path2D("M2 2h6v26H2zM11 2h6v26h-6zM20 2h7l5 5v21H20z"));
  return pen.canvas;
}

/** While the device asks for a finger, a face or a key. */
export async function passkey() {
  await ready;
  const pen = sheet("#0c1510");
  pen.strokeStyle = pen.fillStyle = "#d6ff3f";
  pen.lineWidth = 26;
  pen.beginPath();
  pen.arc(214, 190, 62, 0, 7);
  pen.stroke();
  pen.fillRect(276, 177, 190, 26);
  pen.fillRect(398, 190, 24, 62);
  pen.fillRect(442, 190, 24, 44);
  pen.textAlign = "center";
  write(pen, "Waiting for your passkey", 320, 372, '700 48px "Barlow Condensed", sans-serif', PHOSPHOR, 540);
  return pen.canvas;
}

/** The code while it is typed. Recovery codes are longer and fill one line. */
export async function code(text) {
  await ready;
  const pen = sheet("#0c1510");
  pen.textAlign = "center";
  write(pen, "Code from your app", 320, 142, '700 48px "Barlow Condensed", sans-serif', PHOSPHOR, 540);
  const long = text.length > 6;
  const cells = long ? 1 : 6;
  const width = long ? 500 : 70;
  for (let i = 0; i < cells; i++) {
    const x = 70 + i * 86;
    pen.lineWidth = 5;
    pen.strokeStyle = long || i === text.length ? "#d6ff3f" : "#4d6b52";
    pen.strokeRect(x, 206, width, 104);
    write(pen, long ? text : (text[i] ?? ""), x + width / 2, long ? 276 : 284, long ? '500 40px "IBM Plex Mono", monospace' : '700 80px "Barlow Condensed", sans-serif', "#d6ff3f", width - 16);
  }
  return pen.canvas;
}

/** `item` is a listing entry with its `path`; a folder can bring its `entries`. The picture has `broken` when the file couldn't be read as what it says it is. */
export async function draw(item, { fileUrl, load }) {
  await ready;
  if (item.dir) {
    const entries = item.entries ?? (await load(item.path)).entries;
    if (item.path === ".trash") return trash(entries.length);
    return shelf(entries.toSorted((a, b) => b.dir - a.dir).filter((entry) => item.path || entry.name !== ".trash"));
  }
  const kind = kindOf(item.name);
  let broken = false;
  try {
    if (kind === "image" && item.size < 20e6) {
      const image = Object.assign(new Image(), { src: fileUrl(item.path) });
      await image.decode();
      return photo(image, image.naturalWidth, image.naturalHeight);
    }
    if (kind === "video") {
      const video = Object.assign(document.createElement("video"), { muted: true, preload: "auto", src: `${fileUrl(item.path)}#t=1` });
      await new Promise((done, failed) => {
        video.onloadeddata = done;
        video.onerror = failed;
        setTimeout(failed, 4000);
      });
      const frame = photo(video, video.videoWidth, video.videoHeight);
      video.removeAttribute("src");
      video.load();
      return frame;
    }
    if (kind === "text" || kind === "code") {
      const response = await fetch(fileUrl(item.path), { headers: { Range: "bytes=0-1499" } });
      const text = await response.text();
      if (response.ok && text.trim() && !text.includes("\0")) return lines(text);
    }
  } catch {
    broken = true; // The file cannot be shown, so its type is.
  }
  return Object.assign(kind === "audio" ? cassette(item) : emblem(item.name), { broken });
}
