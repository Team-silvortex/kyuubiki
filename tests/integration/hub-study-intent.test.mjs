import assert from "node:assert/strict";
import test from "node:test";
import { launchStudyBrowser, missionBrowser, studyShellMock } from "./hub-research.shared.mjs";

test("Hub: blank and global entry lead to the composer, not to a catalogue",async t=>{
  const browser=await launchStudyBrowser();
  t.after(()=>browser.close());
  const run=await missionBrowser(browser,{language:"zh",width:410,height:680});
  const {page}=run;
  await page.goto("http://tauri.localhost",{waitUntil:"networkidle"});
  const ask=page.locator("#home-study-request"), open=page.locator("#hub-mission-open");
  const room=page.locator("#mission-room");
  assert.equal(await page.locator("#home-study-route").inputValue(),"harness");
  for (const pageName of ["home","library","runtimes"]) {
    if(pageName==="library") await page.locator("#projects-tab-library").click();
    if(pageName==="runtimes") await page.locator("#nav-runtimes").click();
    await open.click();
    await ask.waitFor();
    assert.ok(await ask.evaluate(el=>el===document.activeElement),pageName);
    assert.ok(await room.isHidden());
    await ask.fill("三维支架与悬臂梁组合，比较两种刚度");
  }
  await ask.press("Control+Enter");
  await page.locator("#mission-room[open][data-harness]").waitFor();
  assert.equal(await page.locator("#mission-request-text").textContent(),await ask.inputValue());
  for(const id of ["modes","stand-form","force-field","goal","start-local"])
    assert.ok(await page.locator("#mission-"+id).isHidden(),id);
  assert.ok(await page.locator("#mission-start").isVisible());
  await page.keyboard.press("Escape");
  assert.equal(await ask.inputValue(),"三维支架与悬臂梁组合，比较两种刚度");
  assert.equal(run.requests.length+run.submissions.length+run.windows.opened,0);
  assert.deepEqual(run.errors,[]);
});

for (const denied of [false,true]) test(denied
  ? "Hub: first-turn 401 reopens the same request at the key field, without resubmission"
  : "Hub: an incomplete goal asks a question after approval, without opening another app",async t=>{
  const browser=await launchStudyBrowser();
  t.after(()=>browser.close());
  const run=await missionBrowser(browser,{language:"en"});
  const {page,open,configure,start}=run;
  const calls=[];
  await page.route("**/mock-tauri.js",route=>route.fulfill({
    contentType:"text/javascript",body:studyShellMock("en")+`
      const handle=window.__TAURI__.core.invoke;
      window.__TAURI__.core.invoke=(command,args)=>command==="check_study_pool"
        ? Promise.resolve({kind:"harness",members:[{id:"fixture"}],solvers:["solve_spring_1d","solve_unregistered"]})
        : handle(command,args);`,
  }));
  await page.route("https://model.example/v1/chat/completions",async route=>{
    const req=route.request(), headers={"access-control-allow-origin":"http://tauri.localhost",
      "access-control-allow-methods":"POST","access-control-allow-headers":"authorization, content-type"};
    if(req.method()==="OPTIONS") return route.fulfill({headers,status:204});
    calls.push(JSON.parse(req.postDataJSON().messages[1].content));
    if (denied) return route.fulfill({headers,status:401,json:{error:{message:"do not echo this"}}});
    const content=JSON.stringify({action:"ask",note:"What stiffness should I use?"});
    await route.fulfill({headers,json:{choices:[{message:{role:"assistant",content},finish_reason:"stop"}]}});
  });
  const goal="Compare two in-line elastic couplings.";
  await open(async()=>{
    await page.locator("#home-study-request").fill(goal);
    await page.locator("#hub-mission-open").click();
  });
  await configure();
  assert.equal(calls.length,0);
  await start();
  await page.locator("#mission-new:visible").waitFor();
  assert.equal(calls.length,1);
  assert.equal(calls[0].goal,goal);
  assert.deepEqual(calls[0].tools.map(t=>t.tool),["solve_spring_1d"]);
  if (denied) {
    const room=page.locator("#mission-room");
    assert.match(await room.innerText(),/HTTP 401/);
    assert.doesNotMatch(await room.innerText(),/do not echo this/);
    assert.equal(await page.locator("#mission-new").textContent(),"Review connection");
    await page.locator("#mission-new").click();
    assert.equal(await page.locator("#mission-request-text").textContent(),goal);
    assert.ok(await page.locator("#assistant-api-key").evaluate(el=>document.activeElement===el));
    assert.ok(await page.locator("#mission-start").isVisible());
    assert.ok(await page.locator("#mission-stage").isHidden());
    assert.equal(calls.length,1);
    assert.equal(run.submissions.length+run.windows.opened,0);
    assert.deepEqual(run.errors,[]);
    return;
  }
  assert.match(await page.locator("#mission-stage").innerText(),/What stiffness/);
  assert.equal(await page.locator("#mission-room").getAttribute("data-tone"),"stopped");
  await page.locator("#mission-new").click();
  assert.equal(await page.locator("#home-study-request").inputValue(),goal);
  assert.equal(run.submissions.length+run.windows.opened,0);
  assert.deepEqual(run.errors,[]);
});

