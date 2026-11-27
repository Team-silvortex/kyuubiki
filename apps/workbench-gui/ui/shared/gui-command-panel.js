import { GUI_PROTOCOL } from "./gui-automation.js";
// The panel uses exactly the same text boundary as an external language adapter.
export function mountGuiCommandPanel(root, host) {
    if (!root)
        return;
    const summary = document.createElement("summary");
    summary.textContent = "GUI Automation · JSON";
    const input = document.createElement("textarea");
    input.rows = 5;
    input.style.width = "100%";
    input.setAttribute("aria-label", "JSON request");
    input.spellcheck = false;
    input.value = JSON.stringify({ version: GUI_PROTOCOL, surface: host.surface, op: "describe" }, null, 2);
    const run = document.createElement("button");
    run.type = "button";
    run.textContent = "▶ JSON";
    run.setAttribute("aria-label", "Run JSON request");
    const output = document.createElement("pre");
    output.style.cssText = "max-height:14rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere";
    output.setAttribute("role", "status");
    run.addEventListener("click", async () => {
        run.disabled = true;
        try {
            output.textContent = JSON.stringify(JSON.parse(await host.request(input.value)), null, 2);
        }
        finally {
            run.disabled = false;
        }
    });
    root.replaceChildren(summary, input, run, output);
}
