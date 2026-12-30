# 每天自动运行选题扫描（无需打开 DSH）

已注册 Windows 计划任务，每天 **08:00** 自动跑一次 `daily-scan`：扫描选题、查重、刷新候选清单、生成待办。数据写进 state 文件，你打开控制台就能看到最新结果。**不需要 DSH 开着。**

## 现状（已验证）

| 项目 | 状态 |
|---|---|
| 计划任务名 | `gzh-daily-scan` |
| 执行时间 | 每天 08:00（下次：2026-11-25 08:00） |
| 执行命令 | `node.exe daily-runner.mjs daily-scan`（直接调 node，绕开 cmd 引号问题） |
| 手动触发验证 | `LastTaskResult = 0`，运行记录 `trigger=schedule success`，候选数据已刷新 |
| 任务状态 | Ready |
| 错过补跑 | 开机后 10 分钟内补跑一次（`StartWhenAvailable`） |

## 组件

- `dsh-console/scripts/daily-runner.mjs`：独立 Runner，复用 `ConsoleService.runWorkflow('daily-scan')`，与控制台界面同一套逻辑；不启动 HTTP 服务，跑完即退出。
- `dsh-console/scripts/install-daily-task.ps1`：安装/更新计划任务的脚本。

## 常用操作

**改执行时间**（例如改到 9:00）：
```powershell
powershell -ExecutionPolicy Bypass -File dsh-console/scripts/install-daily-task.ps1 -Time 09:00
```

**立即手动跑一次**（验证用）：
```powershell
Start-ScheduledTask -TaskName 'gzh-daily-scan'
Start-Sleep -Seconds 8
Get-ScheduledTaskInfo -TaskName 'gzh-daily-scan' | Select-Object LastRunTime, LastTaskResult
```
`LastTaskResult = 0` 即成功。

**查看下次执行时间**：
```powershell
Get-ScheduledTaskInfo -TaskName 'gzh-daily-scan' | Select-Object NextRunTime
```

**暂停 / 恢复 / 删除**：
```powershell
Disable-ScheduledTask -TaskName 'gzh-daily-scan'
Enable-ScheduledTask  -TaskName 'gzh-daily-scan'
Unregister-ScheduledTask -TaskName 'gzh-daily-scan' -Confirm:$false
```

## 注意

- 计划任务用的是当前用户（肖辉）账户，**无需登录**也能跑（node 脚本不依赖 GUI）。
- 它跑的是磁盘上的 `lib/index.js`；以后如果升级 gzh-console 代码，任务会自动用新代码（因为每次都是新起 node 进程），不像 8787 网页服务那样需要重启 DSH。
- 数据流：`topics list --status 候选` → 查重（窗口 3 天，避免候选自比）→ 写 `state/candidates.json` → 生成"选一个开写"待办。
- LLM 写作仍需你在 DSH 会话用 `/gzh-pick <编号>` 人工完成；这个自动任务只做确定性阶段，不自动写文章、不自动发布。
