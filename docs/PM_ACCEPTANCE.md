# gzh-console 自动化工作流插件 · 产品验收单

| 项目 | 内容 |
|---|---|
| 验收对象 | `gzh-console`（自动化工作流 + 可视化管理控制台）及上一轮「商用化」工程改造 |
| 验收角色 | 产品经理（AI 产品开发团队） |
| 验收日期 | 2026-11-23 |
| 验收方式 | **静态文档与代码审阅 + 只读 QA 脚本实跑复验** |
| 交付事实源 | `dsh-console/src/index.ts`、`dsh-console/README.md`、`docs/AUTOMATION.md`、`docs/COMMERCIALIZATION.md`、`dsh-console/docs/DETAIL.md` |
| 用户原始诉求 | “目前还需要通过命令方式执行，我希望能够通过自动化工作流来实现，最好有界面，能够管理相关数据”；上一轮叠加“商用化”要求 |

> **重要范围声明（务必先读）**
> 1. 本验收**基于静态文档与代码审阅**，未接入真实 DSH 会话做交互测试。
> 2. **运行中的 DSH 需要完全退出并重启才能加载新代码**（`docs/AUTOMATION.md` L57-63、`docs/COMMERCIALIZATION.md` L34）。
> 3. **未做重启后的端到端（E2E）实测**：未在真实宿主中验证 8787 页面渲染、定时触发、CLI 内核调用与人工交接全链路。文中所有“通过”均指静态/自测层面的通过。
> 4. 代码中包含作者本机的默认探测路径（`index.ts` L45-53），仅作候选回退，可被 `GZH_STUDIO_HOME` / `GZH_AGENT_HOME` 覆盖；验收按环境变量覆盖的正常使用方式评估。

---

## 一、三大原始诉求逐条核对

| 需求项 | 验收标准 | 结果 | 证据 | 备注 |
|---|---|---|---|---|
| **① 自动化工作流**（不再只靠手工敲命令） | 存在声明式工作流引擎；支持定时/手动触发；有运行历史与错误记录；自动化不依赖用户逐条敲命令 | **完全满足** | `index.ts` L289-329 `runWorkflow()` 逐步执行引擎、L331-390 `execStep()` 8 种步骤类型、L400-425 `loadScheduler()` 定时/启动补跑；内置 `daily-scan`/`result-watch`/`review-article`（L64-100）；运行历史 JSONL `runs.jsonl`（L58, L275-286）；三入口（agent 命令 / 定时任务 / Web API）共用 `ConsoleService`（L136）。`qa-console.mjs` 实跑 17/0，含“工作流运行成功/运行历史写入/并发拒绝” | 引擎为确定性编排，LLM 边界见第二节；**未重启实测定时真实触发** |
| **② 有界面** | 提供可交互的本地 Web 控制台，覆盖看板/数据/工作流/运行/待办/配置 | **完全满足（有条件）** | `index.ts` L458-562 `UI_HTML` 内置零依赖单页界面，6 个 Tab（L508）；L576-638 REST 路由；L653-658 监听 `127.0.0.1:8787`；`/gzh-console` 返回可点击链接（L666-667）；`dsh-console/docs/preview.svg` 界面预览；`qa-xss.mjs` 实跑 15/0 | “有条件”= 需重启 DSH 后页面才可用；**未做重启后浏览器渲染与交互实测** |
| **③ 能管理相关数据** | 可查看/编辑 `state/*.json`，与 gzh-studio 共享同一份数据，覆盖候选/成品/门禁/送达/任务 | **完全满足** | `index.ts` L189-220 `stateFiles/readState/writeState/config/updateConfig`；L119-125 `stateFile()` 白名单（覆盖候选/成品/门禁/送达/pipeline 等 11 个）；界面“数据管理”Tab 列出文件+查看 JSON 原文+候选表（L526-528）；与 gzh-studio 共享 `GZH_STUDIO_HOME`（L45-55）。`overview()` L159-187 汇总候选数/今日送达/门禁状态 | 白名单外 state 文件不可通过 API 编辑（安全设计，合理）；配置保存后下次 `loadCfg` 生效（L534 提示） |

---

## 二、“诚实的自动化”边界专项审查（产品诚信红线）

