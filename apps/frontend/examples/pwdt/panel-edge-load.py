# Workbench PWDT: use on an axis-aligned structural panel; edits the current model.
edge = "right"
before = (await ky.invoke("model/inspectPanelEdge", {"edge": edge}))["boundary"]
await ky.invoke("model/applyPanelEdge", {
    "edge": edge, "edgeToken": before["edgeToken"], "edit": {"kind": "totalLoad", "x": 0, "y": -1},
})
after = (await ky.invoke("model/inspectPanelEdge", {"edge": edge}))["boundary"]
assert after["nodes"] == before["nodes"] and after["totalX"] == 0 and abs(after["totalY"] + 1) <= 1e-12
ky.log("verified-panel-edge:", after["nodes"], after["totalX"], after["totalY"], "N")
