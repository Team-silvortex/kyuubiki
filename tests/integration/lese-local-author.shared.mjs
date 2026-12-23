// Optional, explicitly addressed loopback model. No provider profile, key,
// cookies, tools or model-suggested destinations cross this boundary.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { lesePrimer } from "../../apps/desktop-shared/ui/lese-primer.js";

const hash=source=>createHash("sha256").update(source).digest("hex");

export async function localAuthor({model,port,out,limit,protocol}) {
  assert.match(model,/^[\w.:_-]{1,80}$/);
  assert.match(port,/^\d{5}$/);
  assert.ok(+port>=11000 && +port<=65535 && Number.isSafeInteger(limit) && limit>0 && limit<=20);
  const base="http://127.0.0.1:"+port+"/api/";
  const get=async (route,body)=>{
    const r=await fetch(base+route,{redirect:"error",credentials:"omit",signal:AbortSignal.timeout(110000),
      ...(body && {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})});
    assert.equal(r.status,200);
    return r.json();
  };
  const catalog=await get("tags");
  const {digest}=catalog.models.find(m=>m.model===model)??{};
  assert.match(digest,/^[a-f0-9]{64}$/);
  const records=[];
  let last;
  return {
    async write({stage,mission,task,available,feedback,observation}) {
      assert.match(stage,/^[a-z_]{1,30}$/);
      assert.ok(records.length<limit,"per-run author budget exhausted");
      const previous=feedback && last?.stage===stage ? {feedback,unaccepted:last.program} : undefined;
      const fields=Object.values(available).filter(op=>op==="set_text").length;
      const primer=lesePrimer(fields,Object.values(available).includes("click"));
      const messages=[{role:"system",content:[...protocol,...primer].join("\n")},{role:"user",content:JSON.stringify({
        mission,current:{stage,task,available},observation,previous,
      })}];
      const start=performance.now();
      const reply=await get("chat",{model,messages,stream:false,...(model.startsWith("gpt-oss:")?{think:"low"}:{}),
        options:{temperature:0,num_ctx:8192,num_predict:2048}});
      assert.equal(reply.model,model);
      assert.equal(reply.done,true);
      assert.equal(reply.done_reason,"stop","model output incomplete; no write submitted");
      const program=reply.message.content.trim().replace(/^```(?:lese)?\s*\n([\s\S]*?)\n```$/i,"$1").trim();
      assert.ok(program && Buffer.byteLength(program)<=16384 && !program.includes("\0"));
      const sha256=hash(program);
      const file="turn-"+String(records.length+1).padStart(2,"0")+"-"+stage.replaceAll("_","-")+".lese";
      const trace={turn:records.length+1,stage,file,sha256,model,digest,ms:Math.round(performance.now()-start),
        promptDigest:hash(JSON.stringify(messages)),repair:!!previous,input:reply.prompt_eval_count,output:reply.eval_count};
      assert.ok(Number.isSafeInteger(trace.input) && Number.isSafeInteger(trace.output));
      await writeFile(path.join(out,file),program,{flag:"wx",mode:0o600});
      await writeFile(path.join(out,file+".json"),JSON.stringify(trace,null,2)+"\n",{flag:"wx",mode:0o600});
      records.push(trace);
      last={program,stage};
      console.log(JSON.stringify({event:"authored",...trace}));
      return {file,program,sha256};
    },
    summary:()=>({model,digest,requests:records.length,input:records.reduce((s,r)=>s+r.input,0),
      output:records.reduce((s,r)=>s+r.output,0),ms:records.reduce((s,r)=>s+r.ms,0)}),
  };
}
