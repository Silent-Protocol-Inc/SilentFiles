// The first start: the same shelf as the sign-in page. The sleeve of the tapes carries the forms, and turns. The owner
// becomes a tape of its own, which waits in the recorder until the server has really made the account.
import { FINGER, amount, face, h, icon, isCalm, key, plain } from "./dom.js";
import { canPasskey } from "./account.js";
import * as programs from "./programs.js";
import { Problem, call, postJson } from "./server.js";
import { play } from "./sound.js";
import { catchTape, hold, letGo, takeIn } from "./vcr.js";

const EASE = "cubic-bezier(.16, 1, .3, 1)";
const TURN = 700; // How long the sleeve takes for half a turn
const READ = 450; // How long the sleeve rests with the tape in it
const STEPS = 5;
const FLIGHT = 1150; // From beside the sleeve into the bay
/** How the tape is held. It turns around its middle, 3.11em behind the label: standing with its reels to the front, or lying with the label there. */
const pose = (roll, tip, yaw) => `translateZ(-3.11em) rotateZ(${roll}deg) rotateX(${tip}deg) rotateY(${yaw}deg)`;
const pause = (time) => new Promise((done) => setTimeout(done, isCalm() ? 0 : time));
const ended = (animation) => animation.finished.catch(() => {});
const json = async (response) => (await response).json();
/** Browsers keep passkeys for a name, never for a number, and ask for HTTPS everywhere but on this computer. */
const passkeyFits = () => canPasskey() && (location.hostname === "localhost" || (location.protocol === "https:" && !/^[\d.]+$|^\[/.test(location.hostname)));

/**
 * `enter` runs once the session is there, with a promise for the moment when the tape is in, and what to open first.
 * `signIn` shows the usual page, for when somebody else was faster.
 */
export function createSetup({ glass, cabinet, tube, enter, signIn }) {
  const kept = { owner: "", instance: "", protect: "later", shortest: 12 };
  let password = ""; // Only until the protection that was chosen is set up.
  let place;
  let turning = false;
  let taped = false; // Whether the tape of the owner is in the recorder

  // The recorder: its flap stays shut, and below the display there is an open bay for the new tape.
  const status = h("p", { class: "status", role: "status" });
  const say = (text, state = "") => ((status.textContent = text), (status.dataset.state = state));
  const label = h("small");
  const tape = h("span", { class: "video lime owner", "aria-hidden": "true" }, h("b", {}, icon("mark"), "OWNER", label));
  const bay = h("div", { class: "slot open", "aria-hidden": "true" });
  const set = h("div", { class: "case" }, glass, h("div", { class: "base", "aria-hidden": "true" }, h("i", { class: "vent" }), h("i", { class: "power" })));
  cabinet.replaceChildren(
    set,
    h("div", { class: "recorder" }, h("div", { class: "slot", "aria-hidden": "true" }, h("i", { class: "flap" }, "VIDEO")), h("div", { class: "display" }, status, h("i", { class: "led", "aria-hidden": "true" })), bay),
  );

  // The sleeve. At rest it is one flat face. Only while it turns it has sides and a back.
  const turner = h("div", { class: "turner" }, h("i", { class: "side" }), h("i", { class: "side far" }));
  const sleeve = h("div", { class: "carton" }, turner);
  let shown;

  const top = () => h("div", { class: "top", "aria-hidden": "true" }, h("strong", {}, "SilentFiles"));
  /** One face of the sleeve. `number` is its place among the steps. */
  function side(name, number, title, ...content) {
    const heading = h("h2", { id: "step", tabindex: "-1" }, title);
    return h(
      "form",
      { class: `face-of ${name}`, novalidate: true, "aria-labelledby": "step", onsubmit: (event) => event.preventDefault() },
      top(),
      number > 0 && h("p", { class: "meta" }, h("span", {}, "SilentFiles / First boot"), h("span", {}, h("span", { class: "hidden" }, "Step "), String(number).padStart(2, "0"), h("span", { "aria-hidden": "true" }, " / "), h("span", { class: "hidden" }, " of "), String(STEPS).padStart(2, "0"))),
      h("div", { class: "inside" }, heading, ...content),
    );
  }

  /** Turns the sleeve half around, to `next`. Backwards it turns the other way. */
  async function turn(next, back = false) {
    const old = shown;
    shown = next;
    if (!old || isCalm()) {
      old?.remove();
      turner.append(next);
      return;
    }
    turning = true;
    old.inert = next.inert = true;
    next.classList.add("behind");
    turner.append(next);
    sleeve.dataset.turning = "";
    const to = back ? 180 : -180;
    const way = turner.animate({ transform: ["translateZ(calc(var(--deep) / -2)) rotateY(0deg)", `translateZ(calc(var(--deep) / -2)) rotateY(${to}deg)`] }, { duration: TURN, easing: "cubic-bezier(.45, 0, .2, 1)", fill: "forwards" });
    setTimeout(() => play("latch"), TURN - 90);
    await ended(way);
    old.remove();
    next.classList.remove("behind");
    delete sleeve.dataset.turning;
    way.cancel();
    next.inert = false;
    turning = false;
  }

  /** The next printed insert, in the sleeve that stays where it is */
  function slide(next, back) {
    const old = shown;
    shown = next;
    old.replaceWith(next);
    if (!isCalm()) next.querySelector(".inside").animate({ transform: [`translateX(${back ? -16 : 16}px)`, "none"], opacity: [0, 1] }, { duration: 180, easing: "ease-out" });
  }

  /** With a finger the heading comes first: a field would bring up the keyboard before anything was read. */
  function focus() {
    if (!node.isConnected) return;
    const field = !FINGER.matches && shown.querySelector("input:not([type=radio], [value]:not([value='']))");
    const heading = shown.querySelector("h2");
    (field || heading).focus({ preventScroll: Boolean(field) });
    heading.scrollIntoView({ block: "nearest" }); // On a low window the last step left the page further down.
    if (!field) shown.querySelector(".inside").scrollTop = 0;
  }

  function field(name, text, props, hint) {
    const input = h("input", { id: `setup-${name}`, name, "aria-describedby": `setup-${name}-note`, autocapitalize: "off", spellcheck: "false", ...props });
    const note = h("p", { class: "fine", id: `setup-${name}-note` }, hint);
    const mark = (wrong) => {
      note.textContent = wrong || hint || "";
      note.toggleAttribute("data-wrong", Boolean(wrong));
      wrong ? input.setAttribute("aria-invalid", "true") : input.removeAttribute("aria-invalid");
    };
    input.addEventListener("input", () => input.hasAttribute("aria-invalid") && mark(""));
    return { input, mark, note, row: h("div", { class: "field" }, h("label", { for: input.id }, text), input, note) };
  }

  const wrong = () => h("p", { class: "error", role: "alert" });
  /** Runs what a form is for. One press is one try, however often it is pressed. */
  function submits(form, button, error, work) {
    form.addEventListener("submit", async () => {
      if (button.hasAttribute("aria-busy") || turning) return;
      error.textContent = "";
      button.setAttribute("aria-busy", "true");
      try {
        await work();
      } catch (problem) {
        if (!(problem instanceof Problem)) throw problem;
        if (problem.status === 409) return void signIn("SilentFiles is set up already. Sign in with your password.");
        if (problem.status === 403) return void (await toCode(problem.message));
        error.textContent = problem.message;
        error.scrollIntoView({ block: "nearest" });
        say("Not accepted", "bad");
        play("denied");
        (form.querySelector("[aria-invalid]") ?? form.querySelector("input"))?.focus();
      } finally {
        button.removeAttribute("aria-busy");
      }
    });
  }
  const primary = (text) => h("button", { class: "key primary" }, face(text));
  const buttons = (...all) => h("div", { class: "buttons" }, all);

  // The faces

  function cover() {
    const begin = key("Begin setup", () => !turning && void begun(), { class: "primary" });
    return h("form", { class: "face-of cover", onsubmit: (event) => event.preventDefault() }, h("h2", { class: "hidden", tabindex: "-1" }, "Welcome to SilentFiles"), icon("mark"), h("i", { class: "bands", "aria-hidden": "true" }), h("div", { class: "buttons" }, begin));
  }
  let known;
  let heard;
  const answered = new Promise((done) => (heard = done));
  async function begun() {
    await answered;
    if (known.step === "owner") return toOwner();
    await toCode();
  }

  async function toCode(why = "") {
    if (!known.here) return closed();
    const code = field("code", "Setup code", { autocomplete: "one-time-code", required: true }, "It is valid for 15 minutes and works once.");
    const [button, error] = [primary("Verify code"), wrong()];
    error.textContent = why;
    const next = side(
      "code", 1, "Welcome to SilentFiles",
      h("p", {}, "Enter the setup code shown in your terminal."),
      code.row, error,
      h("details", {}, h("summary", {}, "No code, or an old one?"), h("p", {}, "Run this on the server, with the folder that SilentFiles serves:"), h("code", {}, "silentfiles --setup-code FOLDER")),
      buttons(key("Back", () => !turning && void toCover()), button),
    );
    submits(next, button, error, async () => {
      if (!code.input.value.trim()) return code.mark("Enter the code from your terminal."), code.input.focus();
      say("Checking");
      const answer = await json(postJson("/api/setup/code", { code: code.input.value }));
      kept.shortest = answer.shortest;
      known.step = "owner";
      say("Setup verified", "good");
      play("on");
      slide(ownerFace());
      focus();
    });
    say("Waiting for code");
    await turn(next, Boolean(why));
    focus();
  }

  async function toCover() {
    say("First boot");
    await turn(cover(), true);
    focus();
  }

  /** At an address that nobody named, the code would travel unprotected or end up at somebody else. */
  async function closed() {
    const next = side(
      "code", 1, "Open this page another way",
      h("p", {}, "For your safety, setup works only on the server itself, or through a tunnel to it."),
      h("p", {}, "Run this on your own computer:"),
      h("code", {}, `ssh -N -L 18097:127.0.0.1:${location.port || 8097} user@${location.hostname}`),
      h("p", {}, "Then open http://127.0.0.1:18097/setup"),
      buttons(key("Back", () => !turning && void toCover())),
    );
    say("Closed here", "bad");
    await turn(next);
    focus();
  }

  function ownerFace() {
    const name = field("username", "Username", { autocomplete: "username", maxlength: 40, required: true, value: kept.owner });
    const hint = `At least ${kept.shortest} characters. A short sentence works well.`;
    const first = field("password", "Password", { type: "password", autocomplete: "new-password", required: true }, hint);
    const again = field("confirm", "Confirm password", { type: "password", autocomplete: "new-password", required: true });
    const show = plain("Show", () => {
      const on = first.input.type === "password";
      for (const { input } of [first, again]) input.type = on ? "text" : "password";
      show.textContent = on ? "Hide" : "Show";
      show.setAttribute("aria-pressed", on);
    }, { class: "link", "aria-label": "Show the password", "aria-pressed": "false" });
    first.row.querySelector("label").after(show);
    first.input.addEventListener("input", () => {
      const missing = kept.shortest - [...first.input.value].length;
      first.note.textContent = first.input.value ? (missing > 0 ? `${missing} more ${missing === 1 ? "character" : "characters"}` : "Long enough") : hint;
    });
    const [button, error] = [primary("Continue"), wrong()];
    const next = side("owner-form", 2, "Create your owner", name.row, first.row, again.row, h("p", { class: "fine" }, "You'll sign in with your password."), error, buttons(key("Back", () => !turning && void toCover()), button));
    submits(next, button, error, async () => {
      const wrongs = [
        [name, !name.input.value.trim() && "Enter a username."],
        [first, [...first.input.value].length < kept.shortest && `The password needs at least ${kept.shortest} characters.`],
        [again, first.input.value !== again.input.value && "The two passwords are not the same."],
      ].filter(([, text]) => text);
      wrongs.forEach(([one, text]) => one.mark(text));
      if (wrongs.length) return void wrongs[0][0].input.focus();
      await postJson("/api/setup/owner", { name: name.input.value, password: first.input.value });
      kept.owner = name.input.value.trim();
      password = first.input.value;
      first.input.value = again.input.value = "";
      label.textContent = kept.owner;
      place = json(call("GET", "/api/setup/storage"));
      place.catch(() => {}); // Said on the next face.
      if (taped) return void (await turn(await storageFace()), focus()); // The same tape, with a new label
      await present();
    });
    return next;
  }
  async function toOwner(back = false) {
    say("Setup verified", "good");
    await turn(ownerFace(), back);
    focus();
  }

  /** Holds up the new tape in its tray, then carries it to the recorder, where it waits. */
  async function present() {
    taped = true;
    if (isCalm()) {
      hold(bay, tape);
      say("Tape ready", "good");
      return void (await turn(await storageFace()), focus());
    }
    const cartridge = h("div", { class: "cartridge" }, h("i", { class: "deck-of" }, h("i", { class: "reel" }), h("i", { class: "reel" })), h("i", { class: "flank" }), tape.cloneNode(true));
    const lying = h("div", { class: "lying", "aria-hidden": "true" }, cartridge);
    // The open side of the sleeve passes the front while it turns, and the tape stands in it.
    const mouth = turner.querySelector(".far");
    mouth.append(tape.cloneNode(true));
    mouth.dataset.open = "";
    const back = side("reverse", 0, "Owner tape", h("dl", {}, h("dt", {}, "Owner"), h("dd", {}, kept.owner)), h("p", {}, "Nothing has been saved yet."), h("i", { class: "bands", "aria-hidden": "true" }));
    await turn(back, true);
    mouth.replaceChildren();
    delete mouth.dataset.open;

    // Behind the front of the sleeve, flush with its open side
    const bench = node.querySelector(".bench");
    bench.append(lying);
    const at = bench.getBoundingClientRect();
    const [card, target] = [sleeve.getBoundingClientRect(), bay.getBoundingClientRect()];
    const em = parseFloat(getComputedStyle(lying).fontSize);
    const scale = target.width / 11.46 / em;
    const wide = 6.22 * em;
    const put = (x, y, size = 1) => `translate(${x}px, ${y}px) translate(-50%, -50%) perspective(60em) scale(${size})`;
    const [x, y] = [card.right - wide / 2 - at.left - 4, card.top + card.height / 2 - at.top];
    const [goalX, goalY] = [target.left + target.width / 2 - at.left, target.top + target.height * 0.54 - at.top];
    lying.style.transform = put(x, y);
    say("Tape labeled", "good");
    await pause(READ);

    // Where there is no room beside the sleeve, the sleeve is pulled off instead.
    const beside = cabinet.getBoundingClientRect().left - card.right > wide + em * 0.3;
    const free = beside ? x + wide + em * 0.3 : x;
    play("vhsOut");
    const slip = { duration: 620, easing: "cubic-bezier(.5, 0, .2, 1)", fill: "forwards" };
    const away = beside ? undefined : sleeve.animate({ transform: ["none", `translateX(${-card.right - 24}px)`] }, slip);
    await ended(away ?? lying.animate({ transform: [put(x, y), put(free, y)] }, slip));
    lying.classList.add("flying");

    const next = beside ? storageFace().then((form) => turn(form)) : comeBack(away);
    lying.animate(
      [
        { transform: put(free, y), easing: "cubic-bezier(.45, 0, .3, 1)" },
        { offset: 0.72, transform: put(goalX, goalY - target.height * 0.35, scale * 1.14), easing: "cubic-bezier(.4, 0, .2, 1)" },
        { transform: put(goalX, goalY, scale) },
      ],
      { duration: FLIGHT, fill: "forwards" },
    );
    await ended(cartridge.animate(
      [
        { transform: pose(-90, -90, 0), easing: "cubic-bezier(.4, 0, .4, 1)" },
        { offset: 0.42, transform: pose(-8, -46, 16), easing: "cubic-bezier(.3, 0, .3, 1)" },
        { offset: 0.72, transform: pose(0, 0, 0) },
        { transform: pose(0, 0, 0) },
      ],
      { duration: FLIGHT, fill: "forwards" },
    ));
    hold(bay, tape);
    lying.remove();
    say("Tape ready", "good");
    await next;
    focus();
  }

  /** The sleeve returns with the next form, after it was pulled off the tape. */
  async function comeBack(away) {
    const form = await storageFace();
    shown.replaceWith(form);
    shown = form;
    await pause(FLIGHT * 0.45);
    away.reverse();
    setTimeout(() => play("latch"), 540);
    await ended(away);
    away.cancel();
  }

  async function storageFace() {
    const [button, error] = [primary("Continue"), wrong()];
    const name = field("instance", "Name of this SilentFiles", { maxlength: 40, autocomplete: "off", value: kept.instance, placeholder: "Optional" });
    let facts;
    try {
      const { folder, writable, free } = await place;
      facts = h(
        "dl", {},
        h("dt", {}, "Folder"), h("dd", { class: "path" }, folder),
        h("dt", {}, "Access"), h("dd", {}, writable ? "Read and write" : "Read only"),
        h("dt", {}, "Free"), h("dd", {}, amount(free)),
        h("dt", {}, "Time zone"), h("dd", {}, Intl.DateTimeFormat().resolvedOptions().timeZone),
      );
      kept.folder = folder;
      const next = side(
        "storage", 3, "Check your storage", facts,
        !writable && h("p", { class: "fine" }, "You can look at files here but not change them. To change that, give the user that runs SilentFiles the right to write."),
        name.row,
        h("p", { class: "fine" }, "For another folder, start SilentFiles with that one."),
        error, buttons(key("Back", () => !turning && void toOwner(true)), button),
      );
      submits(next, button, error, async () => {
        kept.instance = name.input.value.trim();
        slide(protectFace());
        say("Storage ready", "good");
        focus();
      });
      return next;
    } catch (problem) {
      if (!(problem instanceof Problem)) throw problem;
      say("No access", "bad");
      const again = primary("Retry");
      const next = side("storage", 3, "Check your storage", h("p", {}, "SilentFiles can't open its folder."), error, buttons(key("Back", () => !turning && void toOwner(true)), again));
      error.textContent = problem.message;
      submits(next, again, error, async () => {
        place = json(call("GET", "/api/setup/storage"));
        await place;
        say("Storage ready", "good");
        slide(await storageFace());
        focus();
      });
      return next;
    }
  }

  function protectFace() {
    const fits = passkeyFits();
    if (!fits && kept.protect === "passkey") kept.protect = "later";
    const ways = [
      ["passkey", "Passkey", fits ? "Your finger, face or PIN" : "Works at an HTTPS address or at localhost", !fits],
      ["app", "Authenticator app", "A six-digit code after your password"],
      ["later", "Set up later", "In the settings, at any time"],
    ];
    const button = primary("Review");
    const error = wrong();
    const next = side(
      "protect", 4, "Protect your files",
      h("fieldset", {}, h("legend", { class: "hidden" }, "A second way to sign in"), ways.map(([value, text, more, off]) =>
        h("label", { class: "way" }, h("input", { type: "radio", name: "protect", value, checked: value === kept.protect, disabled: off, onchange: () => (kept.protect = value) }), h("span", {}, h("strong", {}, text), h("small", {}, more))))),
      h("p", { class: "fine" }, "You set it up right after your account is made."),
      error, buttons(key("Back", async () => (slide(await storageFace(), true), focus())), button),
    );
    submits(next, button, error, async () => (slide(reviewFace()), say("Ready to save", "good"), focus()));
    return next;
  }

  function reviewFace() {
    const [button, error] = [primary("Finish setup"), wrong()];
    const back = key("Back", () => (slide(protectFace(), true), focus()));
    const line = (name, value) => [h("dt", {}, name), h("dd", {}, value)];
    const next = side(
      "review", 5, "Review and finish",
      h("dl", {}, line("Owner", kept.owner), line("Folder", kept.folder), kept.instance && line("Name", kept.instance), line("Sign-in", { passkey: "Password, then a passkey", app: "Password, then an app", later: "Password" }[kept.protect])),
      error, buttons(back, button),
    );
    let tried = false;
    next.addEventListener("submit", async () => {
      if (button.hasAttribute("aria-busy")) return;
      button.setAttribute("aria-busy", "true");
      back.disabled = true;
      button.firstChild.textContent = "Saving…";
      error.textContent = "";
      say("Creating owner");
      play("confirm");
      catchTape(bay);
      const failed = (text) => {
        error.textContent = text;
        say("Not saved", "bad");
        letGo(bay);
        button.firstChild.textContent = "Retry";
        button.removeAttribute("aria-busy");
        back.disabled = false;
        button.focus();
      };
      // An answer that got lost may have been a yes, so nothing is sent twice before the server was asked.
      const isDone = async () => (await json(call("GET", "/api/setup"))).step === "done";
      try {
        if (!(tried && (await isDone()))) await postJson("/api/setup/finish", { instance: kept.instance });
      } catch (problem) {
        if (!(problem instanceof Problem)) throw problem;
        if (problem.status === 403) return void ((password = ""), letGo(bay), await toCode(problem.message));
        tried = true;
        const now = problem.status === 409 || (await isDone().catch(() => undefined));
        if (!now) return failed(now === undefined ? "No answer from the server. Check that it runs, then try again." : problem.message);
      }
      // Without a session of its own this browser was not the one that made the account.
      const mine = await fetch("/api/account", { headers: { "X-SilentFiles": "1" } }).then((response) => response.ok, () => false);
      if (!mine) return void signIn("SilentFiles is set up. Sign in with your password.");
      say("System ready", "good");
      button.firstChild.textContent = "Saved";
      const [first, secret] = [kept.protect, password];
      password = "";
      await enter(takeIn(bay), first === "later" ? undefined : { first, password: secret });
    });
    return next;
  }

  const tapes = h("div", { class: "name", role: "img", "aria-label": "SilentFiles" }, h("span", { class: "video" }, h("b", {}, "Silent")), h("span", { class: "video lime" }, h("b", {}, icon("mark"), "Files")));
  const shelf = h("div", { class: "ledge" }, h("p", { class: "card" }, location.host));
  const node = h("main", { class: "door first" }, h("h1", { class: "hidden" }, "Set up SilentFiles"), h("div", { class: "bench" }, sleeve, tapes, cabinet), shelf);
  say("First boot");
  shown = cover();
  turner.append(shown);

  if (!isCalm()) tube.setSignal("standby", true); // Off, until the server has said who may set it up.
  return {
    node,
    focus() {
      shown.querySelector("button")?.focus();
    },
    /** The tube is dark, a line runs across it, and it opens to the test card. */
    async power(state) {
      known = state;
      heard();
      kept.owner = state.owner ?? "";
      kept.shortest = state.shortest ?? kept.shortest;
      tube.update(await programs.testCard());
      if (isCalm()) return;
      await pause(260);
      tube.setSignal("full");
    },
  };
}
