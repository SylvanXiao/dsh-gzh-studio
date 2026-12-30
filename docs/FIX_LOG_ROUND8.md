# 第 8 轮：成果工作台数据统计（2026-12-30）

## 需求
用户：在「点开查看 / 编辑修改 / 修改后推进下一步」的成果工作台基础上，追加「还要数据统计」。

## 变更
- `dsh-console/src/index.ts`
  - 新增 `ConsoleService.stats()`：基于 `works.json`、`runs.jsonl`、`tasks.json`、`candidates.json` 实时聚合，零额外持久化。
  - 新增 `GET /api/stats` 路由。
  - 新增前端「数据统计」tab 与 `renderStatsPage(m)`：6 张 KPI 卡（作品总数、已送达、成稿转化率、平均流转周期、工作流成功率、开放待办）、作品阶段分布条形图、门禁与质量卡片、近 7 天趋势（运行量/推进量柱状图 + 新建/推进明细表）、工作流运行排行，支持导出统计 JSON。
  - 新增 `ACT.exportStats`（Blob 下载 `gzh-stats-YYYY-MM-DD.json`）。
- `成果工作台-预览.html`：同步新增「数据统计」tab，统计从当前演示作品实时计算，编辑/推进后切回即刷新，支持导出 JSON。
- `dsh-console/scripts/qa-stats.mjs`（测试子 Agent 产出）：70 条契约断言，覆盖空数据、完整流转、多状态 runs、非整除比率四舍五入、7 天窗口与首页 UI 标记。

## 统计口径
| 指标 | 口径 |
| --- | --- |
| works.total / byStage | 作品总数与 6 阶段分布，总和等于 total |
| works.conversionRate | `delivered / total * 100`，保留 1 位小数；空数据为 0 |
| works.needsRevision | `gate.status === 'needs_revision'` 的作品数 |
| works.gateApproved | `gate.status === 'approved'` 的作品数（含已送达） |
| works.avgCycleHours | 已送达作品从 `created_at` 到最后一条 `to='delivered'` 的 `at`（缺省回退 `updated_at`）的平均小时数，无已送达为 `null` |
| runs.successRate | `success / total * 100`，保留 1 位小数 |
| runs.byWorkflow | 按 `workflow_id` 聚合总运行/成功/失败，按总数降序 |
| runs.last7Days / daily | 近 7 天本地日期升序；`advanced` 只计带 `from` 的 history 条目（创建/导入不计推进） |
| tasks.open / done | `status === 'open'` / `'done'` |

## 验证
- `qa-stats.mjs`：70 PASS / 0 FAIL
- `qa-ui-syntax.mjs`：13 PASS / 0 FAIL
- `qa-works.mjs`：23 PASS / 0 FAIL
- `qa-console.mjs` 17、`qa-xss.mjs` 15、`qa-e2e-probe.mjs` 32、`qa-commercial.mjs` 17、gates PASS
- 合计 187 PASS / 0 FAIL + gates PASS
- `dsh-console/src/index.ts`、`dsh-console/lib/index.js`、真实工作区 `C:/Users/a/WorkBuddy/自媒体内容/内容生产/dsh-console/lib/index.js`、运行副本 `D:/BaiduSyncdisk/project/gzh-agent/dsh-console/lib/index.js` 四方 md5 一致：`55fe476212697a2d483e4f17efb21b58`
- 预览 HTML 两段 `<script>` 语法校验通过

## 预览加载失败修复（2026-12-30 20:34）
- 现象：双击预览 HTML 报 `Failed to execute 'fetch' on 'Window': Failed to parse URL from /api/works`。
- 根因：本地文件／受限预览宿主下 `localStorage` 可能抛 `SecurityError`，预览 mock 脚本未捕获，导致在 `window.fetch` 拦截层安装前即中断，请求落到浏览器原生 `fetch('/api/works')`，而 `file://` 无 base URL 无法解析相对路径。
- 修复：`dsh-console/scripts/gen-preview.mjs` 与再生的 [成果工作台-预览.html](../成果工作台-预览.html) 中：
  1. `LS.get/set/del` 安全封装所有 localStorage 访问；
  2. 脚本开头先安装 `window.fetch` 过渡钩子，mock 层落地为 `window.__gzhPreviewFetch` 并接管 `window.fetch`；
  3. `api()` 直接优先调用 `window.__gzhPreviewFetch`，彻底绕开原生 fetch 相对 URL 解析。
- 验证：Node VM 模拟 `localStorage` 抛错 + 原生 `fetch` 抛错的受限环境，`/works`、`/stats` 与 `renderStatsPage` 全部正常；`qa-ui-syntax.mjs` 13 PASS / 0 FAIL。

## 成果看板取消左右滚动（2026-12-30 20:40）
- 用户要求：「成果不要左右滚动，一行显示不完那就两行啊。」
- 变更：`dsh-console/src/index.ts` 的 `.board` 由 `display:flex; overflow-x:auto` + `.col` 固定宽 `flex:0 0 224px` 改为 CSS Grid `repeat(3,minmax(0,1fr))`、`.col` `min-width:0;max-width:none`，6 个阶段自动排成两行；≤760px 两列、≤520px 单列，彻底消除横向滚动。
- 同步：重建 `dsh-console/lib/index.js`、重生成 [成果工作台-预览.html](../成果工作台-预览.html)、同步运行副本与真实工作区副本，四方 md5 `81e64ec5e745ca3c104e7d4423a04fb6`。
- 验证：`qa-ui-syntax.mjs` 新增 5 条看板无横向滚动/换行断言，18 PASS / 0 FAIL；全套回归 171 PASS / 0 FAIL + gates PASS。

## 控制台空白页与工作流为空恢复（2026-12-30 20:47）
- 现象：用户反馈「控制台是空白页，还有这个工作流为什么是空的？」
- 根因 1（空白页）：20:00 安装 `dsh-pet 0.4.15` 时重写 `C:/Users/a/.dsh/profiles/desktop/package.json` 的 `dsh.profile.bundles`，移除了 `gzh-console`、`gzh-studio`、`gzh-agent`，导致 8787 服务未启动、控件台页面无法连接。
- 修复 1：`plugin_manager set_bundle` 重新启用 `gzh-console`、`gzh-studio`（现 `bundles` 中两者均保留）；验证 `http://127.0.0.1:8787/` HTTP 200、返回最新 UI（含 3 列看板），`/api/overview` 正常。
- 根因 2（工作流为空）：真实数据 `state/console/workflows.json` 一直有 3 条工作流（`daily-scan` 启用、`result-watch`、`review-article`）；独立预览 [成果工作台-预览.html](../成果工作台-预览.html) 的 mock 对 `/workflows` 恒返回 `[]`，故预览里工作流 tab 为空。
- 修复 2：`dsh-console/scripts/gen-preview.mjs` 补上与真实默认一致的 3 条种子工作流，并实现 mock 的 `GET/POST /workflows`、`DELETE /workflows/:id`、`POST /workflows/:id/run`、`GET /runs/:id`（localStorage 持久化 + 模拟运行）；重生成预览并校验语法与接口行为（3 条工作流、202 触发、500ms 后 success、保存/删除均通过）。
- 验证：实时 `GET http://127.0.0.1:8787/api/workflows` 返回 3 条，预览 mock 同样 3 条。

## 已知限制
- 真实插件运行中的 8787 服务需重启 DSH 才加载新 UI；独立预览 HTML 无需服务即可立即体验。
- Tabbit Browser Runtime `BROWSER_RUNTIME_UNAVAILABLE`，真实浏览器视觉验收仍待恢复。
