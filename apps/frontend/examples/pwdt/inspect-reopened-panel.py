# Read only: the saved plate has its left edge clamped and -1 N on the right.
left = (await ky.invoke("model/inspectPanelEdge", {"edge": "left"}))["boundary"]
right = (await ky.invoke("model/inspectPanelEdge", {"edge": "right"}))["boundary"]
assert left["declarations"] == [{"kind": "supports", "x": True, "y": True}]
assert left["fixedX"] == left["fixedY"] == left["nodes"]
assert right["declarations"] == [{"kind": "totalLoad", "x": 0, "y": -1}]
assert right["totalX"] == 0 and abs(right["totalY"] + 1) <= 1e-12
ky.log("verified-saved-edges:", left["nodes"], right["totalY"], "N")
