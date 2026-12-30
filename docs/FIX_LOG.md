# 验收缺陷修复记录（2026-11-23）

三方验收（QA / UI 设计 / 产品经理）提出的问题及修复状态。所有修复已在源码实现、构建产物、运行副本三处同步（md5 一致），并回归通过。

## QA 缺陷

| 编号 | 严重度 | 问题 | 修复 | 回归 |
|---|---|---|---|---|
| D-02 | P1 | 工作流 running 期间 `GET /api/runs/:run_id` 返回 404，导致 UI 轮询 `pollRun` 抛错、长流程误报"查询状态失败" | `runWorkflow` 起始即把 record 写入 `liveRuns` Map，`getRun` 优先从 `liveRuns` 返回实时快照，finally 清理 | 原复现脚本输出 `NOT REPRODUCED`；新增 `qa-d02-regression.mjs`：运行中返回 running 快照 + 结束后 success，均 PASS |
| D-01 | P2 | 文档称超大 body 返回 413，代码实际 400 | `readBody` 超限错误带 `status=413`，router catch 使用 `e?.status || 400`；文档口径（413）与实现现已一致 | `qa-e2e-probe.mjs` E2E-21 现实测 413 |
| 观察项 | P3 | `POST /api/tasks` 无专用路由，落到 GET 分支返回 200 列表 | 当前 UI 不依赖该路径（走 PATCH /tasks/:id 与工作流 handoff），不阻塞；记录为已知限制 | — |

## UI 设计验收必须修复项

| 编号 | 严重度 | 问题 | 修复 | 回归 |
|---|---|---|---|---|
| 1 | P0 | 数据管理页整页崩溃：后端 `{files:[...]}` 前端 `files.map` → TypeError | 前端改为 `filesRes.files || []` 解构 | 静态确认 + E2E 覆盖 `/api/state/files` |
| 2 | P1 | 总览缺"READER 门禁状态"卡片 | 渲染补 `card('READER 门禁', o.gate?...)` | qa-console overview 断言 |
| 3 | P1 | 运行详情弹窗缺耗时 | 逐步渲染 `started_at/finished_at` 差值 | 静态确认 |
| 4 | P1 | 弹窗无 dialog 语义与焦点管理 | 加 `role="dialog"/aria-modal/aria-labelledby`，`modal()` 移焦点入弹窗、关闭归还，Tab 焦点陷阱 | qa-xss + 静态确认 |

## PM 验收遗留（非本轮修复范围）

- P1 未做重启后 E2E 实测（需用户完全重启 DSH 加载新 Host JS 模块）。
- P2 商用化 5 项未决：内核授权/计费单位/多租户隔离/image_api/跨平台 —— 明确不在本轮范围。
- P4/P5 安装自助性、环境变量表分散 —— 文档改进项，不影响功能。
- P6 无鉴权/CSRF（依赖 127.0.0.1 绑定，设计取舍，公网需反代+鉴权）。
- P7/P8 命令易用性与旧文案口径 —— 低优先级。

## 修复后全量回归

```
[gzh-console gates] PASS
[qa-console]        17 PASS / 0 FAIL
[qa-xss]            15 PASS / 0 FAIL
[qa-e2e-probe]      32 PASS / 0 FAIL
[qa-d02-regression] 2 PASS（运行中 running 快照 + 结束后 success）
[qa-commercial]     17 PASS / 0 FAIL（dsh-studio）
```

工作区与运行副本 `src/index.ts` / `lib/index.js` md5 均为 `d644624ea7fce4dd756ce378c8018549`。

## 采集行业筛选与素材↔成果双向关联（2026-12-30）

- `dsh-studio`：`topic_scope.collection` 行业白名单 + 包含/排除关键词、`sources[].enabled`；`fetchSources` 跳过停用信源并按关键词过滤；`scanOnce` 空白名单直接空候选（不降级放行），LLM 候选按类别确定性过滤并附 `collection` 快照；`validateCfg`/`normalizeCfg` 同步适配。
- `dsh-console`：`GET /api/links` 双向索引、`POST /api/works/from-material` 幂等创建、`saveWork`/`seedWorks` 保留 `material_ref`/`source_url`/`material_title`；`/api/materials` 回显 `collection`/`categories`/`sources.enabled`；UI 增采集配置面板、素材「查看对应成果 ↗ / 生成对应内容」、成果「查看对应素材 ↗」与详情素材区。
- 热重载：`plugin_manager` 禁用再启用 `gzh-console` 后，live 8787 实测 `/api/links` HTTP 200 且 `/api/materials` 返回 `collection`。
- 全量回归（`dsh-console` 四方与运行副本 md5 均为 `fb54ded5f57d272c28a2c1547a645b29`；`dsh-studio` 工作区与运行副本 md5 均为 `5ced536614e81dc794237bb3c086001a`（含下方 exclude 兼容修复）；修复前为 `ab38fc7ebe362974837183c9d624aa02`）：

```
[gzh-console gates] PASS
[qa-console]        20 PASS / 0 FAIL
[qa-xss]            15 PASS / 0 FAIL
[qa-e2e-probe]      37 PASS / 0 FAIL
[qa-ui-syntax]      18 PASS / 0 FAIL
[qa-d02-regression] 2 PASS
[qa-stats]          70 PASS / 0 FAIL
[qa-linkage]        33 PASS / 0 FAIL
[gates]             PASS（dsh-studio）
[qa-commercial]     28 PASS / 0 FAIL（dsh-studio）
[qa-collection]     25 PASS / 0 FAIL（dsh-studio）
```

## 只读审查 blocker 修复：旧版配置缺 topic_scope.exclude（2026-12-30）

- `dsh-studio/src/index.ts:198` `normalizeCfg` 补 `topic_scope.exclude = []` 默认值，`validateCfg` 增加数组校验；避免缺 `exclude` 的旧版 `config.json` 在 `scopePrompt`（约 515 行）与状态展示（约 1748 行）执行 `s.exclude.join('；')` 时抛 `TypeError`。
- `dsh-studio/scripts/qa-collection.mjs` 新增 1 条回归覆盖 `normalizeCfg → validateCfg → scopePrompt`，总数 25 PASS / 0 FAIL；全量回归 248 PASS / 0 FAIL + 2 gates PASS。

## 成果工作台空阶段 UX 修复（2026-12-30）

- 原看板固定铺开 6 个阶段列，空列仅显示「空」，与素材/成果关联无关，容易被误读为「缺素材」或「缺成果」。
- 改为默认只渲染有成果的阶段列；空阶段改为底部一行汇总「另有 N 个阶段暂无成果：…」并提供「展开全部阶段 / 收起空阶段」开关；完全无成果时展示引导空态；空列文案改为「该阶段暂无成果」。
- `dsh-console/scripts/qa-ui-syntax.mjs` 增 4 条契约（22 PASS / 0 FAIL）；全量回归 252 PASS / 0 FAIL + 2 gates PASS，`dsh-console` md5 `8c952d469f386323107ba1accab8eecb`。
