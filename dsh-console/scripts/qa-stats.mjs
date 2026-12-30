// QA：数据统计 GET /api/stats 契约（零 npm 依赖，真实 HTTP + 隔离临时目录）。
// 用已知 works.json / runs.jsonl / tasks.json / candidates.json 覆盖空数据、完整流转、
// 比率四舍五入与除零边界；不碰真实工作区。
// 运行：node scripts/qa-stats.mjs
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

const STAGE_KEYS = ['candidate', 'writing', 'draft', 'gate', 'approved', 'delivered']
const isNum = v => typeof v === 'number' && Number.isFinite(v)
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/
const pad = n => String(n).padStart(2, '0')
const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
function day(offset = 0) {
  const d = new Date()
  d.setHours(12, 0, 0, 0)
  d.setDate(d.getDate() + offset)
  return localDay(d)
}
// 带本地时区偏移的 ISO 时间戳：同一时刻的 UTC 日期与本地日期均为 day(offset)（hour 取 9–16）。
function isoLocal(offset, hour = 12) {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() + offset)
  d.setHours(hour, 0, 0, 0)
  const tzMin = -d.getTimezoneOffset()
  const sign = tzMin >= 0 ? '+' : '-'
  const abs = Math.abs(tzMin)
  return `${localDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:00.000${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

const tmp = mkdtempSync(join(tmpdir(), 'gzh-stats-'))
const studio = join(tmp, 'studio'), agent = join(tmp, 'agent')
mkdirSync(studio, { recursive: true }); mkdirSync(agent, { recursive: true })

const port = await new Promise(res => {
  const s = createNetServer()
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) })
})
process.env.GZH_STUDIO_HOME = studio.replace(/\\/g, '/')
process.env.GZH_AGENT_HOME = agent.replace(/\\/g, '/')
process.env.GZH_CONSOLE_PORT = String(port)
process.env.GZH_CONSOLE_HOST = '127.0.0.1'
process.env.GZH_PYTHON = 'definitely-not-real-python-qa'

const lib = join(tmp, 'console.mjs')
writeFileSync(lib, readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8'), 'utf8')

const disposers = []
let service = null
const ctx = {
  commands: { register: () => {} },
  logger: { info: () => {}, error: () => {} },
  effect: fn => { const c = fn(); if (typeof c === 'function') disposers.push(c) },
  on: () => () => {},
  provide: (k, v) => { if (k === 'gzhConsole') service = v },
}
const mod = await import(pathToFileURL(lib).href + '?t=' + Date.now())
mod.apply(ctx, {})
for (let i = 0; i < 50 && !(service && existsSync(join(studio, 'state', 'console', 'works.json'))); i++)
  await new Promise(r => setTimeout(r, 20))
if (service) await service.init()

const base = `http://127.0.0.1:${port}`
async function req(path, opt = {}) {
  try {
    const r = await fetch(base + path, { signal: AbortSignal.timeout(6000), ...opt })
    const ct = r.headers.get('content-type') || ''
    return { status: r.status, body: ct.includes('json') ? await r.json().catch(() => null) : await r.text(), ct }
  } catch (e) { return { status: -1, body: null, err: e?.name + ':' + (e?.message || '') } }
}
for (let i = 0; i < 50; i++) {
  if ((await req('/api/overview')).status === 200) break
  await new Promise(r => setTimeout(r, 20))
}

function writeFixture(data) {
  const cdir = join(studio, 'state', 'console')
  mkdirSync(cdir, { recursive: true })
  writeFileSync(join(cdir, 'works.json'), JSON.stringify(data.works, null, 2), 'utf8')
  writeFileSync(join(cdir, 'runs.jsonl'), data.runs.map(r => JSON.stringify(r)).join('\n') + (data.runs.length ? '\n' : ''), 'utf8')
  writeFileSync(join(cdir, 'tasks.json'), JSON.stringify(data.tasks, null, 2), 'utf8')
  writeFileSync(join(cdir, 'workflows.json'), JSON.stringify(data.workflows, null, 2), 'utf8')
  writeFileSync(join(studio, 'state', 'candidates.json'), JSON.stringify(data.candidates, null, 2), 'utf8')
}

