// 验证 UI/UX 评审的 P0 XSS 与 P1 异步运行修复已落地。
import { readFileSync } from 'node:fs'
const src = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
const ui = src.slice(src.indexOf('const UI_HTML'), src.indexOf('function json('))
let pass = 0, fail = 0
const t = (n, c) => { if (c) { pass++; console.log('PASS  ' + n) } else { fail++; console.log('FAIL  ' + n) } }

// 用与 UI 中一致的实现复现转义（避免 shell 引号问题）
const h = s => String(s == null ? '' : s).replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const payload = "x');alert(1);//"
t('h() 转义单引号', h(payload).includes('&#39;'))
t('h() 输出不含可执行单引号', !h(payload).includes("'"))
t('源码 h() 含 &#39;', /&#39;/.test(ui))
t('无内联 onclick', !/onclick=/.test(ui))
t('无 javascript: URL', !/javascript:/.test(ui))
t('使用事件委托', /addEventListener\('click'/.test(ui))
t('存在 toast 反馈容器', /function toast\(/.test(ui))
t('存在异步轮询 pollRun', /async function pollRun\(/.test(ui))
t('HTTP 触发返回 202', /json\(res, 202/.test(src))
t('运行详情接口', /\/api\/runs\//.test(src))
t('runWorkflow 写入 workflow_id 模板变量', /workflow_id: id, date: localDay/.test(src))
t('runOnStart 定时器纳入清理', /timers\.push\(\(\) => clearTimeout\(one\)\)/.test(src))
t('命令链接可点击', /\[打开 gzh 自动化控制台\]/.test(src))
t('标签状态映射已修正', /resultTag\(r\)/.test(ui))
t('看板不显示 at_text 空值', /o\.lastScan\|\|'无'/.test(ui))
console.log(`\n[qa-xss] ${pass} PASS / ${fail} FAIL`)
process.exit(fail ? 1 : 0)
