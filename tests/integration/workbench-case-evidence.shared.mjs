import assert from "node:assert/strict";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";

export async function batchControl(page, grant) {
  const controls = await page.evaluateHandle(spec => window.__kyuubikiLoadCaseLeseControls(spec), grant);
  try {
    const root = process.env.KYUUBIKI_LESELANG_ROOT;
    if (root) {
      const result = await runPanelLese(page, root, (grant.action === "evidence" ? "observe" : grant.action) + "-load-cases.lese", null, undefined, controls);
      return JSON.parse(result.value);
    }
    return await controls.evaluate(async ({ compare_cases, stop_cases, resume_cases, preview_case, case_report }) => {
      const button = compare_cases ?? resume_cases ?? stop_cases ?? preview_case;
      if (button) await button.click({ commit: fn => fn() });
      return JSON.parse(case_report.read().value);
    });
  } finally { await controls.dispose(); }
}

function compareRow(observed, report, row) {
  assert.deepEqual(observed.units, { maxDisplacement: "m", maxStress: "Pa" });
  for (const key of ["jobId","workerId","sourceRunId","name","maxDisplacement","maxStress"])
    assert.equal(observed[key], row[key], key);
  for (const key of ["format","runId","resumedFrom","stressMeasure","study"])
    assert.equal(observed[key], report[key], key);
  for (const key of ["designs","cases","editor","plan","loadCases","rows","conditions"])
    assert.equal(key in observed, false);
}

export async function verifyCaseEvidence(page, report) {
  const grant = { action:"evidence", runId:report.runId, name:report.cases[0].name };
  await assert.rejects(batchControl(page, { ...grant, designId:"D2" }), /invalid_grant/);
  await assert.rejects(batchControl(page, { ...grant, name:"unused" }), /row_unavailable/);
  for (const row of [report.cases[0],report.cases.at(-1)]) {
    const result = await batchControl(page, { ...grant, name:row.name });
    compareRow(result, report, row);
    assert.equal("design" in result, false);
  }
  await verifyCasePreviews(page,report);
  return page.evaluateHandle(spec => window.__kyuubikiLoadCaseLeseControls(spec), grant);
}

async function verifyCasePreviews(page,report) {
  const summary=()=>page.evaluate(()=>window.__kyuubikiGui.state().loadCaseBatch);
  const {contextId,runId,previewRevision}=await summary();
  const member=({name,jobId})=>({name,jobId});
  const a=member(report.cases[0]),b=member(report.cases.at(-1));
  const scope={contextId,runId,previewRevision,action:"preview",field:"stress",...a};
  const bar=page.locator("[data-case-viewport]");
  await assert.rejects(batchControl(page,{...scope,jobId:b.jobId}),/preview_unavailable/);
  const prior=await page.evaluateHandle(g=>window.__kyuubikiLoadCaseLeseControls(g),scope);
  try {
    let revision=previewRevision;
    for (const mode of ["single","split","difference","close"]) {
      const grant={...scope,previewRevision:revision, ...((mode!=="single") &&
        {comparison:{...b,mode:mode==="split"?"split":"difference"}}),...(mode==="close" && {close:true})};
      const receipt=await batchControl(page,grant);
      assert.equal(receipt.phase,"confirmed");
      assert.equal(receipt.previewRevision,++revision);
      assert.equal(receipt.jobId,a.jobId);
      assert.equal(receipt.runId,report.runId);
      assert.equal((await summary()).previewRevision,revision);
      if (mode==="close") {
        await page.locator("[data-case-viewport][data-case-job]").waitFor({state:"detached",timeout:3000});
        continue;
      }
      await page.locator('[data-case-layout="'+mode+'"][data-case-field="stress"]').waitFor({state:"attached",timeout:3000});
      assert.equal(await bar.getAttribute("data-case-job"),a.jobId);
      if(mode!=="single") {
        assert.equal(receipt.comparison.jobId,b.jobId);
        assert.equal(await bar.locator("[data-case-peer]").inputValue(),b.name);
      }
    }
    // Closing restores the original appearance, not the original authority.
    await assert.rejects(prior.evaluate(c=>c.preview_case.click({commit:f=>f()})),/stale_preview/);
  } finally { await prior.dispose(); }
}

export async function verifyDesignEvidence(page, report) {
  const design = report.designs.find(d=>d.nominalPassed && !d.passed) ?? report.designs[0];
  const row = design.results.find(r=>!r.passed && r.scenario==="adverse") ?? design.results[0];
  const grant = { action:"evidence", scope:"design", designId:design.id, name:row.name, runId:report.runId };
  await assert.rejects(batchControl(page, grant), /invalid_grant/);
  await assert.rejects(batchControl(page, { ...grant, scenario:"nominal", designId:"D0" }), /row_unavailable/);
  for (const item of design.results.filter(r=>r.name===row.name)) {
    const scenario = item.scenario ?? "nominal";
    const result = await batchControl(page, { ...grant, scenario });
    compareRow(result, report, item);
    assert.deepEqual(result.design, { id:design.id, scenario, casePassed:item.passed,
      designPassed:design.passed, lightest:report.lightestIds.includes(design.id) });
  }
  if (row.scenario === undefined)
    await assert.rejects(batchControl(page, { ...grant, scenario:"adverse" }), /row_unavailable/);
}
