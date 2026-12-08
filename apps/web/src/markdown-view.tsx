import { useEffect, useMemo, useRef } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";

/** `docs/guide/../img/a.png` → `docs/img/a.png`; undefined if it leaves the project. */
export function resolvePath(from: string, target: string) {
  const parts = target.startsWith("/")
    ? []
    : from.split("/").slice(0, -1).filter(Boolean);
  for (const part of target.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return undefined;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
}

const slug = (text: string) =>
  text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-");
const external = (value: string) => /^[a-z][a-z0-9+.-]*:|^\/\//i.test(value);

let diagrams = 0;

/**
 * A project's Markdown, rendered. The text is untrusted (it comes from the
 * project folder): the HTML is sanitized, images load only from the project
 * itself, and Mermaid diagrams are drawn in its strict mode.
 */
export function MarkdownView({
  projectId,
  path,
  text,
  onOpen,
}: {
  projectId: string;
  path: string;
  text: string;
  /** Open another file of the project (a relative link was followed). */
  onOpen: (path: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const html = useMemo(
    () =>
      DOMPurify.sanitize(marked.parse(text, { gfm: true, async: false }), {
        FORBID_TAGS: ["style", "form", "input", "button", "iframe", "object"],
        FORBID_ATTR: ["style", "srcset"],
      }),
    [text],
  );
  useEffect(() => {
    const shown = box.current;
    if (!shown) return;
    // Prepare everything in a template first: nothing in it loads or runs
    // until it is on the page, so remote images are never even requested.
    const template = document.createElement("template");
    template.innerHTML = html;
    const root = template.content;
    let current = true;
    const used = new Set<string>();
    for (const heading of root.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
      let id = slug(heading.textContent || "") || "section";
      for (let n = 1; used.has(id); n++)
        id = `${slug(heading.textContent || "")}-${n}`;
      used.add(id);
      heading.id = `doc-${id}`;
    }
    for (const image of root.querySelectorAll("img")) {
      const source = image.getAttribute("src") || "";
      const inside = external(source)
        ? undefined
        : resolvePath(path, decodeURI(source.split(/[?#]/)[0]));
      if (inside !== undefined) {
        image.src = `/api/projects/${encodeURIComponent(projectId)}/files/image?path=${encodeURIComponent(inside)}`;
        image.loading = "lazy";
        continue;
      }
      // Images from other sites are not loaded; show what they are instead.
      const note = document.createElement("span");
      note.className = "doc-remote-image";
      note.textContent = image.alt || "image";
      note.title = `Not loaded from another site: ${source}`;
      image.replaceWith(note);
    }
    for (const link of root.querySelectorAll("a")) {
      const target = link.getAttribute("href") || "";
      if (target.startsWith("#")) {
        link.addEventListener("click", (event) => {
          event.preventDefault();
          shown
            .querySelector(
              `#${CSS.escape(`doc-${slug(decodeURIComponent(target.slice(1)))}`)}`,
            )
            ?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      } else if (external(target)) {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      } else {
        const inside = resolvePath(path, decodeURI(target.split(/[?#]/)[0]));
        link.addEventListener("click", (event) => {
          event.preventDefault();
          if (inside) onOpen(inside);
        });
      }
    }
    shown.replaceChildren(root);
    const charts = [
      ...shown.querySelectorAll<HTMLElement>("pre > code.language-mermaid"),
    ];
    if (charts.length)
      void import("mermaid").then(async ({ default: mermaid }) => {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme:
            document.documentElement.dataset.theme === "light"
              ? "default"
              : "dark",
        });
        for (const code of charts) {
          if (!current) return;
          const holder = document.createElement("div");
          holder.className = "doc-diagram";
          try {
            const { svg } = await mermaid.render(
              `doc-diagram-${++diagrams}`,
              code.textContent || "",
            );
            if (!current) return;
            holder.innerHTML = svg;
            code.parentElement?.replaceWith(holder);
          } catch (error) {
            // Leave the source visible, with the reason it could not be drawn.
            const note = document.createElement("p");
            note.className = "error-text";
            note.textContent = `This diagram could not be drawn: ${(error as Error).message.split("\n")[0]}`;
            code.parentElement?.before(note);
          }
        }
      });
    return () => {
      current = false;
    };
  }, [html, path, projectId, onOpen]);
  return <div ref={box} className="doc-body" />;
}
