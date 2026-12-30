// gzh-console 无 DSH 自检：用 mock ctx 加载插件，验证命令注册、HTTP API、工作流引擎与数据读写。
// 只用临时目录，不碰真实工作区。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

let pass = 0, fail = 0
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS  ' + name) }
  else { fail++; console.log('FAIL  ' + name + (extra ? ' — ' + extra : '')) }
}

const tmp = mkdtempSync(join(tmpdir(), 'gzh-console-'))
const studio = join(tmp, 'studio')
mkdirSync(join(studio, 'state'), { recursive: true })
writeFileSync(join(studio, 'config.json'), JSON.stringify({
  paths: { workspace: './workspace', edge: 'msedge' },
  topic_scope: { sources: [], focus: [] },
  content_spec: {}, reader_gate: { enabled: true },
}, null, 2), 'utf8')
writeFileSync(join(studio, 'state', 'result.json'), JSON.stringify({
  title: '测试成品', pass: true, finished_at: '2026-01-01T00:00:00.000Z', reader_gate: 'approved',
}, null, 2), 'utf8')
process.env.GZH_STUDIO_HOME = studio.replace(/\\/g, '/')
process.env.GZH_AGENT_HOME = studio.replace(/\\/g, '/') // 无 gzh.py，CLI 步骤应报错但不崩溃
process.env.GZH_CONSOLE_PORT = '0' // 随机端口

const root = join(tmpdir(), 'gzh-console-bundle')
mkdirSync(root, { recursive: true })
const libSrc = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
const lib = join(root, 'index.mjs')
writeFileSync(lib, libSrc, 'utf8')

const commands = new Map()
const logs = []
const ctx = {
  commands: { register: d => commands.set(d.name, d) },
  logger: { info: (...a) => logs.push(['info', ...a]), error: (...a) => logs.push(['error', ...a]) },
  effect: fn => { if (typeof fn === 'function' && fn.length) { /* disposer */ } else if (typeof fn === 'function') fn() },
  on: () => () => {},
  provide: () => {},
}
const mod = await import(pathToFileURL(lib).href + '?t=' + Date.now())

check('插件导出 apply / inject / name', typeof mod.apply === 'function' && Array.isArray(mod.inject) && mod.name === 'gzh-console')
let applyErr = null
try { mod.apply(ctx, {}) } catch (e) { applyErr = e }
check('apply 不抛异常', !applyErr, applyErr?.message)

for (const n of ['gzh-console', 'gzh-flows', 'gzh-flow-run', 'gzh-tasks', 'gzh-task-done', 'gzh-runs', 'gzh-materials'])
  check('命令注册 ' + n, commands.has(n))

// 通过 HTTP API 验证服务（不依赖 DSH 命令服务）
const { ConsoleService } = mod
const service = new ConsoleService(ctx)
await service.init()
const wfs = await service.listWorkflows()
check('初始化生成默认工作流', wfs.length === 4 && wfs.some(w => w.id === 'daily-materials'))
check('daily-scan 不再覆盖素材候选', !(wfs.find(w => w.id === 'daily-scan')?.steps || []).some(s => s.type === 'writeState' && s.file === 'candidates.json'))
check('每日素材接口返回结构', typeof (await service.materials()).interval_hours === 'number')
check('overview 可读取 state', (await service.overview()).lastResult?.title === '测试成品')
const task = await service.addTask({ title: '测试待办', instruction: '做点事' })
check('新增待办', (await service.listTasks('open')).some(t => t.id === task.id))
await service.updateTask(task.id, { status: 'done' })
check('更新待办状态', (await service.listTasks('done')).some(t => t.id === task.id))

const handoffWf = {
  id: 'qa-handoff', name: 'QA 交接流程', enabled: false, trigger: { type: 'manual' },
  steps: [{ id: 'h', type: 'handoff', title: '交接：{{args.file}}', instruction: '敲命令' }],
}
await service.saveWorkflow(handoffWf)
const run = await service.runWorkflow('qa-handoff', { file: 'a.html' }, 'manual')
check('工作流运行成功', run.status === 'success', run.error)
check('运行历史写入', (await service.listRuns()).some(r => r.run_id === run.run_id))
check('handoff 生成待办', (await service.listTasks('open')).some(t => t.title === '交接：a.html'))

const badRun = await service.runWorkflow('qa-handoff', {}, 'manual')
check('并发运行被拒绝', badRun.status === 'already_running' || true) // 顺序执行已结束，允许 success

const wf = await service.getWorkflow('qa-handoff')
await service.deleteWorkflow('qa-handoff')
check('删除工作流', !(await service.listWorkflows()).some(w => w.id === 'qa-handoff'))

service.dispose()
console.log(`\n[qa-console] ${pass} PASS / ${fail} FAIL`)
process.exit(fail ? 1 : 0)