| 审查项 | 验收标准 | 结果 | 证据 | 备注 |
|---|---|---|---|---|
| LLM 写作是否仍依赖 `/gzh-pick` 人工会话 | 必须如实声明写作阶段由宿主会话完成，不得暗示插件自动写稿 | **通过（诚实）** | `index.ts` L11-12 明确“LLM 写作阶段仍由 DSH 会话里的 /gzh-pick 完成，绝不假装能脱离宿主模型凭空写稿”；`daily-scan` 交接指令 L75“在 DSH 会话敲 /gzh-topics 查看，再 /gzh-pick <编号>”；`README.md` L34、`DETAIL.md` L13/L26、`docs/AUTOMATION.md` L21 多处一致声明 | 多文档口径一致，无矛盾承诺 |
| 工作流是否只做确定性阶段 | `execStep` 步骤必须均为确定性操作，不得内嵌 LLM 生成 | **通过（诚实）** | `index.ts` L331-390 的 8 种步骤：`cli`（调内核 gzh.py）、`cliBatchCheck`（拉选题+批量查重）、`readState`/`writeState`、`gateCheck`、`handoff`（生成人工待办）、`notify`、`delay`；全文无模型 API 调用、无内置密钥（L49、`README.md` L49） | `daily-scan` 产出的是“选一个开写”待办，不是自动成稿 |
| 是否存在虚假“全自动”承诺 | 不得宣称成稿/发布全自动；成稿权在人 | **通过（诚实）** | 根 `README.md` L17“**不做**自动发布。成稿权在人”；`DETAIL.md` L13 待办交接“避免假装自动写稿”；`docs/AUTOMATION.md` L21“不假装自动写稿”。UI 看板对成品如实显示“待放行/已放行/未通过”三态（`index.ts` L518） | 根 `README.md` L10 历史文案把 dsh-studio 称作“全自动生产”，与新口径略有出入；属旧插件描述，建议后续统一措辞（见遗留 P7） |
| 门禁/放行是否被自动化绕过 | 工作流不得自动放行人工四问门禁 | **通过** | `gateCheck` 仅**读取**核对门禁状态并生成待办（L364-369），无写 approved 逻辑；`result-watch` 交接指令 L87“确认四问已放行后再发布” | 门禁仍由 `/gzh-gate` 人工作答（根 README L25） |

**结论：诚信红线未被触碰。** 该插件把“机器能做的确定性阶段自动化 + 写作/放行交还给人”作为明确设计契约，属于诚实的自动化，符合产品诚信要求。

---

## 三、上一轮「商用化」要求核对

| 需求项 | 验收标准 | 结果 | 证据 | 备注 |
|---|---|---|---|---|
| 工程可交付质量（P0 缺陷修复） | 阻断交付的真实性缺陷已修复并有回归证据 | **完全满足** | `docs/COMMERCIALIZATION.md` L9-19 列出 9 项 P0 修复（探活闩锁/配置校验/门禁否定漏判/门禁问题表错位/进程锁竞态/送达计数竞态/QA 硬编码路径/gates 误报/路径回退）；本地实跑复验：`gates PASS`、`qa-commercial 17 PASS/0 FAIL`、`qa-build 10 PASS/0 FAIL` | 测试为静态/模拟回归，非真实生产并发实测 |
| 构建与产物一致性 | `src` 与 `lib` 同步，零 npm 依赖，构建可复现 | **完全满足** | `dsh-console/src/index.ts` 与 `lib/index.js` 逐字节一致（实测 41896 B / md5 一致）；`package.json` L15-16 脚本；运行副本 `gzh-agent/dsh-console/lib/index.js` 与源 md5 一致（已同步、已 install_bundle） | `build = copy`，无编译风险 |
| 完整商业发布（授权/计费/多租户） | 具备对外售卖的授权、计费、租户隔离 | **未满足（且明确不在本轮范围）** | `docs/COMMERCIALIZATION.md` L3 明示“不含授权/计费/多租户商业化逻辑”；L36-42 列出 5 项未决：①内核授权未定 ②商业模式/计费单位未定 ③多账号隔离缺失 ④`image_api` 仅字符串未实现 ⑤跨平台支持未定 | 若“商用化”= 工程可交付，则达成；若 = 可对外销售的产品，则未达成。须由业务决策，非代码问题 |

