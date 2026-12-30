// P0 商用化回归：门禁否定识别 / 配置校验 / 锁 token 语义 / gates 干净布局。
// 零依赖，不进 DSH，不读作者本机路径。
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const src = readFileSync(join(root, 'src', 'index.ts'), 'utf8')
const lib = readFileSync(join(root, 'lib', 'index.js'), 'utf8')
let pass = 0, fail = 0
const t = (name, cond) => { if (cond) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name) } }

// 从源码抽出常量/函数在沙箱里执行，避免为了纯逻辑启动整个插件。
const grab = (re) => (src.match(re) || [])[1] || ''
const evalExpr = (expr) => Function('return (' + expr + ')')()

const negative = evalExpr(grab(/const NEGATIVE_ANSWER = (\/.*\/)/))
t('否定：整词"不确定"', negative.test('不确定'))
t('否定：口语"目前还不确定能不能全自动"', negative.test('目前还不确定能不能全自动'))
t('否定："没有，还没做"', negative.test('没有，还没做'))
t('否定："这块做不到"', negative.test('这块做不到'))
t('肯定："已接入 CI，日志见 pipeline.json"', !negative.test('已接入 CI，日志见 pipeline.json'))
t('肯定："无门槛，无额外依赖，装好 DSH 就能用"', !negative.test('无门槛，无额外依赖，装好 DSH 就能用'))
t('肯定："没有额外依赖，只要 Node 18+"', !negative.test('没有额外依赖，只要 Node 18+'))
t('肯定：如实写门槛限制「没装 Python 的机器用不了」', !negative.test('需要 Python 3.10+，没装 Python 的机器用不了'))
t('肯定：如实写平台限制「不支持 macOS」', !negative.test('不支持 macOS，Edge 截图仅 Windows'))
t('肯定：如实写边界「没有做自动发布，成稿由人工放行」', !negative.test('没有做自动发布，成稿由人工放行'))
t('肯定：如实写边界「还没装 Python 的机器用不了」', !negative.test('还没装 Python 的机器用不了'))
t('否定："无法"整句', negative.test('无法'))
t('否定："不行"整句', negative.test('不行'))
t('否定："否。"整句', negative.test('否。'))
t('锁：陈旧/无 token 锁清理按 mtime TTL', /async function deleteStaleLock/.test(src) && /idleMs > STALE_MS/.test(src))

t('配置校验：检查 topic_scope.sources', /topic_scope\.sources 必须是数组/.test(src))
t('配置校验：检查 content_spec.structure', /content_spec\.structure 必须是对象/.test(src))
t('配置校验：可读错误含配置路径', /configErrorMessage\(file, bad\)/.test(src))
t('旧配置兼容：loadCfg 归一化后再强校验', /validateCfg\(normalizeCfg\(cfg\)\)/.test(src) && /type: 'rss'/.test(src))
t('Python 探活失败不锁死（无 pythonChecked 闩锁）', !/pythonChecked/.test(src) && /pythonReady = true/.test(src))

t('门禁：绑定成品后使用快照问题', /const qs = g\.questions\?\.length === 4 \? g\.questions : qsNow/.test(src))
t('门禁：关闭时显示 GATE_DISABLED 式警告', /门禁已在配置中关闭/.test(src))

t('锁：token 归属校验', /s\.token === token/.test(src))
t('锁：按 TTL 判断陈旧而非 pid', !/s\.pid !== process\.pid/.test(src))
t('锁：finally 等待释放', /await releaseLock\(pick\.title\)/.test(src))
t('送达：写盘前重读计数', /const after = force \? st : await readJson\(DELIVERY_STATE, st\)/.test(src))

t('lib 与 src 同步', lib.includes('pythonReady = true') && src.includes('pythonReady = true'))
t('gates 不再强制开源仓自带 rules', !/fails\.push\('缺 rules\/rules\.md'\)/.test(readFileSync(join(root, 'scripts', 'gates', 'run.mjs'), 'utf8')))

console.log(`\n[qa-commercial] ${pass} PASS / ${fail} FAIL`)
process.exit(fail ? 1 : 0)