// ---- 构造器：作品首条 history 固定为创建条目（无 from、note 含「创建」），推进条目均带 from/to ----
function work(id, stage, cOff, cHour, gateStatus = 'pending') {
  const created = isoLocal(cOff, cHour)
  return {
    id, title: '作品 ' + id, stage, source: '', summary: '', body: '',
    gate: { q1: '', q2: '', q3: '', q4: '', status: gateStatus },
    tags: [], created_at: created, updated_at: created,
    history: [{ to: 'candidate', at: created, note: '创建作品' }],
  }
}
function adv(w, from, to, off, hour) {
  w.history.push({ from, to, at: isoLocal(off, hour), note: '推进到' + to })
  w.updated_at = isoLocal(off, hour)
}
function run(id, workflow_id, workflow, status, off, hour) {
  return { run_id: id, workflow_id, workflow, status, trigger: 'manual', started_at: isoLocal(off, hour), steps: [] }
}
const FLOWS = [
  { id: 'wf-a', name: '流程A', enabled: false, trigger: { type: 'manual' }, steps: [] },
  { id: 'wf-b', name: '流程B', enabled: false, trigger: { type: 'manual' }, steps: [] },
  { id: 'wf-c', name: '流程C', enabled: false, trigger: { type: 'manual' }, steps: [] },
]
const dates = Array.from({ length: 7 }, (_, i) => day(-6 + i))
const series = rows => dates.map((date, i) => ({ date, ...(rows[i] || {}) }))

// ---- 契约校验 ----
function assertDaySeries(prefix, tag, label, arr, expRows) {
  const shape = Array.isArray(arr) && arr.length === 7 && arr.every((r, i) => r && r.date === dates[i])
  check(`${prefix}${tag}1`, `${label} 长度 7、日期升序且末项为当天`, !!shape, JSON.stringify(arr?.map?.(r => r?.date)))
  const counts = !!shape && arr.every((r, i) => Object.keys(expRows[i]).every(k => r[k] === expRows[i][k]))
  check(`${prefix}${tag}2`, `${label} 每日计数正确`, counts, JSON.stringify(arr))
}
function assertStats(prefix, resp, exp) {
  const s = resp.body
  check(`${prefix}01`, 'GET /api/stats 返回 200 与 JSON 对象',
    resp.status === 200 && s && typeof s === 'object' && !Array.isArray(s),
    `status=${resp.status} err=${resp.err || s?.error || ''}`)
  if (!s || typeof s !== 'object') return

  check(`${prefix}02`, 'generated_at 为非空 ISO 字符串',
    typeof s.generated_at === 'string' && ISO_RE.test(s.generated_at) && !Number.isNaN(Date.parse(s.generated_at)),
    String(s.generated_at))

  const w = s.works || {}
  check(`${prefix}03`, 'works.total 为作品总数', isNum(w.total) && w.total === exp.works.total, `got=${w.total} exp=${exp.works.total}`)
  const bs = w.byStage
  const bsShape = bs && typeof bs === 'object' && STAGE_KEYS.every(k => isNum(bs[k])) &&
    STAGE_KEYS.reduce((a, k) => a + bs[k], 0) === w.total
  check(`${prefix}04`, 'works.byStage 含全部 6 键且总和等于 total', !!bsShape, JSON.stringify(bs))
  check(`${prefix}05`, 'works.byStage 各阶段计数正确', !!bs && STAGE_KEYS.every(k => bs[k] === exp.works.byStage[k]), JSON.stringify(bs))
  check(`${prefix}06`, 'works.delivered 等于已送达数', isNum(w.delivered) && w.delivered === exp.works.delivered, `got=${w.delivered} exp=${exp.works.delivered}`)
  check(`${prefix}07`, 'works.conversionRate 保留 1 位小数且无除零',
    isNum(w.conversionRate) && Math.abs(w.conversionRate - exp.works.conversionRate) < 1e-9,
    `got=${w.conversionRate} exp=${exp.works.conversionRate}`)
  check(`${prefix}08`, 'works.needsRevision 正确', isNum(w.needsRevision) && w.needsRevision === exp.works.needsRevision, `got=${w.needsRevision} exp=${exp.works.needsRevision}`)
  check(`${prefix}09`, 'works.gateApproved 正确', isNum(w.gateApproved) && w.gateApproved === exp.works.gateApproved, `got=${w.gateApproved} exp=${exp.works.gateApproved}`)
  check(`${prefix}10`, 'works.avgCycleHours 正确（无已送达为 null）',
    exp.works.avgCycleHours === null ? w.avgCycleHours === null
      : (isNum(w.avgCycleHours) && Math.abs(w.avgCycleHours - exp.works.avgCycleHours) < 1e-9),
    `got=${w.avgCycleHours} exp=${exp.works.avgCycleHours}`)

  const r = s.runs || {}
  for (const [idx, key] of ['total', 'success', 'failed', 'running'].entries())
    check(`${prefix}${11 + idx}`, `runs.${key} 正确`, isNum(r[key]) && r[key] === exp.runs[key], `got=${r[key]} exp=${exp.runs[key]}`)
  check(`${prefix}15`, 'runs.successRate 保留 1 位小数且无除零',
    isNum(r.successRate) && Math.abs(r.successRate - exp.runs.successRate) < 1e-9,
    `got=${r.successRate} exp=${exp.runs.successRate}`)

  const wf = r.byWorkflow
  const wfShape = Array.isArray(wf) && wf.every(x => x && typeof x.id === 'string' && typeof x.name === 'string' &&
    isNum(x.total) && isNum(x.success) && isNum(x.failed))
  const wfMap = {}
  if (wfShape) for (const x of wf) wfMap[x.id] = x
  const wfOk = wfShape && Object.keys(exp.runs.byWorkflow).length === Object.keys(wfMap).length &&
    Object.entries(exp.runs.byWorkflow).every(([id, expWf]) =>
      ['name', 'total', 'success', 'failed'].every(k => wfMap[id]?.[k] === expWf[k]))
  check(`${prefix}16`, 'runs.byWorkflow 结构与各工作流计数正确', !!wfOk, JSON.stringify(wf))
  assertDaySeries(prefix, 'A', 'runs.last7Days', r.last7Days, exp.runs.last7Days)

  const t = s.tasks || {}
  for (const [idx, key] of ['total', 'open', 'done'].entries())
    check(`${prefix}${idx === 0 ? '17' : idx === 1 ? '18' : '19'}`, `tasks.${key} 正确`,
      isNum(t[key]) && t[key] === exp.tasks[key], `got=${t[key]} exp=${exp.tasks[key]}`)
  assertDaySeries(prefix, 'B', 'daily', s.daily, exp.daily)
}

