// 每日定时扫描 Runner（供 Windows 计划任务调用，不依赖 DSH 开着）。
// 复用 ConsoleService.runWorkflow('daily-scan')，与控制台界面完全同一套逻辑，
// 但不启动 HTTP 服务、不注册命令：跑完即退出。
// 用法：node daily-runner.mjs [workflowId]
import { pathToFileURL } from 'node:url'

const workflowId = process.argv[2] || 'daily-scan'
const libUrl = pathToFileURL(new URL('../lib/index.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')).href

const ctx = {
  logger: {
    info: (...a) => console.log('[gzh-daily]', ...a),
    error: (...a) => console.error('[gzh-daily]', ...a),
  },
  effect: () => {},
  provide: () => {},
  commands: { register: () => {} },
}

try {
  const { ConsoleService } = await import(libUrl)
  const svc = new ConsoleService(ctx)
  // 不调 init()：避免 loadScheduler 注册定时器拖住进程；工作流步骤自会读写 state。
  console.log('[gzh-daily] 开始运行工作流：' + workflowId + ' @ ' + new Date().toISOString())
  const run = await svc.runWorkflow(workflowId, {}, 'schedule')
  console.log('[gzh-daily] 结果：' + (run?.status || 'unknown') + (run?.error ? ' · ' + run.error : ''))
  svc.dispose()
  process.exit(run?.status === 'success' ? 0 : 1)
} catch (e) {
  console.error('[gzh-daily] 失败：' + (e?.stack || e?.message || e))
  process.exit(2)
}
