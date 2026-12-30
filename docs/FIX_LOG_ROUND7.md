# 第 7 轮：成果工作台（全流程在插件内闭环）

## 需求
用户：`你重新设计一下吧：1. 每个成果要能让我点开查看；2. 能让你编辑修改；3. 修改完成后，能推动到下一步。整个流程要都能在这个插件里去实现不仅仅是看。`

## 设计
把控制台从"只读看板"升级为"内容生产工作台"。核心是新增作品库 `state/console/works.json`，一条作品按 6 阶段状态机流转：

`候选 → 写作中 → 已成稿 → 待门禁 → 已放行 → 已送达`

每个作品是一张卡片：**点开**看详情、**编辑**标题/来源/摘要/正文/读者四问、**推进**到下一步。门禁阶段有放行校验（四问须全部回答且无「否/不确定」，否则标记需改稿）。

## 实现（dsh-console/src/index.ts）
- 常量：`WORKS_FILE`、`STAGES` 6 阶段、`STAGE_KEYS`。
- `ensureWorks()`：首次初始化建空 works.json。
- `ConsoleService` 新增：`listWorks / getWork / saveWork(创建或编辑，编辑时禁止篡改 stage) / deleteWork / advanceWork(状态机+门禁校验+history 记录) / seedWorks(从候选+result 幂等导入)`。
- router 新增：`GET/POST /api/works`、`POST /api/works/seed`、`GET/PATCH/DELETE /api/works/:id`、`POST /api/works/:id/advance`（不存在作品返回 404）。
- UI：默认打开「成果工作台」tab；6 列看板 + 作品卡片；新建编辑弹窗 `workMask`（标题/阶段/来源/摘要/正文 textarea/读者四问 grid/流转记录/保存+推进+删除）；键盘 Escape/Tab 焦点管理。
- 诚实边界：LLM 写作仍由 DSH 会话 `/gzh-pick` 承担；正文可在此编辑或粘贴会话产出；门禁不放行机器自动发布。

## 验证
- 新增 `scripts/qa-works.mjs`：23 PASS / 0 FAIL（含 seed 幂等、编辑不改 stage、状态机、门禁四问校验、history、404、页面 DOM）。
- 全量回归：qa-console 17 / qa-xss 15 / qa-e2e-probe 32 / qa-full-suite 46 / qa-obs01 / qa-d02 2 / qa-ui-syntax 13，全 PASS。合计 148 PASS / 0 FAIL。
- src/lib/运行副本 md5 一致 `635c6d31…`。
- 真实 studio state 已 `seedWorks`：导入 2 条作品（1 gate + 1 candidate）。

## 展示
- 生成独立交互预览 `成果工作台-预览.html`（根目录，离线双击可开）：跑真实 UI 代码 + mock api（localStorage 持久化），预置覆盖全部 6 阶段的 6 条作品，可直接点开/编辑/推进演示，不影响真实工作区。
- 实时 8787 需重启 DSH 后加载新 UI。
