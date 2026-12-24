import { resolveJobStatusDetailLabel } from "@/lib/api";
import type {
  JobEnvelope,
  JobState,
  ModelRecord,
  ModelVersionRecord,
  ResultRecord,
  Truss3dElementInput,
  Truss3dNodeInput,
} from "@/lib/api";
import type { StudyDomainKey, StudyFamilyKey } from "./view-model-study-options";
export type { StudyDomainKey, StudyFamilyKey, StudyDomainOption, StudyKind, StudyKindOptionGroup } from "./view-model-study-options";
export {
  buildStudyDomainOptions,
  buildStudyKindOptionGroups,
  buildStudyKindOptions,
} from "@/lib/workbench/view-model-study-options";
export { buildProtocolAgentCards } from "@/lib/workbench/view-model-protocol-agents";

export type SampleLibraryEntry = {
  id: string;
  name: string;
  kind: string;
  href: string;
  summary: string;
};

export function classifyStudyKindDomain(kind: string): StudyDomainKey {
  switch (kind) {
    case "heat_bar_1d":
    case "heat_plane_triangle_2d":
    case "heat_plane_quad_2d":
      return "thermal";
    case "thermal_bar_1d":
    case "thermal_beam_1d":
    case "thermal_frame_2d":
    case "thermal_truss_2d":
    case "thermal_truss_3d":
    case "thermal_plane_triangle_2d":
    case "thermal_plane_quad_2d":
      return "thermoMechanical";
    default:
      return "mechanical";
  }
}

export function classifyStudyKindFamily(kind: string): StudyFamilyKey {
  switch (kind) {
    case "axial_bar_1d":
    case "heat_bar_1d":
    case "thermal_bar_1d":
    case "spring_1d":
    case "spring_2d":
    case "spring_3d":
      return "axialAndSprings";
    case "thermal_beam_1d":
    case "thermal_frame_2d":
    case "beam_1d":
    case "torsion_1d":
    case "frame_2d":
      return "beamsAndFrames";
    case "truss_2d":
    case "truss_3d":
    case "thermal_truss_2d":
    case "thermal_truss_3d":
      return "trusses";
    case "electrostatic_plane_triangle_2d":
    case "electrostatic_plane_quad_2d":
    case "thermal_plane_triangle_2d":
    case "thermal_plane_quad_2d":
    case "heat_plane_triangle_2d":
    case "heat_plane_quad_2d":
    case "plane_triangle_2d":
    case "plane_quad_2d":
    default:
      return "planes";
  }
}

export function buildLibrarySampleRows({
  samples,
  kindLabel,
  domainLabel,
  familyLabel,
}: {
  samples: SampleLibraryEntry[];
  kindLabel: (kind: string) => string;
  domainLabel: (domain: StudyDomainKey) => string;
  familyLabel: (family: StudyFamilyKey) => string;
}) {
  return samples.map((sample) => ({
    id: sample.id,
    name: sample.name,
    kindLabel: kindLabel(sample.kind),
    domainKey: classifyStudyKindDomain(sample.kind),
    domainLabel: domainLabel(classifyStudyKindDomain(sample.kind)),
    familyKey: classifyStudyKindFamily(sample.kind),
    familyLabel: familyLabel(classifyStudyKindFamily(sample.kind)),
    href: sample.href,
    summary: sample.summary,
  }));
}

export function buildLibraryModelRows({
  models,
  kindLabel,
  updatedAtLabel,
}: {
  models: ModelRecord[];
  kindLabel: (kind: string) => string;
  updatedAtLabel: (value: string) => string;
}) {
  const names = new Set<string>();
  const repeated = new Set<string>();
  for (const model of models) {
    if (names.has(model.name)) repeated.add(model.name);
    names.add(model.name);
  }
  return models.map((model) => ({
    id: model.model_id,
    name: model.name,
    kindLabel: kindLabel(model.kind),
    updatedAt: updatedAtLabel(model.updated_at),
    versionLabel: `v${model.latest_version_number ?? 1}` + (repeated.has(model.name) ? ` · ${model.model_id.slice(-8)}` : ""),
  }));
}

export function buildLibraryVersionRows({
  versions,
  updatedAtLabel,
}: {
  versions: ModelVersionRecord[];
  updatedAtLabel: (value: string) => string;
}) {
  return versions.map((version) => ({
    id: version.version_id,
    name: version.name,
    versionLabel: `v${version.version_number}`,
    updatedAt: updatedAtLabel(version.updated_at),
  }));
}

export function buildLibraryJobRows({
  jobs,
  updatedAtLabel,
  hasResultLabel,
}: {
  jobs: JobState[];
  updatedAtLabel: (value: string | undefined) => string;
  hasResultLabel: (hasResult: boolean) => string;
}) {
  return jobs.map((job) => ({
    id: job.job_id,
    shortId: job.job_id.slice(0, 8),
    status: job.status,
    statusDetail: resolveJobStatusDetailLabel(job.status_detail),
    updatedAt: updatedAtLabel(job.updated_at),
    hasResult: hasResultLabel(Boolean(job.has_result)),
  }));
}

