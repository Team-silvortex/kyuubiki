# Run inside Workbench PWDT. This example does not save or replace the editor model.
panel = ky.state()["panelConvergence"]
if panel is None:
    raise RuntimeError("Select a triangle or quadrilateral structural panel first.")
if panel["status"] != "idle":
    raise RuntimeError("Inspect the existing panel check before starting a new series.")

reply = await ky.invoke("model/checkPanelMeshes", {
    "contextId": panel["contextId"], "revision": panel["revision"], "source": "reference",
})
observed = ky.state()["panelConvergence"]
if observed != reply["panelConvergence"]:
    raise RuntimeError("The workspace changed after submission; do not refine automatically.")
ky.log("panel-check", observed["status"], [row["jobId"] for row in observed["rows"]])
