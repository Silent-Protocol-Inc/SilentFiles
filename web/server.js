// Paths and requests: everything the page knows about the server.

import { isDeveloped } from "./files.js";

export const TRASH = ".trash";
export const SERVERS = ".servers";
export const join = (folder, name) => (folder ? `${folder}/${name}` : name);
export const parentOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
/** The whole path the way the owner reads it. */
export const placeOf = (path) => (inTrash(path) ? ["Trash", nameOf(path)] : onServer(path) ? ["Servers", path.slice(SERVERS.length + 1)] : ["Files", path]).filter((part) => part && part !== TRASH).join("/");
export const titleOf = (path) => (path === TRASH ? "Trash" : path === SERVERS ? "Servers" : nameOf(path) || "Files");
export const onServer = (path) => path === SERVERS || path.startsWith(`${SERVERS}/`);
/** The folder of all servers, or the top folder of one. These can only be changed on the page for servers. */
export const isFixed = (path) => onServer(path) && path.split("/").length < 3;
export const inTrash = (path) => path === TRASH || path.startsWith(`${TRASH}/`);
export const urlOf = (path) => (path ? `/browse/${path.split("/").map(encodeURIComponent).join("/")}` : "/");
export const fileUrl = (path) => `/api/file?path=${encodeURIComponent(path)}`;
export const pathOfPage = () => location.pathname.replace(/^\/(browse\/?)?/, "").split("/").map(decodeURIComponent).join("/");

/** "notes.txt" becomes "notes (2).txt". */
export function numbered(path, number) {
  const name = nameOf(path);
  const dot = name.lastIndexOf(".");
  const [stem, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  return join(parentOf(path), `${stem} (${number})${end}`);
}

// Talking to the server

const PROBLEMS = {
  0: "Can't reach the server. Check your connection, then try again.",
  401: "You're signed out. Sign in again to continue.",
  429: "Too many tries. Wait a minute, then try again.",
};

/** Something went wrong. The server says what, in words meant for the owner. */
export class Problem extends Error {
  constructor(status, reason) {
    super((status === 429 && reason) || PROBLEMS[status] || reason || "The server had a problem. Try again in a moment.");
    this.status = status;
  }
}

/** The answer comes from Cloudflare, which wants to check the visitor again, and not from SilentFiles. */
export function isStopped(mark) {
  const stopped = mark === "challenge";
  dispatchEvent(new CustomEvent("passage", { detail: !stopped }));
  return stopped;
}

// Other panes and tabs show the same files, so they hear about every change.
const CHANGES = /^\/api\/(file|folder|move|trash|item|labels|servers)\b/;
const channel = new BroadcastChannel("silentfiles");
export const announce = () => {
  channel.postMessage("changed");
  dispatchEvent(new Event("files-changed")); // The channel leaves out its own page.
};
export function onChanges(run) {
  let timer;
  channel.onmessage = () => (clearTimeout(timer), (timer = setTimeout(run, 120)));
}

let signedOut = () => {};
export const onSignedOut = (run) => (signedOut = run);
export const signedOutNow = () => signedOut();

export async function call(method, url, { body, headers, keepalive, signal } = {}) {
  let response;
  try {
    response = await fetch(url, { method, body, headers: { "X-SilentFiles": "1", ...headers }, keepalive, signal });
  } catch {
    dispatchEvent(new CustomEvent("reached", { detail: false }));
    throw new Problem(0);
  }
  const stopped = isStopped(response.headers.get("cf-mitigated"));
  dispatchEvent(new CustomEvent("reached", { detail: !stopped }));
  if (stopped) throw new Problem(0);
  if (response.ok) {
    if (method !== "GET" && CHANGES.test(url)) announce();
    return response;
  }
  if (response.status === 401 && !/^\/api\/(login|setup)/.test(url)) signedOut();
  throw new Problem(response.status, await response.text().catch(() => ""));
}

/** Kinds of pictures the server can make a small copy of */
const SMALL = /\.(jpe?g|png|gif|webp|bmp)$/i;
const still = (path, side) => `/api/still?path=${encodeURIComponent(path)}&side=${side}`;
/** The picture itself, as large as a screen needs it */
export const pictureUrl = (path) => (isDeveloped(path) ? still(path, 3840) : fileUrl(path));
/** The address of a picture that is at least `side` pixels long, or of the original where a copy would not help. */
export const stillUrl = (item, side) => (isDeveloped(item.path) || (SMALL.test(item.path) && item.size > 60_000 && !onServer(item.path)) ? still(item.path, side) : fileUrl(item.path));

/** Creates a file and returns its path. When the name is taken, adds a number to it. */
export async function putNew(path, body, send = (url) => call("PUT", url, { body })) {
  for (let number = 1; ; number++) {
    const target = number === 1 ? path : numbered(path, number);
    try {
      await send(fileUrl(target), target);
      return target;
    } catch (problem) {
      if (problem.status !== 409 || number === 99) throw problem;
    }
  }
}

export const postJson = (url, value) =>
  call("POST", url, { body: JSON.stringify(value), headers: { "Content-Type": "application/json" } });

/** Folders already seen, or fetched when a link was pointed at. Shown at once, then checked again. */
export const listings = new Map();

export function load(path, { again = false } = {}) {
  if (again || !listings.has(path)) {
    const listing = call("GET", `/api/list?path=${encodeURIComponent(path)}`).then((response) => response.json());
    listing.catch(() => listings.delete(path));
    listings.set(path, listing);
  }
  return listings.get(path);
}
