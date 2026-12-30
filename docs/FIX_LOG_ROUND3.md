# PM 最终验收偏差收尾（2026-11-23）

PM 第二轮最终验收结论"有条件通过"，指出两处口径/文案偏差，均已收尾。

| 编号 | PM 发现 | 修复 | 验证 |
|---|---|---|---|
| OBS-01 状态码偏差 | 材料称"已修为 404"，PM 实跑为 400：`getWorkflow` 对不存在的 ID 抛错，落到 router catch `\|\|400`，判空分支永远到不了 | 改判空为显式 `try { await getWorkflow(id) } catch { return 404 }` | 新增 `scripts/qa-obs01-verify.mjs`，真实 HTTP 实测返回 **404** `{"error":"工作流不存在：does-not-exist"}` ✅ |
| P8 旧文案 | 根 README L10 仍写"全自动生产"，与"成稿权在人、写作靠 /gzh-pick"口径冲突 | README 改为三插件表；dsh-studio 描述改为"内容生产流水线…写作由会话 LLM 承担，人工放行"；新增"自动化边界"引用块明确不是无人值守全自动 | 静态核对 ✅ |

## 收尾后全量回归（最终）

```
dsh-console gates  PASS
qa-console         17 PASS / 0 FAIL
qa-xss             15 PASS / 0 FAIL
qa-e2e-probe       32 PASS / 0 FAIL
qa-d02-regression   2 PASS / 0 FAIL
qa-full-suite      46 PASS / 0 FAIL
qa-obs01-verify     1 PASS（OBS-01 真实返回 404）
qa-commercial      17 PASS / 0 FAIL   （dsh-studio）
dsh-studio gates   PASS（含业务内核 rules SKIP）
─────────────────────────────────────
合计 130 PASS + 2 gates PASS，0 FAIL
```

工作区与运行副本 `src/index.ts` / `lib/index.js` md5 均为 `8b763495095e4af7b096f4e8bd161962`。

## 仍存遗留（不在本轮范围，如实保留）

- **商用化 5 项**：内核授权、计费单位、多租户隔离、image_api、跨平台——正式商用对外发布前必须解决。
- **真人浏览器实测**：Tabbit Browser Runtime Service 不可用，六页 UI（门禁卡、数据管理、候选编号/复制、待办 ID/复制、耗时、Tab/Esc/Shift+Tab、窄屏）未做人工浏览器验收。
- **真机 DSH 重启 E2E**：新 Host JS 需重启 DSH 加载；`/gzh-*` 命令与定时任务全链路未在真实宿主点测。