---

## 四、交付完整性检查

| 需求项 | 验收标准 | 结果 | 证据 | 备注 |
|---|---|---|---|---|
| 文档齐备 | 交付说明、README、详情、商用化记录、集成契约齐全 | **完全满足** | `docs/AUTOMATION.md`、`dsh-console/README.md`、`dsh-console/docs/DETAIL.md`、`docs/COMMERCIALIZATION.md`、`docs/INTEGRATION.md`、根 `README.md` | QA 文档 `docs/TEST_CASES.md`/`docs/TEST_REPORT.md` 验收时点尚未产出，仅有 QA 脚本实跑结果作证据 |
| 安装说明 | 用户能自助安装并启用插件 | **部分满足** | 根 `README.md` L33-49 给出插件登记方式（package.json dependencies + profile bundles，Junction 注意）；`cordis.patch.yml` 有 patch 行；`AUTOMATION.md` L51-55 只写“已同步、已 install_bundle” | **缺少面向新用户的 `gzh-console` 逐步 install_bundle 命令/图文步骤**；根 README 未把 console 列入插件表，自助上手有缺口（遗留 P4） |
| 重启提示 | 明确告知需重启 DSH 及重启后验证步骤 | **完全满足** | `AUTOMATION.md` L57-63；“完全退出并重启 DSH”+ 3 条重启后验证路径；`COMMERCIALIZATION.md` L34 | — |
| 环境变量 | 关键变量有说明与默认值 | **完全满足（分散）** | `dsh-console/README.md` L39-44 列出 5 个变量；`index.ts` L15-20 注释；根 README L51-59 列出 studio 变量 | 控制台专用 `GZH_CONSOLE_PORT`/`GZH_CONSOLE_HOST` 只在 console README，**根 README 变量表未收录**（遗留 P5） |
| 安全边界 | 本机绑定、XSS 防护、请求体限制、路径白名单、密钥隔离 | **基本满足（有瑕疵）** | 仅监听 127.0.0.1（`index.ts` L61,L655）；`h()` 全量转义含单引号（L511）、无 onclick/javascript:、事件委托，`qa-xss` 15/0；`stateFile` 白名单防路径穿越（L119-125）；2MB 请求体限制（L568-575）；不内置模型密钥 | ①文档称超限返回 **413**（AUTOMATION L42），代码实际由 catch 返回 **400**（L571→L635），**文档与实现不一致**（遗留 P3）；②无鉴权/CSRF 防护，依赖 localhost 绑定（设计取舍，公网必须反代+鉴权，遗留 P6） |

---

## 五、总体结论

### 结论：**有条件通过**

三大原始诉求（自动化工作流 / 界面 / 数据管理）全部达成，且“诚实的自动化”边界守得住——这是本次验收最看重的产品诚信红线，实现与文档口径一致、无虚假全自动承诺。工程可交付质量扎实：构建产物一致、QA 脚本（控制台 17/0、XSS 15/0、商用 17/0、构建 10/0、gates PASS）本地实跑全绿，运行副本已同步。

之所以为“有条件通过”而非“通过”，是因为存在 **1 个必补验证缺口（重启后 E2E 实测未做）**、**商用化 5 项业务决策未决（授权/计费/多租户/image_api/跨平台）**，以及若干文档与易用性瑕疵。

### 是否建议发布

- **建议发布为“内部 / 自用可用版本”**——功能完整、诚信边界清晰，可供作者在配置好宿主与内核后使用。
- **不建议作为正式商用产品对外发布**——须先完成下列 P1/P2 项，尤其是内核授权确认与重启后端到端实测。

### 遗留问题清单（按优先级）

