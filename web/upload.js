// Bringing files and folders from this device. Larger files go in pieces, so a broken connection costs one piece at most.
import { problemCard, uploadDeck } from "./activity.js";
import { Problem, announce, call, fileUrl, join, listings, nameOf, parentOf, putNew, signedOutNow } from "./server.js";

const PIECE = 8 * 1024 * 1024; // Also below what proxies such as Cloudflare let through at once.
const SILENT = 40_000;
const MOST_TRIES = 40;
/** The connection or a proxy in between has a problem, so trying again makes sense. */
const passing = ({ status }) => status === 0 || status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 524);

let running = 0;
export const isUploading = () => running > 0;

/** `fetch` cannot report upload progress. */
function send(method, url, body, onprogress, stop) {
  return new Promise((resolve, reject) => {
    const request = (stop.request = new XMLHttpRequest());
    let watch;
    // A connection can die without a word.
    const heard = () => (clearTimeout(watch), (watch = setTimeout(() => request.abort(), SILENT)));
    request.open(method, url);
    request.setRequestHeader("X-SilentFiles", "1");
    request.upload.onprogress = (event) => (heard(), onprogress(event.loaded));
    request.onloadend = () => clearTimeout(watch);
    request.onload = () => {
      if (request.status < 300) return resolve(request.responseText);
      if (request.status === 401) signedOutNow();
      const problem = new Problem(request.status, request.responseText);
      if (request.status === 409 && request.responseText.startsWith("{")) problem.at = JSON.parse(request.responseText).at;
      reject(problem);
    };
    request.onerror = request.onabort = () => reject(new Problem(0));
    heard();
    request.send(body);
  });
}

/** Waits a little longer each time, or until the device is online again. */
const connection = (tries, stop) =>
  new Promise((done) => {
    const go = () => (clearTimeout(timer), removeEventListener("online", go), done());
    const timer = setTimeout(go, Math.min(1000 * 2 ** tries, 30_000));
    addEventListener("online", go);
    stop.now = go;
  });

/** Sends one file to a free path and goes on after every break. */
async function sendFile(path, file, deck, stop) {
  let known;
  for (let tries = 0; ; ) {
    try {
      if (file.size <= PIECE) return await send("PUT", fileUrl(path), file, deck.at, stop);
      if (!known) {
        const body = JSON.stringify({ path, size: file.size, modified: file.lastModified });
        known = await (await call("POST", "/api/upload", { body, headers: { "Content-Type": "application/json" } })).json();
        stop.id = known.id;
        deck.at(known.at);
      }
      const { id, at } = known;
      const answer = JSON.parse(await send("PATCH", `/api/upload?id=${id}&at=${at}`, file.slice(at, at + PIECE), (sent) => deck.at(at + sent), stop));
      if (tries) deck.say();
      tries = 0;
      known.at = answer.at;
      if (answer.done) return (stop.id = undefined);
    } catch (problem) {
      if (stop.pressed) throw problem;
      if (problem.at !== undefined) {
        known.at = problem.at;
        continue;
      }
      const forgotten = known && problem.status === 404;
      if ((!passing(problem) && !forgotten) || tries === MOST_TRIES) throw problem;
      if (forgotten) known = undefined;
      deck.say("Waiting for the connection");
      await connection(tries++, stop);
      if (stop.pressed) throw problem;
    }
  }
}

/**
 * Brings `items` into `folder`: `{ path, file }` or `{ path, dir: true }`, with paths like "Photos/a.jpg". Nothing is overwritten:
 * a name that is taken gets a number. `arrive(paths)` is told what is new in `folder` before anyone shows it. Returns the deck
 * and these paths, unless nothing arrived.
 */
