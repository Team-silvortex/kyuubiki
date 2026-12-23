import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {runShellLese} from "./leselang-browser-bridge.shared.mjs";
import {shellCommandsSince} from "./desktop-shell-regression.shared.mjs";

export async function verifyInstallerReadouts(surface) {
  const {page}=surface;
  const program=await readFile(new URL("../../apps/installer-gui/examples/leselang/inspect-report.lese",import.meta.url),"utf8");
  const open=pageName=>page.evaluate(page=>window.__kyuubikiGui.invoke("nav/open",{page}),pageName);
  const commandsSince=i=>shellCommandsSince(page,i);
  async function navigateTo(target) {
    const program=await readFile(new URL("../../apps/installer-gui/examples/leselang/open-"+target+".lese",import.meta.url),"utf8");
    const start=await page.evaluate(()=>window.__mockInvocations.length);
    const profile=target==="overview" ? "overview" : target+"-page";
    const before=await page.locator(".panel[data-panel]:visible").getAttribute("data-panel");
    const move=hooks=>runShellLese({...surface,profile,program,...hooks});
    await assert.rejects(move({beforeClick:()=>page.keyboard.press("Shift")}),
      /stale_revision|stale revision|control is disabled/);
    assert.equal(await page.locator(".panel[data-panel]:visible").getAttribute("data-panel"),before);
    const entered=await move();
    assert.deepEqual(entered.trace[0].value.slice().sort(),["current_page","open_"+target]);
    assert.deepEqual(entered.trace.filter(v=>v.op==="gui.click").map(v=>v.target),["open_"+target]);
    assert.deepEqual(entered.report.result,{type:"string",value:target});
    assert.equal(await page.locator(".panel[data-panel]:visible").getAttribute("data-panel"),target);
    assert.equal(await page.locator(".sidebar-tab[aria-current=page]").getAttribute("data-tab"),target);
    const repeated=await move();
    assert.equal(repeated.report.result.value,"unavailable");
    assert.ok(!repeated.trace.some(v=>v.op==="gui.click"));
    assert.deepEqual(await commandsSince(start),[],"navigation must not fetch a report");
  }
  const first=await page.evaluate(()=>{
    const invoke=window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke=async(command,...args)=>{
      const result=await invoke(command,...args);
      if(command==="doctor_report" && window.badReport) return {...result,checks:[]};
      if(command==="installation_integrity_report") {
        if(window.badReport==="unknown") return {...result,current_version:"unknown"};
        if(window.badReport==="missing-version") return {...result,current_version:" "};
        if(window.badReport==="missing-platform") return {...result,platform:undefined};
        if(window.badReport==="missing-index") return {...result,current_version:"unknown",issues:["release index not found"]};
        if(window.badReport==="empty") return {...result,layout:[],version_checks:[]};
        if(window.badReport==="contradiction") return {...result,layout:[{required:true,present:false}]};
        if(window.badReport==="drift") return {...result,issues:["private issue"],
          version_checks:[{label:"private component",expected:"v1",actual:"v2",ok:false}]};
      }
      return result;
    };
    return window.__mockInvocations.length;
  });
  const run=async(profile,afterClick)=>{
    const result=await runShellLese({...surface,profile,program,afterClick});
    const controls=[...result.trace[0].value].sort();
    assert.deepEqual(controls,["refresh_report","report_counts"]);
    const clicks=result.trace.filter(v=>v.op==="gui.click").map(v=>v.target);
    const body=result.trace.slice(1,-controls.length);
    const read=body.findLast(v=>v.op==="gui.observe" && v.target==="report_counts");
    assert.equal(result.report.result.value,read.value.value);
    assert.doesNotMatch(JSON.stringify(result.trace),/workspace|private|shell|doctor ok|toolchain|macos/i);
    return {value:result.report.result.value,clicks};
  };
  const bad=flag=>page.evaluate(flag=>{window.badReport=flag;},flag);
  const unavailable={value:"unavailable",clicks:["refresh_report"]};
  await navigateTo("overview");
  assert.deepEqual(await run("doctor"),{value:"expired",clicks:[]});
  await navigateTo("setup");
  const doctor=await run("doctor");
  assert.deepEqual(JSON.parse(doctor.value),{scope:"environment_checks",total:3,missing:0});
  assert.equal(await page.locator("#doctor-grid .doctor-state.ok").count(),3);
  await bad("empty");
  assert.deepEqual(await run("doctor"),unavailable);
  assert.equal(await page.locator("#doctor-grid .doctor-state").count(),0);
  await bad(null);
  assert.equal((await run("doctor",async()=>{await open("overview");await open("setup");})).value,"expired");
  assert.equal((await run("doctor")).value,doctor.value);
  await navigateTo("overview");
  await navigateTo("integrity");
  const integrity=await run("integrity");
  await page.waitForFunction(()=>document.querySelector("#integrity-layout-grid").childElementCount>0);
  const expected={scope:"installation_counts",paths:1,missingRequired:0,versions:1,mismatches:0,issues:0,residues:0};
  assert.deepEqual(JSON.parse(integrity.value),expected);
  const inspectedVersion=await page.locator("#integrity-version-value").textContent();
  assert.equal(inspectedVersion,"2.0.0");
  assert.equal(await page.locator("#integrity-headline").textContent(),
    "Standard install contract is healthy for "+inspectedVersion+".");
  await bad("drift");
  assert.deepEqual(JSON.parse((await run("integrity")).value),{...expected,issues:1,mismatches:1});
  assert.match(await page.locator("#integrity-issues").textContent(),/private issue/);
  assert.doesNotMatch(await page.locator("#integrity-policy-copy").textContent(),/follows the standard/);
  await bad("missing-index");
  assert.deepEqual(JSON.parse((await run("integrity")).value),{...expected,issues:1});
  assert.equal(await page.locator("#integrity-version-value").textContent(),"unknown");
  assert.match(await page.locator("#integrity-headline").textContent(),/attention/);
  for(const fault of ["empty","contradiction","missing-version","missing-platform","unknown"]) {
    await bad(fault);
    assert.deepEqual(await run("integrity"),unavailable);
    assert.doesNotMatch(await page.locator("#integrity-headline").textContent(),/healthy/);
    assert.equal(await page.locator("[data-action=repair-installation]").isDisabled(),true);
  }
  await bad(null);
  assert.equal((await run("integrity",()=>page.keyboard.press("Shift"))).value,"expired");
  assert.equal((await run("integrity")).value,integrity.value);
  assert.deepEqual(await commandsSince(first),
    [...Array(4).fill("doctor_report"),...Array(10).fill("installation_integrity_report")]);
  await navigateTo("overview");
  // A pending deployment form belongs to the operator, not this inspection.
  await open("wizard");
  const blocked=await runShellLese({...surface,profile:"overview",program:await readFile(
    new URL("../../apps/installer-gui/examples/leselang/open-overview.lese",import.meta.url),"utf8")});
  assert.equal(blocked.report.result.value,"unavailable");
  assert.ok(!blocked.trace.some(e=>e.op==="gui.click"));
  assert.equal(await page.locator(".panel[data-panel]:visible").getAttribute("data-panel"),"wizard");
}