async function home(t,options={}) {
  const browser=await launchStudyBrowser();
  t.after(()=>browser.close());
  const run=await missionBrowser(browser,{language:"zh",...options});
  const {page}=run;
  await page.goto("http://tauri.localhost",{waitUntil:"networkidle"});
  const $=selector=>page.locator(selector);
  const noRun=()=>{
    assert.deepEqual(run.errors,[]);
    assert.deepEqual(run.confirmations,[]);
    assert.equal(run.requests.length + run.submissions.length + run.windows.opened,0);
  };
  // These tests exercise the opt-in preset recommender, not free planning.
  await page.locator("#home-study-settings").click();
  await page.locator("#home-study-route").selectOption("");
  await page.locator("#home-study-settings").click();
  const ask=$("#home-study-request");
  const review=async text=>{
    await ask.fill(text);
    await $("#hub-mission-open").click();
    await $("#mission-room[open]").waitFor();
  };
  const close=async()=>{
    await $("#mission-hide").click();
    await $("#mission-room[open]").waitFor({state:"hidden"});
  };
  return {page,$,ask,review,close,noRun};
}

test("Hub: IME commit and ordinary Enter edit the draft, never submit or authorize",async t=>{
  const {page,$,ask,close,noRun}=await home(t);
  await ask.focus();
  const text="这次检查悬臂梁，末端向下 ５ Ｎ";
  if (page.context().browser().browserType().name()==="chromium") {
    const cdp=await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition",{text:"xuanbi",selectionStart:6,selectionEnd:6});
    await ask.dispatchEvent("keydown",{key:"Enter",ctrlKey:true,isComposing:true});
    assert.equal(await $("#mission-room").isVisible(),false);
    await cdp.send("Input.insertText",{text});
  } else {
    await ask.dispatchEvent("compositionstart");
    await ask.fill(text);
    await ask.dispatchEvent("keydown",{key:"Enter",ctrlKey:true,isComposing:true});
    assert.equal(await $("#mission-room").isVisible(),false);
    await ask.dispatchEvent("compositionend",{data:text});
  }
  assert.equal(await ask.inputValue(),text);
  await ask.press("Enter");
  assert.equal(await ask.inputValue(),text+"\n");
  assert.equal(await $("#mission-room").isVisible(),false);
  await $("#projects-tab-library").click();
  assert.equal(await $(".hub-head #hub-mission-open").isVisible(),true);
  await $("#projects-tab-start").click();
  assert.equal(await ask.inputValue(),text+"\n");
  assert.equal(await $('button[aria-controls="mission-room"]').count(),1);
  await ask.press("Control+Enter");
  assert.equal(await $("#mission-force").inputValue(),"-5");
  assert.equal(await $("#mission-request-text").textContent(),text);
  assert.equal(await $("#mission-request-check").isVisible(),false);
  await close();
  noRun();
  const saved=await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]));
  assert.ok(!saved.includes(text));
  await page.reload({waitUntil:"networkidle"});
  assert.equal(await ask.inputValue(),"");
  noRun();
});

