import { beamFields, guidedBeam, leseBeam, isGuidedLoad, checkedBeamReading } from "./shared/beam-mission.js";
import { lesePrimer } from "./shared/lese-primer.js";

const correction = {
  syntax:"Use the exact helper declarations and bind structure shown. Only replace main's control names and data.",
  readback:"Read the fresh receipt after the button, or only the receipt on a read-only step.",
  changed_input:"Preserve every dimension, unit, direction, material and boundary in the approved task.",
  clamp_end:"The support was placed on the wrong end. The only allowed clamp is on the left.",
  load_end:"The specified force acts only at the free right end.",
  sizing:"The proposal was outside the grid, too heavy or failed a limit. Check both constraints and the next thinner size.",
};

export function beamAuthorMessages({stage,brief:forceN,trials,feedback,last}) {
  if (!isGuidedLoad(forceN) || !leseBeam.programs.includes(stage)) throw Error("beam:unknown_card");
  const fields=beamFields(stage,"",0,forceN);
  const { spanMm, widthMm, depthMm, modulusGPa }=guidedBeam.input;
  const mission="New synthetic cantilever. Complete only the current stage. The host sequences the next stage.";
  const card={
    inspect:"Hub. Request a read-only solver inspection in Installer. Never start or stop services.",
    project:"Choose an original short English project name using letters and spaces only. No leading or trailing spaces.",
    section:"Enter the initial rectangular section: width "+widthMm+" mm, depth "+depthMm+" mm.",
    geometry:"Build span "+spanMm+" mm, elastic modulus "+modulusGPa+" GPa.",
    support:"Clamp the left end. Restrain both vertical translation and rotation. Each of fix_y and fix_rz takes yes or no.",
    load:"The free end is right. Apply "+forceN+" N there (signed force, upward positive).",
    save:"Commit the current design as a new version. This card will be reused later with fresh controls.",
    solve:"Submit only the current checked version. The request receipt is not the numerical result.",
    result:"Read only. Do not click, write, interpret or shorten the receipt. Return the text of receipt.",
    resize:"V1 depth is "+depthMm+" mm. Use V1 measurements to choose the lightest feasible depth on the 4.1 through 7.0 mm grid, step 0.1 mm. "+
      "Mass scales with depth. Both |Uy| <= "+guidedBeam.tipLimit+" mm and peak stress <= "+guidedBeam.stressLimit+
      " MPa. At depth h multiply measured displacement by (4/h)^3 and stress by (4/h)^2. "+
      "Do the arithmetic before writing the script. Enter one decimal value as text, not an expression.",
  };
  const input={mission:stage==="inspect" ? "Inspect only" : mission,
    stage,task:card[stage],writable:Object.keys(fields),button:stage==="inspect" ? "inspect_services" : leseBeam.buttons[stage],
    read:"receipt"};
  if (stage==="resize") {
    const {tipMm,peakStressMPa}=trials[0];
    input.measured=checkedBeamReading({tipMm,peakStressMPa},depthMm,forceN);
  }
  const messages=[{role:"system",content:lesePrimer(input.writable.length,!!input.button).join("\n")},
    {role:"user",content:JSON.stringify(input)}];
  if (feedback) {
    if (!Object.hasOwn(correction,feedback.issue)) throw Error("beam:invalid_feedback");
    if (last) messages.push({role:"assistant",content:last});
    messages.push({role:"user",content:"Nothing was committed for this step. "+correction[feedback.issue]+
      " Return the whole corrected program."});
  }
  return messages;
}
