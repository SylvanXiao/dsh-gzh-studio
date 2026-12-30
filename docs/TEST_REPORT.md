# 系统测试报告 — gzh-console / dsh-studio

> 版本：v1.0（2026-11-23）
> 执行：QA（AI 产品开发团队）
> 测试用例见：[docs/TEST_CASES.md](./TEST_CASES.md)
> 本报告所有计数均来自**实际运行输出**，未虚构通过数。

---

## 1. 测试环境

| 项目 | 值 |
|---|---|
| 操作系统 | Windows（D:\BaiduSyncdisk\project\dsh-gzh-studio） |
| Node.js | **v24.22.1**（`node --version` 实测） |
| 被测插件 | `gzh-console`（自动化工作流 + 本地 Web 控制台 8787）、`dsh-studio`（命令插件） |
| 运行方式 | 零依赖 Node 脚本；mock Cordis `ctx` 加载插件；真实 HTTP server 绑定随机端口 |
| 隔离措施 | `GZH_STUDIO_HOME` / `GZH_AGENT_HOME` 指向 `os.tmpdir()` 下新建临时目录；端口随机分配；不触碰真实工作区与 8787 端口 |
| 测试时间 | 2026-11-23（Asia/Shanghai） |

### 执行的命令与脚本清单

| # | 工作目录 | 命令 | 来源 |
|---|---|---|---|
| 1 | `dsh-console` | `node scripts/qa-console.mjs` | 现有（17 项自检） |
| 2 | `dsh-console` | `node scripts/qa-xss.mjs` | 现有（15 项安全回归） |
| 3 | `dsh-console` | `node scripts/gates/run.mjs` | 现有（形态门禁） |
| 4 | `dsh-studio` | `node scripts/qa-commercial.mjs` | 现有（17 项商用化回归） |
| 5 | `dsh-studio` | `node scripts/gates/run.mjs` | 现有（形态门禁） |
| 6 | `dsh-console` | `node scripts/qa-e2e-probe.mjs` | **QA 新增**（32 项，真实 HTTP API 端到端） |
| 7 | `dsh-console` | `node scripts/qa-bug-running-status.mjs` | **QA 新增**（缺陷 D-02 复现） |

> QA 新增脚本均为**纯测试产物**，不修改插件核心逻辑；位于 `dsh-console/scripts/` 下，可直接重复运行。

---

## 2. 执行结果汇总

### 2.1 逐脚本结果

| 脚本 | 结果 | 摘要输出（原文） | 退出码 |
|---|---|---|---|
| qa-console.mjs | **PASS** | `[qa-console] 17 PASS / 0 FAIL` | 0 |
| qa-xss.mjs | **PASS** | `[qa-xss] 15 PASS / 0 FAIL` | 0 |
| dsh-console gates | **PASS** | `[gzh-console gates] PASS` | 0 |
| qa-commercial.mjs | **PASS** | `[qa-commercial] 17 PASS / 0 FAIL` | 0 |
| dsh-studio gates | **PASS**（含 SKIP） | `[gates] SKIP: 业务内核 rules/rules.md 不在本仓（设置 GZH_KERNEL_HOME 可启用该项检查）`<br>`[gates] PASS: pure 形态合同检查通过` | 0 |
| qa-e2e-probe.mjs（新增） | **PASS** | `[qa-e2e-probe] 32 PASS / 0 FAIL` | 0 |
| qa-bug-running-status.mjs（新增） | **REPRODUCED**（期望复现缺陷） | `REPRODUCED: 缺陷成立（运行中 404，事后 success）` | 0 |

### 2.2 PASS / FAIL 计数

- **现有脚本断言总数**：17 + 15 + 17 = **49 PASS / 0 FAIL**（两个 gates 为整体 PASS，不逐条计数）。
- **QA 新增 E2E 探针**：**32 PASS / 0 FAIL**。
- **合计显式断言**：**81 PASS / 0 FAIL**；gates：2 PASS / 0 FAIL。
- **缺陷复现脚本**：成功复现 1 个 P1 缺陷（D-02），1 个 P2 文档不一致（D-01，由 E2E-21 观察到）。

> 说明：所有断言均 PASS 不代表无缺陷——E2E 探针刻意将「运行中查询 run」记为观察项 OBSERVE 而非断言，因为期望行为（200 running）与当前实现（404）不符，该差异单独记录为缺陷 D-02。

---

## 3. 缺陷清单

### D-01 超大 body 返回码与文档不一致（P2，文档缺陷）

