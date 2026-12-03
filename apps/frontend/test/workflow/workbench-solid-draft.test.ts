import assert from "node:assert/strict";
import test from "node:test";
import { createWorkbenchProjectContext } from "../../src/lib/workbench/project-context.ts";
import { observeSolidForWork,solidFaceAction,solidFaceSlot } from "../../src/lib/workbench/solid-face-workspace.ts";

test("drafts belong to one workspace project, not its exported case or other projects",()=>{
  const selection=(projectId:string)=>({projectId,modelId:null,versionId:null});
  const ctx=createWorkbenchProjectContext(selection("a"));
  const side="z_max", inspect=(id:string)=>solidFaceAction(ctx,id,"model/inspectSolidFace",{side});
  const slot=solidFaceSlot(ctx,"a");
  const original=solidFaceAction(ctx,"a","model/setSolidFace",{side,faceToken:inspect("a").faceToken,total_force_n:[12,0,0]});
  const modelRevision=slot.revision();
  slot.editDraft(side,["37","0",""]);
  assert.throws(()=>slot.applyDraft(side),/draft_conflict/);
  assert.deepEqual(slot.snapshot()!.faces,[{side,total_force_n:[12,0,0]}]);
  assert.equal(slot.revision(),modelRevision);
  ctx.update(selection("b"));
  const b=inspect("b");
  assert.equal(observeSolidForWork(ctx,"b",{side,faceToken:b.faceToken}).draftConflict,false);
  solidFaceAction(ctx,"b","model/setSolidFace",{side,faceToken:b.faceToken,total_force_n:[5,0,0]});
  ctx.update(selection("a"));
  assert.deepEqual(slot.draft(),{side,values:["37","0",""]});
  assert.throws(()=>observeSolidForWork(ctx,"a",{side,faceToken:inspect("a").faceToken}),/draft_conflict/);
  // Typing back the committed value also resolves the edit, without altering the model.
  slot.editDraft(side,["12","0","0"]);
  assert.equal(slot.draft(),null);
  assert.equal(slot.revision(),modelRevision);
  assert.notEqual(inspect("a").faceToken,original.faceToken);
});
