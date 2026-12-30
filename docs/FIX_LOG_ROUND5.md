# 自动化验证与待办去重（2026-11-25）

## 每天自动运行已验证生效

昨晚注册的计划任务 `gzh-daily-scan`（每天 08:00）今早真的按时自动执行：

- `LastRunTime = 2026-11-25 08:00:01`，`LastTaskResult = 0`，`NextRunTime = 2026-11-26 08:00:00`
- 候选文件修改时间 `08:00:02`，运行记录 `trigger=schedule success`
- 全程未打开 DSH → 证明自动化不依赖 DSH 进程

## 修复：定时运行导致待办重复堆积

**问题**：自检发现开放待办从 1 条涨到 5 条，全是同标题"从候选中选一个开写"。因为 `handoff` 步骤每次运行都 `addTask` 新建一条——每天自动跑 → 无限堆积。

**修复**：
- 新增 `ConsoleService.upsertTask(task)`：按 `title + workflow_id` 找开放待办，有则更新（instruction/run_id/updated_at），无则新建。
- `handoff` 步骤改用 `upsertTask`。
- 清理现有 5 条重复 → 1 条。

**验证**：连跑两次 daily-scan，待办始终 1 条（run_id 更新为最新）。

## 全量回归

```
qa-ui-syntax     13 PASS / 0 FAIL
qa-console       17 PASS / 0 FAIL
qa-xss           15 PASS / 0 FAIL
qa-e2e-probe     32 PASS / 0 FAIL
qa-full-suite    46 PASS / 0 FAIL
qa-obs01-verify   1 PASS
qa-d02-regression 2 PASS
```

源码/产物/运行副本 md5 一致（`4a11dae8…`）。注：8787 页面服务需 DSH 重启才加载新代码，但每天 8 点的计划任务是新起 node 进程，直接用最新代码，不受影响。
