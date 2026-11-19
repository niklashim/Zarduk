import { useEffect, useState } from "react";
import type { AgencyImportJob } from "../../../packages/shared/src/agency.js";
import { studioRequest } from "./director.js";
export function AgencyBulkImport({
  revision,
  onChanged,
}: {
  revision?: string;
  onChanged: () => void;
}) {
  const [job, setJob] = useState<AgencyImportJob>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let disposed = false;
    const poll = async () => {
      try {
        const jobs = await studioRequest<AgencyImportJob[]>(
          "/org/agency/imports",
        );
        if (!disposed) setJob(jobs[0]);
      } catch (e) {
        if (!disposed) setError((e as Error).message);
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 2000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    if (job && job.state !== "running") onChanged();
  }, [job?.id, job?.state]);
  return (
    <section className="agency-bulk-import" aria-label="Agency library import">
      <button
        className="button primary"
        disabled={!revision || busy || job?.state === "running"}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            setJob(
              await studioRequest<AgencyImportJob>("/org/agency/import-all", {
                revision,
                confirm: true,
              }),
            );
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {job?.state === "running"
          ? "Importing profiles…"
          : "Import all Agency profiles"}
      </button>
      {error && (
        <p role="alert" className="org-issues">
          {error}
        </p>
      )}
      {job && (
        <div role="status">
          <strong>
            {job.state} · {job.processed} / {job.total} profiles
          </strong>
          <p>
            {job.imported} added · {job.existing} already present ·{" "}
            {job.sanitized} sanitized · {job.failures.length} failed
          </p>
          {job.state === "interrupted" && (
            <p>
              Backend restarted during import. Import again to finish; existing
              versions will be reused.
            </p>
          )}
          {!!job.failures.length && (
            <details>
              <summary>Import failures</summary>
              {job.failures.map((f) => (
                <p key={f.path}>
                  {f.path}: {f.error}
                </p>
              ))}
            </details>
          )}
        </div>
      )}
    </section>
  );
}
