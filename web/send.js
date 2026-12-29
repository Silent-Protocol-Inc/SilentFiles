// Carries bytes to the server, for the owner and for guests: with progress, and patient when the connection breaks.
import { isStopped, Problem } from "./server.js";

export const PIECE = 8 * 1024 * 1024; // Also below what proxies such as Cloudflare let through at once.
const SILENT = 40_000;
export const MOST_TRIES = 40;
/** The connection or a proxy in between has a problem, so trying again makes sense. */
export const passing = ({ status }) => status === 0 || status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 524);

/** `fetch` cannot report upload progress. */
export function send(method, url, body, onprogress, stop) {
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
      if (isStopped(request.getResponseHeader("cf-mitigated"))) return reject(new Problem(0)); // It goes on after the check.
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
export const connection = (tries, stop) =>
  new Promise((done) => {
    const go = () => (clearTimeout(timer), removeEventListener("online", go), done());
    const timer = setTimeout(go, Math.min(1000 * 2 ** tries, 30_000));
    addEventListener("online", go);
    stop.now = go;
  });
