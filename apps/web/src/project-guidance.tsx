import { useEffect, useState } from "react";
import { studioRequest } from "./director.js";

type Guidance = {
  exists: boolean;
  markdown: string;
  digest: string;
  readChars: number;
  suggestions?: {
    id: string;
    text: string;
    reference?: string;
    agent?: string;
  }[];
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
      {!!saved.suggestions?.length && (
        <section className="guidance-suggestions" aria-label="Suggested notes">
          <h3>Suggested by your agents · {saved.suggestions.length}</h3>
          <p className="subtle">
            Things agents learned while working here. Add the ones worth
            keeping; every agent then reads them before its next task.
          </p>
          <ul>
            {saved.suggestions.map((note) => (
              <li key={note.id}>
                <span>
                  {note.text}
                  <small className="subtle">
                    {" "}
                    {[note.agent, note.reference].filter(Boolean).join(" · ")}
                  </small>
                </span>
                <span className="org-actions">
                  {(["accept", "dismiss"] as const).map((decision) => (
                    <button
                      key={decision}
                      type="button"
                      className={
                        decision === "accept" ? "button primary" : "button"
                      }
                      disabled={busy || (decision === "accept" && changed)}
                      title={
                        decision === "accept" && changed
                          ? "Save or discard your own edits first."
                          : undefined
                      }
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const value = await studioRequest<Guidance>(
                            `/projects/${encodeURIComponent(projectId)}/guidance/suggestions/${note.id}`,
                            { decision },
                          );
                          setSaved(value);
                          if (!changed) setDraft(value.markdown);
                          setNotice(
                            decision === "accept"
                              ? "Added to AGENTS.md."
                              : "Dismissed.",
                          );
                        } catch (e) {
                          setNotice((e as Error).message);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      {decision === "accept" ? "Add to AGENTS.md" : "Dismiss"}
                    </button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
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
        {!draft.trim() && (
          <button
            type="button"
            className="button"
            disabled={busy}
            title="Fills in the test, lint and build commands found in the project folder, plus a few short rules. Nothing is saved until you choose Save."
            onClick={async () => {
              setBusy(true);
              try {
                const value = await studioRequest<{ markdown: string }>(
                  `/projects/${encodeURIComponent(projectId)}/guidance/draft`,
                );
                setDraft(value.markdown);
                setNotice(
                  "Drafted from the project's files. Review it, then save.",
                );
              } catch (e) {
                setNotice((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Draft from project files
          </button>
        )}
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
