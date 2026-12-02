# Read the saved end supports of a simply supported plate. Does not modify the model.
edge = "bottom"
before = (await ky.invoke("model/inspectPanelEdge", {"edge": edge}))["boundary"]
start, end = before["rangeM"]
for at, fix_x in [(start, True), (end, False)]:
    expected = {"kind": "pointSupport", "atM": at, "x": fix_x, "y": True}
    assert expected in before["declarations"]
    point = (await ky.invoke("model/inspectPanelEdge", {"edge": edge, "atM": at}))["boundary"]["point"]
    assert point["xM"] == at and point["fixedX"] == fix_x and point["fixedY"]
ky.log("verified-pin-roller:", start, end, "m")
series = ky.state()["panelConvergence"]
if series["source"] == "editor" and series["rows"]:
    latest = series["rows"][-1]
    balance = latest.get("forceBalance")
    if balance is None:
        ky.log("reactions not reported:", latest["jobId"])
    else:
        ky.log("measured-pin-roller:", latest["jobId"], balance["supports"],
               "net force (N)", balance["residualN"], "net moment (N m)", balance["residualMomentNm"])
