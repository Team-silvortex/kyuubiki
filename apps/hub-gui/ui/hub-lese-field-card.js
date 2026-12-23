import { lesePrimer } from "./shared/lese-primer.js";
import { fieldMission, fieldPlan } from "./shared/field-mission.js";

const corrections={
  syntax:"Follow the exact helper and bind structure. Replace only main's controls.",
  readback:"Use the fresh string value of receipt. On an action step click exactly one available button before reading.",
  boundary_mismatch:"The chosen starter did not meet the requested potential boundary. Check free against the goal.",
  hold_mismatch:"At least one temperature is free. Do not hold a responsive heat field.",
};

export function fieldAuthorMessages({stage,brief,feedback,last,trials}) {
  const plan=fieldPlan(brief);
  if (!fieldMission.programs.includes(stage)) throw Error("field:unknown_card");
  const [facts,reading]=trials;
  const task={
    inspect:"Request inspection of the running solvers. Read-only, no service changes.",
    read:"Return the current receipt. No clicks, no edits.",
    entry:"Choose by the measured potential boundary counts. "+(plan.goal==="free_potential" ?
      "Require at least one unknown nodal potential." : "All nodal potentials must be prescribed. Zero unknowns."),
    project:"Request a new project.",
    save:"Save the displayed field as a separate model in this project.",
    solve:"Solve the verified saved input.",
    electric_transfer:"Prepare the synthetic heat draft from the verified electric field.",
    heat_transfer:"Only prepare a structural draft if a temperature is free. With no free temperatures hold the heat result.",
  }[stage];
  const buttons=stage==="inspect" ? ["inspect_services"] : stage==="read" ? [] : facts?.buttons;
  if (!Array.isArray(buttons)) throw Error("field:buttons");
  const input={mission:"Single-cell synthetic coupling, not Joule heating. Write only this stage.",stage,task,
    ...(buttons.length ? {action:"Click exactly one enabled button, then observe receipt.",buttons} : {}),
    read:"receipt",...(stage==="entry" && {choices:facts.choices}),
    ...(stage.endsWith("_transfer") && {boundary:facts.boundary,measured:reading})};
  const messages=[{role:"system",content:lesePrimer(0,!!buttons.length).join("\n")},
    {role:"user",content:JSON.stringify(input)}];
  if (feedback) {
    if (!Object.hasOwn(corrections,feedback.issue)) throw Error("field:invalid_feedback");
    if (last) messages.push({role:"assistant",content:last});
    messages.push({role:"user",content:"Nothing was committed for this step. "+corrections[feedback.issue]+
      " Return the complete corrected program."});
  }
  return messages;
}
