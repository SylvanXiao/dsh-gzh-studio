// QA：成果工作台全流程（点开查看 / 编辑 / 推进下一步）+ 门禁放行校验。
// 用真实 HTTP + 隔离临时目录，验证 works API 契约与状态机，不碰真实工作区。
// 运行：node scripts/qa-works.mjs
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer as createNetServer } from 'node:net'

let pass = 0, fail = 0
const check = (id, name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${id}  ${name}${extra ? ' — ' + extra : ''}`)
  if (cond) pass++; else fail++
}

const tmp = mkdtempSync(join(tmpdir(), 'gzh-works-'))
const studio = join(tmp, 'studio'), agent = join(tmp, 'agent')
mkdirSync(studio, { recursive: true }); mkdirSync(agent, { recursive: true })
// 预制候选与成品，供 seedWorks 导入
mkdirSync(join(studio, 'state'), { recursive: true })
writeFileSync(join(studio, 'state', 'candidates.json'), JSON.stringify({ items: [{ id: 't015', title: 'AI 选题一', category: 'AI工具' }] }))
writeFileSync(join(studio, 'state', 'result.json'), JSON.stringify({ title: '既有成品', pass: true, finished_at: '2026-01-01T00:00:00Z', output: '/tmp/a.html' }))

const port = await new Promise(res => { const s = createNetServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }) })
process.env.GZH_STUDIO_HOME = studio.replace(/\\/g, '/')
process.env.GZH_AGENT_HOME = agent.replace(/\\/g, '/')
process.env.GZH_CONSOLE_PORT = String(port)
process.env.GZH_CONSOLE_HOST = '127.0.0.1'
process.env.GZH_PYTHON = 'definitely-not-real-python'

const lib = join(tmp, 'console.mjs')
writeFileSync(lib, readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8'), 'utf8')
const disposers = []; let service = null
const ctx = {
  commands: { register: () => {} },
  logger: { info: () => {}, error: () => {} },
  effect: fn => { const c = fn(); if (typeof c === 'function') disposers.push(c) },
  on: () => () => {},
  provide: (k, v) => { if (k === 'gzhConsole') service = v },
}
const mod = await import(pathToFileURL(lib).href + '?t=' + Date.now())
mod.apply(ctx, {})
for (let i = 0; i < 50 && !(service && existsSync(join(studio, 'state', 'console', 'works.json'))); i++) await new Promise(r => setTimeout(r, 20))
if (service) await service.init()

const base = `http://127.0.0.1:${port}`
async function req(path, opt = {}) {
  try { const r = await fetch(base + path, { signal: AbortSignal.timeout(6000), ...opt }); const ct = r.headers.get('content-type') || ''; return { status: r.status, body: ct.includes('json') ? await r.json().catch(() => null) : await r.text() } }
  catch (e) { return { status: -1, body: null, err: e?.name + ':' + e?.message } }
}
const POST = d => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) })
const PATCH = d => ({ method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) })
const jsonBody = opt => opt.body

