# 致命 UI Bug 修复（2026-11-24）

## 现象（用户截图）

打开 `http://127.0.0.1:8787/` 后页面一直卡在「gzh 自动化控制台 加载中…」，六页内容都不渲染。上一张截图还出现过「数据管理加载失败：files.map is not a function」。

## 根因：内嵌 JS 语法错误，整个 script 无法执行

`UI_HTML` 里 `flowArgs` 输入框写成：

```
placeholder=\'{"args":{"file":"文章.md"}}\'
```

在 TS 模板字符串中 `\'` 被解析为单引号，写进 HTML 后 JS 看到的是：

```
placeholder='{"args":...}'   ← 单引号字符串里套单引号
```

这是非法的 JS 语法 → 整个 `<script>` 解析失败 → `renderNav();load()` 从未执行 → 页面永远停在"加载中…"。所有页面的数据加载都瘫痪（上一张截图的 `files.map` 报错也是同一来源——脚本没跑，或跑的是更早的坏版本）。

## 为什么 QA 没发现

之前的 `qa-console` / `qa-xss` / `qa-e2e-probe` / `qa-full-suite` 全部只测 **API 与 JSON 契约**，从没把 `UI_HTML` 渲染出的 `<script>` 拿去做 `node --check`。这是覆盖率盲点。

## 修复

1. placeholder 改为双引号 + HTML 实体：`placeholder="{&quot;args&quot;:{&quot;file&quot;:&quot;文章.md&quot;}}"`。
2. 新增 `scripts/qa-ui-syntax.mjs`：从源码提取 UI_HTML 的内嵌 script，做 `node --check` 语法校验，并检查 7 个关键 DOM id、初始化调用 `renderNav();load();`、`filesRes.files||[]` 修复——共 12 项。已纳入全量回归。
3. `check-my-setup.mjs` 增加页面 JS 修复检测项。

## 结果

```
qa-ui-syntax     12 PASS / 0 FAIL   （新增，此前盲点）
qa-console       17 PASS / 0 FAIL
qa-xss           15 PASS / 0 FAIL
qa-e2e-probe     32 PASS / 0 FAIL
qa-full-suite    46 PASS / 0 FAIL
qa-obs01-verify   1 PASS
```

源码/产物/运行副本 md5 一致（`fca11a8a…`）。

## 第二层 bug：showRun 里的 \n 换行符（2026-11-24 22:16 修复）

用户 22:10 重启后截图仍卡"加载中"。复查 8787 实际提供的页面 JS，发现**第二处语法错误**：

```
showRun: ... .join('\n') + (r.error?'\n错误：'+r.error:'')
```

在 TS 的 `UI_HTML` 反引号模板字符串里，`\n` 被引擎解析成**真实换行符**，写进 `<script>` 后变成跨行字符串字面量 → 整个脚本再次语法崩溃。

**为什么第一个校验脚本没抓到**：初版 `qa-ui-syntax.mjs` 提取的是**模板原文**而非**求值后的字符串**，检查的是错的文本，误报 12 PASS。已重写为先 `new Function('return '+template)()` 求值、再对真实输出做 `node --check`，并做了反向验证（故意回退坏版本 → 脚本确实 FAIL）。

**修复**：模板里改写为 `\\n`，最终 JS 输出正确的 `\n` 转义。

### 时间线（解释用户"重启了还是不行"）

| 时间 | 事件 |
|---|---|
| 22:10:26 | 用户重启 DSH，8787 加载当时磁盘上的 lib（含 placeholder 修复、OBS-01，但**无换行修复**） |
| 22:16:02 | lead 发现并修复换行 bug，重写 lib |
| 之后 | 8787 进程内存里仍是 22:10 的旧代码 → 页面仍卡 |

指纹佐证：8787 页面里 placeholder 修复（`&quot;args&quot;`）与 OBS-01（404）都在（早期修复），唯独缺换行修复（22:16）——证明加载的就是同一份文件，只是需要**在 22:16 之后再次重启**。

### 最终校验（重启前已完成）

用 `lib/index.js` 求值出的真实页面 JS 做 `node --check` → **PASS（11948 chars）**，placeholder 修复、换行转义均确认在位。`qa-ui-syntax.mjs` 13 PASS。全量回归全绿，磁盘 md5 `dcbb1fe6…`。

**待用户操作**：在 22:16 之后**再重启一次 DSH**，8787 重新加载 lib 后页面即恢复；`check-my-setup.mjs` 的"页面 JS 语法合法"项会转绿。
