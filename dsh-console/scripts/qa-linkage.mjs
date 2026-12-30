// QA：素材采集行业配置回显 + 素材↔成果双向关联与跳转接口/UI 契约。
// 隔离临时目录 + 随机端口；运行：node scripts/qa-linkage.mjs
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

const tmp = mkdtempSync(join(tmpdir(), 'gzh-console-linkage-'))
const studio = join(tmp, 'studio')
const agent = join(tmp, 'agent')
const state = join(studio, 'state')
const consoleDir = join(state, 'console')
mkdirSync(consoleDir, { recursive: true })
mkdirSync(agent, { recursive: true })

const cfg = {
  version: 1,
  topic_scope: {
    categories: ['AI工具', '职场效率', '商业趋势'],
    collection: { enabled_industries: ['AI工具', '职场效率'], include_keywords: ['Agent'], exclude_keywords: ['娱乐'] },
    sources: [
      { name: '本地投喂', type: 'file', path: 'inbox.md', enabled: true },
      { name: '关闭的 RSS', type: 'rss', url: 'https://example.invalid/rss', enabled: false },
    ],
  },
}
writeFileSync(join(studio, 'config.json'), JSON.stringify(cfg, null, 2), 'utf8')
const today = new Date().toISOString().slice(0, 10)
const candidates = {
  date: today,
  scanned: 5, deduped: 3, rejected_sources: 0,
  items: [
    { id: 'm001', title: 'Agent 工作流实践', category: 'AI工具', source_url: 'https://example.com/a', source: 'rss', angle: '落地' },
    { id: 'm002', title: '效率方法', category: '职场效率', source_url: 'https://example.com/b', source: 'rss', angle: '清单' },
  ],
}
writeFileSync(join(state, 'candidates.json'), JSON.stringify(candidates, null, 2), 'utf8')
writeFileSync(join(consoleDir, 'materials.jsonl'), JSON.stringify({
  date: '2026-12-28', archived_at: '2026-12-28T08:00:00.000Z', scanned: 1, deduped: 1,
  items: [{ id: 'old01', title: '旧素材一', category: '商业趋势', source_url: 'https://example.com/old' }],
}) + '\n', 'utf8')
writeFileSync(join(consoleDir, 'works.json'), JSON.stringify([
  {
    id: 'w-linked', title: 'Agent 工作流实践', stage: 'candidate', source: 'm001',
    material_ref: 'm001', source_url: 'https://example.com/a', material_title: 'Agent 工作流实践',
    gate: { q1: '', q2: '', q3: '', q4: '', status: 'pending' }, tags: [], history: [],
  },
  {
    id: 'w-legacy', title: '效率方法', stage: 'draft', source: 't015',
    gate: { q1: '', q2: '', q3: '', q4: '', status: 'pending' }, tags: [], history: [],
  },
], null, 2), 'utf8')

const port = await new Promise(res => {
  const s = createNetServer()
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) })
})
process.env.GZH_STUDIO_HOME = studio.replace(/\\/g, '/')
process.env.GZH_AGENT_HOME = agent.replace(/\\/g, '/')
process.env.GZH_CONSOLE_PORT = String(port)
process.env.GZH_CONSOLE_HOST = '127.0.0.1'
process.env.GZH_PYTHON = 'definitely-not-a-real-python-qa'