try {
  // 1. 初始为空
  let r = await req('/api/works'); check('W01', 'GET /api/works 返回数组', Array.isArray(r.body) && r.body.length === 0, JSON.stringify(r.body))

  // 2. seed 导入候选+成品
  r = await req('/api/works/seed', POST({})); check('W02', 'seed 导入 2 条', r.status === 200 && r.body.added === 2, JSON.stringify(r.body))
  r = await req('/api/works'); const seeded = r.body
  check('W03', '导入后 works 有 2 条', seeded.length === 2)
  const candidate = seeded.find(w => w.stage === 'candidate')
  check('W04', '候选作品 stage=candidate', !!candidate)
  check('W05', '成品导入到 gate 阶段', seeded.some(w => w.stage === 'gate'))

  // 3. 幂等：再次 seed 不重复
  r = await req('/api/works/seed', POST({})); check('W06', 'seed 幂等不重复', r.body.added === 0, JSON.stringify(r.body))

  // 4. 点开查看（GET /api/works/:id）
  r = await req('/api/works/' + encodeURIComponent(candidate.id)); check('W07', 'GET 单作品可查看', r.status === 200 && r.body.title === 'AI 选题一')

  // 5. 编辑修改（PATCH），stage 不被篡改
  r = await req('/api/works/' + encodeURIComponent(candidate.id), PATCH({ title: '改后标题', body: '正文内容', summary: '摘要', stage: 'delivered' }))
  check('W08', 'PATCH 保存标题正文', r.body.title === '改后标题' && r.body.body === '正文内容')
  check('W09', 'PATCH 不能篡改 stage', r.body.stage === 'candidate', r.body.stage)

  // 6. 推进状态机 candidate→writing→draft→gate
  let advanced = []
  for (const expect of ['writing', 'draft', 'gate']) {
    r = await req('/api/works/' + encodeURIComponent(candidate.id) + '/advance', POST({}))
    advanced.push(r.body.work.stage)
  }
  check('W10', '逐步推进到 gate', JSON.stringify(advanced) === JSON.stringify(['writing', 'draft', 'gate']), advanced.join('>'))

  // 7. gate 未答四问不能放行
  r = await req('/api/works/' + encodeURIComponent(candidate.id) + '/advance', POST({}))
  check('W11', '四问未答不能放行', r.status !== 200 && /四问/.test(r.body.error || ''), JSON.stringify(r.body))

  // 8. 答有"否" → 标记需改稿，不能放行
  r = await req('/api/works/' + encodeURIComponent(candidate.id), PATCH({ gate: { q1: '是', q2: '否', q3: '是', q4: '是', status: 'pending' } }))
  r = await req('/api/works/' + encodeURIComponent(candidate.id) + '/advance', POST({}))
  check('W12', '四问含否不能放行', r.status !== 200 && /否|改稿/.test(r.body.error || ''), JSON.stringify(r.body))
  r = await req('/api/works/' + encodeURIComponent(candidate.id))
  check('W13', '含否标记 needs_revision', r.body.gate.status === 'needs_revision', r.body.gate.status)

  // 9. 全部"是" → 放行到 approved，再推进到 delivered
  await req('/api/works/' + encodeURIComponent(candidate.id), PATCH({ gate: { q1: '是', q2: '是', q3: '是', q4: '是', status: 'pending' } }))
  r = await req('/api/works/' + encodeURIComponent(candidate.id) + '/advance', POST({}))
  check('W14', '四问全是放行到 approved', r.body.work.stage === 'approved' && r.body.work.gate.status === 'approved', JSON.stringify(r.body.work.stage))
  r = await req('/api/works/' + encodeURIComponent(candidate.id) + '/advance', POST({}))
  check('W15', '继续推进到 delivered', r.body.work.stage === 'delivered')
  r = await req('/api/works/' + encodeURIComponent(candidate.id) + '/advance', POST({}))
  check('W16', '终点不再推进', r.body.advanced === false)

  // 10. 流转记录完整
  r = await req('/api/works/' + encodeURIComponent(candidate.id))
  check('W17', 'history 记录每次流转', (r.body.history || []).length >= 6, String((r.body.history || []).length))

  // 11. 新建作品
  r = await req('/api/works', POST({ title: '手动新建', body: '内容' }))
  check('W18', 'POST 新建作品 stage 默认 candidate', r.body.id && r.body.stage === 'candidate')

  // 12. 删除
  r = await req('/api/works/' + encodeURIComponent(r.body.id), { method: 'DELETE' })
  check('W19', 'DELETE 删除作品', r.body.removed === true)
  r = await req('/api/works/' + encodeURIComponent('nonexistent'))
  check('W20', 'GET 不存在作品返回 404', r.status === 404)

  // 13. 页面含工作台入口与编辑弹窗 DOM
  r = await req('/')
  check('W21', '首页含成果工作台 tab', typeof r.body === 'string' && r.body.includes('成果工作台'))
  check('W22', '首页含编辑弹窗 workMask', typeof r.body === 'string' && r.body.includes('id="workMask"'))
  check('W23', '首页含推进按钮逻辑', typeof r.body === 'string' && r.body.includes('advanceWork'))
} finally {
  for (const d of disposers) { try { await d() } catch {} }
}
console.log(`\n[qa-works] ${pass} PASS / ${fail} FAIL`)
process.exit(fail ? 1 : 0)
