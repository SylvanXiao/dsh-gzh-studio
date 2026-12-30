// gzh-console — gzh-studio 的自动化工作流与可视化管理控制台（Host 侧）。
//
// 设计目标（用户需求）：
//   1) 从“只能敲命令”升级为“自动化工作流”：声明式流程 + 定时/手动触发 + 运行历史。
//   2) 有界面：内置零依赖本地 Web 控制台（看板 / 数据表 / 流程编辑 / 运行历史）。
//   3) 管理相关数据：统一读写 gzh-studio 的 state/*.json，与插件共享同一套数据。
//
// 契约：
//   - 零 npm 依赖，纯 Node 内置模块；build = copy（src/index.ts → lib/index.js）。
//   - 与 gzh-studio 插件读同一 GZH_STUDIO_HOME / GZH_AGENT_HOME，不改其运行逻辑。
//   - LLM 写作阶段仍由 DSH 会话里的 /gzh-pick 完成；本服务编排确定性阶段并生成“待办交接”，
//     绝不假装能脱离宿主模型凭空写稿（诚实自动化）。
//   - 所有操作只在此实现一次：agent 命令、定时任务、Web UI 都调用同一个 ConsoleService。
//
// 环境变量：
//   GZH_STUDIO_HOME   工作区目录（含 config.json 与 state/）；默认自动探测
//   GZH_AGENT_HOME    业务内核目录（含 gzh.py）；默认自动探测
//   GZH_CONSOLE_PORT  Web 控制台端口，默认 8787
//   GZH_CONSOLE_HOST  监听地址，默认 127.0.0.1（仅本机，商用请置于反向代理后）
//   GZH_PYTHON        Python 解释器，默认 python

