// Handing a file to the device. An app on the home screen of an iPhone or iPad would follow a download link itself, and end on
// a preview without a way back. There the file is fetched first and goes to the share sheet, which can save it.
import { amount } from "./dom.js";
import { Problem, call } from "./server.js";
import { downloadDeck, problemCard } from "./activity.js";
import { ask } from "./ui.js";

export const isHomeApp = navigator.standalone === true; // Only iPhones and iPads know this word.
// shortcut: the whole file passes through the memory of the app, raise this when a page can hand over a stream.
const MOST = 500e6;
const PIECE = 16e6;

/** What a link with its content inside holds */
function unpack(url) {
  const [, type, coded, content] = /^data:([^;,]*)[^,]*?(;base64)?,(.*)$/s.exec(url);
  return new Blob([coded ? Uint8Array.from(atob(content), (letter) => letter.charCodeAt(0)) : decodeURIComponent(content)], { type });
}

async function fetchWhole(url, name) {
  const stop = new AbortController();
  const response = await call("GET", url, { signal: stop.signal });
  const total = Number(response.headers.get("Content-Length"));
  if (total > MOST) {
    stop.abort();
    throw new Problem(422, `It has ${amount(total)}, and the app on your home screen can hand over ${amount(MOST)} at most. Open SilentFiles in Safari to download it.`);
  }
  const deck = downloadDeck(name, () => stop.abort());
  try {
    // Finished parts are put together now and then, so the browser can move them out of its memory.
    const parts = [];
    let fresh = [];
    let waiting = 0;
    let done = 0;
    for (const reader = response.body.getReader(); ; ) {
      const { done: over, value } = await reader.read();
      if (over) break;
      fresh.push(value);
      done += value.length;
      if ((waiting += value.length) > PIECE) (parts.push(new Blob(fresh)), (fresh = []), (waiting = 0));
      deck.update({ done, total });
    }
    deck.finish(`Fetched ${name}`, { total: done });
    return new Blob([...parts, ...fresh], { type: response.headers.get("Content-Type") ?? "" });
  } catch {
    deck.node.remove();
    if (stop.signal.aborted) return;
    throw new Problem(0);
  }
}

/** Offers a file to the share sheet. `url` is an address of this server or a data: link. */
export async function saveFile(url, name) {
  try {
    const content = url.startsWith("data:") ? unpack(url) : await fetchWhole(url, name);
    if (!content) return; // Stopped
    const files = [new File([content], name, { type: content.type || "application/octet-stream" })];
    if (!navigator.canShare?.({ files })) throw new Problem(422, "This device can't save it from here. Open SilentFiles in Safari to download it.");
    try {
      await navigator.share({ files });
    } catch (problem) {
      if (problem.name === "AbortError") return; // Closed by its owner
      // The sheet only opens right after a press, and fetching took longer than that.
      await ask({
        title: `${name} is ready`,
        text: "Choose Save to Files, or send it to another app.",
        action: "Save or share",
        run: () => navigator.share({ files }).catch((again) => {
          if (again.name !== "AbortError") throw new Problem(422, "The share sheet didn't open. Try it again.");
        }),
      });
    }
  } catch (problem) {
    problemCard(`Couldn't download ${name}`, problem.message);
  }
}