export function buildAdminJobRows({
  jobs,
  heartbeatTone,
  heartbeatLabel,
  detailLabel,
}: {
  jobs: JobState[];
  heartbeatTone: (job: JobEnvelope["job"]) => string;
  heartbeatLabel: (job: JobEnvelope["job"]) => string;
  detailLabel: (job: JobState) => string;
}) {
  return jobs.map((job) => ({
    id: job.job_id,
    status: job.status,
    projectId: job.project_id ?? null,
    heartbeatTone: heartbeatTone(job as JobEnvelope["job"]),
    heartbeatLabel: heartbeatLabel(job as JobEnvelope["job"]),
    statusDetail: resolveJobStatusDetailLabel(job.status_detail),
    detail: detailLabel(job),
  }));
}

export function jobScopeFilter(project?: string, version?: string) {
  const p = project?.trim().toLowerCase();
  const v = version?.trim().toLowerCase();
  if (!p && !v) return undefined;
  return (job?: Pick<JobState, "project_id" | "model_version_id">) =>
    (!p || (job?.project_id ?? "").toLowerCase().includes(p)) &&
    (!v || (job?.model_version_id ?? "").toLowerCase().includes(v));
}

export function buildAdminResultRows({
  records,
  jobs,
  matchesJob,
  updatedAtLabel,
  summaryLabel,
}: {
  records: ResultRecord[];
  jobs: JobState[];
  matchesJob?: (job?: JobState) => boolean;
  updatedAtLabel: (record: ResultRecord) => string;
  summaryLabel: (record: ResultRecord) => string;
}) {
  // Use the same index for filtering and rendering; never scan all jobs per result.
  const jobLookup = new Map<string, JobState>();
  if (records.length) for (const job of jobs) jobLookup.set(job.job_id, job);
  const rows = [];
  for (const record of records) {
    const job = jobLookup.get(record.job_id);
    if (matchesJob && !matchesJob(job)) continue;
    rows.push({
      id: record.job_id,
      updatedAt: updatedAtLabel(record),
      projectId: job?.project_id?.slice(0, 8) ?? null,
      modelVersionId: job?.model_version_id?.slice(0, 8) ?? null,
      status: job?.status ?? null,
      summary: summaryLabel(record),
    });
  }
  return rows;
}

export function buildStudySummaryRows({
  labels,
  loadedModelName,
  materialLabel,
  meshValue,
  loadValue,
  supportValue,
}: {
  labels: { modelName: string; material: string; mesh: string; load: string; support: string };
  loadedModelName: string;
  materialLabel: string;
  meshValue: string | number;
  loadValue: string | number;
  supportValue: string;
}) {
  return [
    { label: labels.modelName, value: loadedModelName },
    { label: labels.material, value: materialLabel },
    { label: labels.mesh, value: meshValue },
    { label: labels.load, value: loadValue },
    { label: labels.support, value: supportValue },
  ];
}

