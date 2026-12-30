// 缺陷复现脚本：验证「运行中的工作流无法通过 GET /api/runs/:run_id 查询」。
// 纯测试产物，不修改插件核心逻辑；用临时目录 + 随机端口。
// 运行：node scripts/qa-bug-running-status.mjs
// 退出码 0 表示成功复现该缺陷；1 表示未复现（缺陷可能已修复）。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer as createNetServer } from 'node:net'

const tmp = mkdtempSync(join(tmpdir(), 'gzh-bug-repro-'))
const studio = join(tmp, 'studio')
mkdirSync(studio, { recursive: true })
writeFileSync(join(studio, 'config.json'), JSON.stringify({ paths: {}, topic_scope: { sources: [] }, content_spec: {}, reader_gate: { enabled: true } }), 'utf8')

const port = await new Promise(res => {
  const s = createNetServer()
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) })
})
process.env.GZH_STUDIO_HOME = studio.replace(/\\/g, '/')
process.env.GZH_AGENT_HOME = join(tmp, 'agent').replace(/\\/g, '/')
process.env.GZH_CONSOLE_PORT = String(port)
process.env.GZH_CONSOLE_HOST = '127.0.0.1'

const lib = join(tmp, 'console.mjs')
writeFileSync(lib, readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8'), 'utf8')
let service = null
const disposers = []
const ctx = {
  commands: { register: () => {} },
  logger: { info: () => {}, error: () => {} },
  effect: fn => { const cleanup = fn(); if (typeof cleanup === 'function') disposers.push(cleanup) },
  on: () => () => {},
  provide: (k, v) => { if (k === 'gzhConsole') service = v },
}
const mod = await import(pathToFileURL(lib).href + '?t=' + Date.now())
mod.apply(ctx, {})
for (let i = 0; i < 50 && !service; i++) await new Promise(r => setTimeout(r, 20))
if (service) await service.init()

const base = `http://127.0.0.1:${port}`
const req = async p => { const r = await fetch(base + p); return { status: r.status, body: await r.json().catch(() => null) } }

try {
  // 慢工作流：delay 2500ms，确保有足够窗口在「运行中」查询
  await service.saveWorkflow({
    id: 'qa-bug-slow', name: 'QA 缺陷复现-慢流程', enabled: false, trigger: { type: 'manual' },
    steps: [
      { id: 'd', type: 'delay', ms: 2500 },
      { id: 'h', type: 'handoff', title: '慢流程完成', instruction: '' },
    ],
  })
  const POST = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"args":{}}' }
  const r = await fetch(base + '/api/workflows/qa-bug-slow/run', POST)
  const start = await r.json()
  console.log('[STEP1] POST /api/workflows/qa-bug-slow/run -> ' + r.status + ' ' + JSON.stringify(start))

  // 等 400ms：setImmediate 已执行，工作流应处于 delay（running）中
  await new Promise(res => setTimeout(res, 400))
  const during = await req('/api/runs/' + encodeURIComponent(start.run_id))
  console.log('[STEP2] 运行中 GET /api/runs/' + start.run_id + ' -> ' + during.status + ' ' + JSON.stringify(during.body))
  console.log('[STEP3] service.running.has(id) = ' + service.running.has('qa-bug-slow'))
  console.log('[STEP4] service.runIndex.size = ' + service.runIndex.size + '（运行中 appendRun 尚未执行）')

  // UI api() 语义：!r.ok || j.error 即 throw；404 + {error} 会 throw，pollRun catch 后停止轮询。
  const uiWouldThrow = during.status !== 200 || !!during.body?.error
  console.log('[STEP5] UI api() 会因该响应 throw = ' + uiWouldThrow + ' -> pollRun 停止并误报「查询状态失败」')

  // 等工作流结束，确认事后可查
  await new Promise(res => setTimeout(res, 2600))
  const after = await req('/api/runs/' + encodeURIComponent(start.run_id))
  console.log('[STEP6] 结束后 GET /api/runs/' + start.run_id + ' -> ' + after.status + ' ' + JSON.stringify(after.body?.status))

  const reproduced = during.status === 404 && after.status === 200 && after.body?.status === 'success'
  console.log('\n' + (reproduced ? 'REPRODUCED: 缺陷成立（运行中 404，事后 success）' : 'NOT REPRODUCED: 缺陷可能已修复'))
  process.exitCode = reproduced ? 0 : 1
} finally {
  for (const d of disposers.slice().reverse()) { try { await d() } catch {} }
}
