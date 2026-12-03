# Five solves, one common baseline. A comparison is not a convergence certificate.
args = {"side": "x_max"}
before = (await ky.invoke("model/inspectSolidFace", args))["solid"]
report = (await ky.invoke("model/checkSolidMeshes", {
    **args, "faceToken": before["faceToken"], "study": "cantilever_axes",
}))["check"]
assert report["study"] == "cantilever_axes" and report["status"] == "compared", report
rows = report["rows"]
assert [r["grid"] for r in rows] == [[2,2,2], [4,2,2], [2,2,4], [8,2,2], [2,2,8]]
assert [(r["nodes"],r["elements"]) for r in rows] == [(27,48),(45,96),(45,96),(81,192),(81,192)]
for index, parent in enumerate([None, 0, 0, 1, 2]):
    b = rows[index]["bending"]
    assert b["workResidual"] <= 1e-8 and b["tipMethod"] == "node"
    for metric, change in [("tipZM", "tipChange"), ("energyJ", "energyChange")]:
        if parent is None:
            assert b[change] is None
        else:
            expected = abs((b[metric] - rows[parent]["bending"][metric]) / b[metric])
            assert abs(b[change] - expected) < 1e-12
assert (await ky.invoke("model/inspectSolidFace", args))["solid"] == before
ky.log("compared-cantilever-axes:", report["axisComparison"])
