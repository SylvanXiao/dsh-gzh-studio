// QA 端到端探针：用真实 HTTP 服务验证 REST API 契约、边界与异常路径。
// 纯测试产物：不修改插件核心逻辑；使用临时目录与随机端口，不碰真实工作区。
// 运行：node scripts/qa-e2e-probe.mjs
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

// ---- 准备隔离环境 ----
const tmp = mkdtempSync(join(tmpdir(), 'gzh-console-e2e-'))
const studio = join(tmp, 'studio')
const agent = join(tmp, 'agent') // 故意不放 gzh.py，用于 CLI 失败异常测试
mkdirSync(studio, { recursive: true })
mkdirSync(agent, { recursive: true })

const port = await new Promise(res => {
  const s = createNetServer()
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) })
})
process.env.GZH_STUDIO_HOME = studio.replace(/\\/g, '/')
process.env.GZH_AGENT_HOME = agent.replace(/\\/g, '/')
process.env.GZH_CONSOLE_PORT = String(port)
process.env.GZH_CONSOLE_HOST = '127.0.0.1'
process.env.GZH_PYTHON = 'definitely-not-a-real-python-qa'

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
mod.apply(ctx, {})

for (let i = 0; i < 50 && !existsSync(join(studio, 'state', 'console', 'workflows.json')); i++)
  await new Promise(r => setTimeout(r, 20))
if (service) await service.init()

