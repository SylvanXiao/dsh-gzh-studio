# 常见现象排查（自用）

## 页面一直卡在「加载中…」，六页都不显示

**现象**：打开 `http://127.0.0.1:8787/`，顶部显示"gzh 自动化控制台 加载中…"，主内容区一直不出东西。

**根因**：2026-11-24 发现内嵌 JS 有语法错误——`flowArgs` 输入框的 `placeholder=\'{"args"...}\'` 在模板字符串里 `\'` 变成单引号，写进 HTML 后变成单引号字符串套单引号，整个 `<script>` 无法执行，`renderNav();load()` 从未运行。QA 的 API/XSS/E2E 脚本都没校验过"渲染出的 HTML 里的 JS 语法"，是盲点。

**修复**：placeholder 改用双引号 + HTML 实体 `&quot;`。新增 `scripts/qa-ui-syntax.mjs` 专门校验内嵌 JS 语法 + 关键 DOM id + 初始化调用（12 项），已加入全量回归。

**处理**：源码已修、全量回归全绿；**重启 DSH 让 8787 加载新代码**，再 Ctrl+F5 刷新页面。

## 打开「数据管理」页报 `files.map is not a function`

**现象**：截图显示"数据加载失败：files.map is not a function"。

**原因**：这是修复前的旧前端 JS 残留在浏览器缓存里。当前后端的 `/api/state/files` 返回 `{files:[...]}`，旧前端直接 `files.map` 才崩。当前代码已修为 `const files = filesRes.files || []`。

**处理**：在控制台页面按 **Ctrl+F5 强制刷新**。若 DSH 未重启过，先完全重启 DSH 再刷新。

**如何自查是否新代码**（有 Node 就能跑）：
```bash
# 不存在的工作流 ID：新代码返回 404，旧代码返回 202
curl -s -X POST http://127.0.0.1:8787/api/workflows/__probe__/run \
  -H 'content-type: application/json' -d '{}' -w '\nHTTP %{http_code}\n'
```
返回 `HTTP 404` = 新代码已生效；`HTTP 202` = 还是旧代码，需重启 DSH。

**注意**：MSYS/curl 终端会把 JSON 里的 `\\` 显示成 `\`，看起来像非法转义，实际字节是合法的。用以下方式验证真实 JSON：
```bash
node -e "fetch('http://127.0.0.1:8787/api/state/files').then(r=>r.text()).then(t=>{JSON.parse(t);console.log('JSON OK')})"
```

## 截图文字看不清 / 我这边读不了图

本会话视觉服务未配置（modlens 无 provider、当前模型不支持图像输入）。已用 Windows 系统自带 OCR 读取，脚本在 `scripts/ocr_read.py`（依赖 `winrt-Windows.Media.Ocr` 等包，已安装）。
