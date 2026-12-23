/* A separate Workbench view: no project selection, bootstrap writes or editor draft. */
"use client";

import { lazy, Suspense, useEffect, useState } from "react";
import sample from "../../../../public/models/cantilever-load-sweep.json";
import { mountBeamMission, type MissionViewer } from "@/lib/scripting/beam-mission-port";
import { checkMissionRuntime } from "@/lib/api/beam-mission-client";
import { missionSolver, readGoverningJob } from "@/lib/workbench/beam-mission-solver";
import { JobReadback } from "./receipt";
import { exportWinner, proposalLine, studyReadout } from "./report";
import { beamDesignCopy } from "@/components/workbench/model/beam-design-copy";
import { Comparison } from "./comparison";
import { beamMissionCopy, type MissionLabels } from "./copy";
import { studyFailureText } from "../../../../../desktop-shared/src/beam-study-diagnostics";
import css from "./view.module.css";

function Beam({ latest, t }: { latest?: { forceN: number; displacementMm: number }; t: MissionLabels }) {
  const dy = latest ? Math.min(82, latest.displacementMm * 42) : 0;
  return <svg className={css.beam} viewBox="0 0 540 184" role="img" aria-label={t.drawing}>
    <defs>
      <pattern id="mesh" width="20" height="20" patternUnits="userSpaceOnUse">
        <path d="M 20 0 H 0 V 20" fill="none" stroke="#3e4c59" strokeWidth=".8"/>
      </pattern>
      <pattern id="clamp" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
        <path d="M 0 0 V 6" stroke="#a8b3c0" strokeWidth="2"/>
      </pattern>
      <linearGradient id="bend"><stop stopColor="#ffbb6d"/><stop offset=".55" stopColor="#8cdccf"/><stop offset="1" stopColor="#6abbff"/></linearGradient>
    </defs>
    <rect width="540" height="184" fill="url(#mesh)"/>
    <rect x="20" y="26" width="20" height="72" fill="url(#clamp)"/>
    <path d="M40 26V98M40 160H485M40 155V165M485 155V165" stroke="#a8b3c0" strokeWidth="2" fill="none"/>
    <path d="M40 58 H485" stroke="#788796" strokeDasharray="6 5" strokeWidth="2" />
    <path d={`M40 58 C188 58 337 ${58+dy/2} 485 ${58+dy}`} stroke="url(#bend)" strokeWidth="9" fill="none"/>
    <circle cx="485" cy={58+dy} r="5" fill="#ecf4fc"/>
    <path d={`M485 12 V${47+dy} m-6 -7 l6 7 6 -7`} stroke="#ffd695" strokeWidth="2.5" fill="none"/>
    <text x="468" y="28" textAnchor="end" fill="#ffda9a">{latest ? latest.forceN.toFixed(1) + " N" : "1 / 2 / 3 N"}</text>
    <text x="262" y="178" textAnchor="middle" fill="#b8c5d2">200 mm</text>
    <text x="47" y="26" fill="#b8c5d2">{t.scale}</text>
  </svg>;
}

function message(s: MissionViewer, t: MissionLabels) {
  const p = s.progress;
  if (s.error === "runtime") return t.runtime;
  if (s.error === "disconnected") return t.disconnected;
  if (s.error === "stopped" || p?.phase === "stopped") return t.stopped;
  if (s.checkingJob) return t.reading;
  if (!p) return t.checking;
  if (p.phase === "failed") {
    if (p.reason === "proposal") return t.proposal;
    if (p.reason === "mismatch") return t.mismatch;
    return t.unconfirmed;
  }
  if (p.phase === "planning") return p.round === 1 ? t.planning :
    t.refine;
  if (p.phase === "draining") return t.draining;
  if (p.phase === "solving") return t.solving;
  const best = s.record?.winners[0];
  return best ? t.passed : t.none;
}

const EditorStudy = lazy(() => import("./guided"));

export default function BeamMissionPage() {
  const [guided, setGuided] = useState<boolean>();
  useEffect(() => {
    const study = new URLSearchParams(location.search).get("study");
    setGuided(window.parent !== window && (study === "beam-editor" || study === "beam-script"));
  }, []);
  if (guided == null) return null;
  return guided ? <Suspense fallback={null}><EditorStudy /></Suspense> : <BatchStudy />;
}

