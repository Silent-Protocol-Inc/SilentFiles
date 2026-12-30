// Signing in, the account, its security, and who came to the door.
import { face, h, icon, key, plain } from "./dom.js";
import { Problem, call, postJson } from "./server.js";
import { createSlot } from "./vcr.js";
import { ask, toast } from "./ui.js";

const times = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const days = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const hours = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const when = (seconds) => times.format(seconds * 1000);
const json = async (response) => (await response).json();

// Passkeys: the server speaks JSON, the browser turns it into keys and back.

export const canPasskey = () => Boolean(window.PublicKeyCredential?.parseCreationOptionsFromJSON);

async function withPasskey(how, options) {
  try {
    const publicKey = PublicKeyCredential[how === "create" ? "parseCreationOptionsFromJSON" : "parseRequestOptionsFromJSON"](options.publicKey);
    return (await navigator.credentials[how]({ publicKey })).toJSON();
  } catch (problem) {
    if (problem.name === "InvalidStateError") throw new Problem(409, "This device already has a passkey for SilentFiles.");
    if (problem.name === "NotAllowedError") throw new Problem(400, "The passkey was cancelled or took too long. Try again.");
    throw new Problem(400, `This device can't use a passkey here: ${problem.message}`);
  }
}

/**
 * The form on the sign-in page. It tells the page around it what happens: `checking`, `refused`, `waitForPasskey`,
 * `showCode` with what is typed, `step` when the form changes its content, and `done` once the session is there.
 */
/** Asks which ways to sign in there are, but not for long: `now` is what is known by then, `later` the answer itself. */
export async function signInWays() {
  const later = json(call("GET", "/api/login")).catch(() => ({}));
  return { later, now: (await Promise.race([later, new Promise((late) => setTimeout(late, 400))])) ?? {} };
}

export function signInForm({ known, done, checking, refused, waitForPasskey, showCode, step }) {
  // The display of the recorder. With nothing to report, the style sheet lets it say what the machine is doing.
  const error = h("p", { class: "error", role: "alert" });
  const clock = h("time", { "aria-hidden": "true" });
  const slot = createSlot();
  const display = h("div", { class: "display" }, error, clock);
  const tick = () => (clock.textContent = hours.format());
  tick();
  const ticking = setInterval(() => (display.isConnected ? tick() : clearInterval(ticking)), 5000);
  const form = h("form");
  const busy = (button, work) => async (event) => {
    event?.preventDefault();
    button.setAttribute("aria-busy", "true");
    error.textContent = "";
    checking();
    try {
      await work();
    } catch (problem) {
      error.textContent = problem.status === 401 ? form.dataset.wrong : problem.message;
      form.querySelector("input:not([hidden])")?.select();
      refused({ stay: Boolean(form.elements.code) });
    } finally {
      button.removeAttribute("aria-busy");
    }
  };
  // One handler at a time, because the form changes its content between the steps.
  let submit;
  let ways = {};
  form.addEventListener("submit", (event) => submit(event));

  function askPassword(now) {
    ways = now;
    error.textContent = "";
    const email = ways.email && h("input", { type: "email", name: "email", autocomplete: "username", required: true });
    const password = h("input", { type: "password", name: "password", autocomplete: "current-password", required: true });
    const button = h("button", { class: "key primary" }, face("Sign in"));
    form.dataset.wrong = ways.email ? "That email or password isn't right. Try again." : "That password isn't right. Try again.";
    submit = busy(button, async () => {
      const response = await postJson("/api/login", { email: email ? email.value : "", password: password.value });
      if (response.status === 204) return done();
      const { ticket } = await response.json();
      step(() => askCode(ticket), true);
    });
    const passkey = ways.passkey && canPasskey() && key([icon("passkey"), "Use a passkey"], () => passkeyNow());
    const passkeyNow = busy(passkey, async () => {
      const { ticket, options } = await json(postJson("/api/login/passkey", {}));
      waitForPasskey();
      const credential = await withPasskey("get", options);
      await postJson("/api/login/passkey/confirm", { ticket, credential });
      await done();
    });
    form.replaceChildren(
      slot,
      display,
      // Password managers want a name to file the password under.
      email ? h("label", {}, "Email", email) : h("input", { type: "text", name: "username", autocomplete: "username", value: "owner", hidden: true }),
      h("label", {}, "Password", password),
      h("div", { class: "buttons" }, button, passkey),
    );
    form.querySelector("input:not([hidden])").focus();
  }

  function askCode(ticket) {
    const code = h("input", { name: "code", autocomplete: "one-time-code", autocapitalize: "off", spellcheck: "false", required: true, oninput: () => showCode(code.value, "update") });
    const button = h("button", { class: "key primary" }, face("Continue"));
    form.dataset.wrong = "That code isn't right. Wait for the next one, then try again.";
    submit = busy(button, async () => {
      await postJson("/api/login/code", { ticket, code: code.value });
      await done();
    });
    form.replaceChildren(
      slot,
      display,
      h("label", {}, "Code from your app", code),
      h("p", { class: "hint" }, "No phone at hand? Type one of your recovery codes."),
      h("div", { class: "buttons" }, button, key("Back", () => step(() => askPassword(ways), false))),
    );
    showCode("");
    code.focus();
  }

  askPassword(known.now);
  known.later.then((late) => {
    if ((!late.email || ways.email) && (!late.passkey || ways.passkey)) return;
    if (form.elements.password?.value === "") askPassword(late);
    ways = late;
  });
  return form;
}

