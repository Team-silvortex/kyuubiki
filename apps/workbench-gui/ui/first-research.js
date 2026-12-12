import { studyCopy } from "./first-research-copy.js";
import { bindStudyDesigns, sameParameters, studyCases } from "./first-research-designs.js";
import { bindStudyHistory, checkedMechanics } from "./first-research-history.js";
import { bindStudySweep } from "./first-research-sweep.js";

const mm = m => m && Math.abs(m) < 1e-9 ? (m * 1000).toExponential(3) : (m * 1000).toFixed(6);

// A complete result requires all six *durable* receipts, not six progress notifications.
function checkedRows(report, agent, parameters, cases) {
  if (!sameParameters(parameters, report?.parameters) ||
      !Array.isArray(report?.rows) || report.rows.length > cases.length ||
      !["complete", "stopped", "failed"].includes(report.state)) return false;
  const complete = report.state === "complete";
  if (complete && (!report.directory || report.rows.length !== cases.length || report.error)) return false;
  const run = report.rows[0]?.job_id?.match(/^(beam-\d{1,39})-/)?.[1];
  return report.rows.every((r, i) => run && r?.job_id === run + "-" + cases[i].id &&
    r.case === cases[i].id && r.agent_id === agent &&
    r.thickness_mm === cases[i].t && r.downward_force_n === cases[i].force &&
    [r.check?.tip_uy_m, r.check?.analytic_tip_uy_m, r.check?.abs_error_m].every(Number.isFinite) &&
    (!complete || (r.check.passed === true && checkedMechanics(r.check) &&
      r.check.within_nominal_tip_limit === (Math.abs(r.check.tip_uy_m) <= 0.001))));
}