import { createServer } from 'node:http'
import { readFile, writeFile, readdir, mkdir, appendFile, unlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'

const run = promisify(execFile)
const CommandDefinitionId = s => s

const ok = text => ({ kind: 'success', text })
const err = text => ({ kind: 'error', text })

// ---------- 路径解析（与 gzh-studio 插件一致：环境变量 → 存在性探测 → 相对回退） ----------
function firstExisting(paths) {
  return paths.find(p => p && existsSync(p))
}
function resolveHome(envKey, candidates) {
  if (process.env[envKey]) return resolve(process.env[envKey])
  const found = firstExisting(candidates)
  return found ? resolve(found) : resolve(candidates[candidates.length - 1] || '.')
}
const STUDIO = resolveHome('GZH_STUDIO_HOME', [
  'C:/Users/a/WorkBuddy/自媒体内容/内容生产',
  'C:/Users/Administrator/WorkBuddy/自媒体内容/内容生产',
  './studio',
])
const HOME = resolveHome('GZH_AGENT_HOME', [
  'D:/BaiduSyncdisk/project/gzh-agent',
  './gzh-agent',
])
const PYTHON = process.env.GZH_PYTHON || 'python'
const STATE = join(STUDIO, 'state')
const CONSOLE_DIR = join(STATE, 'console')
const WORKFLOWS_FILE = join(CONSOLE_DIR, 'workflows.json')
const RUNS_FILE = join(CONSOLE_DIR, 'runs.jsonl')
const TASKS_FILE = join(CONSOLE_DIR, 'tasks.json')
const WORKS_FILE = join(CONSOLE_DIR, 'works.json')
const MATERIALS_FILE = join(CONSOLE_DIR, 'materials.jsonl')
const CANDIDATES_FILE = join(STATE, 'candidates.json')
const PORT = Number(process.env.GZH_CONSOLE_PORT) || 8787
const HOST = process.env.GZH_CONSOLE_HOST || '127.0.0.1'

// ---------- 作品状态机：内容生产全流程在插件内闭环 ----------
// 阶段顺序即"下一步"推进方向；gate 阶段有放行校验（读者四问）。
const STAGES = [
  { key: 'candidate', label: '候选', hint: '从选题池采用或手动新建' },
  { key: 'writing', label: '写作中', hint: '正文可在此编辑／粘贴会话产出' },
  { key: 'draft', label: '已成稿', hint: '写作完成，准备体检' },
  { key: 'gate', label: '待门禁', hint: '体检通过，需回答读者四问' },
  { key: 'approved', label: '已放行', hint: '四问全通过，可发布' },
  { key: 'delivered', label: '已送达', hint: '发布完成，流程闭环' },
]
const STAGE_KEYS = STAGES.map(s => s.key)

// ---------- 工作流内置定义（首次运行时写入，用户可在界面编辑） ----------
const DEFAULT_WORKFLOWS = [
  {
    id: 'daily-scan',
    name: '每日选题池整理（本地）',
    description: '整理本地选题池的候选并交接写作待办；不会覆盖 gzh-studio 从 RSS／投喂源采集的每日素材候选。',
    enabled: true,
    trigger: { type: 'interval', hours: 24, runOnStart: false },
    steps: [
      { id: 'scan', type: 'cli', args: ['topics', 'list', '--days', '14', '--status', '候选'], store: 'topicsRaw', label: '拉取近 14 天候选选题' },
      { id: 'dedupe', type: 'cliBatchCheck', days: 14, dedupDays: 3, status: '候选', store: 'candidates', label: '只查候选选题，产出待写清单' },
      { id: 'handoff', type: 'handoff', title: '从候选中选一个开写', instruction: '在 DSH 会话敲 /gzh-topics 查看，再 /gzh-pick <编号>', label: '生成写作待办' },
    ],
  },
  {
    id: 'daily-materials',
    name: '每日写作素材采集',
    description: '从 gzh-studio 配置的 RSS／本地投喂源采集素材、批量查重、筛出候选并归档到「每日素材」；24 小时内已采集则自动跳过。',
    enabled: true,
    trigger: { type: 'interval', hours: 24, runOnStart: false },
    steps: [
      { id: 'scanMaterials', type: 'scanMaterials', label: '采集并归档每日写作素材' },
    ],
  },
  {
    id: 'result-watch',
    name: '成品完成监测与送达核对',
    description: '轮询 result.json，发现新成品时核对门禁状态并生成放行/送达待办。',
    enabled: false,
    trigger: { type: 'interval', minutes: 30, runOnStart: false },
    steps: [
      { id: 'readResult', type: 'readState', file: 'result.json', store: 'result', label: '读取最新成品结果' },
      { id: 'checkGate', type: 'gateCheck', label: '核对人工门禁状态' },
      { id: 'handoff', type: 'handoff', title: '核对成品门禁与送达', instruction: '敲 /gzh-status 与 /gzh-gate 确认四问已放行后再发布', label: '生成放行待办' },
    ],
  },
  {
    id: 'review-article',
    name: '成稿体检',
    description: '对指定文章运行内核 review 体检，结果写入运行日志。',
    enabled: false,
    trigger: { type: 'manual' },
    steps: [
      { id: 'review', type: 'cli', args: ['review', '{{args.file}}'], store: 'review', label: '运行成稿体检' },
    ],
  },
]

// ---------- 工具 ----------
async function readJson(path, fallback) {
  try { return JSON.parse(await readFile(path, 'utf8')) } catch { return fallback }
}
async function writeJson(path, data) {
  await mkdir(join(path, '..'), { recursive: true }).catch(() => {})
  await writeFile(path, JSON.stringify(data, null, 2), 'utf8')
}
async function ensureDirs() {
  await mkdir(STATE, { recursive: true })
  await mkdir(CONSOLE_DIR, { recursive: true })
}
async function ensureWorkflows() {
  await ensureDirs()
  if (!existsSync(WORKFLOWS_FILE)) await writeJson(WORKFLOWS_FILE, DEFAULT_WORKFLOWS)
  else {
    // 迁移已有配置：补上每日素材采集，并移除会覆盖真实素材候选的旧写回步骤。
    const wfs = await readJson(WORKFLOWS_FILE, [])
    if (Array.isArray(wfs)) {
      let changed = false
      for (const wf of wfs) {
        if (wf.id === 'daily-scan') {
          const before = (wf.steps || []).length
          wf.steps = (wf.steps || []).filter(s => !(s.type === 'writeState' && s.file === 'candidates.json'))
          if (wf.steps.length !== before) changed = true
        }
      }
      if (!wfs.some(w => w.id === 'daily-materials')) {
        wfs.push(DEFAULT_WORKFLOWS.find(w => w.id === 'daily-materials'))
        changed = true
      }
      if (changed) await writeJson(WORKFLOWS_FILE, wfs)
    }
  }
  if (!existsSync(TASKS_FILE)) await writeJson(TASKS_FILE, [])
  if (!existsSync(WORKS_FILE)) await writeJson(WORKS_FILE, [])
}
function stateFile(name) {
  const allowed = ['candidates.json', 'result.json', 'pipeline.json', 'progress.json',
    'delivery.json', 'reader_gate.json', 'selfcheck.json', 'plugin.json', 'last_scan.json',
    'last_session.json', 'acceptance.json']
  if (!allowed.includes(name)) throw new Error('不允许读取该 state 文件：' + name)
  return join(STATE, name)
}
function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function template(str, vars) {
  return String(str).replace(/\{\{([\w.]+)\}\}/g, (_, k) => {
    const v = k.split('.').reduce((o, part) => o?.[part], vars)
    return v === undefined ? '' : String(v)
  })
}

// ---------- ConsoleService：所有操作的唯一实现 ----------
export class ConsoleService {
  constructor(ctx) {
    this.ctx = ctx
    this.running = new Map()
    this.runIndex = new Map()
    this.liveRuns = new Map()
    this.timers = []
    this.clients = new Set()
    this.materialScan = { running: false, result: null, error: null }
  }

  async init() {
    await ensureWorkflows()
    this.loadScheduler()
    this.startMaterialArchiver()
  }

  dispose() {
    for (const t of this.timers) { try { t() } catch {} }
    this.timers.length = 0
    for (const res of this.clients) { try { res.end() } catch {} }
    this.clients.clear()
  }

  // ---- 数据管理 ----
  async overview() {
    const sc = await readJson(join(STATE, 'selfcheck.json'), null)
    const cand = await readJson(join(STATE, 'candidates.json'), null)
    const result = await readJson(join(STATE, 'result.json'), null)
    const gate = await readJson(join(STATE, 'reader_gate.json'), null)
    const delivery = await readJson(join(STATE, 'delivery.json'), null)
    const plugin = await readJson(join(STATE, 'plugin.json'), null)
    const runs = await this.listRuns(5)
    const tasks = await this.listTasks('open')
    return {
      at: new Date().toISOString(),
      studio: STUDIO, engine: HOME,
      pluginActive: !!plugin?.loaded_at || !!sc?.plugin_active,
      llm: sc?.llm || (plugin?.llm_at_load ? '已就绪' : '未检测'),
      python: sc?.python || '未检测',
      configOk: sc?.config?.ok !== false,
      lastScan: sc?.last_scan || null,
      candidates: (cand?.items || []).length,
      candidateError: cand?.error || null,
      delivery: { enabled: sc?.delivery_enabled !== false, today: delivery?.date === localDay() ? delivery?.count || 0 : 0 },
      lastResult: result ? {
        title: result.title, pass: result.pass, finished_at: result.finished_at,
        reader_gate: result.reader_gate, output: result.output, last_error: result.last_error,
      } : null,
      gate: gate ? { status: gate.status, answered_at: gate.answered_at, title: gate.title } : null,
      openTasks: tasks.length,
      recentRuns: runs,
    }
  }

  // ---- 数据统计：作品流转、门禁质量、运行成功率、近 7 天趋势 ----
  // ---- 每日写作素材：复用 gzh-studio 的采集服务 + 按次归档 ----
  scanService() {
    try {
      const svc = typeof this.ctx?.get === 'function' ? this.ctx.get('gzh.scan') : null
      return svc?.scan ? svc : null
    } catch { return null }
  }

  async listMaterialDays(limit = 30) {
    const raw = await readFile(MATERIALS_FILE, 'utf8').catch(() => '')
    return raw.split('\n').map(x => x.trim()).filter(Boolean)
      .map(line => { try { return JSON.parse(line) } catch { return null } })
      .filter(Boolean).reverse().slice(0, limit)
  }

  async archiveMaterials(cand, last) {
    if (!cand || !cand.date) return false
    const days = await this.listMaterialDays(1000)
    const signature = JSON.stringify({
      date: cand.date, scanned: cand.scanned, deduped: cand.deduped,
      error: cand.error || null, items: (cand.items || []).map(i => [i.title, i.source_url]),
    })
    if (days[0]?.signature === signature) return false
    await appendFile(MATERIALS_FILE, JSON.stringify({
      date: cand.date, archived_at: new Date().toISOString(),
      scanned: cand.scanned ?? null, deduped: cand.deduped ?? null,
      error: cand.error || null, warning: cand.warning || null,
      rejected_sources: cand.rejected_sources ?? 0,
      last_scan_at: last?.at || null,
      items: cand.items || [], signature,
    }) + '\n', 'utf8')
    return true
  }

  startMaterialArchiver() {
    const tick = async () => {
      try {
        const [cand, last] = await Promise.all([
          readJson(join(STATE, 'candidates.json'), null),
          readJson(join(STATE, 'last_scan.json'), null),
        ])
        await this.archiveMaterials(cand, last)
      } catch {}
    }
    const h = setInterval(tick, 10 * 60_000)
    h.unref?.()
    this.timers.push(() => clearInterval(h))
    tick()
  }

  async materials() {
    const [cand, lastScan, archive, cfg] = await Promise.all([
      readJson(CANDIDATES_FILE, null),
      readJson(join(STATE, 'last_scan.json'), null),
      this.listMaterialDays(),
      this.config(),
    ])
    const ts = cfg?.topic_scope || {}
    const sources = Array.isArray(ts.sources) ? ts.sources : []
    const coll = ts.collection || {}
    const collection = {
      enabled_industries: Array.isArray(coll.enabled_industries) ? coll.enabled_industries : (Array.isArray(ts.categories) ? ts.categories : []),
      include_keywords: Array.isArray(coll.include_keywords) ? coll.include_keywords : [],
      exclude_keywords: Array.isArray(coll.exclude_keywords) ? coll.exclude_keywords : [],
    }
    return {
      generated_at: new Date().toISOString(),
      interval_hours: Number(process.env.GZH_SCAN_INTERVAL_HOURS) || 24,
      service_ready: !!this.scanService(),
      last_scan: lastScan,
      collection,
      categories: Array.isArray(ts.categories) ? ts.categories : [],
      sources: sources.map(s => ({
        ...s,
        name: s.name || s.type || s.kind || '',
        type: s.type || s.kind || '',
        target: s.path || s.url || s.file || '',
        enabled: s.enabled !== false,
      })),
      candidates: cand,
      history: archive.map(({ signature, ...rest }) => rest),
    }
  }

  // ---- 素材↔成果双向关联索引 ----
  // 素材 ref：条目 id 优先，缺失时按当日顺序生成 item-N（1 起）；
  // 同时按 source_url / title 交叉匹配，兼容旧 work.source（如 t015、result:...）。
  async linkIndex() {
    const [works, cand, days] = await Promise.all([
      this.listWorks(),
      readJson(CANDIDATES_FILE, null),
      this.listMaterialDays(1000),
    ])
    const materials = []
    const byKey = new Map()
    const addKey = (key, entry) => { if (key && !byKey.has(key)) byKey.set(key, entry) }
    const push = (item, idx, date, day, origin) => {
      const ref = item?.id || ('item-' + (idx + 1))
      const title = String(item?.title || '').trim()
      const url = String(item?.source_url || '').trim()
      const entry = {
        ref, title, source_url: url, source: item?.source || '',
        category: item?.category || '', date: date || '', day, origin,
      }
      materials.push(entry)
      addKey(ref, entry)
      if (url) addKey('url:' + url, entry)
      if (title) addKey('title:' + title.toLowerCase(), entry)
      return entry
    }
    for (const [i, it] of (cand?.items || []).entries()) push(it, i, cand?.date || '', null, 'candidates')
    for (const [di, day] of days.entries()) {
      for (const [i, it] of (day.items || []).entries()) {
        const ref = it?.id || ('item-' + (i + 1))
        if (!byKey.has(ref)) push(it, i, day.date || '', di, 'archive')
      }
    }
    const materialToWork = {}
    const workToMaterial = {}
    const norm = s => String(s || '').trim().toLowerCase()
    for (const w of works) {
      const keys = []
      if (w.material_ref) keys.push(String(w.material_ref).trim())
      if (w.source && !String(w.source).startsWith('result:')) keys.push(String(w.source).trim())
      if (w.source_url) keys.push('url:' + String(w.source_url).trim())
      if (w.material_title) keys.push('title:' + norm(w.material_title))
      if (w.title) keys.push('title:' + norm(w.title))
      let hit = null
      for (const k of keys) { if (byKey.has(k)) { hit = byKey.get(k); break } }
      if (hit) {
        workToMaterial[w.id] = hit.ref
        if (!materialToWork[hit.ref]) materialToWork[hit.ref] = w.id
      }
    }
    return { generated_at: new Date().toISOString(), materialToWork, workToMaterial, materials }
  }

  // 从某条素材一键创建关联成果（幂等：已有关联则直接返回）。
  async createWorkFromMaterial(data = {}) {
    const ref = String(data.material_id || data.ref || data.material_ref || '').trim()
    const links = await this.linkIndex()
    if (ref && links.materialToWork[ref]) {
      const existing = (await this.listWorks()).find(x => x.id === links.materialToWork[ref])
      if (existing) return existing
    }
    const mat = (links.materials || []).find(x => x.ref === ref)
    if (!mat && !data.title) throw new Error('素材不存在：' + (ref || '(空)'))
    const title = String(data.title || mat?.title || '').trim()
    if (!title) throw new Error('素材标题为空，无法创建成果')
    const now = new Date().toISOString()
    const w = {
      id: 'w-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      title, stage: 'candidate',
      source: ref || data.source || '',
      material_ref: ref || mat?.ref || '',
      source_url: String(data.source_url || mat?.source_url || ''),
      material_title: String(data.material_title || mat?.title || title),
      summary: '', body: '',
      gate: { q1: '', q2: '', q3: '', q4: '', status: 'pending' },
      tags: mat?.category ? [mat.category] : [],
      created_at: now, updated_at: now,
      history: [{ to: 'candidate', at: now, note: '从素材创建' + (ref ? ' ' + ref : '') }],
    }
    const list = await this.listWorks()
    list.unshift(w)
    await writeJson(WORKS_FILE, list)
    return w
  }

  async scanMaterials(force = true) {
    const svc = this.scanService()
    if (!svc) throw new Error('gzh-studio 的 gzh.scan 服务未就绪：请确认 gzh-studio 插件已启用')
    const result = force && typeof svc.scanNow === 'function'
      ? await svc.scanNow()
      : { ran: await svc.scan(force) }
    const [cand, last] = await Promise.all([
      readJson(join(STATE, 'candidates.json'), null),
      readJson(join(STATE, 'last_scan.json'), null),
    ])
    await this.archiveMaterials(cand, last)
    return { ...result, candidates: cand, last_scan: last }
  }

  startMaterialScan(force = true) {
    if (this.materialScan?.running) return { status: 'running' }
    this.materialScan = { running: true, result: null, error: null, started_at: new Date().toISOString() }
    ;(async () => {
      try { this.materialScan.result = await this.scanMaterials(force) }
      catch (e) { this.materialScan.error = e?.message || String(e) }
      finally { this.materialScan.running = false; this.materialScan.finished_at = new Date().toISOString() }
    })().catch(() => {})
    return { status: 'running' }
  }

  materialScanStatus() {
    return this.materialScan || { running: false, result: null, error: null }
  }

  async stats() {
    const [works, runs, tasks, cand] = await Promise.all([
      this.listWorks(), this.listRuns(10000), this.listTasks(), readJson(join(STATE, 'candidates.json'), null),
    ])
    const r1 = n => Math.round(n * 10) / 10
    const dayOf = iso => {
      if (!iso) return ''
      const d = new Date(iso)
      return Number.isNaN(d.getTime()) ? String(iso).slice(0, 10) : localDay(d)
    }
    const last7 = () => Array.from({ length: 7 }, (_, i) => {
      const d = new Date(); d.setDate(d.getDate() - (6 - i))
      return localDay(d)
    })

    const byStage = {}
    for (const s of STAGE_KEYS) byStage[s] = 0
    let needsRevision = 0, gateApproved = 0
    const cycles = []
    const daily = last7().map(date => ({ date, created: 0, advanced: 0 }))
    const dayMap = new Map(daily.map(x => [x.date, x]))
    for (const w of works) {
      if (byStage[w.stage] !== undefined) byStage[w.stage]++
      if (w.gate?.status === 'needs_revision') needsRevision++
      if (w.gate?.status === 'approved') gateApproved++
      const cd = dayOf(w.created_at)
      if (dayMap.has(cd)) dayMap.get(cd).created++
      // 只有带 from 的 history 条目才是"推进"，创建/导入条目不计入。
      for (const h of (w.history || [])) {
        if (!h.from) continue
        const hd = dayOf(h.at)
        if (dayMap.has(hd)) dayMap.get(hd).advanced++
      }
      if (w.stage === 'delivered') {
        const end = (w.history || []).slice().reverse().find(h => h.to === 'delivered')?.at || w.updated_at
        const ms = new Date(end).getTime() - new Date(w.created_at).getTime()
        if (Number.isFinite(ms) && ms >= 0) cycles.push(ms / 3600000)
      }
    }
    const total = works.length, delivered = byStage.delivered || 0

    const runsStat = { total: runs.length, success: 0, failed: 0, running: 0, byWorkflow: {}, last7Days: last7().map(date => ({ date, total: 0, success: 0, failed: 0 })) }
    const rdayMap = new Map(runsStat.last7Days.map(x => [x.date, x]))
    for (const r of runs) {
      const st = r.status
      if (st === 'success') runsStat.success++
      else if (st === 'failed') runsStat.failed++
      else if (st === 'running') runsStat.running++
      const key = r.workflow_id || r.workflow || 'unknown'
      const item = runsStat.byWorkflow[key] || { id: key, name: r.workflow || key, total: 0, success: 0, failed: 0 }
      item.total++
      if (st === 'success') item.success++
      if (st === 'failed') item.failed++
      runsStat.byWorkflow[key] = item
      const rd = dayOf(r.started_at)
      if (rdayMap.has(rd)) {
        rdayMap.get(rd).total++
        if (st === 'success') rdayMap.get(rd).success++
        if (st === 'failed') rdayMap.get(rd).failed++
      }
    }
    runsStat.byWorkflow = Object.values(runsStat.byWorkflow).sort((a, b) => b.total - a.total)
    runsStat.successRate = runsStat.total ? r1(runsStat.success / runsStat.total * 100) : 0

    const open = tasks.filter(t => t.status === 'open').length
    const done = tasks.filter(t => t.status === 'done').length
    return {
      generated_at: new Date().toISOString(),
      works: {
        total, byStage, delivered,
        conversionRate: total ? r1(delivered / total * 100) : 0,
        needsRevision, gateApproved,
        avgCycleHours: cycles.length ? r1(cycles.reduce((a, b) => a + b, 0) / cycles.length) : null,
      },
      runs: runsStat,
      tasks: { total: tasks.length, open, done },
      candidates: { count: (cand?.items || []).length, latestDate: cand?.date || null },
      daily,
    }
  }

  async stateFiles() {
    const files = []
    for (const f of (await readdir(STATE).catch(() => []))) {
      if (!f.endsWith('.json')) continue
      let size = 0
      try { size = (await readFile(join(STATE, f))).length } catch {}
      files.push({ name: f, size, path: join(STATE, f) })
    }
    return files.sort((a, b) => a.name.localeCompare(b.name))
  }

  async readState(name) {
    return { name, data: await readJson(stateFile(name), null) }
  }

  async writeState(name, data) {
    const path = stateFile(name)
    await writeJson(path, data)
    return { name, written: true }
  }

  async config() {
    return readJson(join(STUDIO, 'config.json'), null)
  }

  async updateConfig(patch) {
    const cfg = await this.config()
    if (!cfg) throw new Error('config.json 不存在或无法解析')
    const merged = deepMerge(cfg, patch)
    await writeJson(join(STUDIO, 'config.json'), merged)
    return merged
  }

  // ---- 待办任务 ----
  async listTasks(status = 'all') {
    const tasks = await readJson(TASKS_FILE, [])
    return status === 'all' ? tasks : tasks.filter(t => t.status === status)
  }
  // 同一标题 + 工作流的开放待办只保留一条：定时任务天天跑也不会堆重复待办。
  async upsertTask(task) {
    const tasks = await readJson(TASKS_FILE, [])
    const i = tasks.findIndex(x => x.status === 'open' && x.title === task.title && x.workflow_id === task.workflow_id)
    if (i >= 0) {
      tasks[i] = { ...tasks[i], instruction: task.instruction, run_id: task.run_id, updated_at: new Date().toISOString() }
      await writeJson(TASKS_FILE, tasks)
      return tasks[i]
    }
    const t = { id: randomUUID(), status: 'open', created_at: new Date().toISOString(), ...task }
    tasks.unshift(t)
    await writeJson(TASKS_FILE, tasks)
    return t
  }
  async addTask(task) {
    const tasks = await readJson(TASKS_FILE, [])
    const t = { id: randomUUID(), status: 'open', created_at: new Date().toISOString(), ...task }
    tasks.unshift(t)
    await writeJson(TASKS_FILE, tasks)
    return t
  }
  async updateTask(id, patch) {
    const tasks = await readJson(TASKS_FILE, [])
    const i = tasks.findIndex(t => t.id === id)
    if (i < 0) throw new Error('待办不存在：' + id)
    tasks[i] = { ...tasks[i], ...patch, updated_at: new Date().toISOString() }
    await writeJson(TASKS_FILE, tasks)
    return tasks[i]
  }
  async removeTask(id) {
    const tasks = await readJson(TASKS_FILE, [])
    const next = tasks.filter(t => t.id !== id)
    await writeJson(TASKS_FILE, next)
    return { removed: true }
  }

  // ---- 作品库：内容生产全流程（点开查看 / 编辑 / 推进下一步） ----
  async listWorks() {
    return readJson(WORKS_FILE, [])
  }
  async getWork(id) {
    const w = (await this.listWorks()).find(x => x.id === id)
    if (!w) throw new Error('作品不存在：' + id)
    return w
  }
  async saveWork(data) {
    const list = await this.listWorks()
    const now = new Date().toISOString()
    if (!data.id) {
      const w = {
        id: 'w-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
        title: data.title || '未命名作品', stage: STAGE_KEYS.includes(data.stage) ? data.stage : 'candidate',
        source: data.source || '', summary: data.summary || '', body: data.body || '',
        material_ref: data.material_ref || '', source_url: data.source_url || '', material_title: data.material_title || '',
        gate: data.gate || { q1: '', q2: '', q3: '', q4: '', status: 'pending' },
        tags: data.tags || [], created_at: now, updated_at: now,
        history: [{ to: data.stage || 'candidate', at: now, note: '创建作品' }],
      }
      list.unshift(w)
      await writeJson(WORKS_FILE, list)
      return w
    }
    const i = list.findIndex(x => x.id === data.id)
    if (i < 0) throw new Error('作品不存在：' + data.id)
    // 只允许编辑内容字段，不允许直接篡改 stage（推进必须走 advance）。
    const editable = ['title', 'source', 'summary', 'body', 'gate', 'tags', 'material_ref', 'source_url', 'material_title']
    const next = { ...list[i] }
    for (const k of editable) if (data[k] !== undefined) next[k] = data[k]
    next.updated_at = now
    list[i] = next
    await writeJson(WORKS_FILE, list)
    return next
  }
  async deleteWork(id) {
    const list = (await this.listWorks()).filter(x => x.id !== id)
    await writeJson(WORKS_FILE, list)
    return { removed: true }
  }
  // 推进到下一阶段；gate→approved 需读者四问全部回答且无否定。
  async advanceWork(id) {
    const list = await this.listWorks()
    const i = list.findIndex(x => x.id === id)
    if (i < 0) throw new Error('作品不存在：' + id)
    const w = { ...list[i] }
    const cur = STAGE_KEYS.indexOf(w.stage)
    if (cur < 0) throw new Error('作品阶段异常：' + w.stage)
    if (cur === STAGE_KEYS.length - 1) return { work: w, advanced: false, message: '已在最后阶段（已送达）' }
    if (w.stage === 'gate') {
      const g = w.gate || {}
      const answers = [g.q1, g.q2, g.q3, g.q4].map(a => String(a || '').trim())
      if (answers.some(a => !a)) throw new Error('读者四问未答全，不能放行（q1–q4 都要填）')
      if (answers.some(a => /^(否|不确定|不|no|n\b)/iu.test(a))) {
        w.gate = { ...g, status: 'needs_revision' }
        list[i] = w
        await writeJson(WORKS_FILE, list)
        throw new Error('有四问答「否／不确定」，已标记需改稿，不能放行')
      }
      w.gate = { ...g, status: 'approved' }
    }
    const to = STAGE_KEYS[cur + 1]
    const now = new Date().toISOString()
    w.stage = to
    w.updated_at = now
    w.history = [...(w.history || []), { from: STAGE_KEYS[cur], to, at: now, note: '推进到' + (STAGES.find(s => s.key === to)?.label || to) }]
    list[i] = w
    await writeJson(WORKS_FILE, list)
    return { work: w, advanced: true, message: '已推进到「' + (STAGES.find(s => s.key === to)?.label || to) + '」' }
  }
  // 从现有候选/成品一次性导入为作品（幂等：按 source 去重）。
  async seedWorks() {
    const list = await this.listWorks()
    const seen = new Set(list.map(x => x.source).filter(Boolean))
    let added = 0
    const cand = await readJson(join(STATE, 'candidates.json'), null)
    for (const it of (cand?.items || [])) {
      const src = it.id || ''
      if (src && seen.has(src)) continue
      const now = new Date().toISOString()
      list.unshift({
        id: 'w-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
        title: it.title || '未命名选题', stage: 'candidate', source: src,
        material_ref: it.id || '', source_url: it.source_url || '', material_title: it.title || '',
        summary: '', body: '', gate: { q1: '', q2: '', q3: '', q4: '', status: 'pending' },
        tags: it.category ? [it.category] : [], created_at: now, updated_at: now,
        history: [{ to: 'candidate', at: now, note: '从候选导入' + (src ? ' ' + src : '') }],
      })
      if (src) seen.add(src)
      added++
    }
    const result = await readJson(join(STATE, 'result.json'), null)
    const src = result ? 'result:' + (result.finished_at || '') : ''
    if (result?.title && src && !seen.has(src)) {
      const now = new Date().toISOString()
      list.unshift({
        id: 'w-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
        title: result.title, stage: result.pass ? 'gate' : 'draft', source: src,
        summary: '从既有成品导入（体检' + (result.pass ? '通过' : '未通过') + '）',
        body: result.output ? ('成品文件：' + result.output + '\n\n（这是既有成品的文件路径。可在此编辑正文，或粘贴会话产出。）') : '',
        gate: { q1: '', q2: '', q3: '', q4: '', status: 'pending' }, tags: [],
        created_at: now, updated_at: now, history: [{ to: result.pass ? 'gate' : 'draft', at: now, note: '从既有成品导入' }],
      })
      added++
    }
    if (added) await writeJson(WORKS_FILE, list)
    return { added, total: list.length }
  }

  // ---- 工作流 CRUD ----
  async listWorkflows() {
    return readJson(WORKFLOWS_FILE, [])
  }
  async getWorkflow(id) {
    const wf = (await this.listWorkflows()).find(w => w.id === id)
    if (!wf) throw new Error('工作流不存在：' + id)
    return wf
  }
  async saveWorkflow(wf) {
    const list = await readJson(WORKFLOWS_FILE, [])
    if (!wf.id) wf.id = 'wf-' + Date.now().toString(36)
    const i = list.findIndex(w => w.id === wf.id)
    if (i >= 0) list[i] = wf; else list.push(wf)
    await writeJson(WORKFLOWS_FILE, list)
    this.loadScheduler()
    return wf
  }
  async deleteWorkflow(id) {
    const list = (await readJson(WORKFLOWS_FILE, [])).filter(w => w.id !== id)
    await writeJson(WORKFLOWS_FILE, list)
    this.loadScheduler()
    return { removed: true }
  }

  // ---- 运行历史 ----
  async listRuns(limit = 50) {
    const text = await readFile(RUNS_FILE, 'utf8').catch(() => '')
    return text.split('\n').filter(Boolean).slice(-limit).reverse()
      .map(line => { try { return JSON.parse(line) } catch { return null } }).filter(Boolean)
  }
  async appendRun(run) {
    this.runIndex.set(run.run_id, run)
    await appendFile(RUNS_FILE, JSON.stringify(run) + '\n', 'utf8')
  }
  async getRun(run_id) {
    // D-02 修复：运行中的记录尚未落盘，先从 liveRuns 返回实时快照，避免 404 中断 UI 轮询。
    const live = this.liveRuns?.get(run_id)
    if (live) return live
    return this.runIndex.get(run_id) || (await this.listRuns(1000)).find(r => r.run_id === run_id) || null
  }

  // ---- 工作流执行引擎 ----
  async runWorkflow(id, args = {}, trigger = 'manual', runId = randomUUID()) {
    const wf = await this.getWorkflow(id)
    if (this.running.has(id)) return { run_id: null, status: 'already_running', message: '该工作流正在运行' }
    const run_id = runId
    const started = new Date().toISOString()
    const record = { run_id, workflow_id: id, workflow: wf.name, trigger, started_at: started, status: 'running', steps: [] }
    this.running.set(id, run_id)
    this.liveRuns.set(run_id, record) // D-02：立刻登记，供轮询查询
    let ctxVars = { args, run_id, workflow_id: id, date: localDay() }
    try {
      for (const step of wf.steps || []) {
        const stepLog = { id: step.id, label: step.label || step.type, started_at: new Date().toISOString(), status: 'running' }
        record.steps.push(stepLog)
        try {
          const result = await this.execStep(step, ctxVars)
          ctxVars = { ...ctxVars, ...(result?.vars || {}), last: result?.value }
          stepLog.status = 'ok'
          stepLog.value = summarize(result?.value)
          if (result?.message) stepLog.message = result.message
        } catch (e) {
          stepLog.status = 'error'
          stepLog.message = e?.message || String(e)
          if (step.optional) {
            stepLog.status = 'skipped'
          } else {
            throw e
          }
        } finally {
          stepLog.finished_at = new Date().toISOString()
        }
      }
      record.status = 'success'
    } catch (e) {
      record.status = 'failed'
      record.error = e?.message || String(e)
    } finally {
      record.finished_at = new Date().toISOString()
      this.running.delete(id)
      this.liveRuns.delete(run_id)
      await this.appendRun(record).catch(() => {})
    }
    return { run_id, status: record.status, error: record.error }
  }

  async execStep(step, vars) {
    switch (step.type) {
      case 'cli': {
        const args = (step.args || []).map(a => template(a, vars))
        const r = await this.cli(args)
        return { value: r, vars: { [step.store || 'cli']: tryJson(r) } }
      }
      case 'cliBatchCheck': {
        const listArgs = ['topics', 'list', '--days', String(step.days || 14)]
        if (step.status) listArgs.push('--status', String(step.status))
        const items = extractTopics(await this.cli(listArgs))
        // 只处理指定状态（如"候选"）；已发的仍参与 check-batch 查重避免重发，但不列入候选。
        const eligible = step.status ? items.filter(x => !x.status || x.status === step.status) : items
        const picked = eligible.slice(0, step.limit || 6)
        const titles = picked.map(x => x.title)
        if (!titles.length) return { value: { items: [], note: '没有可查重的选题' }, vars: { [step.store || 'candidates']: [] } }
        const tmp = join(CONSOLE_DIR, '_batch_titles.json')
        await writeJson(tmp, titles)
        // 查重窗口默认收窄到 dedupDays(3)：内核 find_duplicates 会把标题与选题池中的
        // 自身条目比对（similarity=1.0），窗口过大时候选会被自己判为重复而全部过滤。
        // 小窗口只抓近期真正重发的内容；可用 step.dedupDays 覆盖。
        const checked = tryJson(await this.cli(['topics', 'check-batch', '--file', tmp, '--days', String(step.dedupDays || 3)]))
        const results = Array.isArray(checked?.results) ? checked.results : []
        const candidates = picked.map((item, i) => ({
          id: item.id || '',
          title: item.title,
          source: item.source || item.category || '',
          duplicate: !!results[i]?.duplicate,
        })).filter(c => !c.duplicate)
        return { value: { scanned: titles.length, candidates: candidates.length }, vars: { [step.store || 'candidates']: { date: localDay(), scanned: titles.length, deduped: candidates.length, items: candidates } } }
      }
      case 'readState': {
        const data = await readJson(stateFile(step.file), null)
        return { value: data, vars: { [step.store || 'state']: data } }
      }
      case 'writeState': {
        const data = step.inline !== undefined ? step.inline : vars[step.from]
        if (data === undefined) throw new Error('writeState 缺数据源：' + (step.from || 'inline'))
        await writeJson(stateFile(step.file), data)
        return { value: { file: step.file, written: true } }
      }
      case 'gateCheck': {
        const result = vars.result || await readJson(join(STATE, 'result.json'), null)
        const gate = await readJson(join(STATE, 'reader_gate.json'), null)
        const bound = gate?.finished_at === result?.finished_at
        return { value: { gate: gate?.status || 'none', bound, pass: result?.pass }, vars: { gate: { ...gate, bound } } }
      }
      case 'handoff': {
        const task = await this.upsertTask({
          title: template(step.title || '待办', vars),
          instruction: template(step.instruction || '', vars),
          workflow_id: vars.workflow_id || '',
          run_id: vars.run_id || '',
        })
        return { value: { task_id: task.id }, message: '已生成待办：' + task.title }
      }
      case 'notify': {
        this.ctx.logger?.info?.('[gzh-console] ' + template(step.message || '', vars))
        return { value: { notified: true } }
      }
      case 'delay': {
        await new Promise(r => setTimeout(r, Math.min(Number(step.ms) || 0, 60000)))
        return { value: { delayed: step.ms } }
      }
      case 'scanMaterials': {
        const r = await this.scanMaterials(false)
        const n = (r.candidates?.items || []).length
        return {
          value: { ran: r.ran, candidates: n, error: r.candidates?.error || null },
          message: r.ran === false ? '未到采集时间，沿用上次结果（当前 ' + n + ' 条）' : '采集完成，候选 ' + n + ' 条',
        }
      }
      default:
        throw new Error('未知步骤类型：' + step.type)
    }
  }

  async cli(args) {
    const r = await run(PYTHON, ['gzh.py', ...args], {
      cwd: HOME, encoding: 'utf8', windowsHide: true, timeout: 120_000,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    })
    return (r.stdout || '').trim()
  }

  // ---- 调度器 ----
  loadScheduler() {
    for (const t of this.timers) { try { t() } catch {} }
    this.timers.length = 0
    this.listWorkflows().then(wfs => {
      for (const wf of wfs || []) {
        const tr = wf.trigger
        if (!wf.enabled || !tr) continue
        if (tr.type === 'interval') {
          const ms = (tr.hours ? tr.hours * 3600 : tr.minutes ? tr.minutes * 60 : 60) * 1000
          const tick = () => {
            this.runWorkflow(wf.id, {}, 'schedule').catch(e =>
              this.ctx.logger?.error?.('[gzh-console] 定时工作流失败', wf.id, e?.message))
          }
          if (tr.runOnStart) {
            const one = setTimeout(tick, 3000)
            one.unref?.()
            this.timers.push(() => clearTimeout(one))
          }
          const h = setInterval(tick, ms)
          h.unref?.()
          this.timers.push(() => clearInterval(h))
        }
      }
    }).catch(() => {})
  }
}

// ---------- 工具函数 ----------
function deepMerge(base, patch) {
  if (!patch || typeof patch !== 'object') return base
  const out = Array.isArray(base) ? [...base] : { ...(base || {}) }
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k]))
      out[k] = deepMerge(out[k], v)
    else out[k] = v
  }
  return out
}
function tryJson(s) { try { return JSON.parse(s) } catch { return s } }
function summarize(v) {
  if (v === undefined || v === null) return ''
  if (typeof v === 'string') return v.slice(0, 240)
  const s = JSON.stringify(v)
  return s.length > 400 ? s.slice(0, 400) + '…' : s
}
function extractTopics(raw) {
  const j = tryJson(raw)
  if (Array.isArray(j)) return j.map(x => typeof x === 'string' ? { title: x } : x).filter(x => x?.title)
  if (j && Array.isArray(j.items)) return j.items.filter(x => x?.title)
  // 内核 CLI 文本行格式：t015｜2026-11-17｜分类｜已发｜标题；首行是汇总"共 N 条"。
  const out = []
  for (const rawLine of String(raw).split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const m = line.match(/^(t\d+)\s*[｜|]\s*(.*)$/u)
    if (m) {
      const parts = m[2].split(/\s*[｜|]\s*/u)
      // parts: 日期 | 分类 | 状态 | 标题（标题可能含 ｜，取剩余全部）
      const [date = '', category = '', status = '', ...rest] = parts
      const title = (rest.join('｜') || parts[parts.length - 1] || '').trim()
      if (title) out.push({ id: m[1], title, date, category, status })
      continue
    }
    // 通用兜底 "1. 标题 | 来源"，但过滤"共 N 条"之类汇总行。
    if (/^共\s*\d+\s*条/u.test(line)) continue
    const cleaned = line.replace(/^\s*\d+[\.、)]\s*/, '')
    const [title, source] = cleaned.split('|').map(x => x.trim())
    if (title) out.push({ title, source: source || '' })
  }
  return out.slice(0, 40)
}

