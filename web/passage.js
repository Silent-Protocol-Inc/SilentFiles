// Cloudflare checks a visitor again after a time that is set there. An open page can't pass that check by itself: its requests are
// refused until a page is loaded anew. So this page loads again as soon as that happens, unless something would be lost.
import { problemCard } from "./activity.js";
import { h } from "./dom.js";

const MARK = "checked-at";
/** A check that comes back at once would load the page for ever. */
const SHORTEST = 120_000; // milliseconds

/** `isBusy` says whether loading again would interrupt something. The connection is looked at every 30 seconds, so it is asked again. */
export function watchPassage(isBusy) {
  let card;
  addEventListener("passage", ({ detail: open }) => {
    if (open) return card && (card.remove(), (card = undefined));
    if (window !== top) return; // The page around the panes does it for all of them.
    const last = Number(sessionStorage.getItem(MARK));
    if (!isBusy() && Date.now() - last > SHORTEST) {
      sessionStorage.setItem(MARK, Date.now());
      return location.reload();
    }
    card ??= problemCard("Cloudflare wants to check your connection again", [
      "Nothing is lost. ",
      h("a", { href: "/shortcuts", target: "_blank", rel: "noopener" }, "Pass the check in a new tab"),
      ", then go on here.",
    ]);
  });
}
