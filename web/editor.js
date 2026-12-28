// The code editor. Built into dist/editor.js by `deno task build`.
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, selectAll, toggleComment, undo } from "@codemirror/commands";
import {
  HighlightStyle,
  LanguageDescription,
  bracketMatching,
  ensureSyntaxTree,
  foldAll,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
  unfoldAll,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { findNext, findPrevious, gotoLine, highlightSelectionMatches, openSearchPanel, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  highlightWhitespace,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";

export { formatted } from "./markdown.js";

const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "var(--editor-size)", color: "var(--text)", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: '"IBM Plex Mono", ui-monospace, monospace', lineHeight: "1.6" },
  ".cm-content": { caretColor: "var(--text)", paddingBottom: "40vh" },
  ".cm-cursor": { borderLeftColor: "var(--text)" },
  ".cm-gutters": { color: "var(--muted)", backgroundColor: "var(--sheet)", border: "none" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "var(--hover)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-selectionMatch":
    { backgroundColor: "var(--select)" },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "var(--select)", outline: "1px solid var(--muted)" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { color: "var(--text)", backgroundColor: "var(--select)" },
  ".cm-panels, .cm-tooltip": { color: "var(--text)", backgroundColor: "var(--sheet)", borderColor: "var(--line)" },
  ".cm-searchMatch": { backgroundColor: "var(--select)", outline: "1px solid var(--control)" },
  ".cm-searchMatch-selected": { outlineWidth: "2px" },
  ".cm-textfield": { color: "var(--text)", backgroundColor: "var(--sheet)", borderColor: "var(--field)", fontSize: "1rem" },
  ".cm-button": { color: "var(--text)", background: "var(--hover)", borderColor: "var(--field)" },
});

const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.tagName, tags.heading], color: "var(--code-keyword)", fontWeight: "600" },
  { tag: [tags.string, tags.regexp, tags.link], color: "var(--code-string)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.meta], color: "var(--code-value)" },
  { tag: [tags.typeName, tags.className, tags.attributeName, tags.propertyName], color: "var(--code-name)" },
  { tag: tags.comment, color: "var(--muted)", fontStyle: "italic" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
]);

/** Text to read and write in, without the marks that help with code. */
const words = EditorView.theme({
  ".cm-scroller": { fontFamily: "var(--body)", lineHeight: "1.7" },
  ".cm-content": { maxWidth: "74ch", margin: "0 auto", padding: "1.25rem 1rem 40vh" },
  ".cm-line": { padding: "0 .25rem" },
});
/** How it looks and whether it can be changed. Both can change while a document is open. */
const look = new Compartment();
const lock = new Compartment();
const looks = (settings, plain, numberOf) => [
  settings.numbers ? [lineNumbers(numberOf && { formatNumber: numberOf }), foldGutter()] : [],
  settings.wrap ? EditorView.lineWrapping : [],
  (settings.activeLine && !plain) || settings.found ? [highlightActiveLine(), highlightActiveLineGutter()] : [],
  plain ? words : [],
];
const locks = (locked) => [EditorState.readOnly.of(locked), EditorView.editable.of(true)];

/**
 * The state of one document. `plain` is text without code, `locked` can only be read, `numberOf` names the lines.
 * `calls` are onChange(state), onMove(state) and onSave().
 */
export async function createDocument({ text, name, settings, plain = false, locked = false, numberOf }, { onChange, onMove, onSave }) {
  const language = plain ? undefined : await LanguageDescription.matchFilename(languages, name)?.load();
  const windowsEndings = text.includes("\r\n") && !/(^|[^\r])\n/.test(text);
  return EditorState.create({
    doc: text,
    extensions: [
      EditorState.lineSeparator.of(windowsEndings ? "\r\n" : "\n"),
      keymap.of([{ key: "Mod-s", run: () => (onSave(), true) }, indentWithTab]),
      keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap]),
      history(),
      drawSelection(),
      dropCursor(),
      highlightSpecialChars(),
      highlightSelectionMatches(),
      indentOnInput(),
      EditorState.tabSize.of(Number(settings.indent)),
      indentUnit.of(settings.tabs ? "\t" : " ".repeat(Number(settings.indent))),
      settings.brackets && !plain ? bracketMatching() : [],
      settings.closeBrackets && !plain ? closeBrackets() : [],
      settings.suggest && !plain ? autocompletion() : [],
      settings.spaces ? highlightWhitespace() : [],
      settings.syntax ? syntaxHighlighting(colors) : [],
      look.of(looks(settings, plain, numberOf)),
      lock.of(locks(locked)),
      theme,
      EditorView.contentAttributes.of({ "aria-label": `Contents of ${name}` }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) onChange?.(update.state);
        else if (update.selectionSet) onMove?.(update.state);
      }),
      language ?? [],
    ],
  });
}