- **现象**：`docs/AUTOMATION.md` 第 42 行声称“API 请求体上限 2MB，超限返回 413”；实际实现返回 **400**。
- **复现**：
  ```bash
  cd dsh-console
  node scripts/qa-e2e-probe.mjs
  # 观察 E2E-21 输出：
  # PASS E2E-21 超大 body(>2MB) 被拒绝（实际 400，文档标 413） — status=400 err=请求体超过 2MB 限制
  ```
  根因：`src/index.ts:571` 的 `readBody` 用 `reject(new Error(...))`，路由 catch 统一 `json(res, 400, ...)`。
- **影响**：功能上确实拒绝了超限请求（安全目标达成），仅 HTTP 状态码语义与文档不符。客户端若按 413 做特殊处理会失效。
- **建议**：二选一——改文档为 400，或在路由 catch 识别该错误返回 413。**QA 未改代码**。

### D-02 运行中的工作流无法通过 `GET /api/runs/:run_id` 查询（P1，功能缺陷，已复现）

- **现象**：工作流触发后处于 `running` 状态时，`GET /api/runs/:run_id` 返回 **404 `{"error":"未找到该运行记录"}`**；运行结束后同一 id 返回 200 success。
- **根因**：`ConsoleService.runWorkflow`（`src/index.ts:289-329`）仅在 `finally` 中调用 `appendRun(record)`。运行期间既未写入 `runs.jsonl`，也未写入 `runIndex`，因此 `getRun()` 查不到。而路由 `createRouter` 对 `getRun` 为 null 直接返回 404（`src/index.ts:629-632`），且 `apply` 返回的 202 已把 run_id 交给 UI。
- **影响**：**UI 轮询失败**。UI 的 `pollRun()`（`src/index.ts:537-540`）调用 `api('/runs/'+run_id)`，`api()` 对 `!r.ok || j.error` 会 throw；404 触发 catch 后 `clearInterval` 并 toast「查询状态失败：未找到该运行记录」。用户看到的是失败提示，但后台工作流其实正常完成。对耗时较长的工作流（`cli`、`delay`、批量查重）几乎必然触发。
- **复现步骤**：
  ```bash
  cd dsh-console
  node scripts/qa-bug-running-status.mjs
  ```
  脚本输出（原文）：
  ```
  [STEP1] POST /api/workflows/qa-bug-slow/run -> 202 {"run_id":"...","status":"running"}
  [STEP2] 运行中 GET /api/runs/<run_id> -> 404 {"error":"未找到该运行记录"}
  [STEP3] service.running.has(id) = true
  [STEP4] service.runIndex.size = 0（运行中 appendRun 尚未执行）
  [STEP5] UI api() 会因该响应 throw = true -> pollRun 停止并误报「查询状态失败」
  [STEP6] 结束后 GET /api/runs/<run_id> -> 200 "success"
  REPRODUCED: 缺陷成立（运行中 404，事后 success）
  ```
- **建议修复方向（未实施）**：在 `runWorkflow` 开始处即 `await appendRun(record)` 写入 running 记录，并在结束时更新同一记录；或让 `getRun` 对 `this.running.get(id)` 中的 id 返回一个 running 态记录。修复后应把 E2E 探针中的 OBSERVE(D-02) 升级为正式断言（期望 200 running）。

### 其他观察（非缺陷）

- `POST /api/tasks` 无专用路由，请求落到 `GET /api/tasks` 分支返回 200 + 任务列表（幂等，不新增任务）。当前 UI 不通过该路由新增待办（由工作流 handoff / service.addTask 生成），故不构成功能缺陷；但若外部调用方误用 POST 新增，会静默无效果。建议后续补 API 文档说明或返回 405（P2 建议）。

---

## 4. 风险与未覆盖项

| 风险 | 说明 | 等级 |
|---|---|---|
| 真机 DSH 宿主未测 | 本轮以 mock ctx 验证命令注册与 handler，未在真实 DSH 中敲 `/gzh-*` 命令、`/gzh-console` 点击跳转 | 中 |
| 浏览器手工 XSS 未测 | 通过 qa-xss 静态检查 + `GET /` 响应检查验证转义/无内联事件，未在浏览器中注入恶意 state 数据实测 DOM | 中 |
| D-02 影响核心交互 | 运行中状态查询失败会让 UI 误报错，损害“异步轮询不假死”卖点 | 高 |
| 部署安全边界 | 仅本机监听已验证；公网反代 + 鉴权未测（文档已声明需自行配置） | 中 |
| 工作区损坏数据 | 仅测空目录/非法 JSON 的基本 fallback；并发写 state、文件锁竞争未覆盖 | 中 |
| 多租户 / 跨平台 | 单 STUDIO 全局状态；Edge 截图与 CREATE_NO_WINDOW 限定 Windows（已知非本轮缺陷） | 低（已知） |
| dsh-studio gates SKIP | 业务内核 `rules/rules.md` 不在开源仓，内容层检查被 SKIP；设置 `GZH_KERNEL_HOME` 可启用。本轮未设置该环境变量 | 低 |