test("Hub: manual mappings, uncertain loads and out of bounds requests require review",async t=>{
  const {page,$,ask,review,close,noRun}=await home(t);
  const text="比较梁和三维支架，兼顾刚度";
  await ask.fill(text);
  await $("#hub-mission-open").click();
  assert.equal(await $("#mission-room").isVisible(),false);
  assert.equal(await $("#home-study-route").isVisible(),true);
  await $("#home-study-route").selectOption("lese-beam");
  await $("#hub-mission-open").click();
  assert.equal(await $("#mission-start").isDisabled(),true);
  assert.equal(await $("#mission-force").inputValue(),"");
  assert.equal(await $("#mission-request-reviewed").isDisabled(),true);
  await $("#mission-force").selectOption("-2");
  await $("#mission-request-reviewed").check();
  assert.equal(await $("#mission-start").isEnabled(),true);
  await $("#mission-force").selectOption("-5");
  assert.equal(await $("#mission-start").isDisabled(),true);
  await close();
  await review("末端向下 2 N");
  assert.equal(await $("#mission-force").inputValue(),"-2");
  assert.equal(await $("#mission-request-check").isVisible(),false);
  await close();
  await $("#home-study-route").selectOption("");
  await review("悬臂梁末端向下 2 kN");
  assert.equal(await $("#mission-force").inputValue(),"");
  assert.match(await $("#mission-request-note").innerText(),/-2 N.*-3 N.*-5 N/);
  assert.equal(await $("#mission-request-reviewed").isDisabled(),true);
  assert.equal(await $("#mission-request-reviewed").isChecked(),false);
  assert.equal(await $("#mission-start").isDisabled(),true);
  await close();
  await review("设计支架，100×180×200 mm，载荷 [0,0,-3] N");
  assert.equal(await $("#mission-stand-widthMm").inputValue(),"100");
  await $("#mission-stand-widthMm").fill("140");
  await close();
  await $("#hub-mission-open").click();
  assert.equal(await $("#mission-stand-widthMm").inputValue(),"140","preserve edits for the same request");
  await close();
  await ask.fill("新的支架 1×100×100 mm，载荷 [0,0,-2] N");
  await $("#hub-mission-open").click();
  assert.ok(await $("#mission-room").isHidden(),"invalid inputs stay beside the editable request");
  assert.match(await $("#home-study-hint").innerText(),/50.*1000/);
  assert.equal(await $("#mission-stand-widthMm").inputValue(),"140","no partial overwrite on rejection");
  await ask.fill("悬臂梁"+"文".repeat(1000));
  await $("#hub-mission-open").click();
  assert.equal((await ask.inputValue()).length,1003);
  assert.equal(await ask.getAttribute("aria-invalid"),"true");
  assert.equal(await $("#mission-room").isVisible(),false);
  noRun();
});

