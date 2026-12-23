import type { Adapter } from "../../../../desktop-shared/src/lese-bridge";
import { checkLegs, reviseLegs, standBase, standDesignCard, standRejection, standButtons, type StandStage as Stage, type StandBrief, type Legs, type StandTrial } from "../../../../desktop-shared/src/stand-mission.ts";

const labels={
  design:"Propose the next leg arrangement.",
  project:"Create the blank project for the approved design.",
  geometry:"Assemble the accepted design with the current approved load.",
  save:"Save this geometry and load as the next version.",
  solve:"Solve exactly the saved version.",
} as const;

export function standProposal(stage:Stage, brief:StandBrief, prior:StandTrial[], active:()=>boolean) {
  const button=standButtons[stage],caption=labels[stage];
  const valid=()=>{if (!active()) throw Error("stand:expired");};
  const base=stage==="design" ? standBase(brief,prior) : undefined;
  const receipt=(phase:string,details?:object)=>JSON.stringify({stage,phase,base,nonce:crypto.randomUUID(),...details});
  let value=receipt("ready"), written=false, submitted=false, accepted=false, text="";
  let proposal:Legs|undefined;
  const controls:Record<string,Adapter>={
    receipt:{read(){
      valid();
      return {role:"text_field",title:"Stand proposal",value,enabled:true,editable:false,clicks:0};
    }},
  };
  const revise=prior.length>0;
  if (stage==="design") controls[revise?"leg_edits_mm2":"sections_mm2"]={
    read() {
      valid();
      return {role:"text_field",title:revise?"Leg edits by socket (mm²)":"Areas in socket order (mm²)",value:text,
        enabled:!submitted,editable:!written && !submitted,clicks:0};
    },
    setText(input,ctx){ctx.commit(()=>{
      valid();
      if (submitted || written || typeof input!=="string" || input.length>80) throw Error("stand:invalid_field");
      text=input;
      written=true;
    });},
  };
  controls[button]={
    read(){
      valid();
      return {role:"button",title:caption,value:stage,enabled:!submitted && (stage!=="design" || written),
        editable:false,clicks:Number(submitted)};
    },
    click(ctx){ctx.commit(()=>{
      valid();
      if (submitted || (stage==="design" && !written)) throw Error("stand:unavailable");
      submitted=true;
      if (stage==="design") {
        const result=(revise?reviseLegs:checkLegs)(text,brief,prior);
        if ("issue" in result) {
          value=receipt("rejected",{...result,reason:standRejection(result.issue)});
          return;
        }
        proposal=result.areas;
      }
      value=receipt("prepared",proposal?{areas:proposal}:undefined);
      accepted=true;
    });},
  };
  return {
    controls,
    card(){
      valid();
      return stage==="design"?standDesignCard(brief,prior):
        {mission:"Analyze the approved 3D instrument stand.",task:caption+' Press the button then read "receipt".'};
    },
    verify(observed:string) {
      valid();
      if (!accepted || observed!==value) throw Error("stand:receipt");
      return proposal;
    },
  };
}