// ---------- Web UI：静态资源 + REST API ----------
const UI_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>gzh 控制台</title>
<style>
:root{--bg:#0f1420;--panel:#182031;--panel2:#202b40;--line:#2b3a55;--text:#e7ecf5;--muted:#97a6c0;--accent:#4da3ff;--ok:#3ecf8e;--warn:#f5b942;--err:#ff6b6b}
*{box-sizing:border-box}body{margin:0;font:14px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--text)}
header{display:flex;align-items:center;gap:16px;padding:14px 22px;border-bottom:1px solid var(--line);background:var(--panel);flex-wrap:wrap}
header h1{font-size:17px;margin:0;font-weight:600}header .sub{color:var(--muted);font-size:12px}header a{color:var(--accent);font-size:12px}
nav{display:flex;gap:4px;padding:8px 18px;border-bottom:1px solid var(--line);background:var(--panel);overflow-x:auto}
nav button{background:transparent;border:1px solid transparent;color:var(--muted);padding:10px 16px;min-height:44px;border-radius:8px;cursor:pointer;font-size:13px;white-space:nowrap}
nav button:hover{color:var(--text)}nav button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
nav button.on{background:var(--panel2);color:var(--text);border-color:var(--line)}
main{padding:20px 22px;max-width:1180px;margin:0 auto}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-bottom:22px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.card .k{color:var(--muted);font-size:12px}.card .v{font-size:22px;font-weight:600;margin-top:4px}
.card .v.small{font-size:14px;font-weight:500;word-break:break-all}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:18px}
.panel h2{font-size:15px;margin:0 0 12px;font-weight:600}
.tbl-wrap{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:13px;min-width:520px}th,td{text-align:left;padding:10px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:500}
.tag{display:inline-block;padding:3px 10px;border-radius:20px;font-size:12px;background:var(--panel2);color:var(--muted)}
.tag.ok,.tag.success,.tag.approved,.tag.pass,.tag.done,.tag.enabled{color:var(--ok)}
.tag.err,.tag.error,.tag.failed{color:var(--err)}
.tag.warn,.tag.pending,.tag.needs_revision,.tag.running,.tag.open{color:var(--warn)}
button.act,button.ghost{min-height:40px;padding:8px 15px;border-radius:8px;cursor:pointer;font-size:13px;font-weight:600}
button.act{background:var(--accent);color:#06101f;border:0}button.ghost{background:var(--panel2);color:var(--text);border:1px solid var(--line)}
button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}button:disabled{opacity:.5;cursor:not-allowed}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
textarea{width:100%;min-height:320px;background:#0c111b;color:#cfe3ff;border:1px solid var(--line);border-radius:8px;padding:12px;font:12px/1.5 Consolas,monospace}
input,select{background:#0c111b;color:var(--text);border:1px solid var(--line);border-radius:8px;padding:9px 11px;font-size:13px;min-height:40px}
input:focus-visible,textarea:focus-visible{outline:2px solid var(--accent)}
.msg{color:var(--muted);font-size:12px;min-height:18px;margin:6px 0}
.msg.ok{color:var(--ok)}.msg.err{color:var(--err)}.msg.warn{color:var(--warn)}
pre.log{background:#0c111b;border:1px solid var(--line);border-radius:8px;padding:10px;max-height:260px;overflow:auto;font:12px/1.5 Consolas,monospace;white-space:pre-wrap}
.empty{color:var(--muted);padding:18px;text-align:center}a{color:var(--accent)}
#toast{display:none;position:fixed;right:20px;bottom:20px;max-width:min(460px,90vw);padding:12px 16px;border-radius:10px;background:var(--panel2);border:1px solid var(--line);box-shadow:0 8px 30px #0008;z-index:50;font-size:13px}
#toast.ok{border-color:var(--ok)}#toast.err{border-color:var(--err)}#toast.warn{border-color:var(--warn)}
.mask{display:none;position:fixed;inset:0;background:#0009;z-index:60;align-items:center;justify-content:center;padding:20px}
.mask.on{display:flex}.modal{background:var(--panel);border:1px solid var(--line);border-radius:14px;max-width:640px;width:100%;max-height:80vh;overflow:auto;padding:20px}
.spin{display:inline-block;width:12px;height:12px;border:2px solid var(--muted);border-top-color:var(--accent);border-radius:50%;animation:s .7s linear infinite;vertical-align:-2px;margin-right:6px}@keyframes s{to{transform:rotate(360deg)}}
.gprog{display:flex;align-items:center;gap:10px;margin-bottom:14px;font-size:12px;color:var(--muted)}
.gbar{flex:1;height:8px;background:var(--panel2);border-radius:8px;overflow:hidden}.gbar>i{display:block;height:100%;background:var(--ok);transition:width .3s}
.gstep{background:var(--panel2);border:1px solid var(--line);border-radius:12px;padding:13px 15px;margin-bottom:10px;display:grid;grid-template-columns:34px 1fr;gap:12px}
.gstep.done{opacity:.6;border-color:#27563f}.gstep.done .gnum{background:#1d3a2c;color:var(--ok);border-color:var(--ok)}
.gnum{width:30px;height:30px;border-radius:50%;background:var(--panel);border:1px solid var(--line);display:flex;align-items:center;justify-content:center;font-weight:700;color:var(--muted)}
.gstep h3{margin:2px 0 5px;font-size:14px}.gstep .where{color:var(--muted);font-size:12px}.gstep .expect{color:var(--muted);font-size:12px;margin-top:6px}.gstep label{display:inline-flex;align-items:center;gap:5px;margin-top:8px;cursor:pointer;font-size:12px;color:var(--muted)}.gstep label input{width:14px;height:14px;accent-color:var(--ok)}
.cmd{font-family:Consolas,monospace;background:#0c111b;border:1px solid var(--line);border-radius:6px;padding:2px 8px;color:#cfe3ff;font-size:12px}
/* 成果工作台：看板 + 编辑弹窗 */
.board{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;align-items:start}
.col{background:var(--panel);border:1px solid var(--line);border-radius:12px;min-width:0;max-width:none;overflow:hidden}
@media(max-width:760px){.board{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:520px){.board{grid-template-columns:1fr}}
.col .colh{padding:11px 12px;border-bottom:1px solid var(--line);font-size:13px;font-weight:600;display:flex;justify-content:space-between;align-items:center}
.col .colh .cnt{color:var(--muted);font-weight:400;font-size:12px}
.col .colhint{padding:6px 12px;color:var(--muted);font-size:11px;border-bottom:1px solid var(--line)}
.col .colbody{padding:8px;min-height:50px}
.wcard{background:var(--panel2);border:1px solid var(--line);border-radius:9px;padding:10px 11px;margin-bottom:8px;cursor:pointer}
.wcard:hover{border-color:var(--accent)}
.wcard .t{font-size:13px;font-weight:600;line-height:1.4;margin-bottom:6px}
.wcard .m{color:var(--muted);font-size:11px}
.wcard .go{margin-top:8px;font-size:11px;color:var(--accent)}
.stage-tag{padding:2px 8px;border-radius:12px;font-size:11px;background:var(--panel2);border:1px solid var(--line)}
.stage-tag.candidate{color:var(--muted)}.stage-tag.writing,.stage-tag.gate{color:var(--warn)}.stage-tag.draft{color:var(--accent)}.stage-tag.approved,.stage-tag.delivered{color:var(--ok)}
.wfield{margin-bottom:12px}
.wfield label{display:block;color:var(--muted);font-size:12px;margin-bottom:5px}
.wfield input,.wfield textarea{width:100%}
.wfield textarea{min-height:90px;font-size:12px}
.gate-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.mask.edit .modal{max-width:720px}
/* 数据统计 */
.stats-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:14px}
.stat{background:var(--panel2);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.stat .sv{font-size:24px;font-weight:700;margin:4px 0;line-height:1.2}
.stat .sk{color:var(--muted);font-size:12px}
.stat .sn{color:var(--muted);font-size:11px}
.brow{display:flex;align-items:center;gap:8px;margin:7px 0;font-size:12px}
.brow .bl{width:64px;color:var(--muted);flex:none}
.brow .btrack{flex:1;height:10px;background:var(--panel2);border-radius:6px;overflow:hidden;border:1px solid var(--line)}
.brow .bfill{height:100%;background:var(--accent);border-radius:6px;min-width:2px}
.brow .bn{width:46px;text-align:right;color:var(--muted);flex:none}
.mini-bars{display:flex;align-items:flex-end;gap:8px;height:110px;padding:8px 4px 0}
.mini-bars .mcol{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;gap:3px}
.mini-bars .mstack{width:100%;max-width:34px;display:flex;flex-direction:column;justify-content:flex-end;height:82px;gap:2px}
.mini-bars .mseg{background:var(--accent);border-radius:3px 3px 0 0;min-height:2px}
.mini-bars .mseg.ok{background:var(--ok)}.mini-bars .mseg.warn{background:var(--warn)}
.mini-bars .mlab{font-size:10px;color:var(--muted);white-space:nowrap}
.stats-2col{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media(max-width:900px){.stats-2col{grid-template-columns:1fr}}
/* 每日素材 */
.mlist{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:10px}
.mcard{background:var(--panel2);border:1px solid var(--line);border-radius:10px;padding:12px 14px;min-width:0}
.chk{display:inline-flex;align-items:center;gap:5px;padding:4px 8px;border:1px solid var(--line);border-radius:7px;cursor:pointer;font-size:12px}
.chk input{margin:0}
.mtitle{font-size:14px;font-weight:600;line-height:1.45;margin-bottom:8px}
.mline{font-size:12px;color:var(--muted);margin-top:4px;word-break:break-word}
.mline b{color:var(--text);font-weight:500}
</style></head><body>
<header><h1>🛠 gzh 自动化控制台</h1><span class="sub" id="sub">加载中…</span><a href="/">打开控制台</a></header>
<nav id="nav"></nav>
<main id="main"></main>
<div id="toast" role="status" aria-live="polite"></div>
<div class="mask" id="mask" role="presentation"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle"><h2 id="modalTitle" style="margin-top:0">详情</h2><pre class="log" id="modalBody"></pre><div class="row" style="justify-content:flex-end"><button class="ghost" data-act="closeModal">关闭</button></div></div></div>
<div class="mask edit" id="workMask" role="presentation"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="workModalTitle"><h2 id="workModalTitle" style="margin-top:0">作品详情</h2><div id="workForm"></div></div></div>
<script>
const API='/api';
const tabs=[['works','成果工作台'],['materials','每日素材'],['stats','数据统计'],['guide','上手引导'],['dash','总览'],['data','数据管理'],['flow','工作流'],['runs','运行历史'],['tasks','待办'],['config','配置']];
const STAGES=[['candidate','候选','从选题池采用或新建'],['writing','写作中','正文可编辑/粘贴'],['draft','已成稿','准备体检'],['gate','待门禁','回答读者四问'],['approved','已放行','可发布'],['delivered','已送达','流程闭环']];
let cur='works',cache={},pollTimer=null,showAllStages=false;
function stageLabel(k){const s=STAGES.find(x=>x[0]===k);return s?s[1]:(k||'未知')}
function nextStage(k){const i=STAGES.findIndex(x=>x[0]===k);return i>=0&&i<STAGES.length-1?{key:STAGES[i+1][0],label:STAGES[i+1][1]}:null}
async function api(path,opt){const r=await fetch(API+path,opt);const j=await r.json().catch(()=>({}));if(!r.ok||j.error)throw new Error(j.error||('HTTP '+r.status));return j}
function h(s){return String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function tag(s){const m={success:'ok',ok:'ok',approved:'ok',pass:'ok',failed:'err',error:'err',needs_revision:'warn',pending:'warn',running:'warn',open:'warn',done:'ok',enabled:'ok',disabled:'',n_a:''};const k=String(s||'-').replace(/[^a-z_]/gi,'').toLowerCase();return '<span class="tag '+(m[k]||'')+'">'+h(s||'-')+'</span>'}
function card(k,v,small){return '<div class="card"><div class="k">'+h(k)+'</div><div class="v '+(small?'small':'')+'">'+h(v)+'</div></div>'}
function toast(msg,type){const t=document.getElementById('toast');t.textContent=msg;t.className=type||'';t.style.display='block';clearTimeout(toast._t);toast._t=setTimeout(()=>{t.style.display='none'},4500)}
function modal(title,body){document.getElementById('modalTitle').textContent=title;document.getElementById('modalBody').textContent=body;window._lastFocus=document.activeElement;const m=document.getElementById('mask');m.classList.add('on');m.querySelector('button').focus();}
function closeModal(){document.getElementById('mask').classList.remove('on');if(window._lastFocus)window._lastFocus.focus()}
function renderNav(){document.getElementById('nav').innerHTML=tabs.map(([id,n])=>'<button class="'+(cur===id?'on':'')+'" data-act="go" data-id="'+h(id)+'"'+(cur===id?' aria-current="page"':'')+'>'+h(n)+'</button>').join('')}
function go(id){cur=id;renderNav();load()}
function resultTag(r){if(!r)return tag('无');if(r.pass&&r.reader_gate==='approved')return tag('已放行');if(r.pass)return tag('待放行');return tag('未通过')}
function runsTable(runs){if(!runs||!runs.length)return '<div class="empty">暂无运行记录</div>';return '<div class="tbl-wrap"><table><tr><th>时间</th><th>工作流</th><th>触发</th><th>状态</th><th>步骤/结果</th></tr>'+runs.map(r=>'<tr><td>'+h((r.started_at||'').replace('T',' ').slice(0,19))+'</td><td>'+h(r.workflow||r.workflow_id)+'</td><td>'+h(r.trigger)+'</td><td>'+tag(r.status)+'</td><td><button class="ghost" data-act="showRun" data-id="'+h(r.run_id)+'">'+((r.steps||[]).length)+' 步'+(r.error?' · 失败':'')+'</button></td></tr>').join('')+'</table></div>'}
async function load(){const m=document.getElementById('main');m.innerHTML='<div class="empty">加载中…</div>';
try{
if(cur==='works'){await renderWorksPage(m)}
else if(cur==='stats'){await renderStatsPage(m)}
else if(cur==='materials'){await renderMaterialsPage(m)}
if(cur==='guide'){await renderGuidePage(m)}
else if(cur==='dash'){const o=await api('/overview');document.getElementById('sub').textContent='工作区 '+o.studio;
m.innerHTML='<div class="cards">'+card('插件状态',o.pluginActive?'已激活':'未激活')+card('Python',o.python||'未检测')+card('LLM',o.llm||'未检测')+card('今日候选',o.candidates)+card('今日送达',o.delivery.today+' 次')+card('开放待办',o.openTasks)+card('上次扫描',o.lastScan||'无',true)+card('READER 门禁',o.gate?(o.gate.status||'未知'):'无',true)+'</div>'+
'<div class="panel"><h2>最新成品</h2>'+(o.lastResult?'<div class="row">'+resultTag(o.lastResult)+' <b>'+h(o.lastResult.title)+'</b></div><div class="msg">'+h(o.lastResult.output||'')+'</div>':'<div class="empty">尚无成品记录</div>')+'</div>'+
'<div class="panel"><h2>最近运行</h2>'+runsTable(o.recentRuns)+'</div>';}
else if(cur==='data'){const [filesRes,cand]=await Promise.all([api('/state/files'),api('/state/candidates.json')]);const files=filesRes.files||[];
m.innerHTML='<div class="panel"><h2>State 数据文件</h2><div class="tbl-wrap"><table><tr><th>文件</th><th>大小</th><th>操作</th></tr>'+files.map(f=>'<tr><td>'+h(f.name)+'</td><td>'+f.size+' B</td><td><button class="ghost" data-act="viewState" data-id="'+h(f.name)+'">查看</button></td></tr>').join('')+'</table></div></div>'+
'<div class="panel"><h2>候选选题</h2>'+((cand.data?.items||[]).length?'<div class="tbl-wrap"><table><tr><th>编号</th><th>标题</th><th>来源</th><th>操作</th></tr>'+cand.data.items.map((x,i)=>'<tr><td>'+h(x.id||('#'+(i+1)))+'</td><td>'+h(x.title)+'</td><td>'+h(x.source||x.category||'')+'</td><td><button class="ghost" data-act="copyText" data-arg="'+h(x.id?('/gzh-pick '+x.id):'')+'">复制开写命令</button></td></tr>').join('')+'</table></div>':'<div class="empty">暂无候选</div>')+'</div><div id="stateView"></div>';}
else if(cur==='flow'){const wfs=await api('/workflows');cache.wfs=wfs;
m.innerHTML='<div class="panel"><h2>工作流</h2><div class="row" style="margin-bottom:10px"><label>运行参数(JSON，可选)：</label><input id="flowArgs" placeholder="{&quot;args&quot;:{&quot;file&quot;:&quot;文章.md&quot;}}" style="flex:1;min-width:220px"/></div>'+wfs.map(w=>'<div class="panel" style="background:var(--panel2)"><div class="row"><b>'+h(w.name)+'</b>'+tag(w.enabled?'enabled':'disabled')+'<span class="tag">'+h(w.trigger?.type||'manual')+'</span><span style="flex:1"></span><button class="act" data-act="runFlow" data-id="'+h(w.id)+'">运行</button><button class="ghost" data-act="toggleFlow" data-id="'+h(w.id)+'" data-arg="'+(w.enabled?'0':'1')+'">'+(w.enabled?'停用':'启用')+'</button><button class="ghost" data-act="editFlow" data-id="'+h(w.id)+'">编辑</button><button class="ghost" data-act="delFlow" data-id="'+h(w.id)+'">删除</button></div><div class="msg">'+h(w.description||'')+'</div><div class="tag">步骤 '+(w.steps||[]).length+'</div></div>').join('')+
'<button class="act" data-act="editFlow" data-id="">+ 新建工作流</button></div><div id="flowEditor"></div>';}
else if(cur==='runs'){const runs=await api('/runs');m.innerHTML='<div class="panel"><h2>运行历史（最近 200）</h2>'+runsTable(runs)+'</div>';}
else if(cur==='tasks'){const tasks=await api('/tasks');m.innerHTML='<div class="panel"><h2>待办交接</h2>'+(tasks.length?'<div class="tbl-wrap"><table><tr><th>状态</th><th>标题</th><th>说明</th><th>待办ID</th><th>操作</th></tr>'+tasks.map(t=>'<tr><td>'+tag(t.status)+'</td><td>'+h(t.title)+'</td><td>'+h(t.instruction)+'</td><td><code>'+h(t.id)+'</code> <button class="ghost" data-act="copyText" data-arg="'+h(t.id)+'">复制ID</button></td><td><button class="ghost" data-act="doneTask" data-id="'+h(t.id)+'">完成</button></td></tr>').join('')+'</table></div>':'<div class="empty">暂无待办</div>')+'</div>';}
else if(cur==='config'){const c=await api('/config');m.innerHTML='<div class="panel"><h2>config.json</h2><div class="msg warn">直接编辑需谨慎；保存后 gzh-studio 下次 loadCfg 生效，无需重启。</div><textarea id="cfgText">'+h(JSON.stringify(c,null,2))+'</textarea><button class="act" data-act="saveConfig" data-id="" style="margin-top:8px">保存配置</button></div>';}
}catch(e){m.innerHTML='<div class="panel"><div class="msg err">加载失败：'+h(e.message)+'</div></div>'}}
function enableRuns(){document.querySelectorAll('[data-act="runFlow"]').forEach(b=>{b.disabled=false;b.textContent='运行'})}
async function pollMaterialScan(n){n=n||0;if(n>180){toast('采集超过 3 分钟仍在继续，可稍后刷新查看','warn');load();return}
try{const s=await api('/materials/scan');if(s.running){setTimeout(()=>pollMaterialScan(n+1),1000);return}
toast(s.error?('采集失败：'+s.error):('采集完成，候选 '+((s.result?.candidates?.items||[]).length)+' 条'),s.error?'err':'ok');load()}catch(e){toast('查询采集状态失败：'+e.message,'err');load()}}
async function pollRun(run_id){clearInterval(pollTimer);let n=0;
pollTimer=setInterval(async()=>{if(++n>300){clearInterval(pollTimer);enableRuns();toast('运行超过 4 分钟仍在继续，可到「运行历史」查看进展','warn');return}
try{const r=await api('/runs/'+encodeURIComponent(run_id));if(r.status!=='running'){clearInterval(pollTimer);enableRuns();const n=(r.steps||[]).length;const summary=r.status==='success'?' · '+n+' 步完成':(r.error?'：'+r.error:'');toast('工作流 '+r.status+summary,r.status==='success'?'ok':'err');load()}
else{document.querySelectorAll('[data-act="runFlow"]').forEach(b=>{b.disabled=true;b.innerHTML='<span class="spin"></span>运行中'})}}catch(e){clearInterval(pollTimer);enableRuns();toast('查询状态失败：'+e.message,'err')}},800)}
async function viewState(name){try{const d=await api('/state/'+encodeURIComponent(name));document.getElementById('stateView').innerHTML='<div class="panel"><h2>'+h(name)+'</h2><pre class="log">'+h(JSON.stringify(d.data,null,2))+'</pre></div>'}catch(e){toast('读取失败：'+e.message,'err')}}
function editFlow(id){const w=id?cache.wfs.find(x=>x.id===id):{id:'',name:'',description:'',enabled:true,trigger:{type:'manual'},steps:[]};document.getElementById('flowEditor').innerHTML='<div class="panel"><h2>'+(id?'编辑':'新建')+'工作流</h2>'+(id?'':'<div class="msg">从内置模板起步：<select id="flowTpl"><option value="">— 选择模板 —</option>'+cache.wfs.map(x=>'<option value="'+h(x.id)+'">'+h(x.name)+'</option>').join('')+'</select> <button class="ghost" data-act="useTpl" data-id="">载入模板</button></div>')+'<textarea id="flowText">'+h(JSON.stringify(w,null,2))+'</textarea><div class="msg warn">trigger: interval{hours|minutes,runOnStart} | manual；步骤: cli / cliBatchCheck / readState / writeState / gateCheck / handoff / notify / delay；模板变量: {{args.xxx}}、{{date}}、{{run_id}}</div><button class="act" data-act="saveFlow" data-id="">保存</button></div>'}
// 上手引导：把"从候选到成稿"的 7 步摊开,带实时候选编号 + 可勾选进度（存 localStorage）。
async function renderGuidePage(m){
  const [o,cand]=await Promise.all([api('/overview'),api('/state/candidates.json')]);
  document.getElementById('sub').textContent='上手引导 · 跟着做就行';
  const items=cand.data?.items||[];
  const firstId=items.length?(items[0].id||''):'';
  const pickCmd=firstId?('/gzh-pick '+firstId):'/gzh-pick <编号>';
  let done=[];try{done=JSON.parse(localStorage.getItem('gzhGuideDone')||'[]')}catch(e){}
  const S=[
    {t:'看今天有什么可写',w:'DSH 会话敲 /gzh-topics,或点上面「数据管理」',c:'/gzh-topics',e:'看到候选清单（当前 '+items.length+' 条）'},
    {t:'选一篇,让会话写出来',w:'DSH 会话;这一步由你确认,机器不代写',c:pickCmd,e:'会话开始生产,进度敲 /gzh-status 看'},
    {t:'看进度（可选）',w:'DSH 会话',c:'/gzh-status',e:'看到阶段进度与当前状态'},
    {t:'成稿自动体检',w:'生产流程内置,无需手动',c:'自动 14 项',e:'0 违规≠可发布,只是形式层过关'},
    {t:'读者四问门禁（人工放行）',w:'DSH 会话',c:'/gzh-gate 答1|答2|答3|答4',e:'四问都答「是」才标记可发布;任一答否打回改稿'},
    {t:'核对成品与送达',w:'DSH 会话',c:'/gzh-result',e:'确认成品 HTML 路径与门禁状态'},
    {t:'收尾：标记待办完成',w:'点上面「待办」,对开放待办点完成',c:'控制台操作',e:'待办清零,一轮闭环'},
  ];
  const pct=Math.round(done.length/S.length*100);
  const banner=o.openTasks>0?'<div class="panel" style="border-color:var(--warn)"><h2>👉 现在该做的</h2><div class="msg warn">你有 '+o.openTasks+' 条开放待办、'+o.candidates+' 条候选。建议从第 2 步开始:复制开写命令,到 DSH 会话敲一下。</div></div>':'';
  m.innerHTML=banner+'<div class="panel"><h2>从候选到成稿 · 7 步引导</h2><div class="gprog"><span>进度</span><div class="gbar"><i style="width:'+pct+'%"></i></div><span>'+done.length+' / '+S.length+'</span></div>'+S.map((s,i)=>'<div class="gstep'+(done.includes(i)?' done':'')+'"><div class="gnum">'+(i+1)+'</div><div><h3>'+h(s.t)+'</h3><div class="where">📍 '+h(s.w)+'</div><div><span class="cmd">'+h(s.c)+'</span>'+(s.c.charAt(0)==='/'?' <button class="ghost" style="min-height:28px;padding:3px 10px" data-act="guideCopy" data-arg="'+h(s.c)+'">复制</button>':'')+'</div><div class="expect">→ '+h(s.e)+'</div><label><input type="checkbox" data-gstep="'+i+'"'+(done.includes(i)?' checked':'')+'/> 完成</label></div></div>').join('')+'</div>';
  m.querySelectorAll('[data-gstep]').forEach(c=>c.addEventListener('change',()=>{const i=+c.dataset.gstep;let d=[];try{d=JSON.parse(localStorage.getItem('gzhGuideDone')||'[]')}catch(e){}if(c.checked&&!d.includes(i))d.push(i);if(!c.checked)d=d.filter(x=>x!==i);localStorage.setItem('gzhGuideDone',JSON.stringify(d));renderGuidePage(m)}));
}
// 成果工作台：看板 + 点开编辑 + 推进下一步（全流程在插件内闭环）。
// 每日素材：展示 gzh-studio 定时采集的 RSS／投喂素材候选与按天持久化归档。
const safeUrl=u=>{const s=String(u||'');return (s.startsWith('http://')||s.startsWith('https://'))?s:''};
const materialItemCard=(x,i)=>{const ref=x.id||('item-'+(i+1));const wid=cache.links?.materialToWork?.[ref];
  return '<div class="mcard" data-mat-ref="'+h(ref)+'"><div class="mtitle">'+(i+1)+'. '+h(x.title||'')+'</div>'+
  (x.fallback?'<span class="tag disabled">未筛选原始素材</span>':'')+
  (x.angle?'<div class="mline"><b>切入角度：</b>'+h(x.angle)+'</div>':'')+
  (x.reason?'<div class="mline"><b>入选理由：</b>'+h(x.reason)+'</div>':'')+
  (x.category?'<div class="mline"><b>类别：</b>'+h(x.category)+'</div>':'')+
  (safeUrl(x.source_url)?'<div class="mline"><a href="'+h(safeUrl(x.source_url))+'" target="_blank" rel="noopener noreferrer">查看原文 ↗</a></div>':'')+
  (x.source?'<div class="mline"><b>来源：</b>'+h(x.source)+'</div>':'')+
  '<div class="row" style="margin-top:8px">'+(wid?'<button class="ghost" data-act="goWork" data-id="'+h(wid)+'">查看对应成果 ↗</button>':'<button class="ghost" data-act="createWorkFromMaterial" data-id="'+h(ref)+'">生成对应内容</button>')+'</div>'+
  '</div>';
}
async function renderMaterialsPage(m){
  const [d,links]=await Promise.all([api('/materials'),api('/links')]);
  cache.links=links;
  document.getElementById('sub').textContent='每日素材 · 自动采集与按天归档';
  const c=d.candidates||{}, items=c.items||[], last=d.last_scan;
  const dateStr=last?.at?String(last.at).replace('T',' ').slice(0,19):'从未采集';
  const coll=d.collection||{}, cats=d.categories||[], enabled=new Set(coll.enabled_industries||[]);
  const catBoxes=cats.map(c=>'<label class="chk"><input type="checkbox" data-coll-cat="'+h(c)+'"'+(enabled.has(c)?' checked':'')+'/> '+h(c)+'</label>').join(' ');
  const srcBoxes=(d.sources||[]).map((s,i)=>'<label class="chk"><input type="checkbox" data-coll-src="'+i+'"'+(s.enabled===false?'':' checked')+'/> '+h(s.name||s.type||'source')+' '+h(s.target||'')+'</label>').join('');
  const hist=(d.history||[]).map((r,i)=>'<tr><td>'+h(r.date)+'</td><td>'+h((r.archived_at||'').replace('T',' ').slice(0,19))+'</td><td>'+h(r.scanned==null?'-':r.scanned)+'</td><td>'+h(r.deduped==null?'-':r.deduped)+'</td><td>'+((r.items||[]).length)+'</td><td>'+h(r.error||r.warning||'')+'</td><td><button class="ghost" data-act="viewMaterialDay" data-id="'+i+'">查看当天素材</button></td></tr>').join('');
  m.innerHTML=
    '<div class="panel"><h2>每日写作素材采集</h2>'+
      '<div class="msg">由 gzh-studio 定时从下方信源采集（每 '+h(d.interval_hours)+' 小时一次），批量查重后筛出候选；每次采集自动按天保存到 materials.jsonl，可在下方「历史采集归档」点开查看任意一天的素材记录。点「立即采集」可手动补跑。</div>'+
      '<div class="row" style="margin-bottom:10px"><button class="act" data-act="scanMaterials"'+(d.service_ready?'':' disabled')+'>立即采集</button>'+
        '<span class="tag '+(d.service_ready?'enabled':'err')+'">'+(d.service_ready?'采集服务已就绪':'采集服务未就绪（请启用 gzh-studio）')+'</span>'+
        '<span class="msg">上次采集：'+h(dateStr)+'　候选日期：'+h(c.date||'无')+'</span></div>'+
    '</div>'+
    '<div class="panel"><h2>采集配置 · 行业与关键词</h2>'+
      '<div class="msg">仅采集勾选行业的素材；未勾选任何行业时应试不会降级放行。包含/排除关键词按逗号分隔，含关键词命中或排除关键词过滤由采集服务执行。</div>'+
      '<div class="row" style="flex-wrap:wrap;margin:8px 0"><button class="ghost" data-act="toggleAllIndustries" data-arg="1">全选行业</button><button class="ghost" data-act="toggleAllIndustries" data-arg="0">清空行业</button>'+(catBoxes||'<span class="msg">未配置行业列表</span>')+'</div>'+
      '<div class="row" style="flex-wrap:wrap"><span class="msg">包含关键词</span><input id="collInclude" style="max-width:280px" value="'+h((coll.include_keywords||[]).join('，'))+'" placeholder="如 AI，Agent，效率"/><span class="msg">排除关键词</span><input id="collExclude" style="max-width:280px" value="'+h((coll.exclude_keywords||[]).join('，'))+'" placeholder="如 八卦，娱乐"/></div>'+
      '<h3 style="margin:12px 0 6px">启用信源</h3><div class="row" style="flex-wrap:wrap">'+(srcBoxes||'<span class="msg">无信源</span>')+'</div>'+
      '<div class="row" style="justify-content:flex-end;margin-top:10px"><button class="act" data-act="saveCollectionConfig">保存采集配置</button></div>'+
    '</div>'+
    '<div class="panel"><h2>'+h(c.date||'最新')+' 写作素材候选（'+items.length+' 条）</h2>'+
      (c.error?'<div class="msg err">采集错误：'+h(c.error)+'</div>':'')+
      (c.warning?'<div class="msg warn">'+h(c.warning)+'</div>':'')+
      '<div class="cards">'+card('原始抓取',(c.scanned==null?'-':c.scanned))+card('查重后',(c.deduped==null?'-':c.deduped))+card('筛出候选',items.length)+card('丢弃伪信源',(c.rejected_sources||0))+'</div>'+
      (items.length?'<div class="mlist">'+items.map(materialItemCard).join('')+'</div>':'<div class="empty">暂无素材候选。请检查信源配置，或点「立即采集」。</div>')+
    '</div>'+
    '<div class="panel"><h2>历史采集归档（按天保存）</h2>'+(hist?'<div class="tbl-wrap"><table><tr><th>日期</th><th>归档时间</th><th>原始</th><th>查重后</th><th>候选</th><th>备注</th><th>操作</th></tr>'+hist+'</table></div>':'<div class="empty">暂无归档记录</div>')+'</div>'+
    '<div id="materialDayView"></div>';
}
// 数据统计：作品漏斗、门禁质量、运行成功率与近 7 天趋势。
async function renderStatsPage(m){
  const s=await api('/stats');
  cache.stats=s;
  document.getElementById('sub').textContent='数据统计 · 实时汇总（'+h((s.generated_at||'').replace('T',' ').slice(0,19))+'）';
  const W=s.works,R=s.runs,T=s.tasks;
  const kpi=(k,v,n)=>'<div class="stat"><div class="sk">'+h(k)+'</div><div class="sv">'+h(v)+'</div><div class="sn">'+h(n)+'</div></div>';
  const maxStage=Math.max(1,...STAGES.map(x=>W.byStage[x[0]]||0));
  const stageBars=STAGES.map(([k,label])=>{
    const n=W.byStage[k]||0, pct=W.total?Math.round(n/W.total*100):0;
    return '<div class="brow"><span class="bl">'+h(label)+'</span><div class="btrack"><div class="bfill '+h(k)+'" style="width:'+Math.round(n/maxStage*100)+'%"></div></div><span class="bn">'+n+' ('+pct+'%)</span></div>'
  }).join('');
  const maxRun=Math.max(1,...R.last7Days.map(d=>d.total));
  const trendBars=R.last7Days.map((d,i)=>{
    const cr=(s.daily[i]||{}).created||0, adv=(s.daily[i]||{}).advanced||0;
    const hRun=Math.round(d.total/maxRun*70), hAdv=Math.min(30,adv*8);
    return '<div class="mcol"><div class="mstack" title="'+h(d.date)+'：新建 '+cr+' · 推进 '+adv+' · 运行 '+d.total+'（成功 '+d.success+' / 失败 '+d.failed+'）">'+
      '<div class="mseg warn" style="height:'+hAdv+'px"></div><div class="mseg ok" style="height:'+hRun+'px"></div></div><div class="mlab">'+h(d.date.slice(5))+'</div></div>'
  }).join('');
  const wfRows=(R.byWorkflow||[]).length?'<div class="tbl-wrap"><table><tr><th>工作流</th><th>运行</th><th>成功</th><th>失败</th><th>成功率</th></tr>'+R.byWorkflow.map(w=>'<tr><td>'+h(w.name)+'</td><td>'+w.total+'</td><td>'+w.success+'</td><td>'+w.failed+'</td><td>'+(w.total?Math.round(w.success/w.total*100):0)+'%</td></tr>').join('')+'</table></div>':'<div class="empty">暂无运行记录</div>';
  const dailyRows=(s.daily||[]).slice().reverse().map(d=>'<tr><td>'+h(d.date)+'</td><td>'+d.created+'</td><td>'+d.advanced+'</td></tr>').join('');
  m.innerHTML=
    '<div class="stats-grid">'+
      kpi('作品总数',W.total,'当前工作台全部成果')+
      kpi('已送达',W.delivered,'流程闭环数')+
      kpi('成稿转化率',W.conversionRate+'%','已送达 / 作品总数')+
      kpi('平均流转周期',(W.avgCycleHours==null?'—':W.avgCycleHours+'h'),'创建到送达（小时）')+
      kpi('工作流成功率',R.successRate+'%',R.success+' 成功 / '+R.total+' 运行')+
      kpi('开放待办',T.open,'已完成 '+T.done+' 条')+
    '</div>'+
    '<div class="stats-2col">'+
      '<div class="panel"><h2>作品阶段分布</h2><div class="msg">点上方「成果工作台」可打开任意阶段卡片编辑并推进。</div>'+stageBars+'</div>'+
      '<div class="panel"><h2>门禁与质量</h2><div class="cards" style="grid-template-columns:1fr 1fr">'+
        card('四问已放行',W.gateApproved)+card('需改稿',W.needsRevision)+
        card('当前候选',s.candidates.count)+card('候选日期',s.candidates.latestDate||'无',true)+
        card('运行成功',R.success)+card('运行失败',R.failed)+card('运行中',R.running)+card('待办完成',T.done)+
      '</div></div>'+
    '</div>'+
    '<div class="panel"><h2>近 7 天趋势</h2><div class="msg">绿色=工作流运行量，橙色=作品推进量（悬停看明细）。</div><div class="mini-bars">'+trendBars+'</div>'+
      '<div class="tbl-wrap" style="margin-top:10px"><table><tr><th>日期</th><th>新建作品</th><th>阶段推进</th></tr>'+dailyRows+'</table></div></div>'+
    '<div class="panel"><h2>工作流运行排行</h2>'+wfRows+'</div>'+
    '<div class="row" style="justify-content:flex-end"><button class="ghost" data-act="exportStats">导出统计 JSON</button></div>';
}
async function renderWorksPage(m){
  const [works,links]=await Promise.all([api('/works'),api('/links')]);
  cache.works=works;
  cache.links=links;
  document.getElementById('sub').textContent='成果工作台 · 点开查看 / 编辑 / 推进';
  const byStage={};STAGES.forEach(s=>byStage[s[0]]=[]);
  works.forEach(w=>{(byStage[w.stage]||(byStage[w.stage]=[])).push(w)});
  const activeStages=STAGES.filter(([k])=>(byStage[k]||[]).length);
  const emptyStages=STAGES.filter(([k])=>!(byStage[k]||[]).length);
  const visibleStages=showAllStages?STAGES:activeStages;
  const cols=visibleStages.map(([k,label])=>{
    const list=byStage[k]||[];
    const cards=list.map(w=>{
      const nx=nextStage(k);
      const gateMark=(w.gate?.status==='needs_revision')?' <span class="tag warn">需改稿</span>':(w.gate?.status==='approved'?' <span class="tag ok">四问过</span>':'');
      const matRef=links?.workToMaterial?.[w.id]||w.material_ref||w.source_url||w.material_title||(w.source&&!String(w.source).startsWith('result:')?w.source:'');
      return '<div class="wcard" data-act="openWork" data-id="'+h(w.id)+'"><div class="t">'+h(w.title)+'</div>'+(w.summary?'<div class="m">'+h(w.summary.slice(0,60))+'</div>':'')+'<div class="m">'+(w.source?h(w.source)+' · ':'')+h((w.updated_at||'').replace('T',' ').slice(0,10))+gateMark+'</div>'+(matRef?'<div class="row" style="margin-top:6px"><button class="ghost" data-act="goMaterial" data-id="'+h(w.id)+'">查看对应素材 ↗</button></div>':'')+(nx?'<div class="go">点开 → 可编辑 / 推进到「'+h(nx.label)+'」</div>':'<div class="go" style="color:var(--ok)">✓ 流程已完成</div>')+'</div>'
    }).join('');
    return '<div class="col"><div class="colh"><span><span class="stage-tag '+h(k)+'">'+h(label)+'</span></span><span class="cnt">'+list.length+'</span></div><div class="colhint">'+h((STAGES.find(s=>s[0]===k)||[])[2]||'')+'</div><div class="colbody">'+(cards||'<div class="empty" style="padding:10px">该阶段暂无成果</div>')+'</div></div>'
  }).join('');
  const boardHtml=cols?'<div class="board">'+cols+'</div>':'<div class="panel empty" style="padding:28px">当前没有任何成果。可点上方「+ 新建成果」或「从现有候选/成品导入」，也可到「每日素材」将素材生成对应内容。</div>';
  const emptySummary=emptyStages.length?'<div class="msg" style="margin-top:10px">另有 '+emptyStages.length+' 个阶段暂无成果：'+emptyStages.map(([k,l])=>h(l)).join('、')+' <button class="ghost" data-act="toggleEmptyStages">'+(showAllStages?'收起空阶段':'展开全部阶段')+'</button></div>':'';
  m.innerHTML='<div class="panel"><h2>内容生产流水线</h2><div class="msg">每个成果都可<b>点开查看</b>、<b>编辑正文</b>，改完点<b>推进到下一步</b>。从候选一路走到已送达，全部在插件内完成。</div><div class="row" style="margin-top:10px"><button class="act" data-act="newWork">+ 新建成果</button><button class="ghost" data-act="seedWorks">从现有候选/成品导入</button></div></div>'+boardHtml+emptySummary;
}
function openWork(id){
  const w=id?(cache.works||[]).find(x=>x.id===id):null;
  const nx=w?nextStage(w.stage):null;
  const isNew=!w;
  const g=w?.gate||{};
  const hist=(w?.history||[]).map(x=>'<div class="m">· '+h(x.to?('→ '+stageLabel(x.to)):'创建')+(x.note?' ('+h(x.note)+')':'')+' · '+h((x.at||'').replace('T',' ').slice(0,16))+'</div>').join('')||'<div class="m">无</div>';
  const form='<input type="hidden" id="wId" value="'+h(w?.id||'')+'"/>'+
    '<div class="wfield"><label>标题</label><input id="wTitle" value="'+h(w?.title||'')+'" placeholder="文章标题"/></div>'+
    '<div class="wfield"><label>当前阶段：'+h(w?.stage?stageLabel(w.stage):'候选')+(nx?'　下一步 → '+h(nx.label):'　（已到终点）')+'</label><div class="msg">'+(w?.stage==='gate'?'⚠ 放行前须回答读者四问，且全部为「是」。':'编辑正文后点「推进到下一步」。')+'</div></div>'+
    '<div class="wfield"><label>来源编号 / 备注</label><input id="wSource" value="'+h(w?.source||'')+'" placeholder="如 t015"/></div>'+
    '<div class="wfield"><label>对应素材</label><div class="msg">'+(w?.material_ref?'素材编号：'+h(w.material_ref)+'　':'')+(w?.material_title?'标题：'+h(w.material_title):'')+(safeUrl(w?.source_url)?'　<a href="'+h(safeUrl(w.source_url))+'" target="_blank" rel="noopener noreferrer">查看原文 ↗</a>':'')+(w?.material_ref||w?.material_title||w?.source_url?'':'（未关联素材）')+'</div></div>'+
    '<div class="wfield"><label>摘要</label><input id="wSummary" value="'+h(w?.summary||'')+'" placeholder="一句话要点"/></div>'+
    '<div class="wfield"><label>正文（可直接编辑，或粘贴会话产出）</label><textarea id="wBody" placeholder="在这里写正文……">'+h(w?.body||'')+'</textarea></div>'+
    '<div class="wfield"><label>读者四问（门禁阶段需全部回答，任一「否/不确定」将打回改稿）</label><div class="gate-grid">'+
      ['q1','q2','q3','q4'].map((q,i)=>'<input id="w'+q.toUpperCase()+'" value="'+h(g[q]||'')+'" placeholder="问'+(i+1)+' 的回答"/>').join('')+'</div></div>'+
    '<div class="wfield"><label>流转记录</label><div class="panel2">'+hist+'</div></div>';
  const foot=isNew?'<div class="row" style="justify-content:flex-end"><button class="ghost" data-act="closeWorkModal">取消</button><button class="act" data-act="saveWork">创建成果</button></div>':
    '<div class="row" style="justify-content:flex-end;flex-wrap:wrap"><button class="ghost" data-act="deleteWork" data-id="'+h(w.id)+'">删除</button>'+(w.material_ref||w.material_title||w.source_url||w.source?'<button class="ghost" data-act="goMaterial" data-id="'+h(w.id)+'">查看对应素材 ↗</button>':'')+'<button class="ghost" data-act="closeWorkModal">关闭</button><button class="ghost" data-act="saveWork">保存修改</button>'+(nx?'<button class="act" data-act="advanceWork" data-id="'+h(w.id)+'">推进到「'+h(nx.label)+'」</button>':'')+'</div>';
  document.getElementById('workForm').innerHTML=form+'<div id="workFoot">'+foot+'</div>';
  document.getElementById('workModalTitle').textContent=isNew?'新建成果':'作品详情 · '+w.title;
  window._workLastFocus=document.activeElement;
  const mask=document.getElementById('workMask');mask.classList.add('on');
  setTimeout(()=>document.getElementById('wTitle')?.focus(),30);
}
function closeWorkModal(){document.getElementById('workMask').classList.remove('on');if(window._workLastFocus)window._workLastFocus.focus()}
function readWorkForm(){const cur=(cache.works||[]).find(x=>x.id===document.getElementById('wId').value)||{};return{title:document.getElementById('wTitle').value.trim(),source:document.getElementById('wSource').value.trim(),summary:document.getElementById('wSummary').value.trim(),body:document.getElementById('wBody').value,material_ref:cur.material_ref||'',source_url:cur.source_url||'',material_title:cur.material_title||'',gate:{q1:document.getElementById('WQ1').value.trim(),q2:document.getElementById('WQ2').value.trim(),q3:document.getElementById('WQ3').value.trim(),q4:document.getElementById('WQ4').value.trim(),status:cur.gate?.status||'pending'}}}
const ACT={
go: async id=>go(id),
scanMaterials: async()=>{try{await api('/materials/scan',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({force:true})});toast('已开始采集每日素材，请稍候…','ok');document.querySelectorAll('[data-act="scanMaterials"]').forEach(b=>{b.disabled=true;b.innerHTML='<span class="spin"></span>采集中'});pollMaterialScan()}catch(e){toast('触发采集失败：'+e.message,'err')}},
viewMaterialDay: async idx=>{try{const d=await api('/materials');const r=(d.history||[])[Number(idx)];const el=document.getElementById('materialDayView');if(!r||!el)return;
  const rows=r.items||[];el.innerHTML='<div class="panel"><h2>'+h(r.date)+' 素材记录（'+rows.length+' 条）</h2>'+
    '<div class="msg">归档时间：'+h((r.archived_at||'').replace('T',' ').slice(0,19))+'　原始抓取：'+h(r.scanned==null?'-':r.scanned)+'　查重后：'+h(r.deduped==null?'-':r.deduped)+'</div>'+
    (r.warning?'<div class="msg warn">'+h(r.warning)+'</div>':'')+(r.error?'<div class="msg err">'+h(r.error)+'</div>':'')+
    (rows.length?'<div class="mlist">'+rows.map(materialItemCard).join('')+'</div>':'<div class="empty">当天无素材候选</div>')+'</div>';
  el.scrollIntoView({behavior:'smooth',block:'nearest'})}catch(e){toast('读取归档失败：'+e.message,'err')}},
exportStats: async()=>{try{const s=cache.stats||await api('/stats');const blob=new Blob([JSON.stringify(s,null,2)],{type:'application/json'});const u=URL.createObjectURL(blob);const a=document.createElement('a');a.href=u;a.download='gzh-stats-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);toast('统计已导出','ok')}catch(e){toast('导出失败：'+e.message,'err')}},
openWork: async id=>openWork(id),
newWork: async()=>openWork(''),
closeWorkModal: async()=>closeWorkModal(),
saveWork: async()=>{const d=readWorkForm();if(!d.title){toast('标题不能为空','warn');return}const id=document.getElementById('wId').value;
  try{if(id)await api('/works/'+encodeURIComponent(id),{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(d)});
      else await api('/works',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(d)});
      toast(id?'修改已保存':'成果已创建','ok');closeWorkModal();load()}catch(e){toast('保存失败：'+e.message,'err')}},
advanceWork: async id=>{const d=readWorkForm();
  try{const save=await api('/works/'+encodeURIComponent(id),{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(d)});
      const r=await api('/works/'+encodeURIComponent(id)+'/advance',{method:'POST'});
      toast(r.advanced?r.message:'已在终点','ok');closeWorkModal();load()}catch(e){toast('推进失败：'+e.message,'err')}},
deleteWork: async id=>{if(!confirm('删除该成果？此操作不可恢复。'))return;try{await api('/works/'+encodeURIComponent(id),{method:'DELETE'});toast('已删除','ok');closeWorkModal();load()}catch(e){toast('删除失败：'+e.message,'err')}},
seedWorks: async()=>{try{const r=await api('/works/seed',{method:'POST'});toast('已导入 '+r.added+' 条（共 '+r.total+' 条）','ok');load()}catch(e){toast('导入失败：'+e.message,'err')}},
toggleAllIndustries: async(arg)=>{document.querySelectorAll('[data-coll-cat]').forEach(c=>{c.checked=arg==='1'})},
 toggleEmptyStages: async()=>{showAllStages=!showAllStages;load()},
saveCollectionConfig: async()=>{try{
    const cats=[...document.querySelectorAll('[data-coll-cat]:checked')].map(c=>c.dataset.collCat);
    const splitKw=s=>String(s||'').split(/[,，、\\n]/).map(x=>x.trim()).filter(Boolean);
    const d=await api('/materials');
    const sources=(d.sources||[]).map((s,i)=>({...s,enabled:!!document.querySelector('[data-coll-src="'+i+'"]')?.checked}));
    await api('/config',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({topic_scope:{collection:{enabled_industries:cats,include_keywords:splitKw(document.getElementById('collInclude')?.value),exclude_keywords:splitKw(document.getElementById('collExclude')?.value)}},sources})});
    toast('采集配置已保存（下次采集生效）','ok');load()}catch(e){toast('保存失败：'+e.message,'err')}},
createWorkFromMaterial: async(ref)=>{try{const w=await api('/works/from-material',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({material_id:ref})});toast('已生成对应成果：'+w.title,'ok');go('works');openWork(w.id)}catch(e){toast('生成失败：'+e.message,'err')}},
goWork: async id=>{closeWorkModal();go('works');setTimeout(()=>openWork(id),120)},
goMaterial: async id=>{closeWorkModal();const w=(cache.works||[]).find(x=>x.id===id);
    try{cache.links=await api('/links')}catch(e){}
    const ref=cache.links?.workToMaterial?.[id]||w?.material_ref||w?.source_url||w?.material_title||w?.source||'';
    go('materials');setTimeout(()=>{const el=ref?[...document.querySelectorAll('[data-mat-ref]')].find(x=>x.dataset.matRef===ref):null;if(el)el.scrollIntoView({behavior:'smooth',block:'center'});else if(ref)toast('未在当前候选/归档中找到该素材：'+ref,'warn')},150)},
guideCopy: async(id,el)=>{const v=el.dataset.arg||'';try{await navigator.clipboard.writeText(v);toast('已复制：'+v,'ok')}catch(e){toast('复制失败，请手动选中：'+v,'warn')}},
viewState: async id=>viewState(id),
showRun: async id=>{try{const r=await api('/runs/'+encodeURIComponent(id));modal('运行详情 · '+(r.workflow||r.workflow_id),(r.steps||[]).map(s=>{let d='';if(s.started_at&&s.finished_at){const ms=new Date(s.finished_at)-new Date(s.started_at);d=' ('+(ms/1000).toFixed(2)+'s)'}return '['+s.status+'] '+(s.label||s.id)+d+' '+(s.message||s.value||'')}).join('\\n')+(r.error?'\\n错误：'+r.error:''))}catch(e){toast('查询失败：'+e.message,'err')}},
closeModal: async()=>closeModal(),
runFlow: async id=>{const raw=document.getElementById('flowArgs')?.value||'';let args={};if(raw.trim()){try{args=JSON.parse(raw)}catch(e){toast('运行参数不是合法 JSON','err');return}}
try{const r=await api('/workflows/'+encodeURIComponent(id)+'/run',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({args})});toast('已触发运行 '+r.run_id,'ok');pollRun(r.run_id)}catch(e){toast('触发失败：'+e.message,'err')}},
toggleFlow: async(id,el)=>{const w=cache.wfs.find(x=>x.id===id);if(!w)return;w.enabled=el.dataset.arg==='1';try{await api('/workflows',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(w)});toast(w.enabled?'已启用':'已停用','ok');load()}catch(e){toast('操作失败：'+e.message,'err')}},
editFlow: async id=>editFlow(id),
useTpl: async()=>{const sel=document.getElementById('flowTpl');const w=cache.wfs.find(x=>x.id===sel?.value);if(!w){toast('请先选择一个模板','warn');return}const copy=JSON.parse(JSON.stringify(w));delete copy.id;copy.name=w.name+'（副本）';document.getElementById('flowText').value=JSON.stringify(copy,null,2);toast('已载入模板，改完点保存','ok')},
saveFlow: async()=>{try{const w=JSON.parse(document.getElementById('flowText').value);await api('/workflows',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(w)});toast('工作流已保存','ok');load()}catch(e){toast('保存失败：'+e.message,'err')}},
delFlow: async id=>{if(!confirm('删除该工作流？'))return;try{await api('/workflows/'+encodeURIComponent(id),{method:'DELETE'});toast('已删除','ok');load()}catch(e){toast('删除失败：'+e.message,'err')}},
copyText: async(id,el)=>{const v=el.dataset.arg||id;try{await navigator.clipboard.writeText(v);toast('已复制：'+v,'ok')}catch(e){toast('复制失败，请手动选中：'+v,'warn')}},
doneTask: async id=>{try{await api('/tasks/'+encodeURIComponent(id),{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({status:'done'})});toast('待办已完成','ok');load()}catch(e){toast('操作失败：'+e.message,'err')}},
saveConfig: async()=>{try{const c=JSON.parse(document.getElementById('cfgText').value);await api('/config',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(c)});toast('配置已保存','ok')}catch(e){toast('保存失败：'+e.message,'err')}},
};
document.addEventListener('click',e=>{const el=e.target.closest('[data-act]');if(!el)return;const a=el.dataset.act;if(ACT[a])ACT[a](el.dataset.id||'',el)});
document.getElementById('mask').addEventListener('click',e=>{if(e.target.id==='mask')closeModal()});
document.getElementById('workMask').addEventListener('click',e=>{if(e.target.id==='workMask')closeWorkModal()});
document.addEventListener('keydown',e=>{
  const wm=document.getElementById('workMask');
  if(e.key==='Escape'){if(wm.classList.contains('on'))closeWorkModal();else closeModal()}
  if(e.key==='Tab'&&wm.classList.contains('on')){const f=wm.querySelectorAll('button,input,textarea');if(f.length&&!e.shiftKey&&document.activeElement===f[f.length-1]){e.preventDefault();f[0].focus()}}
  else if(e.key==='Tab'&&document.getElementById('mask').classList.contains('on')){const f=document.getElementById('mask').querySelectorAll('button');if(f.length&&!e.shiftKey&&document.activeElement===f[f.length-1]){e.preventDefault();f[0].focus()}}
});
renderNav();load();
setInterval(()=>{if(cur==='dash'&&!document.getSelection()?.toString())load()},15000);
</script></body></html>`

function json(res, code, data) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(data))
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', c => { body += c; if (body.length > 2_000_000) { const e = new Error('请求体超过 2MB 限制'); e.status = 413; reject(e) } })
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}) } catch (e) { reject(e) } })
    req.on('error', reject)
  })
}
function createRouter(service) {
  return async (req, res) => {
    const u = new URL(req.url, 'http://localhost')
    const p = u.pathname
    try {
      if (p === '/' || p === '/index.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        return res.end(UI_HTML)
      }
      if (p === '/api/overview') return json(res, 200, await service.overview())
      if (p === '/api/stats') return json(res, 200, await service.stats())
      if (p === '/api/materials') return json(res, 200, await service.materials())
      if (p === '/api/materials/scan') {
        if (req.method === 'POST') {
          const b = await readBody(req).catch(() => ({}))
          return json(res, 202, service.startMaterialScan(b.force !== false))
        }
        return json(res, 200, service.materialScanStatus())
      }
      if (p === '/api/state/files') return json(res, 200, { files: await service.stateFiles() })
      if (p.startsWith('/api/state/')) {
        const name = decodeURIComponent(p.slice('/api/state/'.length))
        if (req.method === 'PUT') {
          const b = await readBody(req)
          return json(res, 200, await service.writeState(name, b.data))
        }
        return json(res, 200, await service.readState(name))
      }
      if (p === '/api/config') {
        if (req.method === 'PATCH') {
          const b = await readBody(req)
          return json(res, 200, { config: await service.updateConfig(b) })
        }
        return json(res, 200, await service.config())
      }
      // ---- 作品库：全流程在插件内闭环 ----
      if (p === '/api/works') {
        if (req.method === 'POST') return json(res, 200, await service.saveWork(await readBody(req)))
        return json(res, 200, await service.listWorks())
      }
      if (p === '/api/links') return json(res, 200, await service.linkIndex())
      if (p === '/api/works/from-material' && req.method === 'POST') {
        return json(res, 200, await service.createWorkFromMaterial(await readBody(req)))
      }
      if (p === '/api/works/seed' && req.method === 'POST') {
        return json(res, 200, await service.seedWorks())
      }
      const workAdvance = p.match(/^\/api\/works\/([^/]+)\/advance$/)
      if (workAdvance && req.method === 'POST') {
        return json(res, 200, await service.advanceWork(decodeURIComponent(workAdvance[1])))
      }
      if (p.startsWith('/api/works/')) {
        const id = decodeURIComponent(p.slice('/api/works/'.length))
        if (req.method === 'DELETE') return json(res, 200, await service.deleteWork(id))
        if (req.method === 'PATCH') return json(res, 200, await service.saveWork({ ...(await readBody(req)), id }))
        let w
        try { w = await service.getWork(id) } catch { return json(res, 404, { error: '作品不存在：' + id }) }
        return json(res, 200, w)
      }
      if (p === '/api/tasks') {
        // OBS-02 修复：只支持 GET 列表；新增任务走工作流 handoff 步骤。
        if (req.method === 'POST') return json(res, 405, { error: '不支持直接 POST 创建任务，请通过工作流 handoff 步骤生成' })
        return json(res, 200, await service.listTasks())
      }
      if (p.startsWith('/api/tasks/') && req.method === 'PATCH') {
        const id = decodeURIComponent(p.slice('/api/tasks/'.length))
        const b = await readBody(req)
        return json(res, 200, await service.updateTask(id, b))
      }
      if (p === '/api/workflows') {
        if (req.method === 'POST') {
          const b = await readBody(req)
          return json(res, 200, await service.saveWorkflow(b))
        }
        return json(res, 200, await service.listWorkflows())
      }
      const wfRun = p.match(/^\/api\/workflows\/([^/]+)\/run$/)
      if (wfRun && req.method === 'POST') {
        const id = decodeURIComponent(wfRun[1])
        // OBS-01 修复：getWorkflow 对不存在的 ID 会抛错，需显式捕获返回 404，
        // 否则落到外层 catch 变成 400（口径偏差），或后台静默失败返回 202。
        try { await service.getWorkflow(id) }
        catch { return json(res, 404, { error: '工作流不存在：' + id }) }
        if (service.running.has(id)) return json(res, 409, { error: '该工作流正在运行' })
        const b = await readBody(req).catch(() => ({}))
        const runId = randomUUID()
        // 异步启动：立即返回 run_id，UI 轮询 /api/runs/:id 获取进展。
        setImmediate(() => service.runWorkflow(id, b.args || {}, 'manual', runId).catch(() => {}))
        return json(res, 202, { run_id: runId, status: 'running' })
      }
      if (p.startsWith('/api/workflows/') && req.method === 'DELETE') {
        return json(res, 200, await service.deleteWorkflow(decodeURIComponent(p.slice('/api/workflows/'.length))))
      }
      if (p === '/api/runs') return json(res, 200, await service.listRuns(200))
      if (p.startsWith('/api/runs/')) {
        const r = await service.getRun(decodeURIComponent(p.slice('/api/runs/'.length)))
        return json(res, r ? 200 : 404, r || { error: '未找到该运行记录' })
      }
      return json(res, 404, { error: 'not found' })
    } catch (e) {
      return json(res, e?.status || 400, { error: e?.message || String(e) })
    }
  }
}

// ---------- 插件入口 ----------
export const name = 'gzh-console'
export const inject = ['commands']

export function apply(ctx, config = {}) {
  const service = new ConsoleService(ctx)
  ctx.effect(() => { service.init().catch(e => ctx.logger?.error?.('[gzh-console] 初始化失败', e?.message)) })
  ctx.effect(() => () => service.dispose())

  // 把服务暴露给同 profile 的其他插件（存在 provide 时）。
  try { ctx.provide?.('gzhConsole', service) } catch {}

  // HTTP 控制台（本机监听；effect 负责关闭）。
  const server = createServer(createRouter(service))
  server.on('error', e => ctx.logger?.error?.('[gzh-console] Web 服务启动失败', e?.message))
  server.listen(PORT, HOST, () => {
    ctx.logger?.info?.(`[gzh-console] 控制台已启动：http://${HOST}:${PORT}`)
  })
  ctx.effect(() => () => new Promise(done => server.close(() => done())))

  // ---- agent 命令：与 UI 共用同一服务实现 ----
  const reg = (cmd, description, input, handler) => ctx.commands.register({
    definitionId: CommandDefinitionId('gzh-console'), name: cmd, description,
    ...(input ? { input } : {}), recordInput: false, handler,
  })

  reg('gzh-console', '打开 gzh 自动化控制台（返回本机访问地址）', null, async () =>
    ok(`[打开 gzh 自动化控制台](http://${HOST}:${PORT})\n可管理数据、工作流、待办与运行历史；所有操作与敲命令共用同一套逻辑。`))

  reg('gzh-flows', '列出自动化工作流及启停状态', null, async () => {
    const wfs = await service.listWorkflows()
    if (!wfs.length) return ok('还没有工作流，去控制台新建。')
    return ok(wfs.map(w => `${w.enabled ? '✅' : '⏸'} ${w.id}｜${w.name}｜触发:${w.trigger?.type || 'manual'}｜步骤:${(w.steps || []).length}`).join('\n'))
  })

  reg('gzh-materials', '查看每日写作素材候选与采集状态', null, async () => {
    const m = await service.materials()
    const items = m.candidates?.items || []
    if (!items.length) return ok('暂无每日素材候选。' + (m.candidates?.error ? ' 采集错误：' + m.candidates.error : ' 可在控制台「每日素材」点「立即采集」。'))
    return ok(`每日素材（${m.candidates?.date || '最新'}，共 ${items.length} 条；上次采集 ${m.last_scan?.at ? String(m.last_scan.at).replace('T', ' ').slice(0, 19) : '无'}）\\n` +
      items.map((x, i) => `${i + 1}. ${x.title}${x.source_url ? '｜' + x.source_url : ''}`).join('\\n') +
      '\\n打开控制台「每日素材」查看切入角度、理由与历史归档。')
  })

  reg('gzh-flow-run', '手动运行一个工作流', { hint: '<工作流ID>' }, async inv => {
    const id = (inv.rawInput || '').trim()
    if (!id) return err('用法：/gzh-flow-run <工作流ID>；先敲 /gzh-flows 看 ID。')
    const r = await service.runWorkflow(id, {}, 'manual')
    return r.status === 'already_running' ? err(r.message)
      : ok(`工作流 ${id} 运行${r.status === 'success' ? '成功' : '失败'}（run_id=${r.run_id}）${r.error ? '\n错误：' + r.error : ''}`)
  })

  reg('gzh-tasks', '看待办交接任务', null, async () => {
    const tasks = await service.listTasks('open')
    if (!tasks.length) return ok('没有待办。')
    return ok(tasks.map((t, i) => `${i + 1}. [${t.status}] ${t.title}\n   ${t.instruction || ''}`).join('\n'))
  })

  reg('gzh-task-done', '把一个待办标记为完成', { hint: '<待办ID>' }, async inv => {
    const id = (inv.rawInput || '').trim()
    if (!id) return err('用法：/gzh-task-done <待办ID>；先敲 /gzh-tasks 看 ID（或用控制台）。')
    try { const t = await service.updateTask(id, { status: 'done' }); return ok('已完成：' + t.title) }
    catch (e) { return err(e.message) }
  })

  reg('gzh-runs', '查看工作流运行历史', null, async () => {
    const runs = await service.listRuns(10)
    if (!runs.length) return ok('还没有运行记录。')
    return ok(runs.map(r => `${(r.started_at || '').replace('T', ' ').slice(0, 19)}｜${r.workflow_id}｜${r.status}｜${(r.steps || []).length}步${r.error ? '｜' + r.error : ''}`).join('\n'))
  })
}