---

## 5. 结论与交付建议

- **质量现状**：现有 7 个脚本全部 PASS（81 项显式断言 + 2 个 gates），功能面（命令注册、数据 CRUD、工作流 CRUD/运行/启停、待办、配置）、边界（空参数、非法 JSON、超大 body、不存在 ID、并发运行）、异常（CLI 失败、工作区缺失）、安全（XSS 转义、本机监听、无内联事件）与 API 契约均得到验证，达基本可交付水平。
- **阻塞项**：**D-02（P1）为真实功能缺陷**，直接影响 UI 轮询体验；**D-01（P2）为文档与实现不一致**。二者均未修改代码（QA 职责边界）。
- **是否建议进入验收阶段**：**有条件建议**——
  1. 若验收范围包含“Web 控制台异步轮询体验”，应**先修复 D-02** 再进入验收，并把 qa-bug-running-status 脚本转为回归断言；D-01 可随文档修订一并处理。
  2. 若仅验收命令插件与工作流引擎的确定性阶段（不含 UI 轮询），当前质量可进入验收，但需在验收清单中明确 D-02 为已知遗留问题并安排后续修复。
  3. 无论哪种，进入验收前应补充真机 DSH 宿主点测与浏览器手工 XSS 注入验证（见风险章节）。

---

## 附录 A：关键原始输出（节选）

```
$ node scripts/qa-console.mjs
PASS  插件导出 apply / inject / name
... (17 行 PASS)
[qa-console] 17 PASS / 0 FAIL

$ node scripts/qa-xss.mjs
PASS  h() 转义单引号
... (15 行 PASS)
[qa-xss] 15 PASS / 0 FAIL

$ node scripts/gates/run.mjs            # dsh-console
[gzh-console gates] PASS

$ node scripts/qa-commercial.mjs
PASS  否定：整词"不确定"
... (17 行 PASS)
[qa-commercial] 17 PASS / 0 FAIL

$ node scripts/gates/run.mjs            # dsh-studio
[gates] SKIP:
  业务内核 rules/rules.md 不在本仓（设置 GZH_KERNEL_HOME 可启用该项检查）
[gates] PASS: pure 形态合同检查通过

$ node scripts/qa-e2e-probe.mjs
PASS  E2E-01  空工作区 overview 返回 200 且字段齐全 — status=200 keys=15
PASS  E2E-16  GET /api/runs/:id 返回终态 success — status=200 runStatus=success
PASS  E2E-21  超大 body(>2MB) 被拒绝（实际 400，文档标 413） — status=400 err=请求体超过 2MB 限制
      OBSERVE(D-02): 运行中 GET /api/runs/:id -> 404（期望 200 running，实际见报告 D-02）
PASS  E2E-22  并发运行 → 第二次 409 — first=202 second=409
PASS  E2E-24  CLI(gzh.py 缺失) 失败 → status=failed — status=failed err=spawn ... ENOENT
[qa-e2e-probe] 32 PASS / 0 FAIL
```

## 附录 B：产物文件

| 文件 | 用途 |
|---|---|
| `docs/TEST_CASES.md` | 系统测试用例表（功能/边界/异常/安全/API 契约） |
| `docs/TEST_REPORT.md` | 本测试报告 |
| `dsh-console/scripts/qa-e2e-probe.mjs` | QA 新增 E2E 探针（32 项，真实 HTTP API） |
| `dsh-console/scripts/qa-bug-running-status.mjs` | QA 新增缺陷 D-02 复现脚本 |

---

# 第二轮全面测试（修复后回归）

> 执行时间：2026-11-23 21:35（Asia/Shanghai）
> 执行：QA（AI 产品开发团队）
> 背景：lead 已修复 D-02（运行中 GET /api/runs/:id 404）、D-01（413→400 文档不一致），以及 UI 验收的 P0（files.map 崩溃）与 3×P1（门禁卡 / 耗时 / 弹窗 a11y）。本轮目标 = 验证修复闭环 + 全量回归 + 扩大覆盖。
> 说明：所有计数均来自**实际运行输出**，未虚构通过数。

## R1. 测试环境与方法