// Settings

const password = (label = "Your password") => ({ label, type: "password", autocomplete: "current-password" });

/** Asks for the password, because a borrowed device must not be enough to change the account. */
const locked = (title, text, action, run, more = {}) => ask({ title, text, field: password(), action, run, ...more });

export function accountSections({ signOut }) {
  const account = h("div", { class: "part" }, h("p", { class: "kept" }, "Loading"));
  const security = h("div", { class: "part" });
  const draw = async () => {
    try {
      const now = await json(call("GET", "/api/account"));
      account.replaceChildren(...accountPart(now, draw, signOut));
      security.replaceChildren(...securityPart(now, draw));
    } catch (problem) {
      account.replaceChildren(h("p", { class: "error" }, problem.message));
    }
  };
  draw();
  return [h("section", { id: "account" }, h("h2", {}, "Account"), account), h("section", { id: "security" }, h("h2", {}, "Security"), security)];
}

const setting = (title, text, ...actions) => h("div", { class: "setting" }, h("div", {}, h("h3", {}, title), h("p", {}, text)), h("div", { class: "actions" }, actions));

function accountPart(now, draw, signOut) {
  const changeEmail = () => {
    const email = h("input", { type: "email", value: now.email, autocomplete: "email" });
    return locked(now.email ? "Change email" : "Add email", "After this, signing in asks for the email and the password. Leave it empty to ask only for the password.", "Save", async (password) => {
      await postJson("/api/account/email", { password, email: email.value });
      toast(email.value ? "Email saved. Use it the next time you sign in." : "Email removed.");
      draw();
    }, { before: h("label", {}, "Email", email) });
  };
  const changePassword = () => {
    const fresh = h("input", { type: "password", autocomplete: "new-password", minlength: "12", required: true });
    const again = h("input", { type: "password", autocomplete: "new-password", required: true });
    return ask({
      title: "Change password",
      text: "All your other devices are signed out.",
      field: password("Current password"),
      content: [h("label", {}, "New password, at least 12 characters", fresh), h("label", {}, "New password again", again)],
      action: "Change password",
      async run(password) {
        if (fresh.value !== again.value) throw new Problem(400, "The two new passwords are not the same.");
        await postJson("/api/account/password", { password, new: fresh.value });
        toast("Password changed. Other devices are signed out.");
        draw();
      },
    });
  };
  const changeNames = () => {
    const owner = h("input", { value: now.owner, maxlength: 40, autocomplete: "off" });
    const instance = h("input", { value: now.instance, maxlength: 40, autocomplete: "off", placeholder: "SilentFiles" });
    return ask({
      title: "Change names",
      text: "They are only labels. Signing in stays the same.",
      content: [h("label", {}, "Your name", owner), h("label", {}, "Name of this SilentFiles, shown in the browser tab", instance)],
      action: "Save",
      async run() {
        await postJson("/api/account/names", { owner: owner.value, instance: instance.value });
        dispatchEvent(new CustomEvent("named", { detail: instance.value.trim() }));
        draw();
      },
    });
  };
  return [
    setting("Names", [now.owner, now.instance].filter(Boolean).join(", ") || "Not set.", key("Change names", changeNames)),
    setting("Email", now.email || "Not set. Signing in asks only for the password.", key(now.email ? "Change email" : "Add email", changeEmail)),
    setting("Password", "Forgot it? Run silentfiles --reset-sign-in on the server.", key("Change password", changePassword)),
    setting("This device", "End your session in this browser.", key("Sign out", signOut)),
  ];
}

