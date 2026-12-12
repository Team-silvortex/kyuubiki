"use client";

import type {
  WorkbenchScriptActionDefinition,
  WorkbenchScriptMacroDefinition,
} from "./workbench-script-runtime-types.ts";

export const WORKBENCH_SCRIPT_ACTIONS: WorkbenchScriptActionDefinition[] = [
  { id: "state/listLoadCases", category: "state", risk: "normal",
    summary: { en: "List named nodal load cases, missing references, comparison and model token. For 2D/3D trusses and 2D frames.",
      zh: "列出节点工况、缺失数、对比进度和模型 token。支持二维/三维桁架和二维框架。" } },
  { id: "state/saveLoadCase", category: "state", risk: "normal",
    summary: { en: "Save current forces, moments and restraints. Use replace:true to overwrite. Pass token to guard against edits.",
      zh: "保存当前节点力、力矩和约束。覆盖需 replace:true，可传 token 防止模型变化。" }, payloadExample: { name: "Rated" } },
  { id: "state/applyLoadCase", category: "state", risk: "normal",
    summary: { en: "Replace current loads and restraints with one saved case. Undoable.",
      zh: "用已存工况替换当前载荷与约束，可撤销。" }, payloadExample: { name: "Rated" } },
  { id: "state/deleteLoadCase", category: "state", risk: "normal",
    summary: { en: "Delete only the saved case, not current loads.", zh: "只删除已存工况，不改当前载荷。" },
    payloadExample: { name: "Rated" } },
  { id: "state/compareLoadCases", category: "state", risk: "normal",
    summary: { en: "Solve all saved cases in order, returning peak displacement (m), stress (Pa) and job IDs.",
      zh: "依次求解所有已存工况，返回峰值位移 (m)、应力 (Pa) 和任务 ID。" } },
  { id: "state/previewLoadCase", category: "state", risk: "normal",
    summary: { en: "Preview deformation or stress. Add compareWith and mode (split or difference: compareWith minus name). Pass name: null to exit.",
      zh: "预览变形或应力。传 compareWith 和 mode：split 分屏，difference 差值（compareWith 减 name）。传 name: null 退出。" },
    payloadExample: { name: "Rated", compareWith: "Double", mode: "difference", field: "stress" } },
  { id: "state/stopLoadCases", category: "state", risk: "normal",
    summary: { en: "Stop after the current case. The active job is not cancelled.", zh: "当前工况完成后停止，不取消在途任务。" } },
  {
    id: "nav/setSidebarSection",
    category: "navigation",
    risk: "normal",
    summary: {
      en: "Switch the left rail section.",
      zh: "切换左侧主分区。",
    },
    payloadExample: { section: "system" },
  },
  {
    id: "nav/setStudyKind",
    category: "navigation",
    risk: "normal",
    summary: {
      en: "Switch the active study kind.",
      zh: "切换当前研究类型。",
    },
    payloadExample: { studyKind: "truss_3d" },
  },
  {
    id: "nav/setTabs",
    category: "navigation",
    risk: "normal",
    summary: {
      en: "Switch study, model, workflow, library, system, or data subtabs in one action.",
      zh: "一次动作切换 study、model、workflow、library、system 或 data 子标签。",
    },
    payloadExample: { workflowPanelTab: "builder", libraryTab: "projects", systemPanelTab: "data", systemDataTab: "results" },
  },
  {
    id: "settings/patch",
    category: "settings",
    risk: "normal",
    summary: {
      en: "Patch language, theme, runtime mode, or direct mesh settings.",
      zh: "批量更新语言、主题、运行模式或直连 Mesh 设置。",
    },
    payloadExample: { theme: "graphite", frontendRuntimeMode: "direct_mesh_gui" },
  },
  {
    id: "runtime/refreshAll",
    category: "runtime",
    risk: "normal",
    summary: {
      en: "Refresh health, jobs, results, and projects.",
      zh: "刷新健康状态、任务、结果和项目。",
    },
  },
  {
    id: "store/stageEntry",
    category: "store",
    risk: "normal",
    summary: {
      en: "Stage one exact Store reference; optionally pin sourceId, version, packageRef and target. Ambiguous matches are rejected.",
      zh: "精确选择商店引用并加入项目；可指定 sourceId、version、packageRef 和 target，匹配不唯一时拒绝。",
    },
    payloadExample: { kind: "operator", entryId: "solve.bar_1d", sourceId: "builtin.local", version: "1.0.0" },
  },
  {
    id: "store/removeEntry",
    category: "store",
    risk: "destructive",
    requiresConfirmation: true,
    summary: {
      en: "Remove a staged Store asset from the selected project after confirmation.",
      zh: "确认后从当前项目移除已加入的商店资产。",
    },
    payloadExample: { kind: "operator", entryId: "solve.bar_1d" },
  },
  {
    id: "store/exportManifest",
    category: "store",
    risk: "normal",
    summary: {
      en: "Export the selected project Store manifest.",
      zh: "导出当前项目的商店 manifest。",
    },
  },
  {
    id: "project/create",
    category: "project",
    risk: "normal",
    summary: {
      en: "Create and select a project.",
      zh: "创建并选中一个项目。",
    },
    payloadExample: { name: "Automation Demo", description: "Created from WASM Python" },
  },
  {
    id: "project/select",
    category: "project",
    risk: "normal",
    summary: {
      en: "Select a project by id.",
      zh: "按 id 选中项目。",
    },
    payloadExample: { projectId: "proj_123" },
  },
  {
    id: "project/updateSelected",
    category: "project",
    risk: "normal",
    summary: {
      en: "Rename or edit the selected project.",
      zh: "更新当前选中项目。",
    },
    payloadExample: { name: "Renamed Project", description: "Updated from script" },
  },
  {
    id: "project/deleteSelected",
    category: "project",
    risk: "destructive",
    requiresConfirmation: true,
    summary: {
      en: "Delete the selected project after operator confirmation.",
      zh: "删除当前选中项目，执行前需要操作员确认。",
    },
  },
  {
    id: "project/exportJson",
    category: "project",
    risk: "sensitive",
    requiresConfirmation: true,
    summary: {
      en: "Export the selected project as JSON after confirmation.",
      zh: "将当前项目导出为 JSON，执行前需要确认。",
    },
  },
  {
    id: "project/exportZip",
    category: "project",
    risk: "sensitive",
    requiresConfirmation: true,
    summary: {
      en: "Export the selected project as a .kyuubiki bundle after confirmation.",
      zh: "将当前项目导出为 .kyuubiki 包，执行前需要确认。",
    },
  },
  {
    id: "model/generateTruss",
    category: "model",
    risk: "normal",
    summary: {
      en: "Generate the current parametric 2D truss model.",
      zh: "生成当前参数化二维桁架模型。",
    },
  },
  {
    id: "model/generatePanel",
    category: "model",
    risk: "normal",
    summary: {
      en: "Generate the current rectangular panel mesh.",
      zh: "生成当前矩形面板网格。",
    },
  },
  {
    id: "model/inspectSolidFace", category: "model", risk: "normal",
    summary:{en:"Read the face declaration and its reference-box resultant (N).",zh:"读取受力面声明及其在基准块上的合力 (N)。"},
    payloadExample:{side:"z_max"},
  }, {
    id: "model/setSolidFace", category: "model", risk: "normal",
    summary:{en:"Set total_force_n (N) or pressure_pa (Pa, positive inward), not both. Remove with total_force_n:null.",zh:"用 total_force_n (N) 或 pressure_pa (Pa，正值向内) 声明载荷，二选一。传 total_force_n:null 可移除。"},
    payloadExample:{side:"z_max",faceToken:"<from inspection>",total_force_n:[6,1,-2]},
  }, {
    id: "model/setSolidSupport", category: "model", risk: "normal",
    summary:{en:"Keep three point supports or fully clamp one box face (clamp_x_min through clamp_z_max), independently of the selected load face.",zh:"使用三点支承，或固支基准块的任一整面（clamp_x_min 至 clamp_z_max）；不改变所选受力面。"},
    payloadExample:{side:"z_min",faceToken:"<from inspection>",support:"clamp_z_max"},
  }, {
    id: "model/runSolidModeling", category:"model", risk:"normal",
    summary:{en:"Run three project grids in live or quiet mode with P1 (default) or P2 elements. useExample:true seeds loads only on an empty case.",zh:"以演示或静默方式运行三档项目网格，阶次可选 P1（默认）或 P2。useExample:true 仅在空工况中写入示例载荷。"},
    payloadExample:{side:"x_max",faceToken:"<from inspection>",mode:"live",useExample:true,elementOrder:"P2"},
  }, {
    id: "model/prepareSolidModelingJobs", category:"model", risk:"normal",
    summary:{en:"Prepare three SDK jobs without submitting or changing the project. For a full-face clamp, optional rotation: {axis, angleDegrees} rotates the specimen and its loads.",zh:"生成三档 SDK 输入，不提交、不改项目。整面固支时，可用 rotation: {axis, angleDegrees} 将试件和载荷一并旋转。"},
    payloadExample:{side:"x_max",faceToken:"<from inspection>",useExample:true,elementOrder:"P2"},
  }, {
    id: "model/prepareSolidFaceWorkflow", category: "model", risk: "normal",
    summary:{en:"Prepare but do not submit a solid job with project loads and support. Optional grid: [nx,ny,nz], divisions 1,2,4,8; at most 225 nodes. tetSplit: reference (default), mirror_y or symmetric_y (even ny).",zh:"按项目载荷和支承生成实体作业，不提交。可选 grid: [nx,ny,nz]，每轴取 1、2、4、8，最多 225 节点。tetSplit 可选 reference（默认）、mirror_y（整网镜像）或 symmetric_y（宽度对称剖分，ny 须为偶数）。"},
    payloadExample:{side:"z_max",faceToken:"<from inspection>",elementOrder:"P2"},
  }, {
    id:"model/startSolidStudy",category:"model",risk:"normal",
    summary:{en:"Submit three project grids with P1 (default) or P2. For an unchanged P2 case, resumeFrom can name a failed study with retained grids. cantilever_axes always uses five P1 reference grids.",zh:"项目三档网格可选 P1（默认）或 P2。P2 工况未改时可用 resumeFrom 指定保有完整档位的失败研究。cantilever_axes 始终使用五档 P1 基准网格。"},
    payloadExample:{side:"x_max",faceToken:"<from inspection>"},
  }, {
    id:"model/readSolidStudy",category:"model",risk:"normal",
    summary:{en:"Recover a solid study by its Orchestra ID without submitting.",zh:"按 Orchestra 研究 ID 只读恢复实体研究结果。"},
    payloadExample:{runId:"<from admission>"},
  }, {
    id: "model/checkSolidMeshes", category:"model",risk:"normal",
    summary:{en:"Project grids accept elementOrder P1 (default) or P2. P1 only: cantilever_bending or cantilever_axes studies, compareSupports:true, and uniaxial_tension, uniaxial_poisson or pure_shear_xy references.",
      zh:"项目网格可选 elementOrder P1（默认）或 P2。以下仅支持 P1：cantilever_bending、cantilever_axes、compareSupports:true，以及 uniaxial_tension、uniaxial_poisson、pure_shear_xy 基准。"}, payloadExample:{side:"x_max",faceToken:"<from inspection>"},
  }, {
    id:"model/inspectSolidMeshes",category:"model",risk:"normal",
    summary:{en:"Read this solid case's mesh-check status and results without running it.",zh:"回读当前实体工况的网格检查状态与结果，不发起计算。"},
  }, {
    id: "model/inspectPanelEdge", category: "model", risk: "normal",
    summary: { en: "Read edge forces, supports and edit token. Supply atM to inspect a single vertex.", zh: "读取边合力、约束和编辑令牌。传入沿边坐标 atM 可回读单个节点。" },
    payloadExample: { edge: "right" },
  },
  {
    id: "model/applyPanelEdge", category: "model", risk: "normal",
    summary: { en: "Set supports, vertex forces, or one edge distribution (whole edge, interval or list of signed intervals). One undo step.", zh: "设置支承、节点集中力或边分布力（整边、单区间或一组有方向的区间），可一步撤销。" },
    payloadExample: { edge: "right", edgeToken: "<from inspect>", edit: { kind: "totalLoad", x: 0, y: -1 } },
  },
  {
    id: "model/checkPanelMeshes", category: "model", risk: "normal",
    summary: { en: "Check three grids from reference, draft generator inputs, or the editor mesh with declared edge conditions.", zh: "从基准板、生成器参数或已声明边界的编辑网格发起三档收敛检查。" },
    payloadExample: { contextId: "<panelConvergence.contextId>", revision: 0, source: "reference" },
  },
  {
    id: "model/refinePanelMesh", category: "model", risk: "normal",
    summary: { en: "Refine one level after the observed job; never repeat earlier solves.", zh: "从已观测任务继续加密一档，不重复求解旧网格。" },
    payloadExample: { contextId: "<panelConvergence.contextId>", revision: 5, afterJobId: "<last row jobId>" },
  },
  {
    id: "model/listPendingSaves", category: "model", risk: "normal",
    summary: { en: "List bounded pending save identities for the current backend. No geometry or credentials.", zh: "列出当前后端待确认保存的有限元数据，不含几何或凭证。" },
  },
  {
    id: "model/checkPendingSave", category: "model", risk: "normal",
    summary: { en: "Read the server receipt without resending a save. Unknown does not mean uncommitted.", zh: "只读查询服务端回执，不重发保存。未知不代表未提交。" },
    payloadExample: { key: "<key from model/listPendingSaves>" },
  },
  {
    id: "model/openRecoveredSave", category: "model", risk: "normal",
    summary: { en: "Open a confirmed saved version, replacing the current draft through normal undo history. Never resaves.", zh: "通过正常撤销历史打开已确认版本，替换当前草稿，不重新保存。" },
    payloadExample: { key: "<key from model/listPendingSaves>" },
  },
  {
    id: "model/acknowledgeSave", category: "model", risk: "normal",
    summary: { en: "Clear only a committed or deleted receipt from this device after a fresh server check.", zh: "重新查询后，仅从本机清除已提交或已删除的回执记录。" },
    payloadExample: { key: "<key from model/listPendingSaves>" },
  },
  {
    id: "model/save",
    category: "model",
    risk: "normal",
    summary: {
      en: "Save into the selected model or create the first saved version.",
      zh: "保存到当前模型，或创建首个保存版本。",
    },
    payloadExample: { name: "3D research model" },
  },
  {
    id: "model/saveAs",
    category: "model",
    risk: "normal",
    summary: {
      en: "Save the current workspace as a new saved model.",
      zh: "将当前工作区另存为新模型。",
    },
    payloadExample: { name: "3D research variant" },
  },
  {
    id: "model/deleteSelected",
    category: "model",
    risk: "destructive",
    requiresConfirmation: true,
    summary: {
      en: "Delete the currently selected saved model after confirmation.",
      zh: "删除当前选中的已保存模型，执行前需要确认。",
    },
  },
  {
    id: "model/renameSelectedVersion",
    category: "model",
    risk: "normal",
    summary: {
      en: "Rename the selected saved version to the current workspace name.",
      zh: "把当前选中版本重命名为当前工作区名称。",
    },
  },
  {
    id: "model/deleteSelectedVersion",
    category: "model",
    risk: "destructive",
    requiresConfirmation: true,
    summary: {
      en: "Delete the selected saved version after confirmation.",
      zh: "删除当前选中的保存版本，执行前需要确认。",
    },
  },
  {
    id: "model/setWorkspaceMeta",
    category: "model",
    risk: "normal",
    summary: {
      en: "Set the workspace model name or active material.",
      zh: "更新当前工作区模型名或活动材料。",
    },
    payloadExample: { loadedModelName: "scripted-space-frame", activeMaterial: "210" },
  },
  {
    id: "state/setParametric",
    category: "state",
    risk: "normal",
    summary: {
      en: "Patch the truss parametric generator inputs.",
      zh: "更新桁架参数化生成器输入。",
    },
    payloadExample: { bays: 8, span: 24, height: 4, loadY: -1800 },
  },
  {
    id: "state/inspectModelBatch", category: "state", risk: "normal",
    summary: {
      en: "Count nodes and internal/touching members without editing. Use {kind:'set',name:'Tip'} for a node set. Supports truss_2d, truss_3d and frame_2d.",
      zh: "只读预览节点、组内杆件和关联杆件数量。节点集可用 {kind:'set',name:'Tip'}。支持二维/三维桁架与二维框架。",
    },
    payloadExample: { query: { kind: "range", axis: "x", min: 0, max: 0.01 } },
  },
  {
    id: "state/applyModelBatch", category: "state", risk: "normal",
    summary: {
      en: "Apply one undoable modeling batch: translate, align, array, rotate, scale, mirror, snap, loads, supports, members or delete. Transforms require a pivot (origin/selection bounds/point); rotation uses angleDegrees and optional copy creates internal members only. Geometry transforms do not transform loads/supports/sections. For a member set, use query:{kind:'set',name:'Posts'} with operation.kind='members' and scope:'selected'. SI units; copies omit boundaries by default. Delete requires operation.confirmDelete=true.",
      zh: "以一个可撤销步骤批量平移、对齐、阵列、旋转、缩放、镜像、吸附、修改载荷/约束/杆件或删除。变换需指定基点（原点/选区包围盒/坐标）；旋转使用 angleDegrees，可用 copy 生成仅含组内杆件的副本。几何变换不变换载荷/约束/截面，使用 SI 单位，副本默认清空边界。按杆件集精确修改时，使用 query:{kind:'set',name:'Posts'} 和 operation:{kind:'members',scope:'selected',area:0.022}。删除需 operation.confirmDelete=true。",
    },
    payloadExample: { query: { kind: "indices", indices: [0, 1] }, operation: { kind: "array", copies: 4, offset: { x: 2, y: 0, z: 0 } } },
  },
  {
    id: "state/setPanelParametric",
    category: "state",
    risk: "normal",
    summary: {
      en: "Patch the rectangular panel generator inputs.",
      zh: "更新矩形面板生成器输入。",
    },
    payloadExample: { width: 6, height: 3, divisionsX: 8, divisionsY: 4 },
  },
  {
    id: "state/replaceTruss2dModel",
    category: "state",
    risk: "normal",
    summary: {
      en: "Replace the active 2D truss model payload.",
      zh: "替换当前二维桁架模型。",
    },
  },
  {
    id: "state/replaceTruss3dModel",
    category: "state",
    risk: "normal",
    summary: {
      en: "Replace the active 3D truss model payload.",
      zh: "替换当前三维桁架模型。",
    },
  },
  {
    id: "state/replacePlaneModel",
    category: "state",
    risk: "normal",
    summary: {
      en: "Replace the active 2D plane model payload.",
      zh: "替换当前二维平面单元模型。",
    },
  },
  {
    id: "state/replaceFrameModel",
    category: "state",
    risk: "normal",
    summary: {
      en: "Replace the active 2D frame model payload.",
      zh: "替换当前二维框架模型。",
    },
  },
  {
    id: "state/replaceBeamModel",
    category: "state",
    risk: "normal",
    summary: {
      en: "Replace the active 1D beam model payload.",
      zh: "替换当前一维梁模型。",
    },
  },
  {
    id: "state/projectHeatToThermo",
    category: "state",
    risk: "normal",
    summary: {
      en: "Map the current pure-thermal result into the matching thermo-mechanical study.",
      zh: "把当前纯热结果映射到对应的力-热研究。",
    },
  },
  {
    id: "state/projectElectrostaticToHeat",
    category: "state",
    risk: "normal",
    summary: {
      en: "Map the current electrostatic result into the matching heat-conduction study.",
      zh: "把当前电静场结果映射到对应的热传导研究。",
    },
  },
  {
    id: "selection/listSets", category: "selection", risk: "normal",
    summary: { en: "List named node and member sets with live and missing counts.",
      zh: "列出模型内的节点集和杆件集，以及现存、缺失数量。" },
  },
  {
    id: "selection/inspectSet", category: "selection", risk: "normal",
    summary: { en: "Read counts and selection state. Pass the returned token at the top level of a subsequent batch request to reject a changed model.",
      zh: "检查集合数量与选中状态。将返回的 token 作为批量操作的顶层参数，可在模型变化后拒绝执行。" }, payloadExample: { name: "Tip" },
  },
  {
    id: "selection/saveSet", category: "selection", risk: "normal",
    summary: { en: "Name the current selection or specify kind (node/member) and ids. Use replace:true to overwrite.",
      zh: "命名当前选区，或指定 kind（node/member）和 ids。替换已有集合需要 replace:true。" },
    payloadExample: { name: "Tip" },
  },
  {
    id: "selection/recallSet", category: "selection", risk: "normal",
    summary: { en: "Recall a complete set by name without changing geometry or results.",
      zh: "按名称选中完整集合，不更改模型几何或结果。" }, payloadExample: { name: "Tip" },
  },
  {
    id: "selection/renameSet", category: "selection", risk: "normal",
    summary: { en: "Rename a set without changing membership.", zh: "重命名选择集，保持成员不变。" },
    payloadExample: { name: "Tip", nextName: "Loaded end" },
  },
  {
    id: "selection/deleteSet", category: "selection", risk: "normal",
    summary: { en: "Remove a named set only, never its members.", zh: "删除选择集，不删除模型中的对象。" },
    payloadExample: { name: "Tip" },
  },
  {
    id: "selection/set",
    category: "selection",
    risk: "normal",
    summary: {
      en: "Select a node or element by index.",
      zh: "按索引选中节点或单元。",
    },
    payloadExample: { nodeIndex: 0, elementIndex: null },
  },
  {
    id: "selection/set3d",
    category: "selection",
    risk: "normal",
    summary: {
      en: "Patch the active 3D node selection, draft link nodes, or link mode state.",
      zh: "更新当前三维节点选择、连线草稿节点或连线模式状态。",
    },
    payloadExample: { nodeIndices: [0, 1], anchorNodeIndex: 0, memberDraftNodeIndices: [0, 1], linkMode: true },
  },
  {
    id: "selection/query3d", category: "selection", risk: "normal",
    summary: {
      en: "Select truss_3d nodes by current/all/indices/range and optional inversion, including hidden nodes. An empty indices list clears selection. Does not edit geometry, history or results.",
      zh: "按当前/全部/编号/坐标范围及可选反选选中三维桁架节点，包含隐藏节点。空编号列表清空选择，不修改几何、历史或结果。",
    },
    payloadExample: { query: { kind: "range", axis: "z", min: 0, max: 1 } },
  },
  {
    id: "job/run",
    category: "job",
    risk: "normal",
    summary: {
      en: "Submit the current study and wait for an observable run outcome.",
      zh: "提交当前研究求解，并等待可观测的运行结果。",
    },
  },
  {
    id: "directExecution/pending", category: "job", risk: "normal",
    summary: { en: "Read this workstation's pending direct execution identities without dispatching any work.", zh: "读取本机待确认的直连执行凭据，不提交计算。" },
    payloadExample: { endpoint: "127.0.0.1:5001" },
  },
  {
    id: "directExecution/list", category: "job", risk: "normal",
    summary: { en: "Read one bounded page of durable admissions from one pinned Agent; no results or replay.",
      zh: "从固定 Agent 分页读取持久化接收记录，不批量读取结果、不重算。" },
    payloadExample: { endpoint: "127.0.0.1:5001", after: null },
  },
  {
    id: "directExecution/inspect", category: "job", risk: "normal",
    summary: { en: "Inspect a receipt using its saved owner or the original index storeId; never adopt a replacement Agent.",
      zh: "按保存的账本身份或原始索引的 storeId 查询回执，不自动接管替换节点、不重算。" },
    payloadExample: { endpoint: "127.0.0.1:5001", executionId: "a".repeat(32), storeId: "c".repeat(32) },
  },
  {
    id: "directExecution/cancel", category: "job", risk: "sensitive", requiresConfirmation: true,
    summary: { en: "Request cancellation of the inspected async owner; inspect again for a terminal receipt.",
      zh: "仅向已核对的异步执行实例请求取消；须再次查询才能确认最终状态。" },
    payloadExample: { endpoint: "127.0.0.1:5001", executionId: "a".repeat(32), storeId: "c".repeat(32), processInstanceId: "from-inspection", requestDigest: "b".repeat(64) },
  },
  {
    id: "macro/run",
    category: "macro",
    risk: "normal",
    summary: {
      en: "Run a catalogued Workbench frontend macro.",
      zh: "运行一个已登记的 Workbench 前端宏。",
    },
    payloadExample: { macroId: "macro/openDataResults" },
  },
  {
    id: "job/cancel",
    category: "job",
    risk: "sensitive",
    requiresConfirmation: true,
    summary: {
      en: "Cancel the active running job after confirmation.",
      zh: "取消当前运行中的任务，执行前需要确认。",
    },
  },
  {
    id: "history/undo",
    category: "history",
    risk: "normal",
    summary: {
      en: "Undo the last reversible workspace operation.",
      zh: "撤销上一条可回滚操作。",
    },
  },
  {
    id: "history/redo",
    category: "history",
    risk: "normal",
    summary: {
      en: "Redo the last reverted workspace operation.",
      zh: "重做上一条被撤销的操作。",
    },
  },
  {
    id: "viewport/toggleImmersive",
    category: "viewport",
    risk: "normal",
    summary: {
      en: "Enter or exit the immersive 3D viewport.",
      zh: "进入或退出沉浸式三维视图。",
    },
  },
  {
    id: "viewport/set3dView",
    category: "viewport",
    risk: "normal",
    summary: {
      en: "Switch the 3D camera preset or projection mode.",
      zh: "切换三维视角预设或投影模式。",
    },
    payloadExample: { preset: "top", projection: "persp" },
  },
  {
    id: "viewport/focus3d",
    category: "viewport",
    risk: "normal",
    summary: {
      en: "Request the 3D viewport to frame the current selection.",
      zh: "请求三维视口聚焦当前选择。",
    },
  },
  {
    id: "viewport/reset3d",
    category: "viewport",
    risk: "normal",
    summary: {
      en: "Request the 3D viewport to reset its camera.",
      zh: "请求三维视口重置相机。",
    },
  },
  {
    id: "viewport/toggleFlags",
    category: "viewport",
    risk: "normal",
    summary: {
      en: "Toggle 3D grid, labels, or node visibility.",
      zh: "切换三维网格、标签或节点显示。",
    },
    payloadExample: { grid: true, labels: false, nodes: true },
  },
  {
    id: "viewport/setUiState",
    category: "viewport",
    risk: "normal",
    summary: {
      en: "Control immersive drawers, toolTab (node/props/batch/study/save), box select, or 3D link mode. Native fullscreen entry requires browser user activation; failures are propagated.",
      zh: "控制全屏抽屉、toolTab（node/props/batch/study/save）、框选和连线。浏览器全屏进入需要用户激活，失败会向调用方抛出。",
    },
    payloadExample: { immersiveViewport: true, toolDrawerOpen: true, toolTab: "batch", helpDrawerOpen: false, boxSelectMode: false, linkMode: false },
  },
  {
    id: "data/setFilters",
    category: "data",
    risk: "normal",
    summary: {
      en: "Set the jobs/results filter fields and optionally switch the active data tab.",
      zh: "设置 jobs/results 的筛选字段，并可切换当前数据标签。",
    },
    payloadExample: { activeTab: "results", projectId: "proj_123", modelVersionId: "ver_456" },
  },
  {
    id: "data/selectRecord",
    category: "data",
    risk: "normal",
    summary: {
      en: "Select a job or result record in System > Data.",
      zh: "在 System > Data 中选中一条任务或结果记录。",
    },
    payloadExample: { activeTab: "jobs", jobId: "job_123" },
  },
  {
    id: "data/openLinkedContext",
    category: "data",
    risk: "normal",
    summary: {
      en: "Open or apply the linked project/version context from a selected job or result record.",
      zh: "从选中的任务或结果记录打开或应用关联的项目/版本上下文。",
    },
    payloadExample: { target: "result", mode: "apply" },
  },
  {
    id: "data/exportDatabase",
    category: "data",
    risk: "sensitive",
    requiresConfirmation: true,
    summary: {
      en: "Download the durable database export after confirmation.",
      zh: "导出持久化数据库快照，执行前需要确认。",
    },
  },
];

