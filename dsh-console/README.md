# gzh-console

把 `gzh-studio` 从“只能敲命令”升级为**自动化工作流 + 可视化管理**的同伴插件。

## 为什么需要它

原来的插件只有 `/gzh-*` 命令，数据散落在 `state/*.json`，看不到全局、改不了流程、没有自动化编排。本插件补上三件事：

1. **自动化工作流**：声明式流程（JSON），支持定时（`interval`）/手动（`manual`）触发、运行历史与错误记录。
2. **可视化界面**：内置零依赖本地 Web 控制台（默认 `http://127.0.0.1:8787`），含成果工作台、每日素材（按天归档）、数据统计、总览看板、数据管理、工作流编辑、运行历史、待办、配置。
3. **数据管理**：统一读写 `state/*.json`，素材快照按天保存在 `state/console/materials.jsonl`，与 `gzh-studio` 共享同一工作区数据。

## 与命令同源

所有操作只在 `ConsoleService` 实现一次；网页、定时任务和 agent 命令调用同一套逻辑：

| 命令 | 作用 |
|---|---|
| `/gzh-console` | 返回控制台地址 |
| `/gzh-materials` | 查看当日素材摘要与采集状态 |
| `/gzh-flows` | 列出工作流及启停状态 |
| `/gzh-flow-run <ID>` | 手动运行工作流 |
| `/gzh-tasks` | 看待办交接 |
| `/gzh-task-done <ID>` | 完成待办 |
| `/gzh-runs` | 查看运行历史 |

## 工作流步骤类型

| type | 说明 |
|---|---|
| `cli` | 调用 `python gzh.py <args>` |
| `cliBatchCheck` | 拉取选题 + 批量查重，产出候选 |
| `readState` / `writeState` | 读写 `state/*.json` |
| `gateCheck` | 核对成品门禁状态 |
| `handoff` | 生成人工待办（写作仍需会话里的 `/gzh-pick`） |
| `scanMaterials` | 调用 `gzh.scan` 采集并归档每日素材 |
| `notify` / `delay` | 日志提示 / 延时 |

内置四个流程：`daily-materials`（每日写作素材采集与按天归档，默认启用）、`daily-scan`（本地选题池整理，默认启用）、`result-watch`（成品监测，默认停用）、`review-article`（成稿体检，手动）。

## 环境变量

- `GZH_STUDIO_HOME`：工作区目录（含 `config.json` 与 `state/`）。
- `GZH_AGENT_HOME`：业务内核目录（含 `gzh.py`）。
- `GZH_PYTHON`：Python 解释器，默认 `python`。
- `GZH_CONSOLE_PORT` / `GZH_CONSOLE_HOST`：控制台端口/地址，默认 `127.0.0.1:8787`。

## 安全边界

- 只监听本机；公网部署必须加反向代理与鉴权。
- 不内置任何模型密钥；LLM 写作仍由宿主 DSH 会话承担。
- `writeState` 与 `updateConfig` 直接写工作区，误操作可恢复前请备份 `state/`。

## 开发

```bash
node scripts/build.mjs      # build = copy，src/index.ts → lib/index.js
node scripts/gates/run.mjs  # 形态门禁
node scripts/qa-console.mjs # 无 DSH 自检（17 项）
```
