// QA 第二轮全面测试：真实 HTTP 综合测试套件（不进 DSH、不改核心源码）。
// 用临时目录 + 随机端口自建 ConsoleService HTTP server，覆盖：
//   - 全部 REST API 契约（overview / state / files / config / tasks / workflows / runs）
//   - CRUD 往返、边界（空参数 / 非法 JSON / 超大 body→413 / 不存在 ID / 并发 409）
//   - 异常（CLI 失败 / 工作流缺失）
//   - D-02 核心复验：真实运行中 GET /api/runs/:run_id 必须返回 200 running（而非 404）
//   - D-01 核心复验：超大 body 返回 413（与文档一致）
// 运行：node scripts/qa-full-suite.mjs   退出码 0=全通过，1=存在 FAIL
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer as createNetServer } from 'node:net'

let pass = 0, fail = 0
const results = []
const check = (id, name, cond, extra = '') => {
  const line = `${cond ? 'PASS' : 'FAIL'}  ${id}  ${name}${extra ? ' — ' + extra : ''}`
  console.log(line)
  results.push({ id, name, ok: !!cond, extra })
  if (cond) pass++; else fail++
}
const observe = (id, text) => console.log(`      OBSERVE(${id}): ${text}`)

// ---------- 隔离环境：临时目录 + 随机端口 ----------
const tmp = mkdtempSync(join(tmpdir(), 'gzh-full-suite-'))
const studio = join(tmp, 'studio')
const agent = join(tmp, 'agent') // 不放 gzh.py
mkdirSync(studio, { recursive: true })
mkdirSync(agent, { recursive: true })
writeFileSync(join(studio, 'config.json'), JSON.stringify({
  paths: { workspace: './workspace', edge: 'msedge' },
  topic_scope: { sources: [], focus: [] },
  content_spec: {},
  reader_gate: { enabled: true },
}, null, 2), 'utf8')

const port = await new Promise(res => {
  const s = createNetServer()
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) })
})
process.env.GZH_STUDIO_HOME = studio.replace(/\\/g, '/')
process.env.GZH_AGENT_HOME = agent.replace(/\\/g, '/')
process.env.GZH_CONSOLE_PORT = String(port)
process.env.GZH_CONSOLE_HOST = '127.0.0.1'
process.env.GZH_PYTHON = 'definitely-not-a-real-python-qa' // CLI 失败异常测试

