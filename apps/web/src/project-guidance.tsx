import { useEffect, useState } from "react";
import { studioRequest } from "./director.js";

type Guidance = {
  exists: boolean;
  markdown: string;
  digest: string;
  readChars: number;
};

/**
 * Edit the project's AGENTS.md: shared guidance every agent in this project
 * reads before its own role profile ("how we do things here").
 */
export function ProjectGuidance({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}) {
  const [saved, setSaved] = useState<Guidance>();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const load = async () => {
    const value = await studioRequest<Guidance>(
      `/projects/${encodeURIComponent(projectId)}/guidance`,
    );
    setSaved(value);
    setDraft(value.markdown);
  };
  useEffect(() => {
    setNotice("");
    void load().catch((e) => setNotice((e as Error).message));
  }, [projectId]);
  if (!saved) return <p className="subtle">{notice || "Loading…"}</p>;
  const changed = draft !== saved.markdown;
  const over = draft.length > saved.readChars;
  return (
    <div className="detail-content project-guidance">
      <p className="subtle">
        Every agent working in <strong>{projectName}</strong> reads this file (
        <code>AGENTS.md</code> in the project folder) before its own profile,
        and it takes precedence over the profile. Use it for conventions,
        commands to run, things to avoid.
        {!saved.exists && " The file doesn't exist yet; saving creates it."}
      </p>
      <textarea
        aria-label={`AGENTS.md for ${projectName}`}
        value={draft}
        disabled={busy}
        rows={14}
        spellCheck={false}
        placeholder={
          "# How we work here\n\n- Run `npm test` before finishing.\n- Use the existing components in src/ui.\n- Never edit generated files in dist/."
        }
        onChange={(e) => {
          setDraft(e.target.value);
          setNotice("");
        }}
      />
      <p className={over ? "error-text" : "subtle"}>
        {draft.length.toLocaleString("en-US")} characters
        {over
          ? ` · agents only read the first ${saved.readChars.toLocaleString("en-US")}; move the most important rules to the top.`
          : ` of ${saved.readChars.toLocaleString("en-US")} that agents read.`}
      </p>
      <div className="org-actions">
        <button
          type="button"
          className="button primary"
          disabled={busy || !changed}
          onClick={async () => {
            setBusy(true);
            try {
              const value = await studioRequest<Guidance>(
                `/projects/${encodeURIComponent(projectId)}/guidance`,
                { markdown: draft, expectedDigest: saved.digest },
              );
              setSaved(value);
              setDraft(value.markdown);
              setNotice("Saved. New tasks use this guidance.");
            } catch (e) {
              setNotice((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Saving…" : "Save AGENTS.md"}
        </button>
        <button
          type="button"
          className="button"
          disabled={busy || !changed}
          onClick={() => setDraft(saved.markdown)}
        >
          Discard changes
        </button>
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() =>
            void load()
              .then(() => setNotice("Reloaded from the project folder."))
              .catch((e) => setNotice((e as Error).message))
          }
        >
          Reload
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
