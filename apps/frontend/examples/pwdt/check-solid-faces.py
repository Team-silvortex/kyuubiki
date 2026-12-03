# Read-only: verify the reopened adjacent-face pilot without dispatching a solve.
expected = {"x_max": [2, -4, 3], "z_max": [6, 1, -2]}
for side, force in expected.items():
    face = (await ky.invoke("model/inspectSolidFace", {"side": side}))["solid"]
    assert face["total_force_n"] == force, (side, face)
workflow = await ky.invoke("model/prepareSolidFaceWorkflow", {"side": side, "faceToken": face["faceToken"]})
bridge = next(n for n in workflow["graph"]["nodes"] if n.get("operator_id") == "bridge.solid_tetra_face_loads")
assert {f["side"]: f["total_force_n"] for f in bridge["config"]["faces"]} == expected
seed = workflow["input_artifacts"]["seed"]
assert len(seed["elements"]) == 6 and len(seed["nodes"]) == 8
if face["support"] != "three_points":
    _, axis, end = face["support"].split("_")
    coordinate = (min if end == "min" else max)(n[axis] for n in seed["nodes"])
    assert all(all(n["fix_" + a] == (n[axis] == coordinate) for a in "xyz") for n in seed["nodes"])
assert all(n["load_x"] == n["load_y"] == n["load_z"] == 0 for n in seed["nodes"])
ky.log("verified-solid-faces:", sorted(expected), "with unloaded tetrahedral seed")
