// QR codes: black on white in every theme, because that is what cameras read best.
import { call } from "./server.js";

const MARGIN = 4; // Squares. Cameras need the empty edge to find the code.
const NAMESPACE = "http://www.w3.org/2000/svg";

export function qr(rows, label) {
  const side = rows.length + 2 * MARGIN;
  const svg = document.createElementNS(NAMESPACE, "svg");
  for (const [name, value] of Object.entries({ viewBox: `0 0 ${side} ${side}`, class: "qr", role: "img", "aria-label": label })) svg.setAttribute(name, value);
  const dots = document.createElementNS(NAMESPACE, "path");
  dots.setAttribute("d", rows.map((row, y) => [...row].map((dark, x) => (dark === "1" ? `M${x + MARGIN} ${y + MARGIN}h1v1h-1z` : "")).join("")).join(""));
  svg.append(dots);
  return svg;
}

export const rowsOf = async (text) => (await call("GET", `/api/qr?text=${encodeURIComponent(text)}`)).json();

/** The code as a picture file, large enough for print */
export function pictureOf(rows) {
  const side = rows.length + 2 * MARGIN;
  const square = Math.ceil(1000 / side);
  const canvas = Object.assign(document.createElement("canvas"), { width: side * square, height: side * square });
  const pen = canvas.getContext("2d");
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = "#000";
  rows.forEach((row, y) => [...row].forEach((dark, x) => dark === "1" && pen.fillRect((x + MARGIN) * square, (y + MARGIN) * square, square, square)));
  return canvas.toDataURL("image/png");
}
