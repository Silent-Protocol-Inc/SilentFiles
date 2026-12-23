// Runs inside a previewed page and tells the console next to it what happens there.
(() => {
  const words = (value) => {
    if (typeof value === "string") return value;
    if (value instanceof Error) return value.stack?.includes(value.message) ? value.stack : `${value.name}: ${value.message}`;
    if (value instanceof Element) return value.cloneNode().outerHTML;
    if (typeof value === "function" || typeof value !== "object" || !value) return String(value);
    const seen = new WeakSet();
    const plain = (_, inner) => {
      if (typeof inner === "bigint") return `${inner}n`;
      if (typeof inner !== "object" || !inner) return inner;
      if (seen.has(inner)) return "[again]";
      seen.add(inner);
      return inner instanceof Map || inner instanceof Set ? [...inner] : inner;
    };
    try {
      return JSON.stringify(value, plain, 1).replace(/\n\s*/g, " ");
    } catch {
      return String(value);
    }
  };
  const tell = (kind, values) => parent.postMessage({ kind, text: values.map(words).join(" ").slice(0, 20000) }, "*");
  for (const kind of ["log", "info", "warn", "error", "debug"]) {
    const original = console[kind];
    console[kind] = (...values) => (original.apply(console, values), tell(kind, values));
  }
  const short = (address) => decodeURIComponent(String(address).replace(/^.*\/live\/[^/]*\//, ""));
  addEventListener("error", (event) => {
    const { target, message, filename, lineno } = event;
    if (message) tell("error", [`${message} (${short(filename)}, line ${lineno})`]);
    else if (target.src || target.href) tell("error", [`Couldn't load ${short(target.src || target.href)}`]);
  }, true);
  addEventListener("unhandledrejection", (event) => tell("error", ["Unhandled:", event.reason]));
  addEventListener("securitypolicyviolation", (event) => tell("warn", [`Blocked: ${event.blockedURI}. Allow the internet for this preview to load it.`]));
  addEventListener("message", async (event) => {
    if (event.source !== parent || typeof event.data?.run !== "string") return;
    try {
      tell("result", [await (0, eval)(event.data.run)]);
    } catch (error) {
      tell("error", [error]);
    }
  });
  document.currentScript.remove();
  tell("start", []);
})();