export const WORKBENCH_SCRIPT_MACROS: WorkbenchScriptMacroDefinition[] = [
  {
    id: "macro/projectHeatToThermo",
    category: "macro",
    risk: "normal",
    summary: {
      en: "Project the current thermal result into the matching thermo-mechanical study.",
      zh: "将当前热结果映射到对应的力-热研究。",
    },
    steps: [{ action: "state/projectHeatToThermo" }],
  },
  {
    id: "macro/projectElectrostaticToHeat",
    category: "macro",
    risk: "normal",
    summary: {
      en: "Project the current electrostatic field result into the matching heat-conduction study.",
      zh: "将当前电静场结果映射到对应的热传导研究。",
    },
    steps: [{ action: "state/projectElectrostaticToHeat" }],
  },
  {
    id: "macro/openDataResults",
    category: "macro",
    risk: "normal",
    summary: {
      en: "Open System > Data > Results and keep the current data filters.",
      zh: "打开 System > Data > Results，并保留当前数据筛选。",
    },
    steps: [
      { action: "nav/setSidebarSection", payload: { section: "system" } },
      { action: "nav/setTabs", payload: { systemPanelTab: "data", systemDataTab: "results" } },
    ],
  },
  {
    id: "macro/openProjectLibrary",
    category: "macro",
    risk: "normal",
    summary: {
      en: "Open Library > Projects for project-oriented browsing.",
      zh: "打开 Library > Projects，便于从项目视角浏览。",
    },
    steps: [
      { action: "nav/setSidebarSection", payload: { section: "library" } },
      { action: "nav/setTabs", payload: { libraryTab: "projects" } },
    ],
  },
  {
    id: "macro/prepare3dEditing",
    category: "macro",
    risk: "normal",
    summary: {
      en: "Switch into the 3D modeling surface with model tools visible.",
      zh: "切到三维建模工作面，并展开建模工具。",
    },
    steps: [
      { action: "nav/setStudyKind", payload: { studyKind: "truss_3d" } },
      { action: "nav/setSidebarSection", payload: { section: "model" } },
      { action: "nav/setTabs", payload: { modelTab: "tools" } },
      { action: "viewport/setUiState", payload: { toolDrawerOpen: true, helpDrawerOpen: false } },
    ],
  },
  {
    id: "macro/focusCurrent3dSelection",
    category: "macro",
    risk: "normal",
    summary: {
      en: "Bring the 3D editor into focus and frame the current selection.",
      zh: "把三维编辑区切到前台，并聚焦当前选择。",
    },
    steps: [
      { action: "nav/setSidebarSection", payload: { section: "model" } },
      { action: "nav/setTabs", payload: { modelTab: "tools" } },
      { action: "viewport/focus3d" },
    ],
  },
  {
    id: "macro/reviewSelectedDataRecord",
    category: "macro",
    risk: "normal",
    summary: {
      en: "Apply the currently selected job/result record back into the workbench context.",
      zh: "把当前选中的任务/结果记录重新应用回工作台上下文。",
    },
    payloadExample: { target: "result" },
    steps: [
      { action: "nav/setSidebarSection", payload: { section: "system" } },
      { action: "nav/setTabs", payload: { systemPanelTab: "data" } },
      { action: "data/openLinkedContext", payload: { target: "{{payload.target}}", mode: "{{payload.mode}}" } },
    ],
  },
  {
    id: "macro/filterProjectResults",
    category: "macro",
    risk: "normal",
    summary: {
      en: "Open System > Data > Results and apply project/version filters from macro input.",
      zh: "打开 System > Data > Results，并套用宏输入里的项目/版本筛选。",
    },
    payloadExample: { projectId: "proj_123", modelVersionId: "ver_456" },
    steps: [
      { action: "nav/setSidebarSection", payload: { section: "system" } },
      { action: "nav/setTabs", payload: { systemPanelTab: "data", systemDataTab: "results" } },
      {
        action: "data/setFilters",
        payload: {
          activeTab: "results",
          projectId: "{{payload.projectId}}",
          modelVersionId: "{{payload.modelVersionId}}",
        },
      },
    ],
  },
  {
    id: "macro/openResultVersionReview",
    category: "macro",
    risk: "normal",
    summary: {
      en: "Select a result record and open its linked saved version for review.",
      zh: "选中一条结果记录，并打开它关联的保存版本进行复查。",
    },
    payloadExample: { resultJobId: "job_123" },
    steps: [
      { action: "nav/setSidebarSection", payload: { section: "system" } },
      { action: "nav/setTabs", payload: { systemPanelTab: "data", systemDataTab: "results" } },
      { action: "data/selectRecord", payload: { activeTab: "results", resultJobId: "{{payload.resultJobId}}" } },
      { action: "data/openLinkedContext", payload: { target: "result", mode: "version", resultJobId: "{{payload.resultJobId}}" } },
    ],
  },
];

export function getWorkbenchScriptActionDefinition(actionId: string) {
  return WORKBENCH_SCRIPT_ACTIONS.find((entry) => entry.id === actionId) ?? null;
}

export function isWorkbenchScriptActionHighRisk(actionId: string) {
  return Boolean(getWorkbenchScriptActionDefinition(actionId)?.requiresConfirmation);
}

export function getWorkbenchScriptMacroDefinition(macroId: string) {
  return WORKBENCH_SCRIPT_MACROS.find((entry) => entry.id === macroId) ?? null;
}
