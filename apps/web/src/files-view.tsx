import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ChevronDown,
  ChevronRight,
  FilePlus,
  FileText,
  Folder,
} from "lucide-react";
import { studioRequest } from "./director.js";
import { MarkdownView } from "./markdown-view.js";
import "./files-view.css";

type Entry = {
  name: string;
  path: string;
  kind: "folder" | "file";
  size?: number;
};
type Opened = {
  path: string;
  size: number;
  image: boolean;
  text?: string;
  digest?: string;
  editable?: boolean;
  binary?: boolean;
  tooLarge?: boolean;
};
const isMarkdown = (path: string) => /\.(md|markdown|mdx)$/i.test(path);
const size = (bytes = 0) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

// The editor and its language packs load only when a file is opened for editing.
const CodeEditor = lazy(() => import("./code-editor.js"));

/**
 * Browse the project's files, read its README and other Markdown rendered
 * (with Mermaid diagrams), and make quick edits.
 */
export function FilesView({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}) {
  const [folders, setFolders] = useState<Record<string, Entry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [file, setFile] = useState<Opened>();
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<"read" | "edit">("read");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const api = `/projects/${encodeURIComponent(projectId)}`;
  const changed = file?.text !== undefined && draft !== file.text;
  const dirty = useRef(false);
  dirty.current = changed;

  const loadFolder = useCallback(
    (dir: string) =>
      studioRequest<Entry[]>(`${api}/files?dir=${encodeURIComponent(dir)}`)
        .then((entries) => setFolders((all) => ({ ...all, [dir]: entries })))
        .catch((e) => setNotice((e as Error).message)),
    [api],
  );
  const open = useCallback(
    async (path: string, force = false) => {
      if (
        !force &&
        dirty.current &&
        !window.confirm("Discard your unsaved changes to this file?")
      )
        return;
      setNotice("");
      try {
        const value = await studioRequest<Opened>(
          `${api}/files/content?path=${encodeURIComponent(path)}`,
        );
        setFile(value);
        setDraft(value.text ?? "");
        setMode(isMarkdown(path) ? "read" : "edit");
        // Show where the file is in the tree.
        const parents = path.split("/").slice(0, -1);
        const dirs = parents.map((_, i) => parents.slice(0, i + 1).join("/"));
        setExpanded((old) => new Set([...old, ...dirs]));
        for (const dir of dirs) void loadFolder(dir);
      } catch (e) {
        setNotice((e as Error).message);
      }
    },
    [api, loadFolder],
  );

  useEffect(() => {
    setFolders({});
    setExpanded(new Set());
    setFile(undefined);
    setDraft("");
    dirty.current = false;
    void loadFolder("");
    // Land on the README when the project has one.
    void studioRequest<string[]>(`${api}/docs`)
      .then((docs) => {
        const readme = docs.find((doc) => /^readme\./i.test(doc)) ?? docs[0];
        if (readme) void open(readme, true);
      })
      .catch(() => undefined);
  }, [projectId]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const save = async () => {
    if (!file?.digest || !changed || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const saved = await studioRequest<{ digest: string; size: number }>(
        `${api}/files/content`,
        { path: file.path, text: draft, expectedDigest: file.digest },
      );
      setFile({ ...file, text: draft, digest: saved.digest, size: saved.size });
      setNotice("Saved.");
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** Reload the folders that are open, after files were added or removed. */
  const refreshTree = () => {
    void loadFolder("");
    for (const dir of expanded) void loadFolder(dir);
  };
  const operate = async (
    body: { op: "create" | "rename" | "delete"; path: string; to?: string },
    after: (path: string) => void,
  ) => {
    setBusy(true);
    setNotice("");
    try {
      const result = await studioRequest<{ path: string }>(
        `${api}/files/op`,
        body,
      );
      refreshTree();
      after(result.path);
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const folderOf = (path = "") => path.split("/").slice(0, -1).join("/");
  const createFile = () => {
    const folder = folderOf(file?.path);
    const path = window.prompt(
      "Path of the new file, inside the project:",
      folder ? `${folder}/` : "",
    );
    if (path?.trim())
      void operate({ op: "create", path: path.trim() }, (created) =>
        open(created),
      );
  };
  const renameFile = () => {
    if (!file) return;
    if (changed) return setNotice("Save or discard your changes first.");
    const to = window.prompt("New path for this file:", file.path);
    if (to?.trim() && to.trim() !== file.path)
      void operate({ op: "rename", path: file.path, to: to.trim() }, (moved) =>
        open(moved, true),
      );
  };
  const deleteFile = () => {
    if (
      !file ||
      !window.confirm(
        `Delete ${file.path}? This removes the file from the project folder. If it was never committed, it can't be brought back.`,
      )
    )
      return;
    void operate({ op: "delete", path: file.path }, () => {
      dirty.current = false;
      setFile(undefined);
      setDraft("");
      setNotice("Deleted.");
    });
  };

  const tree = (dir: string, depth: number): React.ReactNode =>
    (folders[dir] || []).map((entry) =>
      entry.kind === "folder" ? (
        <li key={entry.path}>
          <button
            type="button"
            className="file-row"
            style={{ paddingLeft: 8 + depth * 14 }}
            aria-expanded={expanded.has(entry.path)}
            onClick={() => {
              const next = new Set(expanded);
              if (next.has(entry.path)) next.delete(entry.path);
              else {
                next.add(entry.path);
                if (!folders[entry.path]) void loadFolder(entry.path);
              }
              setExpanded(next);
            }}
          >
            {expanded.has(entry.path) ? (
              <ChevronDown size={13} />
            ) : (
              <ChevronRight size={13} />
            )}
            <Folder size={14} />
            <span>{entry.name}</span>
          </button>
          {expanded.has(entry.path) && <ul>{tree(entry.path, depth + 1)}</ul>}
        </li>
      ) : (
        <li key={entry.path}>
          <button
            type="button"
            className={
              file?.path === entry.path ? "file-row selected" : "file-row"
            }
            style={{ paddingLeft: 8 + depth * 14 + 13 }}
            aria-current={file?.path === entry.path ? "true" : undefined}
            onClick={() => void open(entry.path)}
          >
            <FileText size={14} />
            <span>{entry.name}</span>
          </button>
        </li>
      ),
    );

  return (
    <div className="files-view">
      <nav className="file-tree" aria-label={`Files in ${projectName}`}>
        <button
          type="button"
          className="file-row file-new"
          disabled={busy}
          onClick={createFile}
        >
          <FilePlus size={14} />
          <span>New file…</span>
        </button>
        <ul>{tree("", 0)}</ul>
        {folders[""]?.length === 0 && (
          <p className="subtle">This folder is empty.</p>
        )}
      </nav>
      <section className="file-pane" aria-label="File">
        {!file && (
          <p className="subtle">
            {notice || "Choose a file on the left to read or edit it."}
          </p>
        )}
        {file && (
          <>
            <header className="file-head">
              <code>{file.path}</code>
              <span className="subtle">
                {size(file.size)}
                {changed ? " · unsaved changes" : ""}
              </span>
              <span className="file-actions">
                {isMarkdown(file.path) && file.text !== undefined && (
                  <button
                    type="button"
                    className="button"
                    onClick={() => setMode(mode === "read" ? "edit" : "read")}
                  >
                    {mode === "read" ? "Edit" : "Preview"}
                  </button>
                )}
                {file.text !== undefined && (
                  <>
                    <button
                      type="button"
                      className="button primary"
                      disabled={busy || !changed || !file.editable}
                      title="Save (Ctrl/Cmd+S)"
                      onClick={() => void save()}
                    >
                      {busy ? "Saving…" : "Save"}
                    </button>
                    <button
                      type="button"
                      className="button"
                      disabled={busy || !changed}
                      onClick={() => setDraft(file.text!)}
                    >
                      Discard
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() => void open(file.path)}
                >
                  Reload
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={renameFile}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={deleteFile}
                >
                  Delete
                </button>
              </span>
            </header>
            {notice && <p role="status">{notice}</p>}
            {file.text !== undefined && file.editable === false && (
              <p className="subtle">
                Part of this file looks like a credential and is hidden, so it
                can't be edited here.
              </p>
            )}
            {file.image ? (
              <img
                className="file-image"
                alt={file.path}
                src={`/api${api}/files/image?path=${encodeURIComponent(file.path)}`}
              />
            ) : file.tooLarge ? (
              <p className="subtle">
                This file is larger than 1 MB and isn't shown here.
              </p>
            ) : file.binary ? (
              <p className="subtle">This is a binary file.</p>
            ) : mode === "read" && isMarkdown(file.path) ? (
              <MarkdownView
                projectId={projectId}
                path={file.path}
                text={draft}
                onOpen={open}
              />
            ) : (
              <Suspense fallback={<p className="subtle">Loading editor…</p>}>
                <CodeEditor
                  path={file.path}
                  value={draft}
                  readOnly={!file.editable}
                  onChange={setDraft}
                  onSave={() => void save()}
                />
              </Suspense>
            )}
          </>
        )}
      </section>
    </div>
  );
}