export function buildStudyControlsRows({
  labels,
  studyKind,
  loadedModelName,
  materialLabel,
  trussNodeCount,
  trussElementCount,
  truss3dNodeCount,
  truss3dElementCount,
  truss3dLoadValue,
  planeNodeCount,
  planeElementCount,
  planeThicknessValue,
  thermalIntentValue,
  thermalBoundaryValue,
}: {
  labels: {
    nodes: string;
    trussElements: string;
    material: string;
    sourceModel: string;
    spatialTrussElements: string;
    load: string;
    planeElements: string;
    frameElements: string;
    thickness: string;
    thermalIntent: string;
    thermalBoundary: string;
  };
  studyKind:
    | "axial_bar_1d"
    | "heat_bar_1d"
    | "electrostatic_plane_triangle_2d"
    | "electrostatic_plane_quad_2d"
    | "heat_plane_triangle_2d"
    | "heat_plane_quad_2d"
    | "thermal_bar_1d"
    | "thermal_beam_1d"
    | "thermal_frame_2d"
    | "thermal_truss_2d"
    | "thermal_truss_3d"
    | "thermal_plane_triangle_2d"
    | "thermal_plane_quad_2d"
    | "spring_1d"
    | "spring_2d"
    | "spring_3d"
    | "beam_1d"
    | "torsion_1d"
    | "truss_2d"
    | "truss_3d"
    | "plane_triangle_2d"
    | "plane_quad_2d"
    | "frame_2d";
  loadedModelName: string;
  materialLabel: string;
  trussNodeCount: number;
  trussElementCount: number;
  truss3dNodeCount: number;
  truss3dElementCount: number;
  truss3dLoadValue: string;
  planeNodeCount: number;
  planeElementCount: number;
  planeThicknessValue: string;
  thermalIntentValue?: string;
  thermalBoundaryValue?: string;
}) {
  const thermalRows =
    thermalIntentValue || thermalBoundaryValue
      ? [
          ...(thermalIntentValue ? [{ label: labels.thermalIntent, value: thermalIntentValue }] : []),
          ...(thermalBoundaryValue ? [{ label: labels.thermalBoundary, value: thermalBoundaryValue }] : []),
        ]
      : [];

  if (studyKind === "axial_bar_1d") {
    return [];
  }

  if (studyKind === "thermal_bar_1d") {
    return [
      { label: labels.nodes, value: planeNodeCount },
      { label: labels.frameElements, value: planeElementCount },
      { label: labels.material, value: materialLabel },
      ...thermalRows,
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  if (studyKind === "heat_bar_1d") {
    return [
      { label: labels.nodes, value: planeNodeCount },
      { label: labels.frameElements, value: planeElementCount },
      ...thermalRows,
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  if (studyKind === "heat_plane_triangle_2d" || studyKind === "heat_plane_quad_2d") {
    return [
      { label: labels.nodes, value: planeNodeCount },
      { label: labels.planeElements, value: planeElementCount },
      ...thermalRows,
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  if (studyKind === "thermal_truss_2d") {
    return [
      { label: labels.nodes, value: trussNodeCount },
      { label: labels.trussElements, value: trussElementCount },
      { label: labels.material, value: materialLabel },
      ...thermalRows,
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  if (studyKind === "truss_2d") {
    return [
      { label: labels.nodes, value: trussNodeCount },
      { label: labels.trussElements, value: trussElementCount },
      { label: labels.material, value: materialLabel },
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  if (studyKind === "truss_3d") {
    return [
      { label: labels.nodes, value: truss3dNodeCount },
      { label: labels.spatialTrussElements, value: truss3dElementCount },
      { label: labels.load, value: truss3dLoadValue },
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  if (studyKind === "thermal_truss_3d") {
    return [
      { label: labels.nodes, value: truss3dNodeCount },
      { label: labels.spatialTrussElements, value: truss3dElementCount },
      { label: labels.load, value: truss3dLoadValue },
      ...thermalRows,
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  if (studyKind === "frame_2d") {
    return [
      { label: labels.nodes, value: trussNodeCount },
      { label: labels.frameElements, value: trussElementCount },
      { label: labels.material, value: materialLabel },
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  if (studyKind === "thermal_frame_2d") {
    return [
      { label: labels.nodes, value: trussNodeCount },
      { label: labels.frameElements, value: trussElementCount },
      { label: labels.material, value: materialLabel },
      ...thermalRows,
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  if (studyKind === "spring_1d") {
    return [
      { label: labels.nodes, value: planeNodeCount },
      { label: labels.frameElements, value: planeElementCount },
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  if (studyKind === "spring_2d") {
    return [
      { label: labels.nodes, value: planeNodeCount },
      { label: labels.frameElements, value: planeElementCount },
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  if (studyKind === "spring_3d") {
    return [
      { label: labels.nodes, value: truss3dNodeCount },
      { label: labels.spatialTrussElements, value: truss3dElementCount },
      { label: labels.load, value: truss3dLoadValue },
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  if (studyKind === "beam_1d") {
    return [
      { label: labels.nodes, value: planeNodeCount },
      { label: labels.frameElements, value: planeElementCount },
      { label: labels.material, value: materialLabel },
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  if (studyKind === "thermal_beam_1d") {
    return [
      { label: labels.nodes, value: planeNodeCount },
      { label: labels.frameElements, value: planeElementCount },
      { label: labels.material, value: materialLabel },
      ...thermalRows,
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  if (studyKind === "torsion_1d") {
    return [
      { label: labels.nodes, value: planeNodeCount },
      { label: labels.frameElements, value: planeElementCount },
      { label: labels.sourceModel, value: loadedModelName },
    ];
  }

  return [
    { label: labels.nodes, value: planeNodeCount },
    { label: labels.planeElements, value: planeElementCount },
    { label: labels.thickness, value: planeThicknessValue },
    ...thermalRows,
    { label: labels.sourceModel, value: loadedModelName },
  ];
}

export function buildTruss3dTreeRows({
  nodes,
  elements,
  selectedNode,
  selectedTruss3dNodes,
  memberDraftNodes,
  fixed,
}: {
  nodes: Truss3dNodeInput[];
  elements: Array<{ index?: number; id: string; node_i: number; node_j: number }>;
  selectedNode: number | null;
  selectedTruss3dNodes: number[];
  memberDraftNodes: number[];
  fixed: (value: number, decimals?: number) => string;
}) {
  const selected = new Set(selectedTruss3dNodes);
  return {
    nodes: nodes.map((node, index) => ({
      index,
      id: node.id,
      x: fixed(node.x, 2),
      y: fixed(node.y, 2),
      z: fixed(node.z, 2),
      active: selected.has(index) || selectedNode === index,
      draft: memberDraftNodes.includes(index),
    })),
    elements: elements.map((element, index) => ({
      index: element.index ?? index,
      id: element.id,
      nodeI: element.node_i,
      nodeJ: element.node_j,
    })),
  };
}
