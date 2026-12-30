// QA 盲点补测：校验控制台 HTML 里内嵌的 <script> 是否是合法 JS。
// 关键：必须先求值 TS 的 UI_HTML 模板字符串（\n、\' 会被引擎解析），
// 拿到真实输出的 HTML 再校验——直接检查模板原文会漏掉转义被解析导致的语法错误。
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

let pass = 0, fail = 0
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  PASS  ' + name + (detail ? '  ' + detail : '')) }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  ' + detail : '')) }
}

const src = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
const m = src.match(/const UI_HTML = (`[\s\S]*?`)\s*;?\s*\n/)
ok('找到 UI_HTML 模板表达式', !!m)
if (!m) { console.log(`[qa-ui-syntax] ${pass} PASS / ${fail} FAIL`); process.exit(1) }

// 求值模板字符串，模拟 JS 引擎对 \n \' 等转义的解析，得到真实 HTML。
let html
try {
  html = new Function('return ' + m[1])()
  ok('UI_HTML 模板可求值', typeof html === 'string', html.length + ' chars')
} catch (e) {
  ok('UI_HTML 模板可求值', false, e.message)
  console.log(`[qa-ui-syntax] ${pass} PASS / ${fail} FAIL`); process.exit(1)
}

const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/)
ok('找到内嵌 script', !!scriptMatch)
if (!scriptMatch) { console.log(`[qa-ui-syntax] ${pass} PASS / ${fail} FAIL`); process.exit(1) }

const script = scriptMatch[1]
const d = mkdtempSync(join(tmpdir(), 'ui-syntax-'))
const f = join(d, 'inline.mjs')
writeFileSync(f, script, 'utf8')
try {
  execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' })
  ok('真实输出的 JS 语法合法（不会卡在"加载中"）', true, script.length + ' chars')
} catch (e) {
  const err = (e.stderr || Buffer.from('')).toString()
  ok('真实输出的 JS 语法合法（不会卡在"加载中"）', false, err.split('\n').slice(0, 4).join(' | '))
}

// 关键 DOM id
for (const id of ['main', 'sub', 'nav', 'toast', 'mask', 'modalTitle', 'modalBody']) {
  ok('DOM #' + id + ' 存在', html.includes('id="' + id + '"'))
}
ok('初始化调用 renderNav();load() 存在', /renderNav\(\);load\(\);/.test(script))
ok('files 解包修复仍在（filesRes.files||[]）', /filesRes\.files\|\|\[\]/.test(script))
const boardCss = html.match(/\.board\{([^}]*)\}/)
ok('成果看板存在 .board 样式', !!boardCss)
ok('成果看板无左右滚动（不出现 overflow-x:auto）', !!boardCss && !/overflow-x\s*:\s*auto/.test(boardCss[1]))
ok('成果看板按行换行排布（grid 3 列）', !!boardCss && /display\s*:\s*grid/.test(boardCss[1]) && /repeat\(3,minmax\(0,1fr\)\)/.test(boardCss[1]))
ok('看板列无固定宽度（min-width:0）', /\.col\{[^}]*min-width\s*:\s*0/.test(html))
ok('窄屏响应式换行存在', /@media\(max-width:760px\)\{\.board\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\}/.test(html))
ok('空阶段不默认铺开（仅渲染有成果的阶段）', script.includes('const visibleStages=showAllStages?STAGES:activeStages'))
ok('空阶段文案明确为「该阶段暂无成果」', script.includes('该阶段暂无成果'))
ok('空阶段汇总与展开开关存在', script.includes('另有 ') && script.includes('toggleEmptyStages'))
ok('全空时展示引导空态而非多个空列', script.includes('当前没有任何成果'))

console.log(`\n[qa-ui-syntax] ${pass} PASS / ${fail} FAIL`)
process.exit(fail ? 1 : 0)
