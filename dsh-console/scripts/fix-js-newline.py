# -*- coding: utf-8 -*-
# 修复 UI_HTML 模板字符串里 \n 被解析为真实换行，导致生成的 <script> 语法错误。
import io, sys
p = 'src/index.ts'
t = io.open(p, encoding='utf-8', newline='').read()

# 在 TS 源码里，UI_HTML 反引号模板中需要写成 \\n 才能让输出的 JS 得到 \n 转义。
old = "}).join('\\n')+(r.error?'\\n错误：'+r.error:'')"
new = "}).join('\\\\n')+(r.error?'\\\\n错误：'+r.error:'')"
n = t.count(old)
if n != 1:
    print('ERROR: expected 1 match, got', n, file=sys.stderr); sys.exit(1)
t = t.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='').write(t)
print('patched showRun newline escaping')