export async function upload(folder, items, arrive) {
  const files = items.filter((item) => item.file);
  if (!items.length) return {};
  const total = files.reduce((sum, { file }) => sum + file.size, 0);
  const tops = [...new Set(items.map(({ path, dir }) => (dir || path.includes("/") ? path.split("/")[0] : undefined)).filter(Boolean))];
  const what = tops.length === 1 && items.every(({ path }) => path.split("/")[0] === tops[0]) ? tops[0] : files.length === 1 ? files[0].path : `${files.length} files`;
  const stop = {
    pressed: false,
    press() {
      stop.pressed = true;
      stop.request?.abort();
      stop.now?.();
      if (stop.id) call("DELETE", `/api/upload?id=${stop.id}`).catch(() => {});
    },
  };
  const deck = uploadDeck({ what, name: files[0]?.path ?? what, to: join(folder, files.length === 1 || tops.length === 1 ? what : ""), total, stop: stop.press });
  const begun = performance.now();
  let before = 0;
  let arrived = 0;
  const paths = [];
  const failed = [];
  running++;
  try {
    const renamed = await makeFolders(folder, items, tops);
    for (const name of renamed.values()) paths.push(join(folder, name));
    for (const { path, file } of files) {
      const [top, ...rest] = path.split("/");
      const target = join(folder, rest.length ? [renamed.get(top), ...rest].join("/") : path);
      const progress = {
        at: (sent) => deck.update({ done: before + Math.min(sent, file.size), total, part: files.length > 1 ? path : undefined, files: arrived, allFiles: files.length }),
        say: deck.say,
      };
      progress.at(0);
      try {
        const made = await putNew(target, file, (_, free) => sendFile(free, file, progress, stop));
        if (!rest.length) paths.push(made);
        arrived++;
      } catch (problem) {
        if (stop.pressed || problem.status === 401 || passing(problem)) throw problem; // The rest would fail the same way.
        failed.push([path, problem]);
      }
      before += file.size;
    }
    const some = failed.length < files.length || !files.length;
    if (some) deck.finish(`Uploaded ${what}`, { total, files: arrived, took: performance.now() - begun });
    else deck.node.remove();
    for (const [path, problem] of failed.slice(0, 3)) problemCard(`Couldn't upload ${path}`, problem.message);
    if (failed.length > 3) problemCard(`${failed.length - 3} more files couldn't be uploaded`, "The activity page has the reason for each.");
    if (some) return arrive(paths), { deck, paths };
  } catch (problem) {
    deck.node.remove();
    if (!stop.pressed) problemCard(`Couldn't upload ${what}`, files.length > 1 ? `${problem.message} ${arrived} of ${files.length} files arrived.` : problem.message);
  } finally {
    running--;
    listings.clear();
    announce();
  }
  return {};
}

/** Returns what each top folder is called now. */
async function makeFolders(folder, items, tops) {
  const make = (path) => call("PUT", `/api/folder?path=${encodeURIComponent(path)}`);
  const renamed = new Map();
  for (const top of tops) {
    const made = await putNew(join(folder, top), undefined, (_, free) => make(free));
    renamed.set(top, nameOf(made));
  }
  const inner = new Set();
  for (const { path, dir } of items) {
    for (let at = dir ? path : parentOf(path); at.includes("/"); at = parentOf(at)) inner.add(at);
  }
  for (const path of [...inner].sort()) {
    const [top, ...rest] = path.split("/");
    await make(join(folder, [renamed.get(top), ...rest].join("/")));
  }
  return renamed;
}

export const fromPicker = (list) => [...list].map((file) => ({ path: file.webkitRelativePath || file.name, file }));

/** Reads dropped files and folders. The entries have to be taken before the first `await`. */
export async function fromDrop(items) {
  const dropped = [...items].filter((item) => item.kind === "file").map((item) => ({ entry: item.webkitGetAsEntry?.(), file: item.getAsFile() }));
  const found = [];
  const ask = (run) => new Promise(run);
  async function walk(entry, path) {
    if (entry.isFile) return found.push({ path, file: await ask((done, failed) => entry.file(done, failed)) });
    found.push({ path, dir: true });
    const reader = entry.createReader();
    // It gives at most 100 at a time.
    for (let some; (some = await ask((done, failed) => reader.readEntries(done, failed))).length; ) for (const inner of some) await walk(inner, `${path}/${inner.name}`);
  }
  for (const { entry, file } of dropped) {
    if (file && !entry?.isDirectory) found.push({ path: file.name, file });
    else if (entry) await walk(entry, entry.name);
  }
  return found;
}