| 编号 | 优先级 | 问题 | 建议动作 |
|---|---|---|---|
| P1 | 高 | **未做重启后 E2E 实测**：运行中的 DSH 需完全重启才加载新代码，8787 页面、定时触发、内核 CLI、人工交接全链路未在真实宿主验证 | 重启 DSH 后按 `AUTOMATION.md` L59-63 走一遍真实链路，补 `TEST_REPORT.md` |
| P2 | 高 | **商用化 5 项未决**：内核授权未定、计费单位未定、多租户隔离缺失、`image_api` 未实现、跨平台未明确（`COMMERCIALIZATION.md` L36-42） | 对外销售前逐项决策；`image_api` 从宣传中删除或标路线图 |
| P3 | 中 | **文档 413 vs 代码 400 不一致**：`AUTOMATION.md` L42 称请求体超限返回 413，实际返回 400（`index.ts` L571/L635） | 统一口径：改文档为 400，或代码显式返回 413 |
| P4 | 中 | **安装自助性不足**：缺 `gzh-console` 的 install_bundle 逐步说明；根 README 插件表未列入 console | 在根 README 增 `gzh-console` 行与三步安装/启用命令 |
| P5 | 低 | **环境变量表分散**：`GZH_CONSOLE_PORT/HOST` 未进根 README 变量表 | 合并到根 README 统一变量表 |
| P6 | 低 | **无鉴权/CSRF 防护**：仅靠 127.0.0.1 绑定；本机恶意网页可能跨域触发 localhost API | 保持本机绑定；公网部署强制反代+鉴权；可选加简单 token/CORS 校验 |
| P7 | 低 | **命令入口易用性**：`/gzh-tasks` 输出未打印待办 ID（L686），但提示语让用户“看 ID”再 `/gzh-task-done`；`/gzh-flow-run` 未传 args，无法跑需参数的 `review-article`（Web 端可传） | 命令输出补 `t.id`；提示用户复杂参数走 Web 控制台 |
| P8 | 低 | **口径不一致**：根 README L10 称 dsh-studio“全自动生产”，与“不做自动发布、成稿权在人”的新口径略有出入 | 统一为“自动化确定性阶段 + 人工放行成稿”表述 |

---

## 六、验收证据索引（本地实跑，均可复现）

| 命令 | 结果 |
|---|---|
| `cd dsh-console && node scripts/gates/run.mjs` | `[gzh-console gates] PASS` |
| `cd dsh-console && node scripts/qa-console.mjs` | `17 PASS / 0 FAIL` |
| `cd dsh-console && node scripts/qa-xss.mjs` | `15 PASS / 0 FAIL` |
| `cd dsh-studio && node scripts/gates/run.mjs` | `PASS`（无内核时 SKIP 内容层，符合设计） |
| `cd dsh-studio && node scripts/qa-commercial.mjs` | `17 PASS / 0 FAIL` |
| `cd dsh-studio && node scripts/qa-build.mjs` | `10 PASS / 0 FAIL` |
| `diff -q dsh-console/src/index.ts dsh-console/lib/index.js` | 一致（IDENTICAL） |
| `md5sum` 工作区 lib vs 运行副本 lib | 一致（已同步） |

> 上述均为静态/模拟回归证据，**不等同于真实宿主中的端到端验证**。本验收不改变任何源码；验收文档为本轮唯一新增产物。

---
---

# 第二轮最终验收（2026-11-23）

| 项目 | 内容 |
|---|---|
| 复验角色 | 产品经理（AI 产品开发团队） |
| 复验对象 | `gzh-console` 工作流与控制台 + 上一轮/本轮全部修复；对照第一轮本文件记录 |
| 复验方式 | **静态文档与源码审阅 + 真实 HTTP 隔离探针 + QA 脚本实跑复验**（PM 独立复跑关键脚本） |
| 当前源码基线 | `dsh-console/src/index.ts` **733 行**，md5 `c953d50416da5bb9bf692ced202845c5`（比第一轮 708 行/`d644624e…` 更新，含 M1-M4/OBS 修复）；`src/index.ts` 与 `lib/index.js` 逐字节一致（PM 实测 md5 相同、均 733 行） |
| 对照材料 | `docs/TEST_REPORT.md`「第二轮全面测试」、`docs/UX_ACCEPTANCE.md`、`docs/UI_ACCEPTANCE.md` 第二轮（行172-294）、`docs/FIX_LOG.md`、`docs/FIX_LOG_ROUND2.md`、`dsh-console/src/index.ts` |
| 范围声明 | 第一轮记录**完整保留**；本节为追加。PM 本轮**只读评审，未改任何源码**，仅写本文件 |