test("Hub: all seven requests show only their own editable controls with no duplicate bindings",async t=>{
  const {page,$,ask,review,noRun}=await home(t);
  const panels={
    "lese-stand":["三维支架",["stand-form","bind-field"]],
    "lese-beam":["悬臂梁末端向下 3 N",["force-field","bind-field"]],
    "lese":["仪器支座",["reverse-field","bind-field","goal"]],
    "lese-field":["电热场传递",["fixed-field","bind-field"]],
    truss:["桁架",["truss-form","goal"]],
    batch:["批量扫描悬臂梁",["bands-field","goal","rounds"]],
    follow:["悬臂梁末端向下 2 N",["force-field"]],
  };
  const entries=Object.entries(panels);
  const fields=[...new Set(entries.flatMap(([, [,ids]])=>ids))].sort();
  const types=$("#home-study-route");
  assert.deepEqual(await types.evaluate(el=>Array.from(el.options,o=>o.value).filter(Boolean).sort()),["harness",...Object.keys(panels)].sort());
  await $("#home-study-settings").click();
  const initial=await $("#mission-force").elementHandle();
  for (const [mode,[request,expected]] of entries) {
    await types.selectOption(mode);
    await review(request);
    if (!await $("#mission-options").evaluate(el=>el.open)) await $("#mission-settings").click();
    const visible=await page.evaluate(ids=>ids.filter(id=>document.getElementById("mission-"+id).getClientRects().length),fields);
    assert.deepEqual(visible,expected.slice().sort(),mode);
    assert.equal(await $("#mission-hide").textContent(),"修改需求");
    assert.equal(await $("#mission-force").count(),1);
    assert.ok(await initial.evaluate(el=>el===document.getElementById("mission-force")));
    if (mode==="follow") assert.equal(await $("#mission-force").inputValue(),"-2");
    await page.keyboard.press("Escape");
    await $("#mission-room[open]").waitFor({state:"hidden"});
    assert.ok(await ask.evaluate(el=>el===document.activeElement),mode);
  }
  noRun();
});

test("Hub: revising prose does not reset an edited stand or overwrite the separate manual form",async t=>{
  const {ask,$,review,close,noRun}=await home(t);
  const request="三维支架 260×190×215 mm，顶部向下受力 180 N";
  await review("");
  await $("#mission-lese").click();
  await $("#mission-lese-stand").click();
  await $("#mission-stand-summary").click();
  await $("#mission-stand-widthMm").fill("310");
  await $("#mission-stand-stock").fill("15, 25, 35");
  await $("#mission-stand-2-Fx").fill("");
  await close();
  await review(request);
  await $("#mission-stand-modulusGPa").fill("72");
  await $("#mission-stand-stock").fill("10, 20, 30");
  await $("#mission-stand-widthMm").fill("265");
  await close();
  assert.ok(await ask.evaluate(el=>el===document.activeElement));
  await review(request+"，请尽量轻");
  assert.equal(await $("#mission-stand-modulusGPa").inputValue(),"72");
  assert.equal(await $("#mission-stand-stock").inputValue(),"10, 20, 30");
  assert.equal(await $("#mission-stand-widthMm").inputValue(),"265");
  await close();
  await review(request.replace("260","290").replace("180 N","210 N"));
  assert.equal(await $("#mission-stand-widthMm").inputValue(),"290");
  assert.equal(await $("#mission-stand-1-Fz").inputValue(),"-210");
  assert.equal(await $("#mission-stand-modulusGPa").inputValue(),"72");
  await close();
  await review("");
  assert.equal(await $("#mission-stand-widthMm").inputValue(),"310");
  assert.equal(await $("#mission-stand-stock").inputValue(),"15, 25, 35");
  assert.equal(await $("#mission-stand-2-Fx").inputValue(),"");
  assert.equal(await $("#mission-stand-loads input").count(),9);
  noRun();
});