| 项目 | 值 |
|---|---|
| Node.js | v24.22.1（实测） |
| 被测对象 | `gzh-console`（src/lib 完全一致，含 D-01/D-02 修复）、`dsh-studio` |
| 连接方式 | **临时目录 + 随机端口自建真实 HTTP 服务**（`qa-full-suite.mjs`），不依赖 8787，隔离干净；回归脚本沿用各自既有隔离方式 |
| 隔离措施 | `GZH_STUDIO_HOME`/`GZH_AGENT_HOME` 指向 `os.tmpdir()` 新目录；`GZH_PYTHON` 指向不存在的解释器以触发 CLI 失败异常；关闭 runOnStart 定时器避免干扰 |
| 附加只读探测 | `GET http://127.0.0.1:8787/api/overview` → 200（确认 lead 的 8787 新代码服务存活，未向其写入数据） |

## R2. 新增综合测试套件 qa-full-suite.mjs

路径：`dsh-console/scripts/qa-full-suite.mjs`。用真实 HTTP 覆盖 REST 契约、CRUD、边界、异常与 D-01/D-02 复验，并补充 P0/P1 UI 修复的响应层验证。

**最终结果：`46 PASS / 0 FAIL`（退出码 0）**，另有 1 组观察项（FS-33 / FS-33b，见 R5）。

覆盖范围与关键输出（原文节选）：

| 分组 | 覆盖点 | 关键断言 |
|---|---|---|
| UI/P0/P1 | FS-01~02、FS-UI-P0、FS-UI-P1-gate/time/a11y | `PASS FS-UI-P0 filesRes.files\|\|[] 解包`；`PASS FS-UI-P1-gate/time/a11y` |
| REST 契约 | FS-03~09 | overview 15 字段、state/files、config、tasks、workflows、runs、404 路由 |
| State CRUD/边界 | FS-10~14 | PUT/GET 往返、白名单外 400、白名单内不存在→data:null、非法 JSON 400、files 反映写入 |
| Config CRUD | FS-15~16 | 深度合并、非法 JSON 400 |
| Tasks CRUD/边界 | FS-17~20 | 新建/更新+updated_at/不存在 ID 400/非法 JSON 400 |
| Workflows CRUD | FS-21~23 | 新建、同 id 覆盖不重复、无 id 自动生成 `wf-` |
| 运行 + D-02 | FS-24~32 | 202+run_id、**运行中 200 running**、终态 success、handoff 待办、不存在 run 404、空参数 202、并发 409 |
| D-01 | FS-34 | **超大 body → 413** |
| 异常 | FS-33/33b、FS-35/36 | 工作流缺失观察、CLI 失败 failed+error、失败后服务可用 |
| 命令 | FS-CMD-×6 | 6 个 gzh-* 命令注册 |

D-02 核心断言原文：
```
PASS  FS-29  【D-02 核心】运行中 GET /api/runs/:id 返回 200 running（非 404） — status=200 runStatus=running err=
PASS  FS-30  【D-02】慢流程结束后 GET 返回 success — status=200 runStatus=success
```
D-01 核心断言原文：
```
PASS  FS-34  【D-01 核心】超大 body(>2MB) 返回 413（与文档一致） — status=413 err=请求体超过 2MB 限制
```

## R3. 全量回归结果（逐脚本，真实输出）

| 脚本 | 结果 | 摘要输出（原文） | 退出码 |
|---|---|---|---|
| qa-full-suite.mjs（本轮新增） | **PASS** | `[qa-full-suite] 46 PASS / 0 FAIL` | 0 |
| qa-console.mjs | **PASS** | `[qa-console] 17 PASS / 0 FAIL` | 0 |
| qa-xss.mjs | **PASS** | `[qa-xss] 15 PASS / 0 FAIL` | 0 |
| qa-e2e-probe.mjs | **PASS** | `[qa-e2e-probe] 32 PASS / 0 FAIL` | 0 |
| qa-d02-regression.mjs | **PASS** | `PASS 运行中可查到 running 快照` / `PASS 结束后状态为 success` | 0 |
| dsh-console gates | **PASS** | `[gzh-console gates] PASS` | 0 |
| qa-commercial.mjs（dsh-studio） | **PASS** | `[qa-commercial] 17 PASS / 0 FAIL` | 0 |
| dsh-studio gates | **PASS**（含 SKIP） | `[gates] SKIP: 业务内核 rules/rules.md 不在本仓…`<br>`[gates] PASS: pure 形态合同检查通过` | 0 |

