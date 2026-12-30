# 注册 Windows 计划任务：每天 8:00 自动跑 gzh 选题扫描（不依赖 DSH 打开）。
# 用法：powershell -ExecutionPolicy Bypass -File install-daily-task.ps1 [-Time 08:00]
param(
    [string]$Time = '08:00',
    [string]$TaskName = 'gzh-daily-scan'
)

$ErrorActionPreference = 'Stop'
$nodeExe = 'C:\Program Files\nodejs\node.exe'
$runner  = 'D:\BaiduSyncdisk\project\dsh-gzh-studio\dsh-console\scripts\daily-runner.mjs'
$workDir = 'D:\BaiduSyncdisk\project\dsh-gzh-studio\dsh-console'

if (-not (Test-Path $nodeExe)) { throw "找不到 node.exe：$nodeExe" }
if (-not (Test-Path $runner))  { throw "找不到 runner：$runner" }

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "已移除旧任务：$TaskName"
}

# 直接执行 node.exe + runner 参数，不经 cmd /c（避免引号嵌套导致任务失败）。
$action = New-ScheduledTaskAction -Execute $nodeExe -Argument "`"$runner`" daily-scan" -WorkingDirectory $workDir
$trigger = New-ScheduledTaskTrigger -Daily -At $Time
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 15) `
    -RestartCount 2 -RestartInterval (New-TimeSpan -Minutes 5)

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
    -Description '每天自动运行 gzh 选题扫描，刷新候选清单并生成待办（无需打开 DSH）' | Out-Null

Write-Host "已注册计划任务：$TaskName"
Write-Host "   执行时间：每天 $Time"
Write-Host "   执行内容：node.exe daily-runner.mjs daily-scan"
Get-ScheduledTaskInfo -TaskName $TaskName | Select-Object NextRunTime, LastRunTime | Format-List
