"use client";

import { useRef, useState } from "react";
import type { LibraryLabels } from "./workbench-library-sidebar-types";
import { readProjectAnalysis, smallNodalDisplacements } from "@/lib/projects/project-analysis-reader";
import { readCantileverReview, type CantileverReview } from "@/lib/projects/cantilever-review";
import { CantileverReviewPanel } from "./cantilever-review-panel";

type Archive = ReturnType<typeof readProjectAnalysis>;
type FileState = { phase: "reading"; name: string }
  | { phase: "error"; name: string; message: string }
  | { phase: "open"; name: string; archive: Archive; review: CantileverReview | null };

export function WorkbenchArchiveReader({ labels, language }: { labels: LibraryLabels; language: string }) {
  const generation = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const [fileState, setFileState] = useState<FileState | null>(null);
  const archive = fileState?.phase === "open" ? fileState.archive : null;
  const [jobId, setJobId] = useState("");
  const clear = () => {
    generation.current++;
    setFileState(null);
    setJobId("");
    if (input.current) {
      input.current.value = "";
      input.current.focus();
    }
  };
  const open = async (file: File) => {
    const request = ++generation.current;
    setFileState({ phase: "reading", name: file.name });
    setJobId("");
    try {
      const { parseProjectBundleFile } = await import("@/lib/projects/project-format");
      const next = readProjectAnalysis(await parseProjectBundleFile(file));
      if (generation.current !== request) return;
      setFileState({ phase: "open", name: file.name, archive: next, review: readCantileverReview(next) });
      setJobId(next.jobs.keys().next().value ?? "");
    } catch (reason) {
      if (generation.current !== request) return;
      setFileState({ phase: "error", name: file.name, message: reason instanceof Error ? reason.message : String(reason) });
      if (input.current) input.current.value = "";
    }
  };
  const selected = archive?.jobs.get(jobId);
  const versionId = selected?.model_version_id;
  const version = typeof versionId === "string" ? archive?.versions.get(versionId) : undefined;
  const truss = version?.kind === "truss_2d" || version?.kind === "truss_3d";
  const displacements = smallNodalDisplacements(selected, archive?.results.get(jobId));
  return <section className="project-archive-reader">
    <label className="import-box">
      <span>{labels.tabs.results} · {labels.workflowPackageInstallRulesReadonlyLabel}</span>
      <input ref={input} type="file" accept=".kyuubiki,.kyuubiki.json,application/json,application/zip"
        data-workbench-library-project-action="inspect-results" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          // Choosing the same path again may mean a newer file, not a cancellation.
          event.currentTarget.value = "";
          if (file) void open(file);
        }} />
    </label>
    <div role="status">
      {fileState?.phase === "reading" && <><bdi>{fileState.name}</bdi> <progress aria-label={fileState.name} /></>}
      {fileState?.phase === "open" && <><bdi>{fileState.name}</bdi> · {labels.tabs.jobs}: {fileState.archive.jobs.size} · {labels.tabs.results}: {fileState.archive.results.size}</>}
    </div>
    {fileState?.phase === "error" && <p role="alert"><bdi>{fileState.name}</bdi>: {fileState.message}</p>}
    {archive && <section className="form-grid" data-workbench-archive="open">
      <strong>{archive.name}</strong>
      {archive.description && <small>{archive.description}</small>}
      {fileState?.phase === "open" && fileState.review &&
        <CantileverReviewPanel review={fileState.review} language={language} jobId={jobId} select={setJobId} />}
      {archive.jobs.size > 0 && <label>
        <span>{labels.tabs.jobs}</span>
        <select value={jobId} data-workbench-archive="job" onChange={(event) => setJobId(event.target.value)}>
          {Array.from(archive.jobs, ([id, job]) => {
            const ref = typeof job.model_version_id === "string" ? archive.versions.get(job.model_version_id) : undefined;
            const revision = ref && Number.isSafeInteger(ref.version_number) ? `v${ref.version_number} · ` : "";
            const label = revision + (typeof job.simulation_case_id === "string" ? job.simulation_case_id + " · " : "") + id;
            return <option key={id} value={id} title={label}>{label}</option>;
          })}
        </select>
      </label>}
      {jobId && <div key={jobId}>
        {displacements && <table data-workbench-archive="displacements">
          <thead><tr><th scope="col">{labels.nodes}</th><th scope="col" style={{ textTransform: "none" }}>uy ({displacements.unit})</th></tr></thead>
          <tbody>{displacements.values.map(({ id, uy }) => {
            const raw = String(uy);
            const exact = `${raw} ${displacements.unit}`;
            return <tr key={id}>
              <th scope="row" style={{ textTransform: "none" }}>{id}</th>
              <td><data value={raw} title={exact} aria-label={exact}>
                {truss && raw.length > 12 ? uy.toExponential(5) : raw}
              </data></td>
            </tr>;
          })}</tbody>
        </table>}
        <ArchiveDetails label={labels.tabs.jobs} data={archive.jobs.get(jobId)} />
        {archive.results.has(jobId)
          ? <ArchiveDetails label={labels.tabs.results} data={archive.results.get(jobId)} />
          : <small>{labels.hasResult}: {labels.no}</small>}
      </div>}
      <button className="ghost-button" data-workbench-archive="close" type="button" onClick={clear}>{labels.close}</button>
    </section>}
  </section>;
}

function ArchiveDetails({ label, data }: { label: string; data: unknown }) {
  const [expanded, setExpanded] = useState(false);
  return <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{label}</summary>
    {expanded && <pre style={{ maxHeight: "18rem", overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
      {JSON.stringify(data, null, 2)}
    </pre>}
  </details>;
}
