// build = copy：零依赖，src/index.ts（纯 JS 语法）直接复制为 lib/index.js。
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = dirname(dirname(fileURLToPath(import.meta.url)))
mkdirSync(join(root, 'lib'), { recursive: true })
copyFileSync(join(root, 'src', 'index.ts'), join(root, 'lib', 'index.js'))
console.log('[gzh-console] bundle ok: lib/index.js')
