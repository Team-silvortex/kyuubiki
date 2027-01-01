<img align="right" src="../assets/icons/app/kyuubiki.png" width="76" height="76" alt="">

# Kyuubiki

**可编程的有限元仿真系统 · daji 3.10.6.c**

在 Hub 描述需求，在 Workbench 建模，或直接用 SDK 编排研究。把工况交给 Rust Agent 求解，随时查看实际输入、修改设计，或把整套工作流交给下一位使用者。

[快速开始](#快速开始) · [试跑研究](tutorial-first-research.html#study-request) · [走进工作台](#走进工作台) · [无头 SDK](headless-sdks.md) · [更新记录](../CHANGELOG.md) · [English](../README.md)

## 托住 120 N 的光学标靶，最少需要多少铝？

> 标靶离墙 320 mm，承受竖直向下 120 N 的力。最大位移不超过 0.45 mm，最大轴向应力不超过 50 MPa。支架怎么连、安装孔隔多远、每根杆用多大截面，由你设计。尽量省料。

[![从空白工程开始的六轮求解：第三版位移超限，第六版用铝 6.54128 立方厘米。](assets/optical-support-study.svg)](tutorial-first-research.html#optical-support)

**最省料的方案没有过关。** 第三版只用 6.229 cm³ 铝，位移却达到了 0.463 mm。第六版过了线，但余量只有 **2.35 纳米**。回看第二版，多用 **0.12%** 的铝，就有 **6.22 微米** 的余量。你会先打样哪一版？

模型从空白工程提出方案，没有候选清单。Hub 把方案转成授权范围内的 Lese 操作，Installer 核对 Agent，Workbench 求解并回读每个工况。[查看解析复核方法](tutorial-first-research.html#optical-support) · [查看四项开发版试算记录](../releases/snapshots/3.10.5.json)。这是线性桁架算例，尚未校核屈曲、接头和制造公差。

**只把载荷增加 0.1%，还会选第 6 组吗？** 在 Mac 安装版中固定六组尺寸，把 120 N 改为 120.12 N，第 5、6 组位移都超限了，Workbench 回到第 2 组。[对照 12 次求解和独立复算](../reports/installed-optical-3106.md#two-loads-six-fixed-designs)。

<details>
<summary><strong>六组都算完了，模型却没返回最终选择，还要重算吗？</strong></summary>

不用。在另一次 Mac 候选安装版实测中，新模型没有拿到旧对话，只根据工程里的目标和六组已核对的结果选出了第 6 组。**新增 1 次模型请求，新增求解 0 次**。批准前先计入此前的 11 次尝试，其中 6 次缺少用量明细，所以报告里的 **12/12 是调用额度，不是账单**。

[核对六组任务与两份导出报告](../reports/installed-optical-cold-resume-3106.md#decision-only-recovery) · [判断能否只补终选，什么时候必须先核对存档](tutorial-first-research.html#optical-final-choice)

[![重开的报告：选中第 6 组，读回六组已保存的结果，没有新增求解](assets/screenshots/optical-final-choice-3106.png)](../reports/installed-optical-cold-resume-3106.md#decision-only-recovery)

</details>

<details>
<summary><strong>做完前三组，关掉三个应用，换个模型能接着做吗？</strong></summary>

在一次 3.10.6 候选安装版实测中，接手的模型从工程读回第 1 至 3 组，只新算了第 4 至 6 组。期间本地服务保持在线。前两个独立工程都停在第 5 组，保留原状，未重放。[查看交接记录和失败原因](../reports/installed-optical-cold-resume-3106.md)。

[![重开的研究报告：从工程读回三组，新增三次求解，合计六组结果](assets/screenshots/optical-cold-handoff-3106.png)](../reports/installed-optical-cold-resume-3106.md)

</details>

<details>
<summary><strong>复制研究题目，不用 API 也能核对六轮结果</strong></summary>

在 **Hub → 首页** 保持默认的 **Harness**，粘贴下面的题目，点 **核对方案**。批准前确认模型和调用限额，实际运行可能产生费用。

```text
设计平面铰接铝支架，弹性模量 69 GPa。坐标单位为 mm。
固定 (0, 0) 和 (0, -h) 两点的两个平移自由度，h 在 90 到 190 之间自选。
在 (320, 0) 施加向下 120 N 的力。节点范围 x 为 0 到 320，y 为 -190 到 0。
自行决定节点、连线和各杆截面积（4 到 40 mm²，取整数）。
最大位移不超过 0.45 mm，最大轴向应力不超过 50 MPa。
位移取合位移的大小，轴向应力取绝对值。
忽略自重和屈曲，尽量减小杆件总体积。根据求解结果修改方案，
只从实际求解且达标的方案中推荐最轻的一个。
```

这次模型选择了两根杆，截面积按水平杆 / 斜杆排列。重跑时，拓扑和步数都可能不同。

| 轮次 | h (mm) | 截面 (mm²) | 体积 (cm³) | 位移 (mm) | 应力 (MPa) | 结果 |
| ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| 1 | 190 | 10 / 10 | 6.92156 | 0.4168485 | 23.5046 | 通过 |
| 2 | 190 | 10 / 9 | 6.54940 | 0.4437757 | 26.1162 | 通过 |
| 3 | 190 | 9 / 9 | 6.22940 | **0.4631651** | 26.1162 | 位移超限 |
| 4 | 190 | 9 / 10 | 6.60156 | 0.4363253 | 23.5046 | 通过 |
| 5 | 188.25 | 10 / 9 | 6.54139 | 0.4499123 | 26.2959 | 通过 |
| 6 | 188.226 | 10 / 9 | 6.54128 | 0.4499976 | 26.2984 | 通过 |

数据来自**基于 3.10.4 的开发构建**，同一台 Mac 上两个 Agent，7 次模型调用，6 次求解。第六轮的位移保留三位小数看似恰好压线，判断余量要看未舍入的值。

</details>

## 把能直接使用的工作流交给下一位同事

[![Workbench：同时调整相邻两面的力，查看三维位移场和支反力](assets/screenshots/workbench-workflow-run-solid.png)](tutorial-composite-workflow.html#workflow-run-panel)

工作流可以自带**参数控件和结果面板**。改载荷、看支反力、切换应力场，都不必重画节点图。上图把变形**显示**放大了 10⁸ 倍，实际计算出的峰值位移是 **1.263372 nm**。

| [两段导体，一条温度曲线](assets/workflows/conduction-two-sections.workflow-package.json) | [同样的力，两种截面](assets/workflows/parallel-bars.workflow-package.json) |
| --- | --- |
| [![两段导体交界处温度为 40 °C](assets/screenshots/workbench-workflow-conduction.png)](tutorial-composite-workflow.html#workflow-run-panel) | [![粗杆端部位移为细杆的一半](assets/screenshots/workbench-workflow-run-parallel.png)](tutorial-composite-workflow.html#workflow-run-panel) |

**自己试一遍：** 获取[三维相邻面加载](assets/workflows/solid-adjacent-faces.workflow-package.json)或[按条件逐级加载](assets/workflows/bar-load-ramp.workflow-package.json)的 JSON，在 **Workbench → Workflow → Builder** 导入，选择 **Run current draft…**。[定义结果面板](tutorial-composite-workflow.html#workflow-result-panel) · [预览 Lese 修改](tutorial-composite-workflow.html#lese-parameters)

<details>
<summary><strong>工作流跑到一半，能交给 Rust SDK 再接回来吗？</strong></summary>

**同一个任务，分三段完成。** Workbench 在第 6 个节点后暂停，Rust SDK 接着跑到第 14 个。重新打开 Workbench 后，27 个节点全部有了去向：18 个完成，9 个按条件跳过。全程求解 4 次，与不中断的对照组一致。[跟着做一次交接](tutorial-headless-rust.html#study-session) · [核对两条工作流](../reports/tensor-recalibration-20261228.md)

回执用来找回原服务上的任务，不是任务副本。开发版实测用的是同一台 Mac 上的两个 Agent 和一套数据库，验证的是已保存的暂停点，不是求解途中断电恢复。

[![另一个单草稿示例：Rust SDK 返回结果后，Workbench 保留三个支座的选中状态，右侧显示整体结果](assets/screenshots/workbench-study-return.png)](tutorial-headless-rust.html#study-return)

上图是另一个[单份草稿往返示例](tutorial-headless-rust.html#study-return)，与分段工作流分开验证。

</details>

<details>
<summary><strong>自动建模途中，随时接回工作台</strong></summary>

在 Lese 研究中，Installer 核对将要执行任务的 Agent，Workbench 展示建模过程。发现载荷设错了？即使上一次保存还没收到回执，也可以直接接手修改。

[![接管后的 Workbench：旧回执已到，N2 的载荷仍是人工修改后的 −175 N](assets/screenshots/lese-installed-recovery-3103.png)](tutorial-pwdt-automation.html#checkpoint-retries)

**旧版本是 −140 N，操作员改成了 −175 N。** 迟到的回执没有覆盖草稿。另一次测试中，强制退出再重开，Workbench 找回了原来的保存记录，没有重复提交。截图来自 3.10.3 的 Mac 隔离安装测试，尚未开始求解，也不是云模型实测。

[试跑三端联动](tutorial-pwdt-automation.html#hub-lese-mission) · [核对未确认的保存](tutorial-pwdt-automation.html#checkpoint-retries) · [查看 Mac 与 Ubuntu 分担的 24 次求解](../reports/coverage-p0-3103-20261223.md#installer-inspected-target-to-dispatched-job)

</details>

<details>
<summary><strong>三套支架，九次求解，只有一套达标</strong></summary>

**daji 3.10.3 算例** · 给出安装点、载荷和限值，模型从空白工程写出 Lese 脚本。Workbench 逐个展示方案，Mac 和 Ubuntu 上的 Rust Agent 分担求解。想在当前版本试一遍？打开 **Hub → 首页 → 高级配置 → 研究类型**，选择 **Lese · 三维支架**，再点 **核对方案**。

[![Workbench 显示第 1 套仪器支架在 V2 工况下的轴向应力，下方是三套方案的对照](assets/screenshots/hub-lese-stand-review.png)](tutorial-pwdt-automation.html#hub-lese-mission)

**最后算完的是 V9，值得打开看的却是 V2。** 只有第 1 套方案通过了全部三组载荷。Workbench 回到决定结果的已保存工况，位移 **0.03364 mm**，轴向应力 **8.438 MPa**。截图来自升级前的 3.10.2 开发构建，使用自托管模型。这是线性桁架算例，未校核屈曲和接头。

[试跑这项研究](tutorial-pwdt-automation.html#hub-lese-mission) · [比较已保存的工况](tutorial-pwdt-automation.html#load-case-batches) · [查看八工况复核](../releases/snapshots/3.10.3.json)

</details>

<details>
<summary><strong>从空白工程到 28 次求解</strong></summary>

**daji 3.10.2** · 给出跨度、支承条件和四组载荷。模型提出桁架方案，Workbench 逐个画出来，交给两台本地 Rust Agent 求解，再从保存的任务里核对结果。需要改设计时，可以随时接回工作台。

[![Workbench 完成 28 次求解，显示五节点桁架的变形](assets/screenshots/workbench-blank-project-truss.png)](tutorial-pwdt-automation.html#blank-project-truss)

**7 个方案，6 个达标。** 材料相同时，达标方案中最轻的一个用料为 **1,771.56 cm³**。截图来自升级版本号前的浏览器实测，使用本地 Qwen2.5 3B，不是云模型测试。视口只展示一组载荷，排名依据全部四组。

[试跑桁架研究](tutorial-pwdt-automation.html#blank-project-truss) · [对比悬臂梁](tutorial-pwdt-automation.html#automatic-study) · [核对任务回执](assets/screenshots/hub-study-saved-job.png)

</details>

<details>
<summary><strong>把研究脚本和工程一起交接</strong></summary>

[![一份 Lese 脚本同时挂载到工程和两个同名模型](assets/screenshots/workbench-project-lese.png)](tutorial-pwdt-automation.html#project-scripts)

脚本在 `Assets/Scripts/` 里只保存一份，可以挂载给多个模型。改文件名不会断开绑定，打开 `.kyuubiki` 工程不会自动运行脚本。模型 API 凭证由 Hub 单独管理，不跟工程走。

[挂载脚本](tutorial-pwdt-automation.html#project-scripts) · [从 Lese 存档接着算](tutorial-pwdt-automation.html#beam-lese-authoring) · [复制升级旧研究库](data-lifecycle.html#sqlite-maintenance)

</details>

## 一根 200 mm 的悬臂梁，能做多轻？

**daji 3.10.0** · 模型提出四档宽度和四档厚度。Workbench 配上两种材料、三档载荷，分别计算标称和不利工况。两台本机 Rust Agent 各完成 96 次求解，**共 192 次**。模型只提尺寸，位移和应力由求解器计算。

[![32 个截面方案中，20 个通过标称工况，14 个还能通过不利工况。D12 的位移余量只有 0.048 微米。](assets/beam-design-window.svg)](assets/screenshots/beam-pilot-result.png)

**把尺寸公差、刚度偏差和载荷波动算进去，原本合格的 20 个方案只剩 14 个。** 按质量上界排序，最轻的是 D12（34.906 g）。在 3.30 N 的不利载荷下，梁端位移为 **0.999952 mm**，离 1 mm 限值只差 **0.048 微米**。这是值得复测的候选，不能据此认定可以投产。

[查看工作台实测截图](assets/screenshots/beam-pilot-result.png) · [试跑这个算例](tutorial-pwdt-automation.html#beam-pilot) · [用 Rust 编排扫描](tutorial-headless-rust.html#robust-workflow)

<details>
<summary><strong>另一个算例：为什么多算一轮，应力就翻倍？</strong></summary>

换了一个共享算子，起始载荷为 **100 N** 和 **150 N** 时，新旧工作流的最终应力都一样。把起始载荷调到 **160 N**，结果就不同了。

<picture>
  <source media="(max-width: 600px), (prefers-reduced-motion: reduce)" srcset="assets/workflow-load-ramp-summary.svg">
  <img src="assets/workflow-load-ramp.svg" alt="工作流 B 在 100 N 和 150 N 下通过对比。起始载荷 160 N 时最终应力从 64 增加到 128 kPa，升级被拦截。">
</picture>

*工作流 B · 两台本机 Rust Agent · [10 秒回放](assets/workflow-load-ramp.svg) · [三组静态对照](assets/workflow-load-ramp-summary.svg)*

[查看工作台报告](assets/screenshots/workbench-subgraph-gate.png) · [验收规则](../sdks/rust/fixtures/load-ramp.gate.json) · [复现步骤](tutorial-composite-workflow.html#portable-gate)

**为什么拦下这次升级？** 工作流规定，端部位移达到 **0.300 µm** 就停止。在第三组里，原版第一轮就到了 **0.305 µm**。改了截面和作用力之后，第一轮只到 **0.223 µm**，于是又加载了一轮。两版停止时的载荷分别是 320 N 和 640 N。应力翻倍的原因是加载路径变了，不能据此判断求解器精度下降。

| 看清改了什么 | 逐个工况验收 |
| :--- | :--- |
| [![画布高亮修改和新增的算子](assets/screenshots/workbench-subgraph-diff.png)](assets/screenshots/workbench-subgraph-diff.png) | [![两个工作流、三档载荷，工作台拦下了这次批量升级](assets/screenshots/workbench-subgraph-gate.png)](assets/screenshots/workbench-subgraph-gate.png) |
| [对比子图版本](tutorial-composite-workflow.html#subgraph-library) | [预览完整工作流](tutorial-composite-workflow.html#subgraph-migration) |

<details>
<summary>六组对照，为什么只有两组通过？</summary>

图里展示的是工作流 B。另一个工作流 C 的原版把数值写成了字符串，三组基准计算都失败了。工作台把它们标成无法通过，没有把缺失的结果算作零误差。即便全部通过，应用变更前仍需确认。

同一份规则可以从工作台导出，交给 [Leselang](../apps/frontend/examples/leselang/check-workflow-gate.lese) 或 [Rust 和 CI](../sdks/rust/examples/workflow_gate.rs) 使用。Rust 示例退出码为 `0` 表示全部通过，`2` 表示有工况被拦截，`1` 表示无法得出结论。通过只对规则指定的物理量和工况有效。

</details>

</details>

## 快速开始

**不用先部署服务。** 安装 Rust 和 Cargo 后，在仓库根目录运行这条命令，把[逐级加载的迭代定义](../sdks/rust/fixtures/load-ramp.iteration.json)展开成可执行的工作流：

```sh
cargo run --locked --manifest-path sdks/rust/Cargo.toml --example workflow_iteration
```

你会看到包含 27 个节点和输入数据的 JSON，可以和[预期输出](../sdks/rust/fixtures/load-ramp.workflow.json)核对。这一步只生成请求，不会提交计算。

| 想做什么 | 从这里开始 |
| :--- | :--- |
| 自己建模 | [第一次研究](tutorial-first-research.html) · [对比多个工况](tutorial-first-research.html#load-cases) |
| 组合算子 | [连接算子](tutorial-composite-workflow.html) · [封装可复用的子图](tutorial-composite-workflow.html#subgraphs) |
| 驱动图形界面 | [用 Lese 0.5.2 操作 Hub、Workbench 和 Installer](tutorial-pwdt-automation.html#leselang-compatibility) · [PWDT](tutorial-pwdt-automation.html) |
| 不开界面做研究 | [无头 SDK](headless-sdks.md) · [模型接入指南](../llms.txt) |
| 本机运行 | [运行模式与依赖](book-ch04-runtime-modes.html) · 先看 `make help`，备好依赖后再执行 `make hot-local` |

## 走进工作台

| 看变形 | 看杆件应力 |
| :--- | :--- |
| [![弓弦桁架的原始形状与放大后的变形](assets/screenshots/workbench-bowstring-bridge.png)](assets/screenshots/workbench-bowstring-bridge.png) | [![在已保存的工况中查看轴向应力分布](assets/screenshots/workbench-case-preview.png)](assets/screenshots/workbench-case-preview.png) |
| [并排对照](assets/screenshots/workbench-case-split.png) | [定位最大差异](assets/screenshots/workbench-case-difference.png) |

**36 米的桥，怎么看清 0.065 毫米的变形？** 左图里，桥面 11 个节点各受 100 N 向下的力。蓝色是原始几何，橙色是把位移放大 **10,000 倍** 后的形状。切换已保存工况时，当前模型的载荷不会被改写。

### 从仿真到实验设计

- **哪根梁满足 1 mm 的挠度限制？** 在 2 N 载荷下，3 mm 和 4 mm 厚的梁分别预测为 −1.718 mm 和 −0.725 mm。[查看六组工况](lab-first-pilot.html#sdk-review)
- **材料偏软，还是夹具在动？** 组合不同跨度和测点，用两档载荷辨识，留出第三档独立检查。[查看双测点方案](lab-first-pilot.html#plan-joint)
- **做到第九步中断了怎么办？** 恢复读数和剩余预算，先复测基准，再决定沿用还是重新装夹。[查看恢复过程](lab-first-pilot.html#sequence-baseline)

以上均为模拟算例。源码、安装验收、实验室候选包各有自己的[版本和证据记录](current-line.md#version-and-evidence-ledger)，不能据此推定实物性能或工业认证。

**本机验收（2026 年 12 月 27 日）**：[三款 3.10.6 macOS 应用均通过启动检查](../releases/usability-evidence/3.10.6/macos-installed-desktop-smoke-atomic.json)。新实验开始前，[研究库副本](data-lifecycle.html#sqlite-maintenance)与原库的任务数和结果数分别相同，均为 246。保留 3.10.5 运行时和原库用于回退。

**另一道题：双传感器三维支架。** 模型在 Hub 自己编写 Lese，Installer 检查同一台 Mac 的两个 Agent。Workbench 依次求解 8、6、4 mm² 三种截面，选中受力节点并切换视角。第三组比首组少用一半杆材，峰值位移 0.07247 mm，低于 0.10 mm 上限。[查看实际输入、独立复核和适用边界](../reports/installed-optical-3106.md)。

![实机 Workbench：三维支架第一组求解后，两个加载节点在等轴视图中高亮](assets/screenshots/optical-stand-native-3106.png)

**上版 3.10.5 的编辑器检查：**
另用 Chromium 打开安装版编辑器的 8 个内置样例。手动和内嵌两种入口下，界面、PWDT 和 Lese 0.5.1 对空项目库的回读一致。安装验收没有调用付费模型或提交求解，也未公开分发安装包。[百万节点验收仍有缺口](../releases/usability-evidence/3.10.4/benchmark-1m-diagnostic.json)。

**daji 3.10.0：最轻的梁，换成三维模型还能过关吗？** 从 [Workbench 多工况筛选](tutorial-first-research.html#beam-design-sweep)到[阶梯梁三维复核](tutorial-headless-rust.html#coupled-step)，26 个候选中有 11 个在至少一项三维抽样中超过了 1 mm 的位移限值。其余 15 个值得继续验证，不代表已经通过制造验收。

![阶梯梁多档网格下的位移裕度和跨平台复核结果](assets/screenshots/coupled-step-axes.png)

**哪台 Agent 停了？** 在 [Hub 运行时面板](language-packs.md#projects-subgraphs-and-runtime-controls)选中设备就能查看详情，不用重启服务。刷新或切换语言后仍定位到同一台设备，读不到的数量显示为“未知”，不会误报为零。

![Hub 运行时：两台本机 Agent 中一台运行，另一台停止，选中后可查看详情](assets/screenshots/hub-runtime-zh.png)

图中两台本机 Agent 使用模拟状态。[查看德语项目库截图](assets/screenshots/hub-library-recovery-de.png) · [本次更新](../CHANGELOG.md)

[文档目录](README.md#choose-a-path) · [本地打开 HTML 手册](book.html) · [架构图](current-architecture-map.md) · [开发与贡献](../CONTRIBUTING.md) · [许可](../LICENSE)
