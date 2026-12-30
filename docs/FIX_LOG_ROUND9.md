# 修复记录 · 第 9 轮（每日素材定时采集 + 只读审查阻塞项）

## 用户反馈

`m01347`：每天定时获取写作素材的功能好像没看到，展示每天获取的写作素材的地方也没看到。

## 定位与修复

1. **定时采集服务未注入**：`dsh-studio/src/index.ts` 新增 `ctx.provide('gzh.scan', { scan, scanNow, sources, status })`，`gzh-console` 通过 `daily-materials` 工作流每 24h + 启动补跑调用，并在「每日素材」页展示候选、信源、采集按钮与历史归档；`/gzh-materials` 可查看摘要。
2. **`timer` 服务 pending 导致整插件不激活**：`dsh-studio` 由 `inject = ['commands', 'timer']` 改为 `inject = ['commands']`，新增 `scheduleTimeout`/`scheduleInterval` 可选获取 `timer` 并降级 Node 原生定时器；`dsh-studio/scripts/gates/run.mjs` 同步调整门禁。
3. **工作目录探测缺失导致「配置读取失败」**：`dsh-studio` 原用 `./studio` 相对路径，桌面端宿主未设环境变量时找不到 config.json。新增与 `gzh-console` 一致的 `resolveHome` 探测（环境变量 → 存在性探测 → 相对回退）。
4. **模型不可用时当日素材为空**：`scanOnce` 在模型筛选失败且查重后有条目时，降级展示前 6 条查重后的原始标题与真实链接，标注「未筛选原始素材」与明确 warning；`dsh-console` 素材卡片增加 `fallback` 标签和来源显示。live 实测 `scanned:26, deduped:26, items:6`。
5. **只读代码审查阻塞项 1 — 门禁否定词误伤**：`NEGATIVE_ANSWER` 由整词匹配改成子串匹配后，「无门槛」「没有额外依赖」「没装 Python 的机器用不了」「不支持 macOS」等合法边界说明会被误判。改为只匹配明确的未完成表达（不确定/还没/没做/未写/无数据/做不到等），并补充 4 条正面回归断言。
6. **只读代码审查阻塞项 2 — 旧 config.json 强校验失效**：新增 `normalizeCfg(cfg)` 在 `validateCfg` 前补默认值，兼容旧示例的字符串数组 `sources`、缺 `focus`/`structure.word_count`/`deai.dash_max`/`images.min_figs` 的配置，只补默认值不覆盖用户填写字段。
7. 清理临时探针文件 `_probe.html`、`_probe.js`。

## 验证

- `dsh-console/scripts/gates/run.mjs` PASS；`qa-console.mjs` 20 PASS；`qa-xss.mjs` 15 PASS；`qa-e2e-probe.mjs` 36 PASS；`qa-d02-regression.mjs` 2 PASS。
- `dsh-studio/scripts/gates/run.mjs` PASS（规则文件 SKIP）；`qa-commercial.mjs` 22 PASS / 0 FAIL。
- 源码与 `lib/index.js` 及运行副本 `D:/BaiduSyncdisk/project/gzh-agent` 四份哈希一致；两个插件已通过 `plugin_manager` 热重载，`service_ready:true`。
