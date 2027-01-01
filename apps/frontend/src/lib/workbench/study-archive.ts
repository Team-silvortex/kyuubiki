import {
  bookmark, inspectCheckpoint, type Bookmark, type Program,
} from "../../../../desktop-shared/src/harness-checkpoint.ts";
import type { RecordOfTrial } from "../../../../desktop-shared/src/harness-decision.ts";
import { toolFor } from "../../../../desktop-shared/src/harness-tools.ts";
import { finishBaseRevision, inspectFinishCheckpoint } from "../../../../desktop-shared/src/harness-finish-checkpoint.ts";
import { newLeseGuid, parseProjectLese, type ProjectLese } from "../projects/project-lese.ts";
import type { ProjectScriptService, ScriptSnapshot } from "./project-script-service";
import type { JobState } from "../api/fem-shared";
import { matchesExperiment, StudyResultMismatch, trialReadings } from "./study-trial-record.ts";
import { sameRecords } from "./same-records.ts";

type Item=Record<string,unknown>;
function check(ok:unknown,issue="checkpoint_changed"):asserts ok {
  if (!ok) throw Error("harness:"+issue);
}

// A set of genuine receipts is not enough: a fourth job or a changed head
// means another writer may already have advanced this project.
function checkTrialSet(value:unknown,rows:readonly RecordOfTrial[],assets:ProjectLese) {
  const bundle=value as Record<string,Item[]>;
  check(rows.length && (value as {project?:Item})?.project?.project_id===rows[0].projectId &&
    sameRecords(bundle.lese,assets));
  function byId(items:Item[],field:string) {
    check(Array.isArray(items) && items.length===rows.length);
    const index=new Map<string,Item>();
    for (const item of items) {
      const id=item?.[field];
      check(typeof id==="string" && !index.has(id));
      index.set(id,item);
    }
    return index;
  }
  const models=byId(bundle.models,"model_id"),versions=byId(bundle.model_versions,"version_id");
  const jobs=byId(bundle.jobs,"job_id"),results=byId(bundle.results,"job_id");
  const bodies=new Map<string,unknown>();
  for (const row of rows) {
    const model=models.get(row.modelId), version=versions.get(row.versionId);
    const job=jobs.get(row.jobId), result=results.get(row.jobId)?.result;
    check(model && model.latest_version_id===row.versionId &&
      version && version.model_id===row.modelId && version.version_number===1 &&
      job && job.model_version_id===row.versionId && job.status==="completed" &&
      job.worker_id===row.workerId && job.has_result===true &&
      result && typeof result==="object" && !Array.isArray(result));
    // Even a read-only caller must reject a changed payload or a receipt
    // belonging to a different project, before it offers a continuation.
    const matches=(entry:Item)=>entry.project_id===row.projectId && entry.kind===version.kind &&
      matchesExperiment(row.input,entry.payload);
    const values=trialReadings(row.input,job as JobState,result);
    if (job.project_id!==row.projectId || version.kind!==toolFor(row.input.tool,[row.input.tool]).kind ||
        model.latest_version_number!==version.version_number || !matches(version) || !matches(model) ||
        !values || !sameRecords(values.metrics,row.metrics) || !sameRecords(values.readings,row.readings))
      throw new StudyResultMismatch(row.trial);
    bodies.set(row.jobId,result);
  }
  return bodies;
}

function append(base:ProjectLese,programs:Program[]) {
  const scripts=programs.map(({name,source})=>({guid:newLeseGuid(),name,source}));
  return parseProjectLese({...base,scripts:[...base.scripts,...scripts],
    bindings:[...base.bindings,...scripts.map(s=>({script_guid:s.guid,model_id:null}))]},[]);
}

type Rows = readonly RecordOfTrial[];
function checkIdentity(projectId: string, rows: Rows) {
  const valid = (id: string) => typeof id === "string" && /^[\w-]{1,128}$/.test(id);
  check(valid(projectId) && rows.length && rows.every((row, i) => row.projectId === projectId && row.trial === i + 1));
  for (const field of ["modelId", "versionId", "jobId"] as const) {
    const ids = rows.map(row => row[field]);
    check(ids.every(valid) && new Set(ids).size === rows.length);
  }
}

// Only persisted facts cross this boundary. Opening and checking an archive
// never claims it, starts an editor, or runs any of its Lese programs.
export function createStudyArchive(scripts: ProjectScriptService, readBundle: (id: string) => Promise<unknown>) {
  function open(id: string, rows: Rows, current: () => boolean) {
    check(current());
    return scripts.open(id, rows.map(r => r.modelId), current);
  }
  return {
    async checkSupport(continuation = false) {
      try {
        await scripts.checkImport({ requireHeads:true, requireAppendHeads:continuation });
      } catch (error) {
        if (continuation && (error as Item)?.issue==="unsupported") throw Error("harness:checkpoint_unsupported");
        throw error;
      }
    },
    async read(reference: Bookmark, methods: string[], agents: string[], current: () => boolean, finishOnly = false) {
      const ref = bookmark(reference);
      const snapshot = await open(ref.projectId, [], current).read();
      check(current() && snapshot.project_id === ref.projectId &&
        snapshot.revision === (finishOnly ? finishBaseRevision : 1) &&
        snapshot.lese.bindings.length === snapshot.lese.scripts.length &&
        snapshot.lese.bindings.every(b => b.model_id === null));
      const files = snapshot.lese.scripts.map(({name, source}) => ({name, source}));
      const decision = finishOnly ? await inspectFinishCheckpoint(files, methods, agents, ref) : undefined;
      const {programs, data} = decision ?? await inspectCheckpoint(files, methods, agents, ref);
      check(current());
      checkIdentity(ref.projectId, data.history);
      return { snapshot, programs, data, decision };
    },
    async verify(snapshot: ScriptSnapshot, rows: Rows, current: () => boolean) {
      const id = snapshot.project_id;
      checkIdentity(id, rows);
      check(current());
      const bundle = await readBundle(id);
      check(current());
      const results = checkTrialSet(bundle, rows, snapshot.lese);
      const actual = await open(id, rows, current).read();
      check(current() && sameRecords(actual, snapshot));
      return results;
    },
    async append(base: ScriptSnapshot, rows: Rows, programs: Program[], current: () => boolean) {
      checkIdentity(base.project_id, rows);
      const storage = open(base.project_id, rows, current);
      const assets = append(base.lese, programs);
      // The preflight cannot cover changes between the last read and PATCH.
      const heads = rows.map(r => ({model_id: r.modelId, version_id: r.versionId}));
      const saved = await storage.save(base.revision, assets, heads).catch(() => { throw Error("harness:checkpoint_write"); });
      check(current() && saved.revision === base.revision + 1 && saved.project_id === base.project_id &&
        sameRecords(saved.lese, assets), "checkpoint_write");
      return saved;
    },
  };
}

export type StudyArchive = ReturnType<typeof createStudyArchive>;
