import { installProjectHandoff } from "./project-handoff.js";

const frame = document.querySelector("iframe");
const editor = new URL(location.href).searchParams.get("editor");
const report = value => window.webkit.messageHandlers.qualification.postMessage(value);
const receipts = [], revealed = [], loads = [];
frame.addEventListener("load", () => loads.push(Date.now()));
frame.src = editor + "/?desktopLayout=1&apiBaseUrl=" + encodeURIComponent(editor);

async function run() {
  let ticket;
  const check = installProjectHandoff(frame, async (command, args) => {
    if (command === "claim_project_handoff") { const value = ticket; ticket = null; return value; }
    if (command !== "finish_project_handoff") throw Error(command);
    receipts.push(args);
  }, id => revealed.push(id), editor);
  for (const [i, projectId] of ["wk-second", "wk-second", "wk-absent", "qualification-project"].entries()) {
    const expires = Date.now() + (i ? 8000 : 40000);
    ticket = { id: String(i), projectId, expires };
    while (ticket && Date.now() < expires) {
      await check();
      if (ticket) await new Promise(resolve => setTimeout(resolve, 100));
    }
    const receipt = receipts[i];
    if (!receipt || (projectId === "wk-absent" ? receipt.reason !== "project_not_found" : receipt.selected !== projectId))
      throw Error("No matching receipt for " + projectId + "; focus=" + document.hasFocus());
  }
  report({ receipts, revealed, frameLoads: loads.length });
}
run().catch(error => report({ error: String(error), receipts, revealed, frameLoads: loads.length }));