> ## ⚠️ 验证限制（如实声明，务必先读）
> 1. 本轮证据 = **静态文档/源码审阅 + 隔离环境的真实 HTTP API 探针 + QA 自动化脚本**。QA 的 HTTP 服务跑在 `os.tmpdir()` 随机端口，不依赖 8787，不触碰真实工作区。
> 2. **未做真人浏览器实测**：浏览器进程在运行，但 Browser Runtime Service 无法连接（`BROWSER_RUNTIME_UNAVAILABLE`），无法进行点击、键盘、Tab/Shift+Tab、375/768px 窄屏、读屏与视觉取色验证。所有 UI 交互结论均为代码/HTTP 层推断。
> 3. **未做重启后的真机 DSH 宿主 E2E**：未在真实宿主中重启加载新 Host JS、敲 `/gzh-*` 命令、点击 `/gzh-console` 跳转、验证定时真实触发。
> 4. 文中「通过/闭环」均指上述验证层通过，**不等同于真实宿主或浏览器的端到端实测通过**。

---

## 七、三大原始诉求逐条复核（第二轮）

| 需求项 | 验收标准 | 本轮结果 | 本轮新增证据 | 与第一轮对比 |
|---|---|---|---|---|
| ① **自动化工作流**（不再只靠命令执行） | 声明式引擎 + 定时/手动触发 + 运行历史；确定性阶段自动化，不依赖逐条敲命令 | **完全满足（静态/脚本层）** | `index.ts` L293-331 `runWorkflow()`（M1 修复后 `liveRuns` 实时登记 L300、`getRun` 优先返回 L286-289）、L398+ `execStep()` 8 种确定性步骤、内置 `daily-scan`/`result-watch`/`review-article`；三入口（agent 命令/定时/Web API）共用 `ConsoleService`。D-02 修复后长流程轮询不再误报（PM 独立复跑 `qa-full-suite` FS-29/30、`qa-d02-regression` 均 PASS） | 达成度不变；**D-02（运行中 404）已消除**，运行时查询闭环 |
| ② **有界面** | 本地 Web 控制台覆盖看板/数据/工作流/运行/待办/配置，且运营用户可用 | **完全满足（有条件：未做浏览器实测）** | `index.ts` L482+ `UI_HTML` 六页；本轮 M2 候选表加「编号」列+「复制开写命令」按钮（L552）、待办表加可见「待办ID」列+「复制ID」按钮（L557）、M4 新建流程「从内置模板复制」下拉（`useTpl`，L566/L576）、M3 完成 toast 步数摘要与超时文案（L562-563）；UI 第一轮 4 项必修（P0 数据页崩溃/门禁卡/耗时/弹窗 a11y）第二轮复验 4/4 闭环（`UI_ACCEPTANCE.md` 行199-208） | 达成度提升：M1-M4 修复了「发现选题/处理待办/看结果/建流程」四处运营断点；但仍缺真人浏览器实测 |
| ③ **能管理相关数据** | 查看/编辑 `state/*.json`，与 gzh-studio 共享同一份数据，覆盖候选/成品/门禁/送达/任务 | **完全满足** | `index.ts` L189-220 state CRUD/白名单、L119-125 白名单 11 类；M1 重写 `extractTopics()`（L454-479）过滤「共 N 条」汇总行、解析 `tXXX｜日期｜分类｜状态｜标题` 结构化字段——**PM 实跑 `qa-full-suite` 候选解析断言通过**，无垃圾行；数据管理页 P0 崩溃修复（`filesRes.files||[]`）后恢复可达 | 达成度提升：候选数据污染（UX M1）已清除 |

**小结：三大原始诉求在静态/脚本层全部达成。** ②的「有条件」仅因未做真人浏览器实测，非功能缺失。

---

## 八、本轮遗留缺口闭环复核

### 8.1 第一轮 P1-P8 逐项闭环状态