function securityPart(now, draw) {
  const passkeyText = now.passkeys_possible
    ? "Sign in with your finger, face or PIN. No password, no code."
    : "Passkeys need HTTPS and a name. Open SilentFiles through an address like https://files.example.com to add one.";
  return [
    now.two_step
      ? setting(
          "Two-step sign-in",
          `On. ${now.recovery_codes} recovery ${now.recovery_codes === 1 ? "code" : "codes"} left.`,
          key("Set up again", () => setUpTwoStep(draw)),
          key("Turn off", () =>
            locked("Turn off two-step sign-in?", "After this, your password alone is enough to sign in.", "Turn off", async (password) => {
              await postJson("/api/account/two-step/off", { password });
              draw();
            }),
          ),
        )
      : setting("Two-step sign-in", "Off. Asks for a code from an authenticator app after your password.", key("Set up", () => setUpTwoStep(draw), { class: "primary" })),
    setting("Passkeys", passkeyText, now.passkeys_possible && canPasskey() && key([icon("passkey"), "Add a passkey"], () => addPasskey(draw), { class: "primary" })),
    now.passkeys.length > 0 &&
      h(
        "ul",
        { class: "devices" },
        now.passkeys.map((passkey) =>
          h(
            "li",
            {},
            h("div", {}, h("strong", {}, passkey.name), h("p", {}, `For ${passkey.site}. Added ${days.format(passkey.added * 1000)}, ${passkey.used ? `last used ${when(passkey.used)}` : "not used yet"}.`)),
            key("Remove", () =>
              ask({
                title: `Remove ${passkey.name}?`,
                text: "This passkey can no longer sign in. Delete it from your device too.",
                action: "Remove",
                danger: true,
                run: async () => (await call("DELETE", `/api/account/passkey?id=${passkey.id}`), draw()),
              }),
            { "aria-label": `Remove ${passkey.name}` }),
          ),
        ),
      ),
    setting(
      "Signed-in devices",
      `${now.sessions.length === 1 ? "Only this device is" : `${now.sessions.length} devices are`} signed in.`,
      now.sessions.length > 1 && key("Sign out all others", async () => (await call("DELETE", "/api/account/device"), draw())),
      h("a", { class: "key", href: "/access", "data-page": "access" }, face("Access log")),
    ),
    h(
      "ul",
      { class: "devices" },
      now.sessions.map((session) =>
        h(
          "li",
          {},
          h("div", {}, h("strong", {}, session.device, session.this && " (this one)"), h("p", {}, [session.address, session.place].filter(Boolean).join(", "), `. ${session.how}, ${when(session.since)}.`)),
          !session.this && key("Sign out", async () => (await call("DELETE", `/api/account/device?id=${session.id}`), draw()), { "aria-label": `Sign out ${session.device}` }),
        ),
      ),
    ),
    !now.places &&
      setting(
        "Countries in the access log",
        "Downloads a free list from db-ip.com, about 4 MB. Addresses are looked up on your server and never sent away.",
        key("Download list", async (event) => {
          const button = event.currentTarget;
          button.setAttribute("aria-busy", "true");
          try {
            await call("POST", "/api/places");
            toast("Done. New entries show the country.");
            draw();
          } catch (problem) {
            toast(problem.message, undefined, "error");
          } finally {
            button.removeAttribute("aria-busy");
          }
        }),
      ),
  ].filter(Boolean);
}

