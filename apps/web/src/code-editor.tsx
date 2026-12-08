import { useEffect, useRef } from "react";
import { EditorView, basicSetup } from "codemirror";
import { Compartment, EditorState } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { oneDark } from "@codemirror/theme-one-dark";

/**
 * The code editor of the Files page: syntax highlighting chosen from the file
 * name (each language loads only when a file needs it), line numbers, search
 * (Ctrl/Cmd+F), Tab to indent and Ctrl/Cmd+S to save. Press Escape, then Tab,
 * to move focus out of the editor.
 */
export default function CodeEditor({
  path,
  value,
  readOnly,
  onChange,
  onSave,
}: {
  path: string;
  value: string;
  readOnly: boolean;
  onChange: (value: string) => void;
  onSave: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(undefined);
  // The editor is created once per file; these always see the latest props.
  const handlers = useRef({ onChange, onSave });
  handlers.current = { onChange, onSave };
  const locked = useRef(new Compartment());

  useEffect(() => {
    if (!host.current) return;
    const language = new Compartment();
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          keymap.of([
            {
              key: "Mod-s",
              preventDefault: true,
              run: () => (handlers.current.onSave(), true),
            },
            indentWithTab,
          ]),
          language.of([]),
          locked.current.of(EditorState.readOnly.of(readOnly)),
          ...(document.documentElement.dataset.theme === "light"
            ? []
            : [oneDark]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged)
              handlers.current.onChange(update.state.doc.toString());
          }),
          EditorView.contentAttributes.of({
            "aria-label": `Contents of ${path}`,
          }),
        ],
      }),
    });
    view.current = editor;
    let current = true;
    void LanguageDescription.matchFilename(languages, path.split("/").pop()!)
      ?.load()
      .then((support) => {
        if (current)
          editor.dispatch({ effects: language.reconfigure(support) });
      })
      .catch(() => undefined);
    return () => {
      current = false;
      editor.destroy();
      view.current = undefined;
    };
  }, [path]);
  // Text set from outside (Discard, Reload) replaces the document.
  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.doc.toString() !== value)
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: value },
      });
  }, [value]);
  useEffect(() => {
    view.current?.dispatch({
      effects: locked.current.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);
  return <div ref={host} className="code-editor" />;
}