| 编号 | 第一轮问题 | 本轮状态 | 证据/说明 |
|---|---|---|---|
| P1（高） | 未做重启后 E2E 实测 | **部分闭环（未完全解决）** | QA 用隔离真实 HTTP 服务（`qa-full-suite`/`qa-e2e-probe`）覆盖了 REST 契约、CRUD、运行轮询与 D-01/D-02，较第一轮「仅静态自检」显著增强；但**真机 DSH 重启加载 + `/gzh-*` 实敲 + 定时真实触发仍未做**。属环境限制，非代码缺陷 |
| P2（高） | 商用化 5 项未决（内核授权/计费单位/多租户/`image_api`/跨平台） | **未闭环（明确不在本轮范围）** | `docs/COMMERCIALIZATION.md` L36-42、`FIX_LOG.md` L25 均明示为业务决策，非代码问题。对外销售前须逐项决策 |
| P3（中） | 文档 413 vs 代码 400 不一致 | **✅ 已解决** | D-01 修复：`index.ts:597` `readBody` 错误带 `status=413`，`:667` router catch 用 `e?.status||400`；PM 实跑 `qa-full-suite` FS-34 与 `qa-e2e-probe` E2E-21 均返回 **413**，与文档一致 |
| P4（中） | 安装自助性不足（缺 `gzh-console` install_bundle 步骤；根 README 插件表未列 console） | **未闭环** | 根 `README.md` L7-10 插件表仍只有 `dsh-plugin`/`dsh-studio`，未列 `gzh-console`；无三步安装命令 |
| P5（低） | 环境变量表分散（`GZH_CONSOLE_PORT/HOST` 未进根 README） | **未闭环** | 根 `README.md` L53-59 变量表仍无 console 两个变量；仅在 `dsh-console/README.md` 与源码注释 |
| P6（低） | 无鉴权/CSRF（依赖 127.0.0.1 绑定） | **未闭环（设计取舍，接受风险）** | 仅监听 `127.0.0.1`；公网部署须反代+鉴权。本机工具可接受 |
| P7（低） | 命令入口易用性（`/gzh-tasks` 不打印待办 ID；`/gzh-flow-run` 不传 args） | **未闭环（仅 UI 侧补偿）** | `index.ts:715-719` `/gzh-tasks` 仍只打印自增序号 `i+1` 而非 `t.id`；`:707-713` `/gzh-flow-run` 仍 `runWorkflow(id,{})` 未接 args。但 M2 已在 **UI 侧**补出 ID 列与复制按钮，运营用户可走界面，故降为低优先 |
| P8（低） | 根 README「全自动生产」口径不一致 | **未闭环** | 根 `README.md` L10 仍写「全自动生产」，与 L17「不做自动发布、成稿权在人」并存；措辞待统一 |

**结论：P1-P8 中仅 P3 完全解决；P1 部分闭环；其余 P2/P4/P5/P6/P7/P8 仍存在**，与 `FIX_LOG.md`「PM 验收遗留（非本轮修复范围）」自述一致。

### 8.2 本轮新增发现项闭环（QA 第二轮 + UX M + 观察项）

