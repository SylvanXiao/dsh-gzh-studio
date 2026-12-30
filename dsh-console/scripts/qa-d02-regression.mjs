// D-02 回归：运行中 GET /api/runs/:run_id 必须返回 running 快照而非 404。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const studio = mkdtempSync(join(tmpdir(), 'gzh-d02-'))
mkdirSync(join(studio, 'state'), { recursive: true })
writeFileSync(join(studio, 'config.json'), '{"paths":{},"topic_scope":{},"content_spec":{},"reader_gate":{"enabled":true}}', 'utf8')
process.env.GZH_STUDIO_HOME = studio.replace(/\\/g, '/')
process.env.GZH_AGENT_HOME = studio.replace(/\\/g, '/')
process.env.GZH_CONSOLE_PORT = '0'

// Node 不直接识别 .ts，复制到临时 .mjs（与 qa-console.mjs 同款做法）。
const tmpMod = join(studio, 'console.mjs')
writeFileSync(tmpMod, readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8'), 'utf8')

const { ConsoleService } = await import(pathToFileURL(tmpMod).href + '?t=' + Date.now())
const svc = new ConsoleService({ logger: {} })
await svc.init()
await svc.saveWorkflow({
  id: 'slow', name: '慢流程', enabled: false, trigger: { type: 'manual' },
  steps: [{ id: 'd', type: 'delay', ms: 600, label: '等待' }],
})
const runId = 'd02-fixed-run'
const p = svc.runWorkflow('slow', {}, 'manual', runId)
await new Promise(r => setTimeout(r, 120))
const live = await svc.getRun(runId)
const ok = !!live && live.run_id === runId && live.status === 'running'
console.log(ok ? 'PASS  D-02: 运行中可查到 running 快照（非 404）' : 'FAIL  D-02: 运行中查询失败', JSON.stringify(live))
await p
const done = await svc.getRun(runId)
console.log(done?.status === 'success' ? 'PASS  D-02: 结束后状态为 success' : 'FAIL  D-02: 结束后状态异常', done?.status)
svc.dispose()
process.exit(ok && done?.status === 'success' ? 0 : 1)
