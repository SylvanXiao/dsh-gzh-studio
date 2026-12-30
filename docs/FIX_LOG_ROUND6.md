# 成果展示 + 上手引导（2026-12-18）

## 诉求
用户：`你应该把成果展示给我，我才能决定下一步要干什么，不然我都不知道有什么东西。而且在流程上要做引导。`

## 交付
1. **`成果展示.html`**（工作区根目录，可离线双击打开）
   - 4 个板块：①这是什么/能做哪些事 ②已攒下的成果（实时数据快照：3 工作流、1 候选、1 待办、5+ 成功运行、129 测试通过/0 失败）③从候选到成稿的 7 步引导（每步含"在哪做/敲什么/看到什么"，勾选进度存 localStorage、命令一键复制）④下一步四选一（开始写第一篇 / 调时间 / 继续打磨自用 / 评估商用）。

2. **控制台内置「上手引导」tab**（`dsh-console/src/index.ts` 的 `UI_HTML`）
   - tabs 首位新增 `guide`，默认落地页改为 `cur='guide'`。
   - `renderGuidePage(m)`：并发拉 `/api/overview` 与 `/api/state/candidates.json`，候选取第一条 id 拼 `"/gzh-pick <id>"`；7 步结构 + localStorage 勾选 + 命令复制（`guideCopy`）。顶部"现在该做的"横幅按 `o.openTasks`/`o.candidates` 动态提示从第 2 步开始。
   - CSS 新增 `.gprog/.gbar/.gstep/.gnum/.cmd`。

## 验证
- `qa-ui-syntax` 13 PASS（含真实输出 JS 语法合法）
- `qa-console` 17 / `qa-xss` 15 / `qa-e2e-probe` 32 / `qa-full-suite` 46 / `qa-obs01-verify` / `qa-d02-regression` 2 全 PASS
- src/lib/运行副本 4 份 md5 一致 `43DC351A…`
- 成果展示页内嵌 JS 通过 `node --check`

## 注意
- 实时 8787 仍加载旧 UI（无引导 tab）→ 需重启 DSH 才生效；独立成果展示页不依赖服务，已可直接看。
- 数据快照采集于 2026-12-18 11:31，`overview` 里 `llm:"不可用"` 是当时宿主未连接会话，非插件故障。