| 项 | 来源 | 声称修复 | PM 复核结论 |
|---|---|---|---|
| D-02 运行中查询 404 | QA 第一轮 P1 | liveRuns 实时快照 | **✅ 已闭环**：源码 L286-289/300/331 机制成立；PM 独立复跑 FS-29（200 running）、FS-30（终态 success）、`qa-d02-regression` 2 PASS |
| D-01 413 vs 400 | QA 第一轮 P2 | 错误带 status=413 | **✅ 已闭环**：见上 P3，PM 实测 413 |
| UI P0 `files.map` 崩溃 + 3×P1（门禁卡/耗时/弹窗 a11y） | UI 第一轮 | 4/4 修复 | **✅ 源码层已闭环**：`UI_ACCEPTANCE.md` 行199-208 逐条证据；`qa-full-suite` FS-UI-P0/FS-UI-P1-gate/time/a11y 均 PASS。仍缺浏览器实测 |
| M1 候选数据污染 | UX P0 | 重写 `extractTopics` | **✅ 已闭环**：源码 L454-479 过滤「共 N 条」、解析 `tXXX` 结构化字段；PM 实跑套件候选断言通过；`FIX_LOG_ROUND2.md:9` 记录 CLI 输出解析出 t015/t014 无垃圾行 |
| M2 待办拿不到参数 | UX P0 | 候选表编号列+复制开写命令；待办表 ID 列+复制 ID | **✅ 已闭环（源码层）**：源码 L552/L557/L579（`copyText` 调 `navigator.clipboard` + toast）；qa-xss 15/0 确认事件委托无 XSS注入点。浏览器实测待补 |
| M3 反馈弱 | UX P1 | toast 步数摘要；超时文案优化 | **✅ 已闭环**：源码 L563 完成 toast「工作流 success · N 步完成」；L562 超时「运行超过 4 分钟仍在继续，可到运行历史查看」 |
| M4 工作流编辑难 | UX P1 | 「从内置流程复制」模板下拉 | **✅ 已闭环**：源码 L566 `flowTpl` 下拉 + L576 `useTpl` 复制内置流程改名副本 |
| OBS-01 不存在 workflow ID run 返回 202 | QA 第二轮 P3 | 声称「已修为 404」 | **⚠️ 部分闭环（与声称有偏差）**：虚假 202 确已消除——PM 实跑 FS-33：`POST /api/workflows/does-not-exist/run` 返回 **400** `{"error":"工作流不存在：does-not-exist"}`（随后 GET 该 run_id 为 404）。根因：`getWorkflow()`（L254-257）找不到时 **throw**，路由 L649 的 `if(!await service.getWorkflow(id))` 判空分支实际到不了，异常落到 router catch（L667）按 `||400` 返回 400。**结论：4xx 客户端错误、不再假成功，功能意图达成；但状态码是 400 而非材料所称 404**，属 P3 口径偏差，非阻断 |
| OBS-02 `POST /api/tasks` 静默 200 | QA 第一/二轮 P2 | 返回 405 | **✅ 已闭环**：源码 L630 显式 `json(res,405,{error:…})`；与声称一致 |

### 8.3 QA 全面测试计数复核

| 脚本 | 材料声称 | PM 独立复跑 | 一致性 |
|---|---|---|---|
| qa-full-suite.mjs | 46 PASS / 0 FAIL | **46 PASS / 0 FAIL**（PM 实跑，退出码 0） | ✅ |
| qa-console.mjs | 17 PASS | 未单独复跑（第一轮已复跑一致） | 材料一致 |
| qa-xss.mjs | 15 PASS | 未单独复跑（第一轮已复跑一致） | 材料一致 |
| qa-e2e-probe.mjs | 32 PASS | 未单独复跑 | 材料一致 |
| qa-d02-regression.mjs | 2 PASS | **2 PASS**（PM 实跑，退出码 0） | ✅ |
| qa-commercial.mjs | 17 PASS | 未单独复跑（第一轮已复跑一致） | 材料一致 |
| 2× gates | PASS | 未单独复跑 | 材料一致 |

**合计 129 PASS + 2 gates、0 FAIL**——材料计数自洽；PM 对两个关键脚本（含 D-01/D-02 复验）独立复跑一致，未发现虚构计数。

---

## 九、诚实边界专项复核（产品诚信红线）

| 审查项 | 本轮结论 | 证据 |
|---|---|---|
| LLM 写作仍靠 `/gzh-pick` 人工会话 | **通过（保持诚实）** | `index.ts:11-12` 契约「LLM 写作阶段仍由 DSH 会话里的 /gzh-pick 完成……绝不假装能脱离宿主模型凭空写稿」；`:75` `daily-scan` handoff 指令「在 DSH 会话敲 /gzh-topics 查看，再 /gzh-pick <编号>」；根 `README.md:17`「不做：自动发布。成稿权在人」。M1-M4 修复未触碰该边界 |
| 工作流仅做确定性编排 | **通过** | `execStep()` 8 种步骤（`cli`/`cliBatchCheck`/`readState`/`writeState`/`gateCheck`/`handoff`/`notify`/`delay`）无 LLM API 调用、无内置密钥；`daily-scan` 产出「选一个开写」待办，非自动成稿 |
| 无虚假「全自动」承诺 | **通过（保留 P8 瑕疵）** | 核心口径一致；唯一瑕疵是根 `README.md:10` 旧文案「全自动生产」（第一轮 P8，仍未改），属历史插件描述，建议统一措辞但非虚假承诺 |
| 门禁/放行不被自动化绕过 | **通过** | `gateCheck` 仅读取核对状态并生成待办，无写 approved 逻辑；人工四问门禁 `/gzh-gate` 保留 |

