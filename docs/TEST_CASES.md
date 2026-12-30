# 系统测试用例表 — gzh-console / dsh-studio

> 版本：v1.0（2026-11-23）
> 编写：QA（AI 产品开发团队）
> 范围：`gzh-console`（自动化工作流 + 本地 Web 控制台 8787 + 数据管理）与 `dsh-studio`（原命令插件，商用化回归）。
> 说明：本文件只定义测试用例，不修改插件核心逻辑。优先级 P0（阻塞交付）/ P1（重要）/ P2（一般）。

## 优先级定义

| 级别 | 含义 |
|---|---|
| P0 | 数据丢失、鉴权绕过、核心功能不可用、崩溃 |
| P1 | 重要功能异常、接口契约不符、安全回归 |
| P2 | 体验、文案、边界容错 |

## 环境与约定

- 所有测试在隔离临时目录运行（`GZH_STUDIO_HOME` / `GZH_AGENT_HOME` 指向 `os.tmpdir()` 下新建目录，端口随机），不触碰真实工作区。
- `node scripts/qa-console.mjs`、`qa-xss.mjs`、`qa-e2e-probe.mjs`、`qa-bug-running-status.mjs` 在 `dsh-console/` 下运行。
- `node scripts/qa-commercial.mjs`、`node scripts/gates/run.mjs` 在 `dsh-studio/` 下运行。
- 命令插件为 Cordis 宿主插件，本轮以 mock `ctx` 加载验证命令注册与 handler（`qa-console.mjs` / `qa-e2e-probe.mjs`），未做 DSH 真机手工点测。

---

## 一、功能测试

### 1.1 命令注册

| 编号 | 用例名称 | 前置条件 | 步骤 | 预期结果 | 优先级 |
|---|---|---|---|---|---|
| TC-F-001 | 插件导出与 apply | 源码可加载 | 以 mock ctx 动态 import 插件并调用 `apply(ctx,{})` | 导出 `apply/inject/name`；`name==='gzh-console'`；apply 不抛异常 | P0 |
| TC-F-002 | 注册 gzh-console 命令 | 同 TC-F-001 | 检查 `ctx.commands.register` 调用 | 注册 `gzh-console`，返回可点击控制台链接 | P0 |
| TC-F-003 | 注册 gzh-flows 命令 | 同上 | 同上 | 注册 `gzh-flows` | P0 |
| TC-F-004 | 注册 gzh-flow-run 命令 | 同上 | 同上 | 注册 `gzh-flow-run` | P0 |
| TC-F-005 | 注册 gzh-tasks 命令 | 同上 | 同上 | 注册 `gzh-tasks` | P0 |
| TC-F-006 | 注册 gzh-task-done 命令 | 同上 | 同上 | 注册 `gzh-task-done` | P0 |
| TC-F-007 | 注册 gzh-runs 命令 | 同上 | 同上 | 注册 `gzh-runs` | P0 |
| TC-F-008 | dsh-studio 命令入口齐全 | dsh-studio 源码可加载 | 运行 `node scripts/gates/run.mjs` | gates 检查 `gzh-doctor/gzh-push/gzh-progress/gzh-result/gzh-gate` 等命令名存在 | P0 |

### 1.2 数据 CRUD（state 与配置）

| 编号 | 用例名称 | 前置条件 | 步骤 | 预期结果 | 优先级 |
|---|---|---|---|---|---|
| TC-F-010 | overview 读取 state | 临时工作区含 result.json | 调用 `service.overview()` | `lastResult.title` 等于写入值 | P0 |
| TC-F-011 | 空工作区 overview | 空目录，无 config/state | `GET /api/overview` | 200，字段齐全（studio/python/llm/candidates/openTasks/recentRuns/lastResult） | P1 |
| TC-F-012 | 空工作区 config | 空目录 | `GET /api/config` | 200，body 为 null，不崩溃 | P1 |
| TC-F-013 | 列出 state 文件 | state 目录含若干 json | `GET /api/state/files` | 200，`files` 为数组，含 name/size/path | P1 |
| TC-F-014 | 读取 state 文件 | 已写入 candidates.json | `GET /api/state/candidates.json` | 200，`data.items[0].title` 正确 | P0 |
| TC-F-015 | 写入 state 文件 | 白名单内文件名 | `PUT /api/state/candidates.json` `{data:...}` | 200 `written:true`；随后 GET 往返一致 | P0 |
| TC-F-016 | 白名单外 state 文件拒绝 | 任意 | `GET /api/state/..%2Fsecret.json` | 400，error 含“不允许读取” | P0 |
| TC-F-017 | 配置合并更新 | config.json 存在 | `PATCH /api/config` `{reader_gate:{enabled:false}}` | 200；其他字段（如 paths.workspace）保留；目标字段变为 false | P1 |