function BatchStudy() {
  const [view, setView] = useState<MissionViewer>();
  const [standalone, setStandalone] = useState(false);
  useEffect(() => {
    if (window.parent === window) { setStandalone(true); return; }
    return mountBeamMission(window, {
      sample, check: checkMissionRuntime, solver: missionSolver, readWinner: readGoverningJob, render: setView, studyReadout,
      exportWinner: record => exportWinner(record, sample),
    });
  }, []);
  const t = beamMissionCopy(view?.language ?? "en");
  const labels = beamDesignCopy(view?.language ?? "en");
  const p = view?.progress, record = view?.record, best = record?.winners[0];
  const diagnosis = record?.modelFailure && !view?.error
    ? studyFailureText(record.modelFailure, view?.language ?? "en", record.compactReview && record.progress.round > 1)
    : undefined;
  const status = p?.phase ?? (view?.error ? "failed" : "checking");
  const draw = best ? { forceN: 3.3, displacementMm: best.displacementMm, stressMPa: best.stressMPa } : p?.latest;
  const finished = p?.phase === "done" && record;
  // A later refinement can be heavier. Never pair that grid with the
  // dimensions or drawing of a design retained from an earlier round.
  const plan = best ? record?.batches[best.round - 1] :
    p?.points ? { points: p.points, round: p.round, probe: p.probe } : record?.batches.at(-1);
  return <main className={css.view} data-mission-phase={status} data-result={finished && best ? "" : undefined}
    lang={view?.language ?? "en"}>
    <header>
      <div>
        <small>WORKBENCH · {t.beam}{p && " · " + (finished ?
          t.summary(record.batches.length, p.round) :
          t.call(p.round, view?.rounds ?? "–"))}</small>
        <h1 role="status">{diagnosis?.title ?? (view ? message(view, t) : standalone ? t.standAlone : t.opening)}</h1>
        {plan && <small data-mission-plan={plan.round}>{proposalLine(plan.points, plan.round, t, plan.probe)}</small>}
        {diagnosis && <small data-mission-failure={record?.modelFailure?.code}>{diagnosis.evidence}</small>}
        {best && <p data-mission-winner=""><bdi>{best.round} · {best.id}</bdi> · {best.material} · {best.widthMm} × {best.thicknessMm} mm · ≤ {best.massG.toFixed(6)} g
          {record && record.winners.length > 1 && " · " + record.winners.length + t.tied}</p>}
      </div>
    </header>
    <section className={css.plot}>
      <Beam latest={draw} t={t}/>
      <div>
        <small>{best ? t.worst : t.latest}</small>
        {!best && p?.latest && <div data-mission-trial="" className={css.trial}>
          {p.latest.id} · {p.latest.material} · {p.latest.widthMm} × {p.latest.thicknessMm} mm
          {" · "}{p.latest.adverse ? labels.adverse : labels.nominal}
        </div>}
        <dl>
          <dt>{t.displacement}</dt><dd>{draw?.displacementMm.toFixed(6) ?? "–"} mm</dd>
          <dt>{t.stress}</dt><dd>{draw?.stressMPa.toFixed(3) ?? "–"} MPa</dd>
          <dt>{t.jobs}</dt><dd data-mission-jobs="">{p?.jobs ?? 0}</dd>
        </dl>
        <small>{finished ? t.batches : t.thisRound} · {finished ? p.jobs : p?.completed ?? 0} / {finished ? p.jobs : p?.total || "–"}</small>
        <progress aria-label={t.progress} max={p?.total || 1} value={p?.completed ?? 0}/>
      </div>
    </section>
    {finished && best && <JobReadback key={record.jobGroup} record={record} sample={sample} t={t}/>}
    <Comparison p={p} record={record} language={view?.language ?? "en"} t={t}/>
    {p && (p.jobs > 0 || !!record?.modelCalls?.length) && <details className={css.receipts}>
      <summary>{t.details} · {Object.keys(p.workers).length} Agent</summary>
      <div className={css.agents}>{Object.entries(p.workers).map(([name, n]) =>
        <span key={name}><bdi>{name}</bdi> · {n}</span>)}</div>
      {record?.modelCalls?.map(({ round, ms, tokens, status, requestId }) => <p key={"call" + round}>
        {t.call(round, record.rounds)} · {(ms / 1000).toFixed(2)} s · {tokens ? t.cost(tokens.input, tokens.output) : t.noUsage}
        {status && " · HTTP " + status}{requestId && <code> · {requestId}</code>}
      </p>)}
      {record?.batches.map(({ round, report, points, probe }) => <p key={round} className={css.batch}>
        <span data-batch-plan={round}>{proposalLine(points, round, t, probe)}</span>
        <br/>{report.completed} / {report.total} {t.checked}
        {report.feasibleCount !== null && ` · ${report.feasibleCount} / ${report.designs.length} ${labels.feasible}`}
      </p>)}
    </details>}
  </main>;
}
