# 从命令到自动化工作流：gzh-console 交付说明

## 你提的三个诉求

| 诉求 | 交付 |
|---|---|
| 不再只靠命令 | 6 个 `/gzh-*` 命令 + 声明式工作流引擎（定时/手动触发、运行历史、错误记录） |
| 最好有界面 | 内置本地 Web 控制台 `http://127.0.0.1:8787`：总览看板 / 成果工作台 / 每日素材 / 数据统计 / 数据管理 / 工作流 / 运行历史 / 待办 / 配置 |
| 能管理相关数据 | 统一读写 `state/*.json`，候选/成品/门禁/送达/任务都可在界面查看；工作流可读写 state |

## 架构（一个实现，两个入口）

```
                 ┌─ agent 命令 (/gzh-flows, /gzh-flow-run, /gzh-tasks ...)
ConsoleService ──┤─ 定时任务 (workflow.trigger = interval)
  唯一实现        └─ Web API (本地 HTTP 8787) ← 可视化界面
```

- 零 npm 依赖；`build = copy`（`src/index.ts` → `lib/index.js`）。
- 与 `gzh-studio` 共享 `GZH_STUDIO_HOME` / `GZH_AGENT_HOME`，读同一份数据。
- 不内置模型密钥；LLM 写作仍由 DSH 会话的 `/gzh-pick` 完成。工作流只做确定性阶段，并生成**待办交接**，不假装自动写稿。

## 已内置的工作流

1. `daily-scan`（已由 `daily-materials` 取代；旧默认流程保留用于兼容）：拉取选题 → 批量查重 → 保存候选 → 生成“选一个开写”待办。
1. `daily-materials`（默认启用，每 24h + 启动补跑，由 `gzh-studio` 的 `gzh.scan` 服务执行）：读取 `config.json` 的 `topic_scope.sources`（本地投喂 + RSS）→ 批量查重 → 模型筛选 → 归档到 `state/daily-materials.json`；模型不可用时自动降级展示查重后的原始条目标题与真实链接，并明确标注「未筛选原始素材」。
2. `result-watch`（默认停用，每 30min）：读成品结果 → 核对门禁 → 生成放行待办。
3. `review-article`（手动）：对指定文章跑内核 `gzh.py review`，参数在运行框填 `{"args":{"file":"..."}}`。

## 界面功能

- **总览**：插件/Python/LLM 状态、候选数、今日送达、门禁状态、最近运行；15 秒局部刷新。
- **每日素材**：展示当日采集的素材候选（标题、切入角度、入选理由、原文链接、来源）、信源开关、采集按钮「立即采集」、上次采集时间与按天归档表（`state/console/materials.jsonl`）；点历史归档任一天的「查看当天素材」可在页面展开当天完整素材记录；`service_ready` 显示 `gzh-studio` 采集服务是否就绪。
- **成果工作台**：看板 + 点开编辑 + 推进下一步，全流程在插件内闭环；无横向滚动。
- **数据统计**：作品漏斗、门禁质量、运行成功率与近 7 天趋势。
- **数据管理**：列出 state 文件、查看任意 JSON 原文、候选选题表。
- **工作流**：启停、编辑 JSON 定义、填参数运行、实时轮询状态（不假死）。
- **运行历史**：每次运行逐步状态/耗时/错误，点击看详情弹窗。
- **待办**：机器交接给人的步骤，完成后标记。
- **配置**：查看/编辑 `config.json`，保存后 `gzh-studio` 下次 `loadCfg` 生效。

## 安全

- 只监听 `127.0.0.1`；公网必须加反向代理 + 鉴权。
- UI 全量 HTML 转义（含单引号）、事件委托、无 `onclick`/`javascript:` URL，消除存储型 XSS。
- API 请求体上限 2MB，超限返回 413。

## 验证

- `node scripts/gates/run.mjs`：形态门禁 PASS。
- `node scripts/qa-console.mjs`：17 PASS / 0 FAIL（命令注册、服务 API、工作流引擎、待办、运行历史）。
- `node scripts/qa-xss.mjs`：15 PASS / 0 FAIL（XSS 与异步修复回归）。
- `node scripts/qa-e2e-probe.mjs`：36 PASS / 0 FAIL（含 `/api/materials` 三个接口与每日素材工作流契约）。
- `node scripts/qa-d02-regression.mjs`：2 PASS（运行中快照 + 终态）。
- `dsh-studio/scripts/gates/run.mjs` PASS、`dsh-studio/scripts/qa-commercial.mjs` 17 PASS / 0 FAIL。
- 实际安装为 DSH 插件并 `include:gzh-console` = active；HTTP 8787 实测返回真实数据；手动采集实测 `scanned:26, deduped:26, items:6`。

## 部署位置

- 源码事实来源：`dsh-console/`（当前工作区）。
- 运行副本：`D:/BaiduSyncdisk/project/gzh-agent/dsh-console`（已同步、已 install_bundle）。
- 数据：`C:/Users/a/WorkBuddy/自媒体内容/内容生产/state/console/`（workflows.json / runs.jsonl / tasks.json）。

## 热重载提示

已验证可通过 `plugin_manager` 对 `gzh-studio` / `gzh-console` 依次禁用再启用完成热重载，无需重启 DSH。若插件仍处于 pending，检查 `include:timer` 等 management-required 服务状态；`gzh-studio` 的定时扫描已支持 `timer` 缺失时降级 Node 原生定时器。

1. 浏览器打开 `http://127.0.0.1:8787`。
2. 或敲 `/gzh-console` 获取可点击链接；`/gzh-materials` 查看当日素材摘要。
3. `/gzh-flows` 看流程、`/gzh-flow-run daily-materials` 手动跑、`/gzh-runs` 看历史。

## 采集行业配置与素材↔成果双向关联（2026-12-30）

- 采集配置：`config.json` 的 `topic_scope.collection` 支持 `enabled_industries`（行业白名单）、`include_keywords`、`exclude_keywords`；`topic_scope.sources[].enabled` 可按信源开关。未勾选任何行业时直接产出空候选，不会降级放行无关行业内容。
- 控制台「每日素材」页新增「采集配置 · 行业与关键词」面板：勾选行业、全选/清空、包含/排除关键词、信源开关，点「保存采集配置」通过 `PATCH /api/config` 落盘，下次采集生效。
- 双向关联：
  - `GET /api/links` 返回 `materialToWork`、`workToMaterial`、`materials`（按 `material_ref` / `source` / `source_url` / `title` 交叉匹配，兼容既有旧成果）。
  - 素材卡片显示「查看对应成果 ↗」或「生成对应内容」（`POST /api/works/from-material`，幂等创建并写入 `material_ref` / `source_url` / `material_title`）。
  - 成果卡片与作品详情显示「查看对应素材 ↗」，点击跳转到「每日素材」并滚动高亮对应素材；作品详情同时展示素材编号、标题与原文链接。
- 回归：`dsh-console/scripts/qa-linkage.mjs` 33 PASS / 0 FAIL；全套门禁与 QA 见 `docs/FIX_LOG.md`。
