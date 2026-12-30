// gzh-console 形态门禁：零依赖、命令名约束、build=copy、无硬编码作者路径、导出齐全。
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const fails = []
if (pkg.type !== 'module') fails.push('type 必须 module')
if (pkg.main !== 'lib/index.js') fails.push('main 必须 lib/index.js')
for (const k of ['.', './package.json', './cordis.patch.yml', './locale/*.json', './icon'])
  if (!pkg.exports?.[k]) fails.push('exports 缺 ' + k)
if (Object.keys(pkg.dependencies || {}).length) fails.push('必须零 npm 依赖')
if (!existsSync(join(root, 'lib', 'index.js'))) fails.push('缺 lib/index.js，先 npm run bundle')
const src = readFileSync(join(root, 'src', 'index.ts'), 'utf8')
const lib = readFileSync(join(root, 'lib', 'index.js'), 'utf8')
if (src !== lib) fails.push('src 与 lib 不一致，重新 build')
if (!/export const inject\s*=/.test(src)) fails.push('缺 inject 声明')
if (!/export function apply\(/.test(src)) fails.push('缺 apply 入口')
if (!/ctx\.commands\.register\(/.test(src)) fails.push('缺命令注册')
if (!/createServer\(/.test(src)) fails.push('缺 Web 控制台服务')
for (const m of src.matchAll(/name:\s*'([^']+)'/g)) {
  if (/^(gzh-)/.test(m[1]) && !/^[a-z][a-z0-9_-]*$/.test(m[1])) fails.push('命令名不合法：' + m[1])
}
// 允许在 resolveHome 的“存在性探测候选列表”里出现回退路径（与 gzh-studio 修复同款），
// 但禁止在别处把作者路径写死为唯一值。
const withoutFallbacks = src.replace(/resolveHome\('(?:GZH_STUDIO_HOME|GZH_AGENT_HOME)', \[[\s\S]*?\]\)/g, 'resolveHome()')
if (/C:\/Users\/Administrator/.test(withoutFallbacks)) fails.push('探测列表之外含硬编码 Administrator 路径')
if (/D:\/BaiduSyncdisk/.test(withoutFallbacks)) fails.push('探测列表之外含硬编码 BaiduSyncdisk 路径')
for (const f of ['locale/en.json', 'locale/zh.json', 'docs/DETAIL.md', 'docs/preview.svg', 'icon.svg', 'cordis.patch.yml'])
  if (!existsSync(join(root, f))) fails.push('缺文件：' + f)
// P0 XSS 回归：禁止内联事件处理器 / javascript: URL / 未转义单引号。
if (!existsSync(join(root, 'scripts', 'qa-xss.mjs'))) fails.push('缺 XSS 回归 scripts/qa-xss.mjs')
if (fails.length) { console.error('[gzh-console gates] FAIL:\n  ' + fails.join('\n  ')); process.exit(1) }
console.log('[gzh-console gates] PASS')
