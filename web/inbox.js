// The page of a link that takes files: a return slot, as at a video shop after closing. Whoever has the link can push
// files through it. What lies behind it, nobody sees from here.
import { amount, face, h, icon, isCalm, key } from "./dom.js";
import { fileIcon } from "./files.js";
import { MOST_TRIES, PIECE, connection, passing, send } from "./send.js";
import { Problem } from "./server.js";
import { play } from "./sound.js";
import { createSlot, createTape, swallow } from "./vcr.js";

const times = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "short" });

export function inbox(id, { top, until, files_left, bytes_left }) {
  const url = `/api/shared/${id}/send`;
  const slot = createSlot();
  slot.querySelector(".flap").textContent = "RETURNS";
  const list = h("ul", { class: "sent" });
  const news = h("p", { class: "facts", role: "status" });
  const chooser = h("input", { type: "file", multiple: true, hidden: true, onchange: () => (take([...chooser.files]), (chooser.value = "")) });
  const waiting = [];
  let busy = false;
  let flying = false;

  const room = () => (files_left > 0 && bytes_left > 0 ? `It still takes ${files_left === 1 ? "1 file" : `${files_left.toLocaleString()} files`} and ${amount(bytes_left)}, until ${times.format(until * 1000)}.` : "It is full. Ask the person who sent you the link for a new one.");
  const limits = h("p", { class: "facts" }, room());

  /** One line of the list: the file, how far it is, and the key to stop it or try again. */
  function row(file) {
    const gauge = h("i", {});
    const state = h("span", { class: "size" }, "Waiting");
    const act = h("span", {});
    const node = h("li", {}, fileIcon(file.name), h("div", {}, h("span", { class: "name" }, file.name), h("div", { class: "gauge", "aria-hidden": "true" }, gauge)), state, act);
    const stop = {
      pressed: false,
      press() {
        stop.pressed = true;
        stop.request?.abort();
        stop.now?.();
        if (stop.id) fetch(`${url}?id=${stop.id}`, { method: "DELETE", headers: { "X-SilentFiles": "1" } }).catch(() => {});
        if (waiting.includes(entry)) waiting.splice(waiting.indexOf(entry), 1);
        say("Stopped");
        again();
      },
    };
    const say = (text) => (state.textContent = text);
    const entry = {
      file, node, stop, say,
      at: (sent) => ((gauge.style.transform = `scaleX(${file.size ? sent / file.size : 1})`), say(`${file.size ? Math.floor((sent / file.size) * 100) : 100}%`)),
      done: () => (act.replaceChildren(), node.setAttribute("data-done", ""), say(`Sent, ${amount(file.size)}`)),
      fail: (reason) => (node.setAttribute("data-failed", ""), say(reason), again()),
    };
    const again = () => act.replaceChildren(key("Try again", () => (node.remove(), take([file]))));
    act.append(key("Stop", stop.press));
    return entry;
  }

  function take(files) {
    if (!files.length) return;
    play("drop");
    for (const file of files) {
      const entry = row(file);
      waiting.push(entry);
      list.append(entry.node);
    }
    work();
  }

  async function work() {
    if (busy) return;
    busy = true;
    let sent = 0;
    for (let entry; (entry = waiting.shift()); ) {
      try {
        await carry(entry);
        sent++;
        files_left--;
        bytes_left -= entry.file.size;
        limits.textContent = room();
        entry.done();
        news.textContent = `${entry.file.name} is sent.`;
        drop(entry);
      } catch (problem) {
        if (!entry.stop.pressed) entry.fail(problem.message), play("error");
      }
    }
    busy = false;
    if (sent > 1) news.textContent = `${sent} files are sent.`;
  }

  async function offer({ name, size, lastModified }) {
    const body = JSON.stringify({ name, size, modified: lastModified });
    const answer = await fetch(url, { method: "POST", body, headers: { "X-SilentFiles": "1", "Content-Type": "application/json" } }).catch(() => {
      throw new Problem(0);
    });
    if (!answer.ok) throw new Problem(answer.status, await answer.text());
    return answer.json();
  }

  /** Sends one file and goes on after every break. */
  async function carry({ file, stop, at, say }) {
    let known;
    for (let tries = 0; ; ) {
      try {
        known ??= await offer(file);
        stop.id = known.id;
        at(known.at);
        const from = known.at;
        const answer = JSON.parse(await send("PATCH", `${url}?id=${known.id}&at=${from}`, file.slice(from, from + PIECE), (sent) => at(Math.min(from + sent, file.size)), stop));
        tries = 0;
        known.at = answer.at;
        if (answer.done) return at(file.size), (stop.id = undefined);
      } catch (problem) {
        if (stop.pressed) throw problem;
        if (problem.at !== undefined) {
          known.at = problem.at;
          continue;
        }
        if (problem.status === 401) location.reload();
        if (!passing(problem) || tries === MOST_TRIES) throw problem;
        say("Waiting for the connection");
        await connection(tries++, stop);
        if (stop.pressed) throw problem;
      }
    }
  }

  /** Only what has really arrived goes through the flap. When files follow each other quickly, some go without a scene. */
  async function drop({ file, node }) {
    if (isCalm() || flying || document.hidden) return;
    flying = true;
    const tape = createTape(file.name);
    tape.classList.add("carried");
    const { left, top } = node.getBoundingClientRect();
    Object.assign(tape.style, { left: `${left}px`, top: `${Math.min(top, innerHeight - 40)}px` });
    document.body.append(tape);
    await swallow(slot, tape);
    tape.remove();
    flying = false;
  }

  const box = h(
    "div",
    { class: "returns" },
    h("p", { class: "sign" }, "Put your files through the slot"),
    slot,
    h("div", { class: "actions" }, h("button", { type: "button", class: "key primary", onclick: () => chooser.click() }, face(icon("upload"), "Choose files"))),
    chooser,
    h("p", { class: "hint" }, "Or drag them here."),
  );
  // Files that miss the slot must not open in this tab, so the whole page takes them.
  const over = (event) => event.dataTransfer?.types.includes("Files") && (event.preventDefault(), box.setAttribute("data-over", ""));
  addEventListener("dragover", over);
  addEventListener("dragleave", (event) => event.relatedTarget || box.removeAttribute("data-over"));
  addEventListener("drop", (event) => {
    event.preventDefault();
    box.removeAttribute("data-over");
    take([...event.dataTransfer.items].filter((item) => item.kind === "file" && !item.webkitGetAsEntry?.()?.isDirectory).map((item) => item.getAsFile()).filter(Boolean));
  });
  addEventListener("beforeunload", (event) => busy && event.preventDefault());

  return [
    h("header", {}, h("div", {}, h("h1", {}, `Send files to ${top}`), h("p", { class: "facts" }, "You don't see what is already there, and nobody else with this link sees what you send."), limits)),
    box,
    news,
    list,
  ];
}
