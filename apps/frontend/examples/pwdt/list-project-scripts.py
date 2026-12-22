# Read-only inventory for the active saved project. No script source or execution.
import json

receipt = await ky.list_project_scripts()
assert receipt["ok"] and receipt["projectId"]
for script in receipt["scripts"]:
    assert "source" not in script
    assert script["path"].startswith("Assets/Scripts/")
ky.log("lese-inventory:", json.dumps({
    "projectId": receipt["projectId"],
    "revision": receipt["revision"],
    "scripts": receipt["scripts"],
}, separators=(",", ":")))