export function bindFirstResearch(invoke) {
  const dialog = document.getElementById("first-study");
  const opener = document.getElementById("open-study");
  const action = dialog.querySelector("#study-action");
  const close = dialog.querySelector("#study-close");
  const status = dialog.querySelector("#study-status");
  const path = dialog.querySelector("#study-path");
  const details = dialog.querySelector("details");
  const designs = bindStudyDesigns(dialog, render);
  const edit = dialog.querySelector("#study-edit");
  let submitted = null;
  let cases = studyCases(designs.nominal, true);
  const cells = cases.map(() => {
    const row = dialog.querySelector("tbody").insertRow();
    return Array.from({ length: 6 }, () => row.insertCell());
  });
  let copy = studyCopy("en"), phase = "idle", agent = "", generation = 0;
  let completed = 0, report = null, error = "", requestId;
  const busy = () => phase === "running" || phase === "stopping";
  const history = bindStudyHistory(dialog, invoke, designs.nominal, checkedRows, parameters => {
    if (parameters) designs.fill(parameters);
    void check();
    dialog.querySelector("#study-span").focus();
  });
  const sweep = bindStudySweep(dialog, invoke, () => agent, check);

  function render() {
    dialog.dataset.phase = phase;
    designs.display(submitted);
    dialog.querySelector("#study-agent").textContent = agent || "…";
    const label = { unavailable: copy.unavailable, failed: copy.failed, complete: copy.passed,
      stopped: copy.stopped, stopping: copy.stop, checking: "…" }[phase];
    status.textContent = [label, submitted && completed + " / 6"].filter(Boolean).join(" · ");
    status.hidden = !status.textContent;
    close.disabled = busy();
    history.toggle.disabled = busy();
    sweep.refresh(copy, busy(), phase === "checking");
    const invalid = !submitted && !designs.valid(copy);
    action.disabled = phase === "checking" || phase === "stopping" || (busy() && completed === 6) ||
      (phase === "ready" && invalid);
    edit.hidden = phase !== "complete";
    action.hidden = phase === "complete";
    action.textContent = busy() ? copy.stop :
      ["unavailable", "failed", "stopped"].includes(phase) ? copy.retry : copy.run;
    path.hidden = !report?.directory;
    path.textContent = report?.directory || "";
    if (phase === "complete") {
      const separator = path.textContent.includes("\\") ? "\\" : "/";
      path.textContent += separator + "cantilever-review.kyuubiki.json";
    }
    details.hidden = !error;
    details.querySelector("code").textContent = error;
    cells.forEach(([design, load, solver, analytic, delta, limit], index) => {
      design.textContent = cases[index].label;
      load.textContent = String(cases[index].force);
      const value = report?.rows[index]?.check;
      solver.textContent = value ? mm(value.tip_uy_m) : "·";
      analytic.textContent = value ? mm(value.analytic_tip_uy_m) : "·";
      delta.textContent = value ? value.abs_error_m.toExponential(2) : index < completed ? "✓" : "·";
      delta.parentElement.dataset.result = value ? (value.passed ? "pass" : "fail") : "";
      const within = phase === "complete" ? value.within_nominal_tip_limit : null;
      limit.textContent = within === null ? "·" : within ? "≤ 1" : "> 1";
      limit.classList.toggle("exceeds", within === false);
    });
  }

  async function check() {
    const attempt = ++generation;
    phase = "checking";
    submitted = null;
    report = null;
    completed = 0;
    agent = error = "";
    details.open = false;
    render();
    try {
      const id = await invoke("study_agent");
      if (attempt !== generation) return;
      if (typeof id !== "string" || !id.trim()) throw new Error("Missing Agent ID");
      agent = id;
      phase = "ready";
    } catch (err) {
      if (attempt !== generation) return;
      phase = "unavailable";
      error = String(err);
    }
    render();
  }

  async function run() {
    if (!designs.valid(copy)) return;
    submitted = designs.read();
    cases = studyCases(submitted, sameParameters(submitted, designs.nominal));
    const attempt = ++generation;
    phase = "running";
    render();
    try {
      requestId = crypto.getRandomValues(new Uint32Array(1))[0];
      const progress = new window.__TAURI__.core.Channel();
      progress.onmessage = count => {
        if (generation === attempt && busy() && Number.isInteger(count) && count > completed && count <= 6) {
          completed = count;
          render();
        }
      };
      const result = await invoke("run_study", { agent, id: requestId, parameters: submitted, progress });
      if (result === null) {
        submitted = null;
        phase = "ready"; // Cancelled folder picker, nothing was submitted.
      } else {
        if (!checkedRows(result, agent, submitted, cases)) throw new Error("Invalid study receipt");
        report = result;
        completed = report.rows.length;
        phase = result.state;
        if (phase === "complete") history.remember(report);
        error = phase === "failed" ? String(report.error || "") : "";
      }
    } catch (err) {
      phase = "failed";
      error = String(err);
    }
    render();
  }

  edit.addEventListener("click", () => {
    if (phase !== "complete") return;
    void check();
    dialog.querySelector("#study-span").focus();
  });
  action.addEventListener("click", async () => {
    if (phase === "ready") return run();
    if (["failed", "unavailable", "stopped"].includes(phase)) return check();
    if (phase !== "running") return;
    phase = "stopping";
    render();
    const attempt = generation;
    try {
      if (await invoke("stop_study", { id: requestId })) return;
    } catch { /* The run's final receipt remains authoritative. */ }
    if (generation === attempt && phase === "stopping") {
      phase = "running";
      render();
    }
  });
  dialog.addEventListener("cancel", event => { if (busy() || sweep.busy()) event.preventDefault(); });
  close.addEventListener("click", () => { if (!busy() && !sweep.busy()) dialog.close(); });

  function open() {
    if (dialog.open || document.querySelector("dialog[open]")) return false;
    dialog.showModal();
    void check();
    return dialog.open && dialog.getClientRects().length > 0;
  }
  opener.addEventListener("click", open);
  return {
    open,
    translate(language) {
      copy = studyCopy(language);
      history.translate(copy);
      opener.textContent = copy.title;
      dialog.querySelectorAll("[data-study-label]").forEach(el => {
        el.textContent = copy[el.dataset.studyLabel];
      });
      render();
    },
  };
}
