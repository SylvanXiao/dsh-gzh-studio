// 采集配置回归：旧版配置兼容 / 类型校验 / 关键词与禁用信源 / 行业白名单硬筛 / 空配置与降级边界。
// 零外部服务：在 Node vm 沙箱里加载 src/index.ts 的真实函数，仅替换 I/O 与 LLM 桩。
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createContext, runInContext } from 'node:vm'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const src = readFileSync(join(root, 'src', 'index.ts'), 'utf8')
const lib = readFileSync(join(root, 'lib', 'index.js'), 'utf8')
let pass = 0, fail = 0
const t = (name, cond) => { if (cond) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name) } }
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// 载入插件源码的函数定义；export / import / import.meta 换成沙箱可用形式。
const code = src
  .replace(/^import .*$/gm, '')
  .replace(/^export const /gm, 'const ')
  .replace(/^export function /gm, 'function ')
  .replace(/import\.meta\.url/g, "'file:///D:/qa-collection.mjs'")

const state = {
  files: {}, writes: [], logs: [], readPaths: [],
  cliOk: true, llmItems: [], llmThrows: false, llmCalls: 0,
}
const sandbox = {
  process: { env: {} }, console, Buffer, URL,
  setTimeout, clearTimeout, setInterval, clearInterval,
  fetch: async () => { throw new Error('network disabled in QA') },
  AbortSignal, randomUUID: () => 'qa-uuid',
  execFile: () => {}, promisify: () => () => {},
  mkdirSync: () => {}, writeFileSync: () => {}, existsSync: () => false,
  mkdir: async () => {}, rename: async () => {}, open: async () => {}, unlink: async () => {},
  stat: async () => { throw new Error('ENOENT') }, readdir: async () => [],
  join, dirname, resolve: (...a) => join(...a), fileURLToPath,
  readFile: async p => {
    state.readPaths.push(String(p))
    if (!(String(p) in state.files)) throw new Error('ENOENT: ' + p)
    return state.files[String(p)]
  },
  writeFile: async () => {},
}
createContext(sandbox)
runInContext(code, sandbox, { filename: 'src/index.ts' })
sandbox.cli = async () => state.cliOk ? '[]' : 'CLI_ERROR: qa kernel down'
sandbox.batchCheck = async items => items
sandbox.askJson = async () => {
  state.llmCalls++
  if (state.llmThrows) throw new Error('LLM down')
  return { data: { items: state.llmItems }, note: '' }
}
sandbox.writeJson = async (path, data) => { state.writes.push({ path, data }) }

const ctx = {
  logger: {
    info: (...a) => state.logs.push(['info', ...a]),
    error: (...a) => state.logs.push(['error', ...a]),
    warn: (...a) => state.logs.push(['warn', ...a]),
  },
}
const reset = () => {
  state.files = {}; state.writes = []; state.logs = []; state.readPaths = []
  state.cliOk = true; state.llmItems = []; state.llmThrows = false; state.llmCalls = 0
}
const baseCfg = () => ({
  paths: { workspace: 'ws', edge: 'edge' },
  content_spec: { structure: { word_count: [100, 200] }, deai: { dash_max: 3 }, images: { min_figs: 1 } },
  topic_scope: {
    account: '测试号', positioning: '测试定位', focus: ['方向A'], exclude: ['排除A'],
    categories: ['AI工具', '商业趋势', '消费生活'],
    sources: [{ name: '本地投喂', type: 'file', path: 'inbox.md' }],
    candidates_per_run: 6,
    collection: { enabled_industries: ['AI工具', '商业趋势'], include_keywords: [], exclude_keywords: [] },
  },
})
const lastWrite = () => state.writes[state.writes.length - 1]?.data

