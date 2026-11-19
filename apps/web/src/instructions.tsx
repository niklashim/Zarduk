import { useEffect, useState } from "react";
import { Download, FilePenLine } from "lucide-react";
import type {
  InstructionDocument,
  InstructionRevision,
} from "../../../packages/shared/src/instructions.js";
import { studioRequest } from "./director.js";
import { instructionDiff } from "../../../packages/shared/src/instruction-diff.js";

export function AgentInstructions({
  instanceId,
  onChanged,
}: {
  instanceId: string;
  onChanged: () => void;
}) {
  const [doc, setDoc] = useState<InstructionDocument>();
  const [markdown, setMarkdown] = useState("");
  const [reason, setReason] = useState("");
  const [proposal, setProposal] = useState<InstructionRevision>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const path = `/org/instances/${encodeURIComponent(instanceId)}/instructions`;
  useEffect(() => {
    let disposed = false;
    setDoc(undefined);
    setProposal(undefined);
    setReason("");
    setError("");
    setNotice("");
    studioRequest<InstructionDocument>(path)
      .then((d) => {
        if (!disposed) {
          setDoc(d);
          setMarkdown(d.markdown);
        }
      })
      .catch((e) => {
        if (!disposed) setError(e.message);
      });
    return () => {
      disposed = true;
    };
  }, [path]);
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const propose = (
    text: string,
    explanation: string,
    restoresRevisionId?: string,
  ) =>
    act(async () => {
      const r = await studioRequest<InstructionRevision>(path + "/proposals", {
        baseTemplateId: doc!.templateId,
        markdown: text,
        reason: explanation,
        ...(restoresRevisionId ? { restoresRevisionId } : {}),
      });
      setProposal(r);
      setDoc(await studioRequest<InstructionDocument>(path));
    });
  const decide = (approve: boolean) =>
    act(async () => {
      await studioRequest(path + `/proposals/${proposal!.id}/decision`, {
        approve,
      });
      const d = await studioRequest<InstructionDocument>(path);
      setDoc(d);
      setMarkdown(d.markdown);
      setReason("");
      setProposal(undefined);
      setNotice(
        approve
          ? "Instructions approved. New tasks will use this version; existing tasks keep their original instructions."
          : "Proposal rejected. Instructions are unchanged.",
      );
      onChanged();
    });
  return (
    <section
      className="instruction-editor"
      aria-label="Agent Markdown instructions"
    >
      <h3>
        <FilePenLine size={17} /> Agent instructions · agent.md
      </h3>
      <p className="subtle">Changes apply to future tasks for this agent.</p>
      {error && (
        <p role="alert" className="org-issues">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="capability-note">
          {notice}
        </p>
      )}
      {!doc ? (
        <p>Loading instructions…</p>
      ) : (
        <>
          <p className="subtle">
            Version: <code>{doc.version}</code>
          </p>
          <label>
            Markdown instructions
            <textarea
              aria-label="Agent Markdown"
              spellCheck={false}
              rows={7}
              maxLength={50000}
              value={markdown}
              onChange={(e) => setMarkdown(e.target.value)}
              disabled={busy || !!proposal}
            />
          </label>
          <label>
            Reason for this revision
            <input
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={busy || !!proposal}
              placeholder="What should this agent do differently?"
            />
          </label>
          <div className="org-actions">
            <button
              className="button primary"
              disabled={
                busy ||
                !!proposal ||
                !reason.trim() ||
                !markdown.trim() ||
                markdown.trim() === doc.markdown.trim()
              }
              onClick={() => void propose(markdown, reason)}
            >
              Preview & propose revision
            </button>
            <button
              className="button"
              onClick={() => {
                const url = URL.createObjectURL(
                  new Blob([doc.markdown], { type: "text/markdown" }),
                );
                const a = document.createElement("a");
                a.href = url;
                a.download = `${instanceId}.agent.md`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              <Download size={14} /> Export current agent.md
            </button>
          </div>
          {proposal && (
            <section
              className="instruction-review"
              aria-label="Review instruction revision"
            >
              <h4>Review proposed change</h4>
              <p>{proposal.reason}</p>
              <pre aria-label="Instruction diff">
                {instructionDiff(proposal.before, proposal.markdown)}
              </pre>
              <details>
                <summary>Full Markdown preview</summary>
                <div className="instruction-diff">
                  <div>
                    <strong>Before · {proposal.baseVersion}</strong>
                    <pre>{proposal.before}</pre>
                  </div>
                  <div>
                    <strong>Proposed Markdown</strong>
                    <pre>{proposal.markdown}</pre>
                  </div>
                </div>
              </details>
              <div className="org-actions">
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={() => void decide(true)}
                >
                  Approve instruction revision
                </button>
                <button
                  className="button"
                  disabled={busy}
                  onClick={() => void decide(false)}
                >
                  Reject revision
                </button>
              </div>
            </section>
          )}
          <details>
            <summary>Where are instructions stored?</summary>
            <p className="subtle">
              Zarduk stores these revisions in its database. Export agent.md for
              a file copy. Project AGENTS.md and attached skills remain
              separate. Text edits never grant permissions or execute commands.
            </p>
          </details>
          <details>
            <summary>Effective execution instructions</summary>
            <p className="subtle">
              Current instructions combined with project guidance{" "}
              {doc.projectAgentIds.length
                ? `(${doc.projectAgentIds.join(", ")})`
                : "when applicable"}{" "}
              and attached skills. The execution context is capped at 18,000
              characters. Existing tasks retain their saved assignment.
            </p>
            <pre>{doc.effectiveInstructions}</pre>
          </details>
          <details>
            <summary>Revision history ({doc.history.length})</summary>

            {doc.history.map((r) => (
              <div key={r.id} className="instruction-history">
                <strong>
                  {r.status} · {r.version || r.baseVersion}
                </strong>
                <small>
                  {r.createdAt} · proposed by {r.proposedBy}
                  {r.decidedBy ? ` · ${r.status} by ${r.decidedBy}` : ""}
                </small>
                <p>{r.reason}</p>
                {r.status === "pending" && (
                  <button
                    className="button"
                    disabled={busy || !!proposal}
                    onClick={() => setProposal(r)}
                  >
                    Review pending revision
                  </button>
                )}
                {r.status === "approved" && (
                  <button
                    className="button"
                    disabled={
                      busy ||
                      !!proposal ||
                      r.before.trim() === doc.markdown.trim()
                    }
                    onClick={() =>
                      void propose(
                        r.before,
                        `Restore instructions before ${r.version}`,
                        r.id,
                      )
                    }
                  >
                    Propose rollback
                  </button>
                )}
              </div>
            ))}
            {!doc.history.length && <p>No revisions yet.</p>}
          </details>
        </>
      )}
    </section>
  );
}
