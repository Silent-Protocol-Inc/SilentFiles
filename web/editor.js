// The code editor. Built into dist/editor.js by `deno task build`.
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  HighlightStyle,
  LanguageDescription,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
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

/** `line` is where it opens. Returns a function that gives the current text, with the line endings the file came with. */
export async function openEditor({ parent, text, name, settings, line, onChange, onSave }) {
  const language = await LanguageDescription.matchFilename(languages, name)?.load();
  const windowsEndings = text.includes("\r\n") && !/(^|[^\r])\n/.test(text);
  // Reading the text for its colors and drawing it are each quick. In one go they would hold up a press.
  const state = EditorState.create({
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
      settings.numbers ? [lineNumbers(), foldGutter()] : [],
      settings.activeLine ? [highlightActiveLine(), highlightActiveLineGutter()] : [],
      settings.brackets ? bracketMatching() : [],
      settings.closeBrackets ? closeBrackets() : [],
      settings.suggest ? autocompletion() : [],
      settings.spaces ? highlightWhitespace() : [],
      settings.wrap ? EditorView.lineWrapping : [],
      settings.syntax ? syntaxHighlighting(colors) : [],
      theme,
      EditorView.contentAttributes.of({ "aria-label": `Contents of ${name}` }),
      EditorView.updateListener.of((update) => update.docChanged && onChange()),
      language ?? [],
    ],
  });
  await new Promise((done) => setTimeout(done));
  const view = new EditorView({ parent, state });
  // The first picture is drawn with guessed line heights. It stays hidden for the one frame until they are measured.
  view.dom.style.visibility = "hidden";
  view.requestMeasure({ read() {}, write: () => (view.dom.style.visibility = "") });
  if (line) {
    const { from } = view.state.doc.line(Math.min(line, view.state.doc.lines));
    view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "center" }) });
    view.focus();
  }
  return () => view.state.sliceDoc();
}