const base = `http://127.0.0.1:${port}`
async function req(path, opt = {}) {
  try {
    const r = await fetch(base + path, { signal: AbortSignal.timeout(6000), ...opt })
    const ct = r.headers.get('content-type') || ''
    let body = ct.includes('json') ? await r.json().catch(() => null) : await r.text()
    return { status: r.status, body, ct }
  } catch (e) { return { status: -1, body: null, err: e?.name + ':' + (e?.message || '') } }
}
const POST = data => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
const PATCH = data => ({ method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
const PUT = data => ({ method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })

try {
  // ============ A. 工作区缺失（空目录）============
  const ovEmpty = await req('/api/overview')
  check('E2E-01', '空工作区 overview 返回 200 且字段齐全',
    ovEmpty.status === 200 && ['studio', 'python', 'llm', 'candidates', 'openTasks', 'recentRuns', 'lastResult'].every(k => k in (ovEmpty.body || {})),
    `status=${ovEmpty.status} keys=${Object.keys(ovEmpty.body || {}).length}`)
  const cfgEmpty = await req('/api/config')
  check('E2E-02', '空工作区 config 返回 null（不崩溃）', cfgEmpty.status === 200 && cfgEmpty.body === null, `status=${cfgEmpty.status}`)

  writeFileSync(join(studio, 'config.json'), JSON.stringify({ paths: { workspace: './workspace' }, topic_scope: { sources: [], focus: [] }, content_spec: {}, reader_gate: { enabled: true } }, null, 2), 'utf8')

  // ============ B. API 契约 / 功能 ============
  const root = await req('/')
  check('E2E-03', 'GET / 返回 HTML 首页', root.status === 200 && root.ct.includes('text/html') && String(root.body).includes('<!doctype html>'), `status=${root.status}`)
  check('E2E-04', 'UI 无内联 onclick 且用事件委托', !/onclick=/.test(String(root.body)) && /addEventListener\('click'/.test(String(root.body)))

  const ov = await req('/api/overview')
  check('E2E-05', 'GET /api/overview 契约字段齐全', ov.status === 200 && Array.isArray(ov.body.recentRuns) && typeof ov.body.openTasks === 'number', `status=${ov.status}`)

  const files = await req('/api/state/files')
  check('E2E-06', 'GET /api/state/files 返回 files 数组', files.status === 200 && Array.isArray(files.body?.files), `status=${files.status}`)

  const putOk = await req('/api/state/candidates.json', PUT({ data: { date: '2026-11-23', items: [{ title: 'T1', source: 'S' }] } }))
  const getOk = await req('/api/state/candidates.json')
  check('E2E-07', 'PUT/GET /api/state/:name 往返一致', putOk.status === 200 && putOk.body?.written === true && getOk.body?.data?.items?.[0]?.title === 'T1', `put=${putOk.status} get=${getOk.status}`)

  const badState = await req('/api/state/..%2Fsecret.json')
  check('E2E-08', '读取白名单外 state 文件被拒绝', badState.status === 400 && !!badState.body?.error, `status=${badState.status} err=${badState.body?.error}`)

  const cfgGet = await req('/api/config')
  const cfgPatch = await req('/api/config', PATCH({ reader_gate: { enabled: false } }))
  const cfgAfter = await req('/api/config')
  check('E2E-09', 'GET/PATCH /api/config 合并更新', cfgGet.status === 200 && cfgPatch.status === 200 && cfgAfter.body?.reader_gate?.enabled === false && cfgAfter.body?.paths?.workspace === './workspace', `status=${cfgPatch.status}`)
  await req('/api/config', PATCH({ reader_gate: { enabled: true } }))

  // tasks CRUD（新增待办无专用 HTTP 路由，用 service.addTask 建任务后走 HTTP 读改）
  const t = await service.addTask({ title: 'QA 任务', instruction: 'x' })
  const tList = await req('/api/tasks')
  check('E2E-10', 'GET /api/tasks 返回任务数组', tList.status === 200 && Array.isArray(tList.body) && tList.body.some(x => x.id === t.id), `status=${tList.status}`)
  const tPatch = await req('/api/tasks/' + encodeURIComponent(t.id), PATCH({ status: 'done' }))
  check('E2E-11', 'PATCH /api/tasks/:id 更新状态', tPatch.status === 200 && tPatch.body?.status === 'done', `status=${tPatch.status}`)
  const tBad = await req('/api/tasks/no-such-id', PATCH({ status: 'done' }))
  check('E2E-12', '不存在待办 ID → 400', tBad.status === 400 && /不存在/.test(tBad.body?.error || ''), `status=${tBad.status} err=${tBad.body?.error}`)
  // 记录观察：POST /api/tasks 无专用路由，落到 GET 分支返回 200 列表（幂等，不新增）。
  const tPost = await req('/api/tasks', POST({ title: 'should-not-create' }))
  console.log(`      OBSERVE: POST /api/tasks -> ${tPost.status}（落 GET 分支，未新增）`)

  // workflows CRUD
  const wfList = await req('/api/workflows')
  check('E2E-13', 'GET /api/workflows 默认 4 条（含每日素材采集）', wfList.status === 200 && wfList.body?.length === 4 && wfList.body.some(w => w.id === 'daily-materials'), `count=${wfList.body?.length}`)
  const mat = await req('/api/materials')
  check('E2E-MAT-01', 'GET /api/materials 返回采集状态/信源/候选/归档', mat.status === 200 && Array.isArray(mat.body?.sources) && Array.isArray(mat.body?.history) && typeof mat.body?.service_ready === 'boolean', `sources=${mat.body?.sources?.length} history=${mat.body?.history?.length}`)
  const histOk = (mat.body?.history || []).every(r => r.date && r.archived_at && Array.isArray(r.items))
  const uiSrc = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
  check('E2E-MAT-04', '每日素材按天归档含完整条目且页面可展开查看', histOk && /viewMaterialDay/.test(uiSrc) && /materials\.jsonl/.test(uiSrc), `history=${mat.body?.history?.length}`)
  const matStart = await req('/api/materials/scan', POST({ force: true }))
  check('E2E-MAT-02', 'POST /api/materials/scan 返回 202 异步启动', matStart.status === 202 && matStart.body?.status === 'running', `status=${matStart.status}`)
  const matPoll = await req('/api/materials/scan')
  check('E2E-MAT-03', 'GET /api/materials/scan 返回运行状态结构', matPoll.status === 200 && typeof matPoll.body?.running === 'boolean', `running=${matPoll.body?.running}`)
  const wfNew = await req('/api/workflows', POST({
    id: 'qa-e2e-wf', name: 'QA E2E 工作流', enabled: false, trigger: { type: 'manual' },
    steps: [{ id: 'h', type: 'handoff', title: 'QA 交接 {{args.file}}', instruction: 'do' }],
  }))
  check('E2E-14', 'POST /api/workflows 新建', wfNew.status === 200 && wfNew.body?.id === 'qa-e2e-wf', `status=${wfNew.status}`)

  // workflow run（异步 202）
  const runResp = await req('/api/workflows/qa-e2e-wf/run', POST({ args: { file: 'a.html' } }))
  check('E2E-15', 'POST /api/workflows/:id/run 返回 202 + run_id', runResp.status === 202 && !!runResp.body?.run_id && runResp.body?.status === 'running', `status=${runResp.status}`)
  const runId = runResp.body?.run_id
  let runDetail = null
  for (let i = 0; i < 30; i++) {
    runDetail = await req('/api/runs/' + encodeURIComponent(runId || ''))
    if (runDetail.status === 200 && runDetail.body && runDetail.body.status !== 'running') break
    await new Promise(r => setTimeout(r, 100))
  }
  check('E2E-16', 'GET /api/runs/:id 返回终态 success', runDetail.status === 200 && runDetail.body?.status === 'success', `status=${runDetail.status} runStatus=${runDetail.body?.status}`)
  const runs = await req('/api/runs')
  check('E2E-17', 'GET /api/runs 含该运行记录', runs.status === 200 && runs.body?.some(r => r.run_id === runId), `count=${runs.body?.length}`)
  const tasksAfterRun = await service.listTasks('open')
  check('E2E-18', '工作流 handoff 生成待办', tasksAfterRun.some(t => t.title === 'QA 交接 a.html'))
  const run404 = await req('/api/runs/no-such-run-id')
  check('E2E-19', '不存在 run_id → 404', run404.status === 404 && !!run404.body?.error, `status=${run404.status}`)

  // ============ C. 边界 ============
  const badJson = await req('/api/workflows', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'this-is-not-json' })
  check('E2E-20', '非法 JSON body → 400', badJson.status === 400 && !!badJson.body?.error, `status=${badJson.status} err=${badJson.body?.error}`)

  const huge = 'x'.repeat(2_100_000)
  const hugeResp = await req('/api/workflows', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ blob: huge }) })
  check('E2E-21', '超大 body(>2MB) 被拒绝（实际 400，文档标 413）', [400, 413].includes(hugeResp.status), `status=${hugeResp.status} err=${hugeResp.err || hugeResp.body?.error}`)

  // 并发运行：用 delay 步骤让工作流保持 running
  await service.saveWorkflow({
    id: 'qa-e2e-slow', name: 'QA 慢工作流', enabled: false, trigger: { type: 'manual' },
    steps: [{ id: 'd', type: 'delay', ms: 1500 }, { id: 'h2', type: 'handoff', title: '慢流程完成', instruction: '' }],
  })
  const slow1 = await req('/api/workflows/qa-e2e-slow/run', POST({ args: {} }))
  await new Promise(r => setTimeout(r, 200))
  const slow2 = await req('/api/workflows/qa-e2e-slow/run', POST({ args: {} }))
  check('E2E-22', '并发运行 → 第二次 409', slow1.status === 202 && slow2.status === 409 && /正在运行/.test(slow2.body?.error || ''), `first=${slow1.status} second=${slow2.status}`)
  // 缺陷 D-02：运行中查询 run_id 应为 404（UI 轮询会误报）
  const during = await req('/api/runs/' + encodeURIComponent(slow1.body?.run_id || ''))
  console.log(`      OBSERVE(D-02): 运行中 GET /api/runs/:id -> ${during.status}（期望 200 running，实际见报告 D-02）`)

  const emptyRun = await req('/api/workflows/qa-e2e-wf/run', POST({ args: undefined }))
  check('E2E-23', '空参数运行不崩溃（返回 202）', emptyRun.status === 202, `status=${emptyRun.status}`)
  await new Promise(r => setTimeout(r, 400))

  // ============ D. 异常：CLI 失败 ============
  await service.saveWorkflow({
    id: 'qa-e2e-cli-fail', name: 'QA CLI 失败流程', enabled: false, trigger: { type: 'manual' },
    steps: [{ id: 'cli', type: 'cli', args: ['topics', 'list'] }],
  })
  const cliRun = await service.runWorkflow('qa-e2e-cli-fail', {}, 'manual')
  check('E2E-24', 'CLI(gzh.py 缺失) 失败 → status=failed 且记录 error', cliRun.status === 'failed' && !!cliRun.error, `status=${cliRun.status} err=${String(cliRun.error).slice(0, 80)}`)
  check('E2E-25', 'CLI 失败后服务仍可用', (await req('/api/overview')).status === 200)

  // ============ E. 安全：本机监听 ============
  check('E2E-26', '回环地址 HTTP 可达（本机监听）', base.includes('127.0.0.1') && ov.status === 200, `base=${base}`)

  for (const n of ['gzh-console', 'gzh-flows', 'gzh-flow-run', 'gzh-tasks', 'gzh-task-done', 'gzh-runs', 'gzh-materials'])
    check('E2E-CMD-' + n, '命令注册 ' + n, commands.has(n))

  // 清理
  for (const id of ['qa-e2e-wf', 'qa-e2e-slow', 'qa-e2e-cli-fail']) await service.deleteWorkflow(id).catch(() => {})
} finally {
  for (const d of disposers.slice().reverse()) { try { await d() } catch {} }
  console.log(`\n[qa-e2e-probe] ${pass} PASS / ${fail} FAIL`)
  process.exit(fail ? 1 : 0)
}