**统计**：8 个脚本 / gates 全部 PASS，0 FAIL。
- 显式断言合计：**46 + 17 + 15 + 32 + 2 + 17 = 129 PASS / 0 FAIL**；gates 2 PASS / 0 FAIL。
- 回归中两处“修复前 → 修复后”的直接证据：`qa-e2e-probe` 的 `E2E-21` 本轮实际返回 **413**（上轮为 400），`OBSERVE(D-02)` 本轮为 **200**（上轮为 404）。

## R4. 缺陷闭环判定

| 编号 | 严重度 | 闭环结论 | 证据 |
|---|---|---|---|
| **D-02** 运行中 GET /api/runs/:id 404 | P1 | ✅ **已闭环** | `qa-full-suite FS-29`（200 running）、`FS-30`（终态 success）、`qa-d02-regression` 2 PASS、`qa-e2e-probe` D-02 观察项由 404→200。修复机制：runWorkflow 起始写 `liveRuns`，getRun 优先返回，finally 清理。 |
| **D-01** 超大 body 400 与文档 413 不符 | P2 | ✅ **已闭环** | `qa-full-suite FS-34`（413）、`qa-e2e-probe E2E-21`（真实 413）。修复机制：readBody 错误带 `status=413`，router catch 用 `e?.status\|\|400`。 |

**P0/P1 UI 修复验证（响应/静态层）**：
- P0 `files.map` 崩溃：`FS-UI-P0` PASS（serve 的 HTML 含 `filesRes.files||[]` 解包 + `const files=filesRes.files`），前后端 `{files:[]}` 契约一致。
- P1 门禁卡：`FS-UI-P1-gate` PASS（总览渲染 `card('READER 门禁',o.gate...)`）。
- P1 运行耗时：`FS-UI-P1-time` PASS（弹窗按 `finished_at - started_at` 输出 `x.xx s`）。
- P1 弹窗 a11y：`FS-UI-P1-a11y` PASS（`role="dialog"` + `aria-modal` + `aria-labelledby` + `_lastFocus` 焦点归还 + Esc/焦点陷阱）。
- 结论：**4/4 UI 修复在 HTTP 响应层与源码层均有明确闭环证据**。但 QA 本轮同样**未做浏览器实测**（无 GUI 注入/键盘/窄屏操作），按 UX 验收文档要求，最终转“通过”仍需 lead 补一轮浏览器实测确认无运行时回归。

## R5. 新观察项（非阻断，未改核心源码）

| 编号 | 现象 | 复现 | 影响评估 |
|---|---|---|---|
| OBS-01（P3 建议） | `POST /api/workflows/:id/run` 对**不存在的工作流 ID**仍返回 `202 {run_id,status:running}`，但后台 `runWorkflow` 抛“工作流不存在”，`liveRuns`/落盘均无记录；随后 `GET /api/runs/:run_id` 返回 404。 | 综合套件 FS-33 / FS-33b：`POST /api/workflows/does-not-exist/run` → 202；`GET /api/runs/<该id>` → 404。 | UI 手动运行不存在的 ID 只会走固定工作流按钮，实际按不到；外部 API 调用方会拿到“看似成功”的 202 后查询即 404。建议路由侧预检 `getWorkflow(id)` 不存在时返回 404，或在 `runWorkflow` 异常时写入一条 failed 记录。**QA 未改源码**。 |
| OBS-02（沿袭第一轮，P2 建议） | `POST /api/tasks` 无专用路由，落到 GET 分支返回 200 列表（幂等，不新增）。 | `qa-e2e-probe` 观察行：`OBSERVE: POST /api/tasks -> 200（落 GET 分支，未新增）`。 | 当前 UI 不依赖该路由新增待办；建议补文档或返回 405。 |

## R6. 第二轮结论与验收建议

- **总体**：D-01、D-02 两个功能/一致性缺陷均已闭环；P0 + 3×P1 UI 修复在响应层与源码层验证通过；8 个脚本/gates 全绿（129 显式断言 + 2 gates，0 FAIL）。综合测试套件的覆盖含全部 REST 契约、CRUD、边界（空参数/非法 JSON/413/不存在 ID/并发 409）与异常（CLI 失败/工作流缺失）。
- **是否建议进入 UX/UI/PM 验收**：**建议进入**，理由：上轮两个阻塞/高优缺陷已修复并复验通过，功能面无新增阻断缺陷。
- **进入验收的前提/提醒**：UX 验收文档明确“转通过需 lead 补一轮浏览器实测”；QA 本轮只做到响应/静态层验证，浏览器实测（数据管理页、运行详情耗时、弹窗键盘操作与 Shift+Tab、375px 窄屏）仍建议由 lead/UX 补做。OBS-01/02 为 P2/P3 非阻断建议，可列入后续迭代，不阻塞本轮验收。
