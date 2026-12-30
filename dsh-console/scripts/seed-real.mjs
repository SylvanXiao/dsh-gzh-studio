// 用新代码对真实 studio state 执行一次 seedWorks，预置成果数据。
// 使用随机端口并随即关闭，避免与正在运行的 8787 冲突。
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createServer as createNetServer } from 'node:net'

const port = await new Promise(res => { const s = createNetServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }) })
process.env.GZH_STUDIO_HOME = 'C:/Users/a/WorkBuddy/自媒体内容/内容生产'
process.env.GZH_CONSOLE_PORT = String(port)
process.env.GZH_CONSOLE_HOST = '127.0.0.1'

const lib = new URL('../lib/index.js', import.meta.url)
const disposers = []; let service = null
const ctx = {
  commands: { register: () => {} },
  logger: { info: () => {}, error: (...a) => console.error('ERR', ...a) },
  effect: fn => { const c = fn(); if (typeof c === 'function') disposers.push(c) },
  on: () => () => {},
  provide: (k, v) => { if (k === 'gzhConsole') service = v },
}
const mod = await import(lib.href + '?t=' + Date.now())
mod.apply(ctx, {})
for (let i = 0; i < 50 && !service; i++) await new Promise(r => setTimeout(r, 20))
if (!service) { console.error('service 未就绪'); process.exit(1) }
await service.init()
const r = await service.seedWorks()
console.log('seed:', JSON.stringify(r))
console.log('works:', JSON.stringify(await service.listWorks(), null, 2))
for (const d of disposers) { try { await d() } catch {} }
