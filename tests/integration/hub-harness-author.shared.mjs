// Fixture responses only. Never supplied to the planner as a solution or prompt.
import { visitProgram } from "../../apps/hub-gui/ui/shared/lese-visit.js";

export const driver={
  activate:visitProgram("receipt","sample").replace("main()","main(control: string)").replace('name: "sample"',"name: control"),
  observe:visitProgram("receipt"),
};
const write=`fn write(k: string, v: string) =
  bind(h: gui.find(name: k), body:
  bind(r: gui.observe(target: h), body:
  gui.set_text(target: h, expected_revision: field(value: r, name: "revision"), text: v)))`;
export function proposal(button,fields) {
  const lines=Object.entries(fields).map(([k,v],i)=>
    'bind(x'+i+': write(k: "' + k + '", v: ' +JSON.stringify(v)+ '), body: ');
  return write+'\n'+visitProgram("receipt",button).replace("main() =","main() = "+lines.join(""))+
    ')'.repeat(lines.length);
}
