import {
  autocompletion,
  completionKeymap,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { keymap } from "@codemirror/view";
import type { EditorView } from "@codemirror/view";
import { Prec } from "@codemirror/state";

// A note's name without its folder or .md (as vaultSync's noteTitle; not
// imported from there, which would bring the server client along).
function noteTitle(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
}

// Typing [[ and two characters suggests notes to link to. Picking one
// writes its name and closes the link: [[Note]]. A name used by more than
// one note is written with its folder, so the link leads to the right one.

const MIN_CHARS = 2;
// What's been typed since an open [[ on this line, up to the cursor.
const OPEN_LINK = /\[\[[^\]\n|#]*$/;

export function linkOptions(paths: string[]): Completion[] {
  const count = new Map<string, number>();
  for (const path of paths) {
    const title = noteTitle(path);
    count.set(title, (count.get(title) ?? 0) + 1);
  }
  return paths.map((path) => {
    const title = noteTitle(path);
    const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    const target = (count.get(title) ?? 0) > 1 ? path.replace(/\.md$/i, "") : title;
    return {
      label: title,
      detail: folder || undefined,
      type: "text",
      // What goes between the brackets.
      info: target,
      apply: (view: EditorView, _completion: Completion, from: number, to: number) => {
        // Close the link unless it already is ("]]" right after the cursor).
        const closed = view.state.sliceDoc(to, to + 2) === "]]";
        const insert = closed ? target : `${target}]]`;
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + target.length + 2 },
          userEvent: "input.complete",
        });
      },
    };
  });
}

// The suggestions for the text before the cursor, or null when it isn't an
// open link with at least two characters typed.
export function linkSource(getPaths: () => string[]) {
  let cachedFor: string[] | null = null;
  let cached: Completion[] = [];

  return function source(context: CompletionContext): CompletionResult | null {
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    const open = OPEN_LINK.exec(before);
    if (!open) return null;
    const typed = open[0].slice(2);
    if (typed.trim().length < MIN_CHARS) return null;
    const paths = getPaths();
    if (paths !== cachedFor) {
      cachedFor = paths;
      cached = linkOptions(paths);
    }
    return {
      from: context.pos - typed.length,
      options: cached,
      // Keep filtering as long as the link stays open on this line.
      validFor: /^[^\]\n|#]*$/,
    };
  };
}

export function linkCompletion(getPaths: () => string[]) {
  return [
    autocompletion({
      override: [linkSource(getPaths)],
      icons: false,
      // The default keys include Ctrl+Space, which asks Mirror instead.
      defaultKeymap: false,
      maxRenderedOptions: 30,
    }),
    Prec.highest(keymap.of(completionKeymap.filter((binding) => binding.key !== "Ctrl-Space"))),
  ];
}