const COMMANDS = { undo, redo, selectAll, toggleComment, find: openSearchPanel, findNext, findPrevious, line: gotoLine, fold: foldAll, unfold: unfoldAll };

/** The one editor on the page. Each document keeps its own state. */
export function createEditor(parent) {
  let view;
  const center = (line) => {
    const { from } = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines));
    view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "center" }) });
  };
  return {
    /** `scroll` is where it was left, `line` where it opens. */
    show(state, { scroll, line } = {}) {
      const focused = view?.hasFocus;
      if (view?.state !== state) {
        // A queued completion from the old view may still run after it is destroyed.
        // Give it no access to the new document's state.
        view?.destroy();
        view = new EditorView({ parent, state });
      }
      if (focused) view.focus();
      // The first picture is drawn with guessed line heights. It stays hidden for the one frame until they are measured.
      view.dom.style.visibility = "hidden";
      const seen = view;
      view.requestMeasure({ read() {}, write: () => (seen.dom.style.visibility = "") });
      if (scroll) view.dispatch({ effects: scroll });
      if (line) center(line);
    },
    leave: () => ({ state: view.state, scroll: view.scrollSnapshot() }),
    get state() {
      return view.state;
    },
    center,
    run: (name) => (view.focus(), COMMANDS[name](view)),
    change: (changes) => view.dispatch({ changes, userEvent: "input" }),
    dress: (settings, plain, numberOf) => view.dispatch({ effects: look.reconfigure(looks(settings, plain, numberOf)) }),
    lock: (locked) => view.dispatch({ effects: lock.reconfigure(locks(locked)) }),
    focus: () => view.focus(),
    /** The place on the page has another size. */
    measure: () => view?.requestMeasure(),
  };
}

/** The current text, with the line endings the file came with */
export const textOf = (state) => state.sliceDoc();
/** The same document with another text, as one change that can be undone */
export const withText = (state, text) => state.update({ changes: { from: 0, to: state.doc.length, insert: state.toText(text) } }).state;

/** The line of the first mistake in the syntax, where the language knows any */
export function mistake(state) {
  let line;
  ensureSyntaxTree(state, state.doc.length, 200)?.iterate({
    enter(node) {
      if (line === undefined && node.type.isError) line = state.doc.lineAt(node.from).number;
      return line === undefined;
    },
  });
  return line;
}

/** JSON with one value on each line. Numbers and texts stay letter for letter as they are. */
export function tidyJson(text, unit) {
  const parts = text.match(/"(?:\\.|[^"\\])*"|[{}[\],:]|[^\s{}[\],:"]+/g) ?? [];
  let out = "";
  let deep = 0;
  const line = () => `\n${unit.repeat(deep)}`;
  parts.forEach((part, i) => {
    if (part === "}" || part === "]") out += parts[--deep, i - 1] === { "}": "{", "]": "[" }[part] ? part : line() + part;
    else if (part === ",") out += part + line();
    else if (part === ":") out += ": ";
    else out += part;
    if (part === "{" || part === "[") deep++, (out += parts[i + 1] === "}" || parts[i + 1] === "]" ? "" : line());
  });
  return `${out}\n`;
}

/** A small editor for the settings page */
export async function openEditor({ parent, text, name, settings }) {
  createEditor(parent).show(await createDocument({ text, name, settings }, { onSave() {} }));
}
