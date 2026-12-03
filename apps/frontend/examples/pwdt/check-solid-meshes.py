# Run this on an orchestrated project with at least one declared nonzero face load.
face = (await ky.invoke("model/inspectSolidFace", {"side": "x_max"}))["solid"]
check = (await ky.invoke("model/checkSolidMeshes", {"side": face["side"], "faceToken": face["faceToken"]}))["check"]
assert [r["nodes"] for r in check["rows"]] == [8, 27, 125]
assert [r["elements"] for r in check["rows"]] == [6, 48, 384]
assert check["projectSupport"] == face["support"]
if face["support"] != "three_points":
    assert [r["balance"]["supportedNodes"] for r in check["rows"]] == [4, 9, 25]
assert [r["probe"]["method"] for r in check["rows"]] == ["edge_midpoint", "node", "node"]
assert all(r["probe"]["position"] == [1, 0.5, 0.25] for r in check["rows"])
assert (await ky.invoke("model/inspectSolidMeshes", {}))["check"] == check
ky.log("verified-solid-meshes:", check["status"], check["probeStatus"],
       [(r["peak"]["position"], r["displacement"], r["probe"]["u"]) for r in check["rows"]])
