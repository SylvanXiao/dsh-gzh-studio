# 第二轮验收缺陷修复记录（2026-11-23）

承接 `docs/FIX_LOG.md`。本轮按"测试工程师全面测试 → UX 验收 → UI 验收 → PM 验收"流程执行，SAS 三方验收发现的问题及修复如下。

## UX 验收发现（M1-M4，均已修复）

| 编号 | 严重度 | 问题 | 修复 | 验证 |
|---|---|---|---|---|
| M1 | P0 | 候选数据污染：`extractTopics()` 把 CLI 汇总行"共 15 条"当候选标题写入 candidates.json，运营用户首条看到垃圾数据 | 重写 `extractTopics()`：过滤 `共 N 条` 汇总行；解析内核 CLI 格式 `t015｜日期｜分类｜状态｜标题`，提取 id/date/category/status/title；`cliBatchCheck` 保留 id 映射写回候选 | 实测 CLI 输出解析出 t015/t014 结构化对象，无垃圾行；候选表按编号展示 |
| M2 | P0 | 待办交接断裂：指令要求 `/gzh-pick <编号>`，但 UI 待办表不显示 ID、候选表无 t-编号，用户无法只靠界面拿到参数 | 候选表加"编号"列 + "复制开写命令"按钮（复制 `/gzh-pick tXXX`）；待办表加可见"待办ID"列 + "复制ID"按钮；新增 `copyText` 动作（navigator.clipboard + toast） | 静态代码核对 + qa-xss（事件委托无 XSS） |
| M3 | P1 | 运行反馈弱：仅 4.5s toast、无结果摘要、超时不跳转、错误文案技术化 | 完成 toast 显示步数摘要（"success · N 步完成"）；超时文案改为"运行超过 4 分钟仍在继续，可到运行历史查看" | 全量回归通过 |
| M4 | P1 | 新建工作流只有裸 JSON textarea，普通运营用户不会用 | 新建时加"从内置流程复制"模板下拉（`useTpl` 动作，复制内置流程并改名为副本） | 全量回归通过 |

## QA 观察项（OBS，均已修复）

| 编号 | 严重度 | 问题 | 修复 |
|---|---|---|---|
| OBS-01 | P3 | `POST /api/workflows/:不存在的ID/run` 返回 202，后台静默失败、随后查询 404 | 路由预检 `getWorkflow`，不存在直接返回 404 |
| OBS-02 | P2 | `POST /api/tasks` 落到 GET 分支返回 200 列表、不新增 | 显式返回 405 + 提示"通过工作流 handoff 步骤生成" |

## 上轮缺陷闭环复验（QA 第二轮实测）

| 缺陷 | 上轮状态 | 本轮证据 |
|---|---|---|
| D-01 超大 body 400 vs 文档 413 | 已修（代码） | `qa-full-suite` FS-34 + `qa-e2e-probe` E2E-21 实测返回 **413** ✅ |
| D-02 运行中查询 404 | 已修（代码） | `qa-full-suite` FS-29 用真实慢工作流（delay 2200ms）触发并轮询，实测运行中 `GET /api/runs/:id → 200 running`；FS-30 终态 success；`qa-d02-regression` 2 PASS ✅ |
| UI P0 数据管理崩溃 / P1 门禁卡 / P1 耗时 / P1 弹窗 a11y | 已修 | UI 第二轮复验（docs/UI_ACCEPTANCE.md 行172-294）确认 4/4 闭环 ✅ |

## 本轮全量回归（最终）

```
qa-full-suite      46 PASS / 0 FAIL   （新增真实 HTTP 综合测试）
qa-console         17 PASS / 0 FAIL
qa-xss             15 PASS / 0 FAIL
qa-e2e-probe       32 PASS / 0 FAIL
qa-d02-regression   2 PASS / 0 FAIL
qa-commercial      17 PASS / 0 FAIL   （dsh-studio）
dsh-console gates  PASS
dsh-studio gates   PASS（含业务内核 rules SKIP）
─────────────────────────────────────
合计 129 PASS + 2 gates PASS，0 FAIL
```

工作区与运行副本 `src/index.ts` / `lib/index.js` md5 均为 `c953d50416da5bb9bf692ced202845c5`。

## 验证限制（如实声明）

本轮全部验收基于静态代码审阅 + 真实 HTTP API 探针 + 自动化脚本，**未做真人浏览器实测**：Tabbit 浏览器进程在运行，但 Browser Runtime Service 无法连接（`BROWSER_RUNTIME_UNAVAILABLE`），按 skill 指引未自行启动服务或切换后端。需在浏览器环境手工复验：总览门禁卡值、数据管理三功能、候选编号/复制按钮、待办 ID/复制按钮、运行详情耗时、Tab/Esc/Shift+Tab 焦点、375/768px 窄屏。