function qr(rows) {
  const path = rows.map((row, y) => [...row].map((dark, x) => (dark === "1" ? `M${x + 4} ${y + 4}h1v1h-1z` : "")).join("")).join("");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${rows.length + 8} ${rows.length + 8}`);
  svg.setAttribute("class", "qr");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "QR code for your authenticator app");
  const dots = document.createElementNS("http://www.w3.org/2000/svg", "path");
  dots.setAttribute("d", path);
  svg.append(dots);
  return svg;
}

async function setUpTwoStep(draw, known) {
  let setup;
  const unlocked = known ? (setup = await json(postJson("/api/account/two-step", { password: known }))) : await locked("Set up two-step sign-in", "You need an authenticator app on your phone. Any of them works.", "Continue", async (password) => {
    setup = await json(postJson("/api/account/two-step", { password }));
  });
  if (!unlocked) return;
  let codes;
  const confirmed = await ask({
    title: "Scan this with your app",
    before: [
      qr(setup.rows),
      h("details", {}, h("summary", {}, "Can't scan it?"), h("p", {}, "Type this key into the app: ", h("code", {}, setup.secret.match(/.{1,4}/g).join(" "))), h("p", {}, h("a", { href: setup.link }, "Open it in an app on this device"))),
    ],
    field: { label: "Then type the 6 digits it shows", mode: "numeric", autocomplete: "one-time-code" },
    action: "Turn on",
    run: async (code) => ({ codes } = await json(postJson("/api/account/two-step/confirm", { ticket: setup.ticket, code: code.replace(/\s/g, "") }))),
  });
  if (!confirmed) return;
  draw();
  const text = codes.join("\n");
  await ask({
    title: "Save your recovery codes",
    text: "Each one signs you in once when you don't have your phone. They are shown only now.",
    content: [
      h("pre", { class: "codes" }, text),
      h("div", { class: "actions" }, plain("Copy", async (event) => {
        const button = event.currentTarget;
        try {
          await navigator.clipboard.writeText(text);
          button.textContent = "Copied";
        } catch {
          getSelection().selectAllChildren(button.closest("form").querySelector(".codes"));
          button.textContent = "Selected. Copy it with your keyboard.";
        }
      }, { class: "link" }), h("a", { class: "link", href: `data:text/plain,${encodeURIComponent(`SilentFiles recovery codes\n\n${text}\n`)}`, download: "silentfiles-recovery-codes.txt" }, "Save as a file")),
    ],
    action: "I saved them",
    only: true,
  });
}

async function addPasskey(draw, known) {
  let setup;
  const open = async (password) => (setup = await json(postJson("/api/account/passkey", { password })));
  const text = "Your browser then asks where to keep it.";
  // A press has to come first: some browsers make no passkey without one.
  const unlocked = known ? await ask({ title: "Add your passkey", text, action: "Continue", run: () => open(known) }) : await locked("Add a passkey", text, "Continue", open);
  if (!unlocked) return;
  try {
    const credential = await withPasskey("create", setup.options);
    const now = await json(call("GET", "/api/account"));
    const name = now.sessions.find((session) => session.this)?.device ?? "Passkey";
    await postJson("/api/account/passkey/confirm", { ticket: setup.ticket, name, credential });
    toast("Passkey added. Use it the next time you sign in.");
  } catch (problem) {
    toast(problem.message, undefined, "error");
  }
  draw();
}

/** What the owner chose during the setup, with the password they typed a moment ago */
export const protect = ({ first, password: known }) =>
  (first === "passkey" ? addPasskey : setUpTwoStep)(() => {}, known).catch((problem) => toast(problem.message, undefined, "error"));

// The access log

export async function accessSheet() {
  const entries = await json(call("GET", "/api/access"));
  let only = "all";
  const list = h("ol", { class: "log" });
  const draw = () => {
    const shown = entries.filter((entry) => only === "all" || !entry.allowed);
    list.replaceChildren(
      ...(shown.length
        ? shown.map((entry) =>
            h(
              "li",
              { "data-state": entry.allowed ? "done" : "failed" },
              h("span", { class: "state" }, entry.allowed ? "Allowed" : "Refused"),
              h("div", {}, h("p", {}, h("strong", {}, entry.event)), h("p", {}, [entry.address, entry.place, entry.device].filter(Boolean).join(", ")), h("p", { class: "when" }, h("time", { datetime: new Date(entry.time * 1000).toISOString() }, when(entry.time)))),
            ),
          )
        : [h("li", { class: "note" }, "Nobody was refused.")]),
    );
  };
  const tabs = h("div", { class: "actions" }, [["all", "Everything"], ["refused", "Refused"]].map(([value, label]) => key(label, () => ((only = value), mark(), draw()), { "data-value": value })));
  const mark = () => tabs.querySelectorAll("[data-value]").forEach((tab) => tab.setAttribute("aria-pressed", tab.dataset.value === only));
  mark();
  draw();
  return [h("header", {}, h("h1", { tabindex: "-1" }, "Access log"), tabs), list];
}