### 1.3 待办 CRUD

| 编号 | 用例名称 | 前置条件 | 步骤 | 预期结果 | 优先级 |
|---|---|---|---|---|---|
| TC-F-020 | 新增待办 | 服务已初始化 | `service.addTask({title,instruction})` | 生成 UUID id、status=open、created_at | P0 |
| TC-F-021 | 列出待办 | 已建待办 | `GET /api/tasks` | 200，数组含该 id | P0 |
| TC-F-022 | 更新待办状态 | 已建待办 | `PATCH /api/tasks/:id` `{status:'done'}` | 200，body.status=done | P0 |
| TC-F-023 | 工作流 handoff 生成待办 | 含 handoff 步骤的工作流 | 运行工作流后 `service.listTasks('open')` | 出现模板渲染后的待办标题 | P0 |
| TC-F-024 | 不存在待办 ID | 任意 | `PATCH /api/tasks/no-such-id` | 400，error 含“待办不存在” | P1 |

### 1.4 工作流 CRUD / 运行 / 启停

| 编号 | 用例名称 | 前置条件 | 步骤 | 预期结果 | 优先级 |
|---|---|---|---|---|---|
| TC-F-030 | 初始化默认工作流 | 首次运行 | `service.listWorkflows()` | 3 条（daily-scan/result-watch/review-article） | P0 |
| TC-F-031 | 新建工作流 | 服务就绪 | `POST /api/workflows` 完整定义 | 200，返回带 id 的定义 | P0 |
| TC-F-032 | 删除工作流 | 已新建 | `DELETE /api/workflows/:id` | 列表中不再包含该 id | P0 |
| TC-F-033 | 启停工作流 | 工作流有 enabled 字段 | 修改 enabled 后 `POST /api/workflows` 保存 | 状态持久化；调度器重新加载 | P1 |
| TC-F-034 | 手动运行工作流 | 工作流存在 | `POST /api/workflows/:id/run` | 202 + run_id + status=running | P0 |
| TC-F-035 | 运行成功终态 | 已触发运行 | 轮询 `GET /api/runs/:id` | 200，status=success | P0 |
| TC-F-036 | 运行历史写入 | 运行结束 | `GET /api/runs` | 数组含该 run_id | P0 |
| TC-F-037 | 模板变量渲染 | handoff 标题含 `{{args.file}}` | 带 args 运行 | 待办标题含实际参数值 | P1 |
| TC-F-038 | 运行详情弹窗数据 | 运行含步骤 | `showRun` 读取 `r.steps` | 每步有 id/status/started_at/finished_at | P1 |
| TC-F-039 | 定时调度 | trigger=interval 且 enabled | 保存工作流后等待 | 定时器注册（qa-xss 断言 runOnStart 清理） | P2 |

### 1.5 dsh-studio 商用化回归（P0 缺陷防回归）

| 编号 | 用例名称 | 前置条件 | 步骤 | 预期结果 | 优先级 |
|---|---|---|---|---|---|
| TC-F-050 | 门禁否定识别 | qa-commercial 脚本 | 运行 `node scripts/qa-commercial.mjs` | 5 项否定/肯定断言 PASS | P0 |
| TC-F-051 | 配置校验字段 | 同上 | 同上 | 校验 topic_scope.sources、content_spec.structure、错误含配置路径 | P0 |
| TC-F-052 | Python 探活不锁死 | 同上 | 同上 | 无 pythonChecked 闩锁 | P0 |
| TC-F-053 | 门禁问题快照 | 同上 | 同上 | 绑定成品后使用快照问题 | P0 |
| TC-F-054 | 进程锁 token 语义 | 同上 | 同上 | token 归属校验 + TTL + finally 释放 | P0 |
| TC-F-055 | 送达计数竞态 | 同上 | 同上 | 写盘前重读计数 | P0 |
| TC-F-056 | 形态门禁 | dsh-studio 目录 | `node scripts/gates/run.mjs` | PASS（无内核时 SKIP 内容层） | P0 |

