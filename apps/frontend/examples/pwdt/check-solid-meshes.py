# Run this on an orchestrated project with at least one declared nonzero face load.
face = (await ky.invoke("model/inspectSolidFace", {"side": "x_max"}))["solid"]
check = (await ky.invoke("model/checkSolidMeshes", {"side": face["side"], "faceToken": face["faceToken"]}))["check"]
assert [r["nodes"] for r in check["rows"]] == [8, 27, 125]
assert [r["elements"] for r in check["rows"]] == [6, 48, 384]
assert (await ky.invoke("model/inspectSolidMeshes", {}))["check"] == check
ky.log("verified-solid-meshes:", check["status"], [r["displacement"] for r in check["rows"]])
