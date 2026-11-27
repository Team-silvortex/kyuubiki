"use client";

import { useRef, useState } from "react";
import type { LibraryLabels } from "./workbench-library-sidebar-types";
import { readProjectAnalysis, smallNodalDisplacements } from "@/lib/projects/project-analysis-reader";

type Archive = ReturnType<typeof readProjectAnalysis>;

export function WorkbenchArchiveReader({ labels }: { labels: LibraryLabels }) {
  const generation = useRef(0);
  const [archive, setArchive] = useState<Archive | null>(null);
  const [jobId, setJobId] = useState("");
  const [error, setError] = useState("");
  const clear = () => {
    generation.current++;
    setArchive(null);
    setJobId("");
    setError("");
  };
  const open = async (file: File) => {
    clear();
    const request = generation.current;
    try {
      const { parseProjectBundleFile } = await import("@/lib/projects/project-format");
      const next = readProjectAnalysis(await parseProjectBundleFile(file));
      if (generation.current !== request) return;
      setArchive(next);
      setJobId(next.jobs.keys().next().value ?? "");
    } catch (reason) {
      if (generation.current === request) setError(reason instanceof Error ? reason.message : labels.initialFailed);
    }
  };
  const displacements = smallNodalDisplacements(archive?.jobs.get(jobId), archive?.results.get(jobId));
  return <>
    <label className="import-box">
      <span>{labels.tabs.results} · {labels.workflowPackageInstallRulesReadonlyLabel}</span>
      <input type="file" accept=".kyuubiki,.kyuubiki.json,application/json,application/zip"
        data-workbench-library-project-action="inspect-results" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void open(file);
        }} />
    </label>
    {error && <p role="alert">{error}</p>}
    {archive && <section className="form-grid compact" data-workbench-archive="open">
      <strong>{archive.name}</strong>
      {archive.description && <small>{archive.description}</small>}
      <small>{labels.tabs.jobs}: {archive.jobs.size} · {labels.tabs.results}: {archive.results.size}</small>
      {archive.jobs.size > 0 && <label>
        <span>{labels.tabs.jobs}</span>
        <select value={jobId} data-workbench-archive="job" onChange={(event) => setJobId(event.target.value)}>
          {Array.from(archive.jobs, ([id, job]) => <option key={id} value={id}>
            {typeof job.simulation_case_id === "string" ? job.simulation_case_id + " · " : ""}{id}
          </option>)}
        </select>
      </label>}
      {jobId && <div key={jobId}>
        {displacements && <table data-workbench-archive="displacements">
          <thead><tr><th scope="col">{labels.nodes}</th><th scope="col" style={{ textTransform: "none" }}>uy ({displacements.unit})</th></tr></thead>
          <tbody>{displacements.values.map(({ id, uy }) => <tr key={id}><th scope="row" style={{ textTransform: "none" }}>{id}</th><td>{uy}</td></tr>)}</tbody>
        </table>}
        <ArchiveDetails label={labels.tabs.jobs} data={archive.jobs.get(jobId)} />
        {archive.results.has(jobId)
          ? <ArchiveDetails label={labels.tabs.results} data={archive.results.get(jobId)} />
          : <small>{labels.hasResult}: {labels.no}</small>}
      </div>}
      <button className="ghost-button" type="button" onClick={clear}>{labels.close}</button>
    </section>}
  </>;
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
