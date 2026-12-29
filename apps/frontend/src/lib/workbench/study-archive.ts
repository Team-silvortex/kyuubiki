import {
  bookmark, inspectCheckpoint, type Bookmark, type Program,
} from "../../../../desktop-shared/src/harness-checkpoint.ts";
import type { RecordOfTrial } from "../../../../desktop-shared/src/harness-decision.ts";
import { newLeseGuid, parseProjectLese, type ProjectLese } from "../projects/project-lese.ts";
import type { ProjectScriptService, ScriptSnapshot } from "./project-script-service";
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
  const all=(items:Item[],matches:(r:RecordOfTrial,e:Item)=>boolean)=>
    Array.isArray(items) && items.length===rows.length &&
    rows.every(r=>items.filter(e=>e && matches(r,e)).length===1);
  check(all(bundle.models,(r,m)=>m.model_id===r.modelId && m.latest_version_id===r.versionId) &&
    all(bundle.model_versions,(r,v)=>v.model_id===r.modelId && v.version_id===r.versionId && v.version_number===1) &&
    all(bundle.jobs,(r,j)=>j.job_id===r.jobId && j.model_version_id===r.versionId && j.status==="completed" &&
      j.worker_id===r.workerId && j.has_result===true) &&
    all(bundle.results,(r,s)=>s.job_id===r.jobId));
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
    checkSupport: () => scripts.checkImport({ requireHeads: true }),
    async read(reference: Bookmark, methods: string[], agents: string[], current: () => boolean) {
      const ref = bookmark(reference);
      const snapshot = await open(ref.projectId, [], current).read();
      check(current() && snapshot.project_id === ref.projectId && snapshot.revision === 1 &&
        snapshot.lese.bindings.length === snapshot.lese.scripts.length &&
        snapshot.lese.bindings.every(b => b.model_id === null));
      const files = snapshot.lese.scripts.map(({name, source}) => ({name, source}));
      const { programs, data } = await inspectCheckpoint(files, methods, agents, ref);
      check(current());
      checkIdentity(ref.projectId, data.history);
      return { snapshot, programs, data };
    },
    async verify(snapshot: ScriptSnapshot, rows: Rows, current: () => boolean) {
      const id = snapshot.project_id;
      checkIdentity(id, rows);
      check(current());
      const bundle = await readBundle(id);
      check(current());
      checkTrialSet(bundle, rows, snapshot.lese);
      const actual = await open(id, rows, current).read();
      check(current() && sameRecords(actual, snapshot));
    },
    async append(base: ScriptSnapshot, rows: Rows, programs: Program[], current: () => boolean) {
      checkIdentity(base.project_id, rows);
      const storage = open(base.project_id, rows, current);
      const assets = append(base.lese, programs);
      const heads = base.revision === 0
        ? rows.map(r => ({model_id: r.modelId, version_id: r.versionId}))
        : undefined;
      const saved = await storage.save(base.revision, assets, heads).catch(() => { throw Error("harness:checkpoint_write"); });
      check(current() && saved.revision === base.revision + 1 && saved.project_id === base.project_id &&
        sameRecords(saved.lese, assets), "checkpoint_write");
      return saved;
    },
  };
}

export type StudyArchive = ReturnType<typeof createStudyArchive>;