try {
  // ============ 场景 1：空数据 ============
  writeFixture({ works: [], runs: [], tasks: [], workflows: [], candidates: { date: day(0), items: [] } })
  const empty = await req('/api/stats')
  assertStats('E', empty, {
    works: { total: 0, byStage: Object.fromEntries(STAGE_KEYS.map(k => [k, 0])), delivered: 0,
      conversionRate: 0, needsRevision: 0, gateApproved: 0, avgCycleHours: null },
    runs: { total: 0, success: 0, failed: 0, running: 0, successRate: 0, byWorkflow: {},
      last7Days: series([]) },
    tasks: { total: 0, open: 0, done: 0 },
    daily: series([]),
  })
  const home = await req('/')
  check('E20', '首页含「数据统计」tab 与 renderStatsPage',
    typeof home.body === 'string' && home.body.includes('数据统计') && home.body.includes('renderStatsPage'),
    `status=${home.status}`)

  // ============ 场景 2：完整作品流转 + 多状态 runs + open/done tasks ============
  const w1 = work('w1', 'delivered', -6, 9, 'approved')   // 120h（取最后一条 delivered）
  adv(w1, 'candidate', 'writing', -5, 9)
  adv(w1, 'writing', 'draft', -4, 9)
  adv(w1, 'draft', 'gate', -3, 9)
  adv(w1, 'gate', 'approved', -2, 9)
  adv(w1, 'approved', 'delivered', -1, 9)

  const w2 = work('w2', 'delivered', -4, 12, 'approved')  // 48h（delivered 优先于 updated_at）
  adv(w2, 'candidate', 'writing', -4, 14)
  adv(w2, 'approved', 'delivered', -2, 12)
  w2.updated_at = isoLocal(-1, 12)

  const w3 = work('w3', 'delivered', -3, 12, 'approved')  // 48h（history 无 delivered，回退 updated_at）
  adv(w3, 'candidate', 'writing', -2, 12)
  w3.updated_at = isoLocal(-1, 12)

  const w4 = work('w4', 'gate', -2, 12, 'needs_revision')
  adv(w4, 'candidate', 'writing', -1, 10)
  adv(w4, 'writing', 'draft', -1, 14)
  adv(w4, 'draft', 'gate', 0, 10)

  const w5 = work('w5', 'gate', -1, 12, 'approved')
  adv(w5, 'candidate', 'writing', 0, 12)

  const w6 = work('w6', 'candidate', 0, 12, 'pending')

  writeFixture({
    works: [w1, w2, w3, w4, w5, w6],
    runs: [
      run('r1', 'wf-a', '流程A', 'success', -6, 12),
      run('r2', 'wf-a', '流程A', 'success', -3, 12),
      run('r3', 'wf-b', '流程B', 'failed', -2, 12),
      run('r4', 'wf-a', '流程A', 'running', 0, 9),
      run('r5', 'wf-b', '流程B', 'success', -1, 12),
      run('r6', 'wf-c', '流程C', 'failed', -5, 12),
    ],
    tasks: [
      { id: 't1', status: 'open', title: '开放1' },
      { id: 't2', status: 'open', title: '开放2' },
      { id: 't3', status: 'done', title: '完成1' },
      { id: 't4', status: 'done', title: '完成2' },
    ],
    workflows: FLOWS,
    candidates: { date: day(0), items: [{ id: 't015', title: 'AI 选题一', category: 'AI工具' }] },
  })
  const rich = await req('/api/stats')
  assertStats('R', rich, {
    works: {
      total: 6, byStage: { candidate: 1, writing: 0, draft: 0, gate: 2, approved: 0, delivered: 3 },
      delivered: 3, conversionRate: 50.0, needsRevision: 1, gateApproved: 4, avgCycleHours: 72.0,
    },
    runs: {
      total: 6, success: 3, failed: 2, running: 1, successRate: 50.0,
      byWorkflow: {
        'wf-a': { name: '流程A', total: 3, success: 2, failed: 0 },
        'wf-b': { name: '流程B', total: 2, success: 1, failed: 1 },
        'wf-c': { name: '流程C', total: 1, success: 0, failed: 1 },
      },
      last7Days: series([
        { total: 1, success: 1, failed: 0 },
        { total: 1, success: 0, failed: 1 },
        { total: 0, success: 0, failed: 0 },
        { total: 1, success: 1, failed: 0 },
        { total: 1, success: 0, failed: 1 },
        { total: 1, success: 1, failed: 0 },
        { total: 1, success: 0, failed: 0 },
      ]),
    },
    tasks: { total: 4, open: 2, done: 2 },
    daily: series([
      { created: 1, advanced: 0 },
      { created: 0, advanced: 1 },
      { created: 1, advanced: 2 },
      { created: 1, advanced: 1 },
      { created: 1, advanced: 3 },
      { created: 1, advanced: 3 },
      { created: 1, advanced: 2 },
    ]),
  })

  // ============ 场景 3：非整除比率保留 1 位小数 ============
  const p1 = work('p1', 'delivered', -1, 10, 'approved')
  adv(p1, 'candidate', 'writing', -1, 12)
  adv(p1, 'approved', 'delivered', -1, 16) // 6 小时
  const p2 = work('p2', 'candidate', -1, 12, 'pending')
  const p3 = work('p3', 'candidate', 0, 10, 'pending')
  writeFixture({
    works: [p1, p2, p3],
    runs: [
      run('x1', 'wf-a', '流程A', 'success', -1, 12),
      run('x2', 'wf-b', '流程B', 'failed', -1, 12),
      run('x3', 'wf-c', '流程C', 'running', 0, 10),
    ],
    tasks: [{ id: 'q1', status: 'open', title: '唯一待办' }],
    workflows: FLOWS,
    candidates: { date: day(0), items: [] },
  })
  assertStats('C', await req('/api/stats'), {
    works: {
      total: 3, byStage: { candidate: 2, writing: 0, draft: 0, gate: 0, approved: 0, delivered: 1 },
      delivered: 1, conversionRate: 33.3, needsRevision: 0, gateApproved: 1, avgCycleHours: 6.0,
    },
    runs: {
      total: 3, success: 1, failed: 1, running: 1, successRate: 33.3,
      byWorkflow: {
        'wf-a': { name: '流程A', total: 1, success: 1, failed: 0 },
        'wf-b': { name: '流程B', total: 1, success: 0, failed: 1 },
        'wf-c': { name: '流程C', total: 1, success: 0, failed: 0 },
      },
      last7Days: series([
        {}, {}, {}, {}, {},
        { total: 2, success: 1, failed: 1 },
        { total: 1, success: 0, failed: 0 },
      ]),
    },
    tasks: { total: 1, open: 1, done: 0 },
    daily: series([
      {}, {}, {}, {}, {},
      { created: 2, advanced: 2 },
      { created: 1, advanced: 0 },
    ]),
  })
} finally {
  for (const d of disposers.slice().reverse()) { try { await d() } catch {} }
}
console.log(`\n[qa-stats] ${pass} PASS / ${fail} FAIL`)
process.exit(fail ? 1 : 0)
