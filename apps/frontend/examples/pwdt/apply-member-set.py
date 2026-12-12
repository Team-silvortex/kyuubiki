# Workbench PWDT: apply area (m^2) only to the named members of a frame or truss.
name = "Posts"
before = await ky.invoke("selection/inspectSet", {"name": name})
assert before["kind"] == "member" and before["count"] > 0 and before["missing"] == 0
receipt = await ky.invoke("state/applyModelBatch", {
    "token": before["token"],
    "query": {"kind": "set", "name": name},
    "operation": {"kind": "members", "scope": "selected", "area": 0.022},
})
assert receipt["affectedMembers"] == before["count"]
after = await ky.invoke("selection/inspectSet", {"name": name})
assert after["count"] == before["count"] and after["missing"] == 0
ky.log("verified-member-set:", name, after["count"])
