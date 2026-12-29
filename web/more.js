// The places that are not needed every day: a page of its own on phones, a line of links above the settings elsewhere.
import { h, icon } from "./dom.js";

/** Page, icon, title and what is there */
const PLACES = [
  ["shares", "link", "Shared links", "Every link you gave out, and how often it was opened"],
  ["servers", "server", "Other servers", "Folders on other machines, shown next to your own"],
  ["access", "shield", "Access log", "Who signed in, who was refused, and from where"],
  ["activity", "clock", "Activity", "What was copied, moved, shared and deleted"],
  ["shortcuts", "keyboard", "Keyboard shortcuts", "What the keyboard can do"],
  ["about", "info", "About and updates", "The version, and a check for a newer one"],
  ["roadmap", "flag", "Roadmap", "What comes next"],
];

const link = (page, props, ...content) => h("a", { href: `/${page}`, "data-page": page, ...props }, content);

/** The page: one line for each place, large enough for a thumb. */
export function moreSheet({ signOut }) {
  const line = (name, title, about) => [h("span", { class: "chip" }, icon(name)), h("span", {}, h("strong", {}, title), h("small", {}, about))];
  return [
    h("header", {}, h("h1", { tabindex: "-1" }, "More")),
    h(
      "ul",
      { class: "places-more" },
      PLACES.map(([page, name, title, about]) => h("li", { "data-place": page }, link(page, { "aria-label": title }, line(name, title, about)))),
      h("li", { class: "out" }, h("button", { type: "button", "aria-label": "Sign out", onclick: signOut }, line("leave", "Sign out", "Only on this device"))),
    ),
  ];
}

/** The same places as links in one line. Activity has its own key next to the television. */
export const moreKeys = () =>
  h("nav", { class: "elsewhere", "aria-label": "More pages" }, PLACES.filter(([page]) => page !== "activity").map(([page, name, title]) => link(page, {}, icon(name), h("span", {}, title))));