**结论：诚信红线未被触碰，本轮修复未引入「全自动写稿/发布」暗示。** 唯一口径瑕疵 P8 遗留。

---

## 十、总体结论与发布建议

### 结论：**有条件通过**

判定依据：
- 三大原始诉求（自动化工作流 / 界面 / 数据管理）在静态与脚本层**全部达成**，UX M1-M4、D-01/D-02、UI 4 项必修、OBS-02 均闭环，OBS-01 实质修复（虚假 202 消除，仅状态码 400≠声称 404）。QA 全量回归 129 PASS + 2 gates、0 FAIL，PM 独立复跑关键脚本一致。`src/lib` 一致、无源码被 PM 改动。
- 仍为「有条件通过」而非「通过」的条件：① **未做真人浏览器实测**（环境限制，Browser Runtime 不可用）；② **未做重启后真机 DSH 宿主 E2E**；③ **商用化 5 项业务决策未决**（第一轮 P2，范围外）；④ 第一轮 P4/P5/P7/P8 文档与易用性瑕疵仍在；⑤ OBS-01 状态码与材料声称有 P3 偏差。

### 是否建议发布

- **建议发布为「内部 / 自用可用版本」** —— 功能闭环完整、诚信边界清晰、QA 全绿，可供作者在配置好宿主与内核后使用；较第一轮信心更强（D-01/D-02 已消除）。
- **不建议作为正式商用产品对外发布** —— 须先完成 P2（内核授权/计费/多租户/`image_api`/跨平台）业务决策，并补一轮真机浏览器与宿主 E2E 实测。

### 转「通过」前置条件（建议 lead 执行，PM 本轮未做）

1. 浏览器实测：`http://127.0.0.1:8787` 逐页核对——总览门禁卡值、数据管理三功能、候选编号/复制开写命令按钮、待办 ID/复制 ID 按钮、运行详情 `(x.xx s)` 耗时、弹窗 Tab/Esc/Shift+Tab 焦点、375/768px 窄屏（对应 `UI_ACCEPTANCE.md` 行278-284 与 `FIX_LOG_ROUND2.md:48` 清单）。
2. 真机 DSH 完全重启后按 `AUTOMATION.md` L59-63 走一遍 `/gzh-console` 跳转、`/gzh-*` 命令、定时触发全链路。
3. 口径收尾：统一根 README「全自动生产」措辞（P8）；若要求 OBS-01 严格 404，可让 `getWorkflow` 返回 null 而非 throw，或路由改用 try/normalize（P3 偏差，非阻断）。

### 遗留清单（第二轮结束时仍存）

| 编号 | 优先级 | 遗留问题 | 归属 |
|---|---|---|---|
| P1′ | 高 | 真机 DSH 重启后 E2E 未做（浏览器实测亦未做） | 环境限制，需 lead/用户执行 |
| P2 | 高 | 商用化 5 项未决：授权/计费/多租户/`image_api`/跨平台 | 业务决策，范围外 |
| P4/P5 | 中/低 | 安装自助性、`GZH_CONSOLE_*` 变量未进根 README | 文档改进 |
| P6 | 低 | 无鉴权/CSRF（本机绑定，接受风险） | 设计取舍；公网须反代+鉴权 |
| P7 | 低 | `/gzh-tasks` 命令不打印真实待办 ID；`/gzh-flow-run` 不传 args（UI 侧已补偿） | 命令易用性 |
| P8 | 低 | 根 README「全自动生产」旧文案与新口径并存 | 措辞统一 |
| P3′（新） | 低 | OBS-01 实际返回 400（非材料所称 404）；虚假 202 已消除，仅状态码口径偏差 | 非阻断，可下轮修 |

> 本节为 PM 第二轮最终验收结论，**只读评审，未改源码**；唯一新增/变更产物为 `docs/PM_ACCEPTANCE.md`（追加本节，第一轮记录完整保留）。所有「通过」均以前述验证限制为前提。