const modFile = join(tmp, 'console.mjs')
writeFileSync(modFile, readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8'), 'utf8')
const commands = new Map()
const disposers = []
let service = null
const ctx = {
  commands: { register: d => commands.set(d.name, d) },
  logger: { info: () => {}, error: () => {} },
  effect: fn => { const cleanup = fn(); if (typeof cleanup === 'function') disposers.push(cleanup) },
  on: () => () => {},
  provide: (k, v) => { if (k === 'gzhConsole') service = v },
}
const mod = await import(pathToFileURL(modFile).href + '?t=' + Date.now())
mod.apply(ctx, {})
for (let i = 0; i < 50 && !existsSync(join(consoleDir, 'workflows.json')); i++)
  await new Promise(r => setTimeout(r, 20))
if (service) await service.init()

const base = `http://127.0.0.1:${port}`
const req = async (p, opt = {}) => {
  const r = await fetch(base + p, { signal: AbortSignal.timeout(6000), ...opt })
  const ct = r.headers.get('content-type') || ''
  return { status: r.status, body: ct.includes('json') ? await r.json().catch(() => null) : await r.text() }
}
const POST = data => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
const PATCH = data => ({ method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })

try {
  const mat = await req('/api/materials')
  check('L-01', 'GET /api/materials 返回采集配置', mat.status === 200 && mat.body.collection?.enabled_industries?.length === 2)
  check('L-02', '采集配置含包含/排除关键词', mat.body.collection?.include_keywords?.[0] === 'Agent' && mat.body.collection?.exclude_keywords?.[0] === '娱乐')
  check('L-03', '采集配置回显行业全集', (mat.body.categories || []).length === 3)
  check('L-04', '信源启用状态回显', mat.body.sources?.length === 2 && mat.body.sources[0].enabled === true && mat.body.sources[1].enabled === false)

  const links = await req('/api/links')
  check('L-05', 'GET /api/links 返回双向索引', links.status === 200 && !!links.body.materialToWork && !!links.body.workToMaterial)
  check('L-06', 'materialToWork 命中显式关联', links.body.materialToWork?.m001 === 'w-linked')
  check('L-07', 'workToMaterial 命中显式关联', links.body.workToMaterial?.['w-linked'] === 'm001')
  check('L-08', '按标题交叉匹配旧成果', links.body.materialToWork?.m002 === 'w-legacy', JSON.stringify(links.body.materialToWork))
  check('L-09', '归档素材纳入索引', (links.body.materials || []).some(x => x.ref === 'old01'))

  const idem = await req('/api/works/from-material', POST({ material_id: 'm001' }))
  check('L-10', '从素材生成成果幂等', idem.status === 200 && idem.body.id === 'w-linked')
  const idem2 = await req('/api/works/from-material', POST({ material_id: 'm002' }))
  check('L-10b', '按标题匹配旧成果不重复创建', idem2.status === 200 && idem2.body.id === 'w-legacy')

  const created = await req('/api/works/from-material', POST({ material_id: 'old01' }))
  check('L-11', '从未关联归档素材生成成果', created.status === 200 && created.body.material_ref === 'old01' && created.body.material_title === '旧素材一' && created.body.source_url === 'https://example.com/old')
  const links2 = await req('/api/links')
  check('L-12', '新建成果进入双向索引', links2.body.materialToWork?.old01 === created.body.id && links2.body.workToMaterial?.[created.body.id] === 'old01')

  const patched = await req('/api/works/' + encodeURIComponent(created.body.id), PATCH({ summary: '测试摘要' }))
  check('L-13', '编辑成果保留素材关联字段', patched.status === 200 && patched.body.material_ref === 'old01' && patched.body.source_url === 'https://example.com/old' && patched.body.summary === '测试摘要')
  const works = await req('/api/works')
  check('L-14', '作品列表含素材关联字段', works.body.some(w => w.id === created.body.id && w.material_title === '旧素材一'))

  const cfgPatch = await req('/api/config', PATCH({
    topic_scope: {
      collection: { enabled_industries: ['AI工具'], include_keywords: ['Agent', '工作流'], exclude_keywords: ['娱乐'] },
      sources: [{ name: '本地投喂', type: 'file', path: 'inbox.md', enabled: false }],
    },
  }))
  check('L-15', 'PATCH /api/config 保存采集配置', cfgPatch.status === 200 && cfgPatch.body.config.topic_scope.collection.enabled_industries.length === 1)
  check('L-16', '配置保存不覆盖未提交字段', cfgPatch.body.config.topic_scope.categories.length === 3 && cfgPatch.body.config.topic_scope.sources[0].enabled === false)
  const mat2 = await req('/api/materials')
  check('L-17', '配置修改后 /api/materials 立即反映', mat2.body.collection.enabled_industries[0] === 'AI工具' && mat2.body.sources[0].enabled === false)

  const ui = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
  const uiChecks = [
    ['L-UI-01', '采集行业勾选控件', 'data-coll-cat'],
    ['L-UI-02', '信源开关控件', 'data-coll-src'],
    ['L-UI-03', '保存采集配置动作', 'saveCollectionConfig'],
    ['L-UI-04', '全选/清空行业动作', 'toggleAllIndustries'],
    ['L-UI-05', '素材到成果跳转按钮', '查看对应成果 ↗'],
    ['L-UI-06', '素材生成对应内容按钮', '生成对应内容'],
    ['L-UI-07', '成果到素材跳转按钮', '查看对应素材 ↗'],
    ['L-UI-08', 'goWork 动作', 'goWork:'],
    ['L-UI-09', 'goMaterial 动作', 'goMaterial:'],
    ['L-UI-10', 'createWorkFromMaterial 动作', 'createWorkFromMaterial:'],
    ['L-UI-11', '素材卡片关联标记', 'data-mat-ref'],
    ['L-UI-12', '作品详情显示对应素材', '对应素材'],
    ['L-UI-13', '前端刷新关联索引', "api('/links')"],
    ['L-UI-14', '采集配置面板标题', '采集配置 · 行业与关键词'],
  ]
  for (const [id, name, needle] of uiChecks) check(id, name, ui.includes(needle))

  check('L-SEC-01', '前端 URL 白名单防护', ui.includes("const safeUrl=u=>{const s=String(u||'');return (s.startsWith('http://')||s.startsWith('https://'))?s:''}"))
} finally {
  for (const d of disposers.slice().reverse()) { try { await d() } catch {} }
  console.log(`\n[qa-linkage] ${pass} PASS / ${fail} FAIL`)
  process.exit(fail ? 1 : 0)
}