const lib = join(tmp, 'console.mjs')
writeFileSync(lib, readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8'), 'utf8')

const commands = new Map()
const logs = []
const disposers = []
let service = null
const ctx = {
  commands: { register: d => commands.set(d.name, d) },
  logger: { info: (...a) => logs.push(['info', ...a]), error: (...a) => logs.push(['error', ...a]) },
  effect: fn => { const cleanup = fn(); if (typeof cleanup === 'function') disposers.push(cleanup) },
  on: () => () => {},
  provide: (k, v) => { if (k === 'gzhConsole') service = v },
}
const mod = await import(pathToFileURL(lib).href + '?t=' + Date.now())
let applyErr = null
try { mod.apply(ctx, {}) } catch (e) { applyErr = e }
check('FS-00', '插件 apply 不抛异常', !applyErr, applyErr?.message)

// 等待 init 完成（workflows.json 生成）
for (let i = 0; i < 100 && !existsSync(join(studio, 'state', 'console', 'workflows.json')); i++)
  await new Promise(r => setTimeout(r, 20))
if (service) await service.init()
// 关闭 runOnStart 定时器，避免 daily-scan 在测试期间自动触发干扰计数
if (service) {
  for (const wf of await service.listWorkflows()) {
    if (wf.trigger?.runOnStart) { wf.trigger.runOnStart = false; await service.saveWorkflow(wf) }
  }
}

const base = `http://127.0.0.1:${port}`
async function req(path, opt = {}) {
  try {
    const r = await fetch(base + path, { signal: AbortSignal.timeout(8000), ...opt })
    const ct = r.headers.get('content-type') || ''
    let body = ct.includes('json') ? await r.json().catch(() => null) : await r.text()
    return { status: r.status, body, ct }
  } catch (e) { return { status: -1, body: null, err: e?.name + ':' + (e?.message || '') } }
}
const POST = data => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
const PATCH = data => ({ method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
const PUT = data => ({ method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
const RAW_POST = body => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body })

try {
  // ============ A. REST API 契约（只读） ============
  const root = await req('/')
  check('FS-01', 'GET / 返回 HTML 首页', root.status === 200 && root.ct.includes('text/html') && String(root.body).includes('<!doctype html>'), `status=${root.status}`)
  check('FS-02', 'UI 无内联 onclick / javascript: 且用事件委托',
    !/onclick=/.test(String(root.body)) && !/javascript:/.test(String(root.body)) && /addEventListener\('click'/.test(String(root.body)))

  // P0/P1 UI 修复静态验证（GET / 返回的就是真实 serve 的 UI_HTML）
  const html = String(root.body)
  check('FS-UI-P0', '【P0 修复】数据页解包 filesRes.files 并对空值兜底（files.map 崩溃已修）',
    /filesRes\.files\|\|\[\]/.test(html) && /const files=filesRes\.files/.test(html))
  check('FS-UI-P1-gate', '【P1 修复】总览渲染 READER 门禁卡（o.gate）',
    /READER 门禁/.test(html) && /card\('READER 门禁',o\.gate/.test(html))
  check('FS-UI-P1-time', '【P1 修复】运行详情弹窗渲染每步耗时（finished_at - started_at）',
    /s\.finished_at\)/u.test(html) && /new Date\(s\.finished_at\)/.test(html) && /ms\/1000\)\.toFixed\(2\)/.test(html))
  check('FS-UI-P1-a11y', '【P1 修复】弹窗具备 dialog 语义 + 焦点管理 + Esc/焦点陷阱',
    /role="dialog"/.test(html) && /aria-modal="true"/.test(html) && /aria-labelledby="modalTitle"/.test(html)
      && /window\._lastFocus=document\.activeElement/.test(html) && /closeModal\(\)/.test(html) && /Escape/.test(html))

  const ov = await req('/api/overview')
  check('FS-03', 'GET /api/overview 字段齐全',
    ov.status === 200 && ['at', 'studio', 'engine', 'pluginActive', 'llm', 'python', 'configOk', 'candidates', 'delivery', 'lastResult', 'gate', 'openTasks', 'recentRuns'].every(k => k in (ov.body || {})),
    `status=${ov.status} keys=${Object.keys(ov.body || {}).length}`)

  const files = await req('/api/state/files')
  check('FS-04', 'GET /api/state/files 返回 files 数组', files.status === 200 && Array.isArray(files.body?.files), `status=${files.status}`)

  const cfg = await req('/api/config')
  check('FS-05', 'GET /api/config 返回配置对象', cfg.status === 200 && cfg.body?.paths?.workspace === './workspace', `status=${cfg.status}`)

  const tasks0 = await req('/api/tasks')
  check('FS-06', 'GET /api/tasks 返回数组', tasks0.status === 200 && Array.isArray(tasks0.body), `status=${tasks0.status}`)

  const wfList0 = await req('/api/workflows')
  check('FS-07', 'GET /api/workflows 默认 3 条', wfList0.status === 200 && wfList0.body?.length === 3, `count=${wfList0.body?.length}`)

  const runs0 = await req('/api/runs')
  check('FS-08', 'GET /api/runs 返回数组', runs0.status === 200 && Array.isArray(runs0.body), `status=${runs0.status}`)

  check('FS-09', '未知路由返回 404', (await req('/api/no-such-endpoint')).status === 404)

  // ============ B. State CRUD / 边界 ============
  const putOk = await req('/api/state/candidates.json', PUT({ data: { date: '2026-11-23', items: [{ title: 'T1', source: 'S' }] } }))
  const getOk = await req('/api/state/candidates.json')
  check('FS-10', 'PUT/GET /api/state/:name 往返一致',
    putOk.status === 200 && putOk.body?.written === true && getOk.body?.data?.items?.[0]?.title === 'T1',
    `put=${putOk.status} get=${getOk.status}`)

  // 用白名单内但未创建的文件名（progress.json），先确保不存在，验证“不存在”语义
  const { unlinkSync } = await import('node:fs')
  if (existsSync(join(studio, 'state', 'progress.json'))) unlinkSync(join(studio, 'state', 'progress.json'))
  const missingState = await req('/api/state/progress.json')
  check('FS-11', '读取白名单内不存在的 state 文件返回 data:null 不报错', missingState.status === 200 && missingState.body?.data === null, `status=${missingState.status} body=${JSON.stringify(missingState.body)}`)

  const badState = await req('/api/state/..%2Fsecret.json')
  check('FS-12', '白名单外 state 文件被拒绝（400）', badState.status === 400 && !!badState.body?.error, `status=${badState.status} err=${badState.body?.error}`)

  // 非法 JSON 必须打到会真正解析 body 的路由（POST /api/workflows）
  const badJsonWf = await req('/api/workflows', RAW_POST('{not-json'))
  check('FS-13', '非法 JSON body → 400（POST /api/workflows）', badJsonWf.status === 400 && !!badJsonWf.body?.error, `status=${badJsonWf.status}`)

  // files 列表包含刚写入的文件
  const files2 = await req('/api/state/files')
  check('FS-14', 'state/files 反映新写入文件', files2.body?.files?.some(f => f.name === 'candidates.json'), `names=${(files2.body?.files || []).map(f => f.name).join(',')}`)

  // ============ C. Config CRUD / 边界 ============
  const cfgPatch = await req('/api/config', PATCH({ reader_gate: { enabled: false } }))
  const cfgAfter = await req('/api/config')
  check('FS-15', 'PATCH /api/config 深度合并更新',
    cfgPatch.status === 200 && cfgAfter.body?.reader_gate?.enabled === false && cfgAfter.body?.paths?.workspace === './workspace',
    `status=${cfgPatch.status}`)
  const cfgBad = await req('/api/config', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{{{' })
  check('FS-16', 'PATCH /api/config 非法 JSON → 400', cfgBad.status === 400, `status=${cfgBad.status}`)
  await req('/api/config', PATCH({ reader_gate: { enabled: true } })) // 复位

  // ============ D. Tasks CRUD / 边界 ============
  const t = await service.addTask({ title: 'QA 全面测试任务', instruction: '验证 CRUD' })
  const tList = await req('/api/tasks')
  check('FS-17', 'GET /api/tasks 含新建任务', tList.status === 200 && tList.body?.some(x => x.id === t.id), `status=${tList.status}`)
  const tPatch = await req('/api/tasks/' + encodeURIComponent(t.id), PATCH({ status: 'done' }))
  check('FS-18', 'PATCH /api/tasks/:id 更新状态', tPatch.status === 200 && tPatch.body?.status === 'done' && !!tPatch.body?.updated_at, `status=${tPatch.status}`)
  const tBad = await req('/api/tasks/no-such-id', PATCH({ status: 'done' }))
  check('FS-19', '不存在待办 ID → 400', tBad.status === 400 && /不存在/.test(tBad.body?.error || ''), `status=${tBad.status} err=${tBad.body?.error}`)
  const tBadJson = await req('/api/tasks/' + encodeURIComponent(t.id), { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: 'not-json' })
  check('FS-20', 'PATCH /api/tasks/:id 非法 JSON → 400', tBadJson.status === 400, `status=${tBadJson.status}`)

  // ============ E. Workflows CRUD ============
  const wfNew = await req('/api/workflows', POST({
    id: 'qa-full-wf', name: 'QA 全面测试工作流', enabled: false, trigger: { type: 'manual' },
    steps: [{ id: 'h', type: 'handoff', title: 'QA 交接 {{args.file}}', instruction: 'do' }],
  }))
  check('FS-21', 'POST /api/workflows 新建', wfNew.status === 200 && wfNew.body?.id === 'qa-full-wf', `status=${wfNew.status}`)
  const wfUpdate = await req('/api/workflows', POST({
    id: 'qa-full-wf', name: 'QA 全面测试工作流（改）', enabled: false, trigger: { type: 'manual' },
    steps: [{ id: 'h', type: 'handoff', title: 'QA 交接 {{args.file}}', instruction: 'do' }],
  }))
  const wfList1 = await req('/api/workflows')
  check('FS-22', 'POST 同 id 覆盖更新且不重复',
    wfUpdate.status === 200 && wfList1.body?.length === 4 && wfList1.body?.filter(w => w.id === 'qa-full-wf').length === 1 && wfList1.body.find(w => w.id === 'qa-full-wf')?.name.includes('改'),
    `count=${wfList1.body?.length}`)
  const wfNoId = await req('/api/workflows', POST({ name: '无ID流程', steps: [] }))
  check('FS-23', 'POST 无 id 自动生成 wf- 前缀 id', wfNoId.status === 200 && /^wf-/.test(wfNoId.body?.id || ''), `id=${wfNoId.body?.id}`)
  await req('/api/workflows/' + encodeURIComponent(wfNoId.body?.id || ''), { method: 'DELETE' }) // 清理

  // ============ F. 工作流运行 + D-02 核心复验 ============
  const runResp = await req('/api/workflows/qa-full-wf/run', POST({ args: { file: 'a.html' } }))
  check('FS-24', 'POST /api/workflows/:id/run 返回 202 + run_id + running',
    runResp.status === 202 && !!runResp.body?.run_id && runResp.body?.status === 'running',
    `status=${runResp.status}`)
  const runId = runResp.body?.run_id

  // 轮询到终态
  let runDetail = null
  for (let i = 0; i < 40; i++) {
    runDetail = await req('/api/runs/' + encodeURIComponent(runId || ''))
    if (runDetail.status === 200 && runDetail.body && runDetail.body.status !== 'running') break
    await new Promise(r => setTimeout(r, 100))
  }
  check('FS-25', 'GET /api/runs/:id 返回终态 success', runDetail.status === 200 && runDetail.body?.status === 'success', `status=${runDetail.status} runStatus=${runDetail.body?.status}`)
  check('FS-26', 'GET /api/runs 含该运行记录', (await req('/api/runs')).body?.some(r => r.run_id === runId))
  check('FS-27', '工作流 handoff 生成待办', (await service.listTasks('open')).some(t => t.title === 'QA 交接 a.html'))
  const run404 = await req('/api/runs/no-such-run-id')
  check('FS-28', '不存在 run_id → 404', run404.status === 404 && !!run404.body?.error, `status=${run404.status}`)

  // ---- D-02 核心复验：真实运行中查询必须 200 running ----
  await service.saveWorkflow({
    id: 'qa-full-slow', name: 'QA 慢流程（D-02 复验）', enabled: false, trigger: { type: 'manual' },
    steps: [
      { id: 'd', type: 'delay', ms: 2200, label: '等待' },
      { id: 'h', type: 'handoff', title: '慢流程完成', instruction: '' },
    ],
  })
  const slowResp = await req('/api/workflows/qa-full-slow/run', POST({ args: {} }))
  const slowId = slowResp.body?.run_id
  let sawRunning = null, runningStatus = null
  // 每 120ms 查询一次，捕获运行中的快照
  for (let i = 0; i < 12; i++) {
    await new Promise(r => setTimeout(r, 120))
    const cur = await req('/api/runs/' + encodeURIComponent(slowId || ''))
    if (cur.status === 200 && cur.body?.status === 'running') { sawRunning = cur; runningStatus = cur.body.status; break }
    if (cur.status !== 200) { sawRunning = cur; break }
  }
  check('FS-29', '【D-02 核心】运行中 GET /api/runs/:id 返回 200 running（非 404）',
    sawRunning?.status === 200 && runningStatus === 'running' && !sawRunning.body?.error,
    `status=${sawRunning?.status} runStatus=${runningStatus} err=${sawRunning?.body?.error || ''}`)
  // 等结束，确认转 success
  let slowDone = null
  for (let i = 0; i < 40; i++) {
    slowDone = await req('/api/runs/' + encodeURIComponent(slowId || ''))
    if (slowDone.status === 200 && slowDone.body?.status !== 'running') break
    await new Promise(r => setTimeout(r, 120))
  }
  check('FS-30', '【D-02】慢流程结束后 GET 返回 success', slowDone.status === 200 && slowDone.body?.status === 'success', `status=${slowDone?.status} runStatus=${slowDone?.body?.status}`)

  // 空参数运行
  const emptyRun = await req('/api/workflows/qa-full-wf/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '' })
  check('FS-31', '空参数运行不崩溃（返回 202）', emptyRun.status === 202, `status=${emptyRun.status}`)

  // 并发运行 409
  await service.saveWorkflow({
    id: 'qa-full-concurrent', name: 'QA 并发流程', enabled: false, trigger: { type: 'manual' },
    steps: [{ id: 'd', type: 'delay', ms: 1500 }],
  })
  const c1 = await req('/api/workflows/qa-full-concurrent/run', POST({ args: {} }))
  await new Promise(r => setTimeout(r, 200))
  const c2 = await req('/api/workflows/qa-full-concurrent/run', POST({ args: {} }))
  check('FS-32', '并发运行 → 第二次 409', c1.status === 202 && c2.status === 409 && /正在运行/.test(c2.body?.error || ''), `first=${c1.status} second=${c2.status}`)

  // 工作流缺失异常
  const missingResp = await req('/api/workflows/does-not-exist/run', POST({ args: {} }))
  observe('FS-33', `POST 不存在工作流 /run → ${missingResp.status} ${JSON.stringify(missingResp.body)}（路由未预检工作流是否存在）`)
  await new Promise(r => setTimeout(r, 200))
  const missingRunDetail = await req('/api/runs/' + encodeURIComponent(missingResp.body?.run_id || ''))
  observe('FS-33b', `随后 GET 该 run_id → ${missingRunDetail.status} ${JSON.stringify(missingRunDetail.body)}（后台 runWorkflow 抛错，无记录落盘）`)

  // ============ G. D-01 复验：超大 body → 413 ============
  const hugePayload = JSON.stringify({ blob: 'x'.repeat(2_100_000) })
  const hugeResp = await req('/api/workflows', RAW_POST(hugePayload))
  check('FS-34', '【D-01 核心】超大 body(>2MB) 返回 413（与文档一致）',
    hugeResp.status === 413 && !!hugeResp.body?.error,
    `status=${hugeResp.status} err=${hugeResp.err || hugeResp.body?.error}`)

  // ============ H. 异常：CLI 失败 ============
  await service.saveWorkflow({
    id: 'qa-full-cli-fail', name: 'QA CLI 失败流程', enabled: false, trigger: { type: 'manual' },
    steps: [{ id: 'cli', type: 'cli', args: ['topics', 'list'] }],
  })
  const cliRun = await service.runWorkflow('qa-full-cli-fail', {}, 'manual')
  check('FS-35', 'CLI(gzh.py/python 缺失) 失败 → status=failed 且记录 error', cliRun.status === 'failed' && !!cliRun.error, `status=${cliRun.status} err=${String(cliRun.error).slice(0, 80)}`)
  check('FS-36', 'CLI 失败后服务仍可用', (await req('/api/overview')).status === 200)

  // ============ I. 命令注册 ============
  for (const n of ['gzh-console', 'gzh-flows', 'gzh-flow-run', 'gzh-tasks', 'gzh-task-done', 'gzh-runs'])
    check('FS-CMD-' + n, '命令注册 ' + n, commands.has(n))

  // ---------- 清理 ----------
  for (const id of ['qa-full-wf', 'qa-full-slow', 'qa-full-concurrent', 'qa-full-cli-fail'])
    await service.deleteWorkflow(id).catch(() => {})
} finally {
  for (const d of disposers.slice().reverse()) { try { await d() } catch {} }
  console.log(`\n[qa-full-suite] ${pass} PASS / ${fail} FAIL`)
  process.exit(fail ? 1 : 0)
}