---

## 二、边界测试

| 编号 | 用例名称 | 前置条件 | 步骤 | 预期结果 | 优先级 |
|---|---|---|---|---|---|
| TC-B-001 | 空参数运行工作流 | 工作流存在 | `POST .../run` `{}` 或 args undefined | 202 不崩溃，正常完成 | P1 |
| TC-B-002 | 空参数命令 | mock ctx | 调用 gzh-flow-run handler，rawInput 为空 | 返回 error 提示用法 | P2 |
| TC-B-003 | 非法 JSON body | 任意 | `POST /api/workflows` body=`this-is-not-json` | 400，error 非空 | P0 |
| TC-B-004 | 超大 body | 任意 | `POST /api/workflows` 2.1MB payload | 请求被拒绝（实际 400，文档声称 413，见 D-01） | P1 |
| TC-B-005 | 不存在的 ID（待办） | 任意 | `PATCH /api/tasks/no-such-id` | 400 | P1 |
| TC-B-006 | 不存在的 ID（工作流运行） | 任意 | `POST /api/workflows/no-such/run` | 400（getWorkflow 抛错被路由捕获） | P1 |
| TC-B-007 | 不存在的 ID（run） | 任意 | `GET /api/runs/no-such-run-id` | 404 + error | P1 |
| TC-B-008 | 并发运行同一工作流 | 工作流含 delay 步骤 | 连续两次 POST run | 第二次 409 + “该工作流正在运行” | P0 |
| TC-B-009 | 白名单外文件名穿越 | 任意 | `GET /api/state/..%2Fsecret.json` | 400，不读取目录外文件 | P0 |
| TC-B-010 | 未知步骤类型 | 工作流含 type=unknown | 运行该工作流 | status=failed，error 含“未知步骤类型”，服务不崩溃 | P1 |
| TC-B-011 | writeState 缺数据源 | 工作流 writeState 无 from/inline | 运行 | 步骤 error，status=failed | P2 |

---

## 三、异常测试

| 编号 | 用例名称 | 前置条件 | 步骤 | 预期结果 | 优先级 |
|---|---|---|---|---|---|
| TC-E-001 | CLI 失败（gzh.py 缺失） | GZH_AGENT_HOME 为空目录；GZH_PYTHON=不存在 | 运行含 cli 步骤的工作流 | status=failed，error 含 ENOENT/spawn | P0 |
| TC-E-002 | CLI 失败后服务可用 | 同上 | 随后 `GET /api/overview` | 200，服务未崩溃 | P0 |
| TC-E-003 | 工作区缺失 | 空 STUDIO 目录 | overview/config/state/files 依次请求 | 均 200 或 null，无异常抛出 | P1 |
| TC-E-004 | config.json 损坏 | 非 JSON 内容 | `GET /api/config` | 返回 null（readJson fallback） | P2 |
| TC-E-005 | 运行中查询 run 详情 | 慢工作流（delay 2500ms）正在运行 | 触发后立即 `GET /api/runs/:run_id` | **期望 200 running，实际 404（缺陷 D-02）** | P1 |
| TC-E-006 | 调度失败不影响服务 | interval 工作流 CLI 失败 | 等待定时触发 | logger.error 记录，服务仍可用 | P2 |

---

## 四、安全测试

| 编号 | 用例名称 | 前置条件 | 步骤 | 预期结果 | 优先级 |
|---|---|---|---|---|---|
| TC-S-001 | h() 转义单引号 | qa-xss 脚本 | 运行 `node scripts/qa-xss.mjs` | `x');alert(1);//` 转义为 `&#39;` | P0 |
| TC-S-002 | h() 输出无可执行单引号 | 同上 | 同上 | 输出不含裸 `'` | P0 |
| TC-S-003 | 源码 h() 含 &#39; | 同上 | 同上 | UI_HTML 中 h() 实现含 `&#39;` | P0 |
| TC-S-004 | 无内联 onclick | 同上 | 同上 | UI_HTML 无 `onclick=` | P0 |
| TC-S-005 | 无 javascript: URL | 同上 | 同上 | UI_HTML 无 `javascript:` | P0 |
| TC-S-006 | 使用事件委托 | 同上 | 同上 | 含 `addEventListener('click'` | P1 |
| TC-S-007 | XSS 端到端 | qa-e2e-probe | `GET /` 检查 UI | 无 onclick，含事件委托 | P0 |
| TC-S-008 | 本机监听 | 服务启动 | 检查 base URL | 监听 `127.0.0.1`，仅回环可达 | P0 |
| TC-S-009 | 无硬编码作者路径 | gates | `node scripts/gates/run.mjs`（两个插件） | 探测列表外无 `C:/Users/Administrator`、`D:/BaiduSyncdisk` | P1 |
| TC-S-010 | 无硬编码密钥 | dsh-studio gates | gates 检查 | 无 `sk-` 长串 | P0 |
| TC-S-011 | 标签状态映射 | qa-xss | 脚本断言 | `resultTag(r)` 已修正 | P2 |
| TC-S-012 | 看板不显示 at_text 空值 | qa-xss | 脚本断言 | `o.lastScan||'无'` | P2 |