// 1. normalizeCfg：旧配置补齐 collection，默认全选 categories
{
  reset()
  const old = baseCfg()
  delete old.topic_scope.collection
  sandbox.normalizeCfg(old)
  t('normalizeCfg：旧配置补齐 collection 且默认全选 categories',
    eq(old.topic_scope.collection, { enabled_industries: ['AI工具', '商业趋势', '消费生活'], include_keywords: [], exclude_keywords: [] }))
}
// 2. normalizeCfg：categories 也缺失时默认 []
{
  reset()
  const old = baseCfg()
  delete old.topic_scope.collection
  delete old.topic_scope.categories
  sandbox.normalizeCfg(old)
  t('normalizeCfg：categories 缺失时 enabled_industries 为 []', eq(old.topic_scope.collection.enabled_industries, []))
}
// 3. normalizeCfg：不覆盖用户已填字段（含显式空数组）
{
  reset()
  const cfg = baseCfg()
  cfg.topic_scope.collection = { enabled_industries: ['商业趋势'], include_keywords: ['Agent'], exclude_keywords: ['广告'] }
  sandbox.normalizeCfg(cfg)
  t('normalizeCfg：不覆盖用户已填的 collection 字段',
    eq(cfg.topic_scope.collection, { enabled_industries: ['商业趋势'], include_keywords: ['Agent'], exclude_keywords: ['广告'] }))
  reset()
  const empty = baseCfg()
  empty.topic_scope.collection = { enabled_industries: [] }
  sandbox.normalizeCfg(empty)
  t('normalizeCfg：显式 [] 不被 categories 覆盖', eq(empty.topic_scope.collection.enabled_industries, []))
}
// 4. validateCfg：错误类型报错
{
  reset()
  const badEnabled = baseCfg()
  badEnabled.topic_scope.collection.enabled_industries = 'AI工具'
  const badElem = baseCfg()
  badElem.topic_scope.collection.include_keywords = ['ok', 7]
  const badExclude = baseCfg()
  badExclude.topic_scope.collection.exclude_keywords = {}
  const badSource = baseCfg()
  badSource.topic_scope.sources[0].enabled = 'false'
  const badCollection = baseCfg()
  badCollection.topic_scope.collection = []
  t('validateCfg：enabled_industries 非字符串数组报错',
    sandbox.validateCfg(badEnabled).some(x => x.includes('collection.enabled_industries')))
  t('validateCfg：include_keywords 含非字符串报错',
    sandbox.validateCfg(badElem).some(x => x.includes('collection.include_keywords')))
  t('validateCfg：exclude_keywords 非数组报错',
    sandbox.validateCfg(badExclude).some(x => x.includes('collection.exclude_keywords')))
  t('validateCfg：sources[i].enabled 非布尔值报错',
    sandbox.validateCfg(badSource).some(x => x.includes('sources[0].enabled')))
  t('validateCfg：collection 非对象报错',
    sandbox.validateCfg(badCollection).some(x => x.includes('topic_scope.collection 必须是对象')))
  const good = baseCfg()
  good.topic_scope.sources[0].enabled = false
  good.topic_scope.collection = { enabled_industries: [], include_keywords: ['a'], exclude_keywords: ['b'] }
  t('validateCfg：合法 collection 与布尔 enabled 通过', sandbox.validateCfg(good).length === 0)
}
// 5. fetchSources：原始条目关键词 include / exclude（大小写不敏感）与日志计数
{
  reset()
  const cfg = baseCfg()
  cfg.topic_scope.sources = [{ name: '量子位', type: 'file', path: 'inbox.md' }]
  cfg.topic_scope.collection = { enabled_industries: ['AI工具'], include_keywords: ['AI'], exclude_keywords: ['AD'] }
  state.files['inbox.md'] = [
    '- AI Agent 发布 | https://a.test/1 | 新能力上线',
    '- 广告软文 AI | https://a.test/2 | 纯 ad 推广',
    '- 职场故事 | https://a.test/3 | 无关键词',
    '- 工具测评 | https://a.test/4 | AI 工具横评',
  ].join('\n')
  const got = await sandbox.fetchSources(ctx, cfg)
  t('fetchSources：include 命中 + exclude 剔除（大小写不敏感，覆盖 title/summary/source）',
    eq(got.map(x => x.url), ['https://a.test/1', 'https://a.test/4']))
  t('fetchSources：日志记录了关键词过滤数量',
    state.logs.some(([, msg]) => String(msg).includes('剔除 2 条原始条目')))
}
// 6. fetchSources：disabled source 被跳过
{
  reset()
  const cfg = baseCfg()
  cfg.topic_scope.sources = [
    { name: '禁用源', type: 'file', path: 'disabled.md', enabled: false },
    { name: '启用源', type: 'file', path: 'enabled.md', enabled: true },
  ]
  state.files['enabled.md'] = '- 正常条目 | https://a.test/ok | 摘要'
  const got = await sandbox.fetchSources(ctx, cfg)
  t('fetchSources：enabled=false 的信源被跳过',
    eq(got.map(x => x.title), ['正常条目']) && !state.readPaths.includes('disabled.md'))
}
// 7. scopePrompt：使用 enabled_industries 并明确只输出以上类别
{
  reset()
  const cfg = baseCfg()
  cfg.topic_scope.categories = ['全量类别A', '全量类别B']
  const p = sandbox.scopePrompt(cfg)
  t('scopePrompt：可选类别取 collection.enabled_industries 而非 categories',
    p.includes('可选类别：AI工具、商业趋势') && !p.includes('全量类别A'))
  t('scopePrompt：明确只允许输出以上类别并丢弃其他行业',
    p.includes('只允许输出以上类别，其他行业/类别的条目直接丢弃'))
}
// 8. scanOnce：候选按 enabled_industries 确定性过滤 + collection 快照
{
  reset()
  const cfg = baseCfg()
  state.files['inbox.md'] = [
    '- 条目1 | https://a.test/1 | 摘要1',
    '- 条目2 | https://a.test/2 | 摘要2',
    '- 条目3 | https://a.test/3 | 摘要3',
    '- 条目4 | https://a.test/4 | 摘要4',
  ].join('\n')
  state.llmItems = [
    { title: '候选A', source_url: 'https://a.test/1', category: 'AI工具' },
    { title: '候选B', source_url: 'https://a.test/2', category: '商业趋势' },
    { title: '候选C', source_url: 'https://a.test/3', category: '消费生活' },
    { title: '候选D', source_url: 'https://a.test/4', category: '' },
    { title: '伪造URL', source_url: 'https://a.test/fake', category: 'AI工具' },
  ]
  await sandbox.scanOnce(ctx, cfg)
  const out = lastWrite()
  t('scanOnce：只保留白名单行业候选，丢弃未知/空 category 与伪造信源',
    eq(out.items.map(x => x.title), ['候选A', '候选B']))
  t('scanOnce：filtered_industries 统计被剔除的行业',
    out.filtered_industries?.dropped_total === 2 &&
      eq(out.filtered_industries?.dropped_by_category, { 消费生活: 1, 未分类: 1 }))
  t('scanOnce：写入 collection 快照便于证据追溯',
    eq(out.collection, { enabled_industries: ['AI工具', '商业趋势'], include_keywords: [], exclude_keywords: [] }))
  t('scanOnce：拒绝伪造 URL 计数仍保留', out.rejected_sources === 1)
}
// 9. scanOnce：行业筛选后为空不触发原始条目降级
{
  reset()
  const cfg = baseCfg()
  state.files['inbox.md'] = '- 条目1 | https://a.test/1 | 摘要1'
  state.llmItems = [{ title: '越界候选', source_url: 'https://a.test/1', category: '消费生活' }]
  await sandbox.scanOnce(ctx, cfg)
  const out = lastWrite()
  t('scanOnce：行业筛选后为空不降级展示原始条目',
    eq(out.items, []) && out.warning === '按采集配置筛选后无符合行业的候选' && !!out.filtered_industries)
}
// 10. scanOnce：空 enabled_industries 时不产生候选
{
  reset()
  const cfg = baseCfg()
  cfg.topic_scope.collection = { enabled_industries: [], include_keywords: [], exclude_keywords: [] }
  state.files['inbox.md'] = '- 条目1 | https://a.test/1 | 摘要1'
  await sandbox.scanOnce(ctx, cfg)
  const out = lastWrite()
  t('scanOnce：空 enabled_industries 不产生候选且不调用 LLM',
    eq(out.items, []) && out.warning === '按采集配置筛选后无符合行业的候选' &&
      out.collection.enabled_industries.length === 0 && state.llmCalls === 0)
}
// 11. scanOnce：LLM 不可用降级仍用关键词过滤后的条目，并标注行业筛选未完成
{
  reset()
  const cfg = baseCfg()
  state.files['inbox.md'] = [
    '- AI 条目 | https://a.test/1 | 摘要1',
    '- 被剔除条目 | https://a.test/2 | 摘要2',
  ].join('\n')
  cfg.topic_scope.collection = { enabled_industries: ['AI工具'], include_keywords: [], exclude_keywords: ['剔除'] }
  state.llmThrows = true
  await sandbox.scanOnce(ctx, cfg)
  const out = lastWrite()
  t('scanOnce：LLM 降级使用已关键词过滤的 deduped 条目，标注 category 未分类',
    out.items.length === 1 && out.items[0].category === '未分类' && out.items[0].source_url === 'https://a.test/1')
  t('scanOnce：降级 warning 说明行业筛选未完成', String(out.warning).includes('行业筛选未完成'))
}
// 12. src / lib 一致性
// 13. 旧配置缺 topic_scope.exclude 时补默认值，scopePrompt 不抛 TypeError（只读审查 blocker）
{
  reset()
  const old = baseCfg()
  delete old.topic_scope.exclude
  sandbox.normalizeCfg(old)
  const bad = sandbox.validateCfg(old)
  let prompt = ''
  try { prompt = sandbox.scopePrompt(old) } catch (e) { prompt = 'THROW: ' + e.message }
  t('normalizeCfg/validateCfg/scopePrompt：旧配置缺 exclude 时不崩溃',
    eq(bad, []) && eq(old.topic_scope.exclude, []) && prompt.includes('必须排除：'))
}
// 14. src / lib 一致性
t('lib/index.js 与 src/index.ts 字节一致', lib === src)

console.log(`\n[qa-collection] ${pass} PASS / ${fail} FAIL`)
process.exit(fail ? 1 : 0)