test("Hub: rejected stand requests never present the previous loads for approval",async t=>{
  const {ask,$,review,close,noRun}=await home(t,{width:390,height:680});
  const original="支架 260×190×215 mm，顶部向下受力 180 N";
  await review(original);
  await $("#mission-stand-modulusGPa").fill("72");
  await close();
  for (const tail of ["顶部 12 kN","[0,0,0] N","[1,0,-3] N [1,0,-3] N","[0,0,7000] N","宽 240 mm 宽 340 mm"]) {
    const text="支架 300×230×180 mm，"+tail;
    await ask.fill(text);
    await ask.press("Control+Enter");
    assert.ok(await $("#mission-room").isHidden(),tail);
    assert.equal(await ask.inputValue(),text);
    assert.equal(await ask.getAttribute("aria-invalid"),"true");
    assert.ok(await ask.evaluate(el=>el===document.activeElement));
    assert.ok(await $("#home-study-hint").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  await review(original);
  assert.equal(await $("#mission-stand-modulusGPa").inputValue(),"72");
  assert.equal(await $("#mission-stand-1-Fz").inputValue(),"-180");
  noRun();
});

test("Hub: acknowledging a partial draft does not approve later input or case changes",async t=>{
  const {review,close,$,noRun}=await home(t);
  const ack=$("#mission-request-reviewed"), start=$("#mission-start");
  await review("三维支架，宽 260 mm");
  await ack.check();
  assert.ok(await start.isEnabled());
  await $("#mission-stand-modulusGPa").fill("72");
  assert.ok(!await ack.isChecked());
  assert.ok(await start.isDisabled());
  await ack.check();
  await $("#mission-stand-add").click();
  assert.ok(!await ack.isChecked());
  assert.ok(await start.isDisabled());
  await $("#mission-stand-4-Fz").fill("-200");
  await ack.check();
  await $("#mission-stand-loads button").last().click();
  assert.ok(!await ack.isChecked());
  await ack.check();
  await $("#mission-stand-reset").click();
  assert.ok(!await ack.isChecked());
  await close();
  await review("三维支架，宽 260 mm");
  assert.ok(!await ack.isChecked());
  await close();
  await review("桁架 5 N");
  await ack.check();
  await $("#mission-goal").fill("改为 3 N");
  assert.ok(!await ack.isChecked());
  noRun();
});

test("Hub: a preference stays editable, drafts are not code and clearing one removes it from manual mode",async t=>{
  const {page,$,ask,review,close,noRun}=await home(t,{language:"en",width:390,height:670});
  const note="Design a lighter <b>instrument rack</b> with minimal deflection";
  await review(note);
  assert.equal(await $("#mission-goal").inputValue(),note);
  assert.equal(await $("#mission-request-review b").count(),0);
  await close();
  await review("");
  assert.equal(await $("#mission-goal").inputValue(),"");
  await close();
  await ask.fill("beam down 1.25 kN "+"W".repeat(880));
  await $("#home-study-settings").click();
  await $("#hub-mission-open").click();
  assert.equal(await $("#mission-request-check").isVisible(),true);
  for (const id of ["#mission-start","#mission-hide"]) {
    const rect=await $(id).boundingBox();
    assert.ok(rect && rect.x>=0 && rect.x+rect.width<=390 && rect.y>=0 && rect.y+rect.height<=670,id);
  }
  await close();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  noRun();
});

test("Hub: an ordinary request previews named dimensions and a single directed apex load",async t=>{
  const {page,$,ask,noRun}=await home(t,{language:"en",width:1230,height:780});
  const text="Design a light 3D instrument stand: width 260 mm, depth 190 mm, height 215 mm. Apex downward load of 180 N.";
  await ask.fill(text);
  if (process.env.KYUUBIKI_UPDATE_DOC_SCREENSHOTS==="1")
    await $("#home-study").screenshot({path:"docs/assets/screenshots/hub-study-request.png"});
  await ask.press("Meta+Enter");
  await $("#mission-room[open]").waitFor();
  assert.equal(await $("#mission-request-text").textContent(),text);
  assert.equal(await $("#mission-request-check").isVisible(),false);
  const actual=await page.evaluate(()=>[...document.querySelectorAll("#mission-stand-form input[type=number]")].map(el=>el.valueAsNumber));
  assert.deepEqual(actual.slice(0,3),[260,190,215]);
  assert.deepEqual(actual.slice(6),[0,0,-180]);
  assert.match(await $("#mission-stand-budget").textContent(),/3 × 1 = 3/);
  noRun();
});
