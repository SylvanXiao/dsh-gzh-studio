# -*- coding: utf-8 -*-
# 修复内嵌 JS 语法错误：flowArgs 的 placeholder 用单引号套单引号导致整个脚本崩溃。
import io, sys
p = 'src/index.ts'
t = io.open(p, encoding='utf-8', newline='').read()
old = r'''placeholder=\'{"args":{"file":"文章.md"}}\' '''
new = r'''placeholder="{&quot;args&quot;:{&quot;file&quot;:&quot;文章.md&quot;}}" '''
if t.count(old) != 1:
    print('ERROR: expected 1 match, got', t.count(old), file=sys.stderr); sys.exit(1)
t = t.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='').write(t)
print('patched flowArgs placeholder')