---

## 五、API 契约测试

| 编号 | 用例名称 | 步骤 | 预期结果 | 优先级 |
|---|---|---|---|---|
| TC-A-001 | GET / | `GET /` | 200 text/html，含 doctype | P0 |
| TC-A-002 | GET /api/overview | 请求 | 200，字段齐全，recentRuns 数组 | P0 |
| TC-A-003 | GET /api/state/files | 请求 | 200 `{files:[...]}` | P1 |
| TC-A-004 | GET/PUT /api/state/:name | PUT 后 GET | 200，往返一致 | P0 |
| TC-A-005 | GET/PATCH /api/config | PATCH 后 GET | 200，深合并正确 | P1 |
| TC-A-006 | GET/PATCH /api/tasks/:id | PATCH | 200，状态更新 | P0 |
| TC-A-007 | GET/POST /api/workflows | GET 与 POST | 200；默认 3 条；新建返回 id | P0 |
| TC-A-008 | DELETE /api/workflows/:id | DELETE | 200 `{removed:true}` | P0 |
| TC-A-009 | POST /api/workflows/:id/run | POST | 202 `{run_id,status:'running'}` | P0 |
| TC-A-010 | GET /api/runs | GET | 200，数组含运行记录 | P0 |
| TC-A-011 | GET /api/runs/:id | GET | 200 详情 或 404（不存在） | P0 |
| TC-A-012 | 非法路径 404 | `GET /api/nope` | 404 `{error:'not found'}` | P2 |
| TC-A-013 | 全部错误响应 JSON 格式 | 触发各类错误 | content-type=application/json，body 含 error | P1 |
| TC-A-014 | 异步运行 202 而非同步等待 | 运行含 delay 的工作流 | 立即返回 202（< 200ms 内） | P1 |

---

## 六、覆盖度矩阵（脚本 → 用例）

| 脚本 | 覆盖用例编号 |
|---|---|
| `dsh-console/scripts/qa-console.mjs`（17 项） | TC-F-001~007, TC-F-010, TC-F-020, TC-F-022, TC-F-023, TC-F-030, TC-F-032, TC-F-034~036, TC-B-008 |
| `dsh-console/scripts/qa-xss.mjs`（15 项） | TC-S-001~006, TC-S-011~012, TC-A-009, TC-A-010, TC-F-039 |
| `dsh-console/scripts/gates/run.mjs` | TC-F-008（console 侧）, TC-S-009, TC-S-010 |
| `dsh-console/scripts/qa-e2e-probe.mjs`（32 项，QA 新增） | TC-F-011~017, TC-F-021~024, TC-F-031~038, TC-B-001, TC-B-003~005, TC-B-007~009, TC-E-001~003, TC-S-007~008, TC-A-001~014 |
| `dsh-console/scripts/qa-bug-running-status.mjs`（QA 新增） | TC-E-005（缺陷 D-02 复现） |
| `dsh-studio/scripts/qa-commercial.mjs`（17 项） | TC-F-050~055 |
| `dsh-studio/scripts/gates/run.mjs` | TC-F-056, TC-S-009~010 |

> 未覆盖（需真机/人工）：DSH 宿主内真实 `/gzh-*` 命令交互、`/gzh-console` 点击跳转、浏览器手工 XSS 注入验证、反向代理/鉴权部署、多租户、跨平台（非 Windows）。详见 TEST_REPORT.md 风险章节。
