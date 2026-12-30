// OBS-01 验证：不存在的 workflow ID 触发 run 必须返回 404（非 202、非 400）。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const d = mkdtempSync(join(tmpdir(), 'obs01-'))
mkdirSync(join(d, 'state'), { recursive: true })
writeFileSync(join(d, 'config.json'), '{"paths":{},"topic_scope":{},"content_spec":{},"reader_gate":{"enabled":true}}', 'utf8')
process.env.GZH_STUDIO_HOME = d.replace(/\\/g, '/')
process.env.GZH_AGENT_HOME = d.replace(/\\/g, '/')
const port = 18871 + Math.floor(Math.random() * 500)
process.env.GZH_CONSOLE_PORT = String(port)
const modFile = join(d, 'c.mjs')
writeFileSync(modFile, readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8'), 'utf8')

const ctx = { commands: { register() {} }, logger: {}, effect() {}, provide() {} }
const mod = await import(pathToFileURL(modFile).href)
mod.apply(ctx, {})
await new Promise(r => setTimeout(r, 600))
const base = `http://127.0.0.1:${port}`
try {
  const res = await fetch(base + '/api/workflows/does-not-exist/run', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  })
  const body = await res.text()
  const ok = res.status === 404
  console.log(ok ? 'PASS  OBS-01: 不存在的 ID 返回 404' : 'FAIL  OBS-01: 返回 ' + res.status, body)
  process.exit(ok ? 0 : 1)
} catch (e) {
  console.log('FAIL  OBS-01: 请求失败', e.message)
  process.exit(1)
}
