# Live presentation navigates to the actual model controls. Set mode to "quiet"
# to stay in the console; no per-face animation or mesh preview is needed.
mode = "live"
if mode == "live":
    await ky.invoke("nav/setSidebarSection", {"section": "model"})
    await ky.invoke("nav/setTabs", {"modelTab": "tools", "modelToolsPage": "generate"})
face = (await ky.invoke("model/inspectSolidFace", {"side": "x_max"}))["solid"]
run = await ky.invoke("model/runSolidModeling", {
    "side": face["side"], "faceToken": face["faceToken"], "mode": mode, "useExample": True
})
ky.log("solid-modeling:", run["check"]["status"], [r["jobId"] for r in run["check"]["rows"]])
