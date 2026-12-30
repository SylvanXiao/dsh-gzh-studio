// 自用自检：DSH 重启后跑 `node dsh-console/scripts/check-my-setup.mjs`。
// 检查项：8787 是否是新代码、候选是否干净、自动化是否启用、数据是否可读。
import { readFile } from 'node:fs/promises'

const BASE = process.env.GZH_CONSOLE_URL || 'http://127.0.0.1:8787'
let pass = 0, fail = 0
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  ✅ ' + name + (detail ? '  ' + detail : '')) }
  else { fail++; console.log('  ❌ ' + name + (detail ? '  ' + detail : '')) }
}
async function api(p, opt) {
  const r = await fetch(BASE + p, opt)
  let body
  try { body = await r.json() } catch { body = {} }
  return { status: r.status, body }
}

console.log('gzh 自用环境自检 @ ' + BASE + '\n')

// 1. 服务存活
let alive = false
try { alive = (await api('/api/overview')).status === 200 } catch {}
ok('控制台 8787 可访问', alive)
if (!alive) {
  console.log('\n服务没起来：确认 DSH 已重启、gzh-console 插件已启用（Plugins 列表里有 gzh-console）。')
  process.exit(1)
}

// 2. 是否新代码：不存在的流程 ID 应返回 404（旧代码返回 202）
const probe = await api('/api/workflows/__setup_probe__/run', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
}).catch(() => ({ status: 0 }))
ok('已加载最新代码（新界面/新逻辑生效）', probe.status === 404,
  probe.status === 202 ? '仍是旧代码 → 需完全退出并重启 DSH' : 'status=' + probe.status)

// 2b. 校验 8787 实际提供的页面 JS 语法（卡在"加载中…"= script 语法错误）
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
try {
  const html = await (await fetch(BASE + '/')).text()
  const m = html.match(/<script>([\s\S]*?)<\/script>/)
  if (!m) { ok('页面 JS 语法合法', false, '无 script'); }
  else {
    const f = join(mkdtempSync(join(tmpdir(), 'setup-js-')), 'inline.mjs')
    writeFileSync(f, m[1], 'utf8')
    try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); ok('页面 JS 语法合法（不会卡在"加载中"）', true) }
    catch { ok('页面 JS 语法合法（不会卡在"加载中"）', false, '8787 仍是坏版本 → 需重启 DSH') }
  }
} catch (e) { ok('页面 JS 语法合法', false, e.message) }
// 3. 候选数据干净：无"共 N 条"垃圾行、每条带 tXXX 编号
const cand = await api('/api/state/candidates.json')
const items = cand.body?.data?.items || []
const garbage = items.filter(x => /^共\s*\d+\s*条/.test(x.title || ''))
const noId = items.filter(x => !/^t\d+$/.test(x.id || ''))
ok('候选数据已刷新且干净', items.length > 0 && garbage.length === 0,
  items.length + ' 条候选，垃圾行 ' + garbage.length)
ok('候选带 tXXX 编号（可在界面复制开写命令）', noId.length === 0 && items.length > 0,
  items.map(x => x.id).join(', '))

// 4. 自动化启用
const wfs = await api('/api/workflows')
const daily = (Array.isArray(wfs.body) ? wfs.body : []).find(w => w.id === 'daily-scan')
ok('每日自动扫描已启用', !!daily?.enabled && daily?.trigger?.type === 'interval',
  daily ? `每 ${daily.trigger?.hours || '?'} 小时` : '未找到')
ok('启动补跑已关闭（重启不堆待办）', daily?.trigger?.runOnStart === false,
  daily ? `runOnStart=${daily.trigger?.runOnStart}` : '未找到')

// 5. 待办可见
const tasks = await api('/api/tasks')
const open = (Array.isArray(tasks.body) ? tasks.body : []).filter(t => t.status === 'open')
ok('待办交接可读', Array.isArray(tasks.body), open.length + ' 条开放待办')

// 6. 关键 API 健康
for (const [name, p] of [['总览', '/api/overview'], ['工作流', '/api/workflows'], ['运行历史', '/api/runs'], ['配置', '/api/config']]) {
  const r = await api(p).catch(() => ({ status: 0 }))
  ok(name + ' API 正常', r.status === 200)
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
if (probe.status === 202) {
  console.log('\n⚠️  你还在用旧代码。界面里的「编号列 / 复制按钮 / 模板下拉 / 门禁卡」需要完全重启 DSH 才会出现。')
  console.log('    （数据文件已是最新，所以候选现在就是干净的。）')
}
process.exit(fail ? 1 : 0)
