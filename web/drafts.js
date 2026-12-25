// Text that was typed and not saved yet, kept on this device in case the page ends before it could be saved.
const LONGEST = 30 * 24 * 60 * 60 * 1000; // milliseconds. After that nobody misses it any more.

let opened;
function base() {
  opened ??= new Promise((resolve, reject) => {
    const asked = indexedDB.open("silentfiles", 1);
    asked.onupgradeneeded = () => asked.result.createObjectStore("drafts", { keyPath: "path" });
    asked.onsuccess = () => resolve(asked.result);
    asked.onerror = () => reject(asked.error);
  });
  return opened;
}

/** A browser that keeps nothing, as in some private windows, only means that there is no draft. */
async function work(mode, run) {
  try {
    const store = (await base()).transaction("drafts", mode).objectStore("drafts");
    const asked = run(store);
    return await new Promise((resolve, reject) => {
      store.transaction.oncomplete = () => resolve(asked?.result);
      store.transaction.onerror = store.transaction.onabort = () => reject(store.transaction.error);
    });
  } catch (problem) {
    console.warn("No draft could be kept or read:", problem);
  }
}

/** `version` is that of the file the text began with. */
export const keepDraft = (path, text, version) => work("readwrite", (store) => store.put({ path, text, version, time: Date.now() }));
export const dropDraft = (path) => work("readwrite", (store) => store.delete(path));
export const dropAllDrafts = () => work("readwrite", (store) => store.clear());
export async function findDraft(path) {
  const draft = await work("readonly", (store) => store.get(path));
  if (!draft || Date.now() - draft.time < LONGEST) return draft;
  await dropDraft(path);
}
