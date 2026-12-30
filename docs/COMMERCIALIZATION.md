# dsh-gzh-studio 商用化改造记录（2026-11-23）

> 范围：工程质量层面的「可交付」改造。不含授权/计费/多租户商业化逻辑；内核授权与目标客户需要另行决策。

## 已修复的 P0 缺陷

AI 产品开发团队（需求分析 / 架构 / 代码评审）三方评审后，按优先级修复了以下真实缺陷：

| 缺陷 | 原问题 | 修复 |
|---|---|---|
| Python 探活一次性闩锁 | 首次探活失败后进程内永久锁定错误解释器，改配置不重启无效 | 去掉 `pythonChecked`，只在成功选定后缓存；`loadCfg` 每次可重试 |
| 配置无校验 | 缺字段直接 `undefined.join` 崩在流水线中途；示例配置缺 6 个字段 | `validateCfg` 启动校验 + 可读错误（字段名 + 配置路径）；`examples/config.example.json` 补齐全部必需字段 |
| 门禁否定答案漏判 | 正则要求整段答案恰好等于否定词，「目前还不确定」被判为放行 | 改为包含式检测，覆盖「没做 / 做不到 / 还没 / 无法」等口语否定 |
| 门禁问题表错位 | 成品生产后用户改了四问配置，答案被存到新问题名下 | 绑定成品后一律使用 `reader_gate.json` 里的问题快照；门禁被关闭时在卡片顶部显著警告 |
| 进程锁竞态 | 启动按 pid 删锁，多实例会误删活锁；release 不校验归属 | 锁加 UUID token；删除前重读比对；陈旧只按 TTL；`finally` 等待释放 |
| 送达计数竞态 | 定时与手动推送并发时都读到 count=0，重复刷屏 | 送达前重读计数，额度被占用即让步 |
| QA 脚本硬编码路径 | 运行副本 7 个 QA 脚本写死 `C:/Users/Administrator/...`，换机 ENOENT | 已同步为环境变量 / 相对路径版本；gates 增加硬编码路径断言 |
| 开源仓 gates 误报 | 检查仓库按设计不含的 `rules/`、`data/`，永远 FAIL | 内核不存在时 SKIP；设置 `GZH_KERNEL_HOME` 可启用该项校验 |
| 路径回退（上一轮） | `STUDIO` 写死 Administrator，当前用户下配置读取失败 | 自动探测候选路径 + `GZH_STUDIO_HOME` 覆盖 |

## 验证

在开源工作区与运行时副本均已通过：

```bash
cd dsh-studio
node scripts/gates/run.mjs          # PASS（无内核时 SKIP 内容层检查）
GZH_KERNEL_HOME=<内核目录> node scripts/gates/run.mjs   # PASS（含内容层检查）
node scripts/qa-commercial.mjs      # 17 PASS / 0 FAIL
node scripts/qa-build.mjs           # 10 PASS / 0 FAIL
```

运行时副本：`D:/BaiduSyncdisk/project/gzh-agent/dsh-studio`（备份在同级 `.dsh-studio-backup-20261123`）。
同步后必须**完全退出并重启 DSH**，再敲 `/gzh-doctor` 确认。

## 未解决 / 需决策（非代码问题）

1. **内核授权**：`gzh.py/core/` 当前 License 待定；要分发/售卖必须先确认内核许可与交付范围。
2. **商业模式与计费单位**：买断 / 订阅 / 按篇？宿主模型 token 由客户自己的 provider 账单承担。
3. **多账号隔离**：当前仍是单 `STUDIO` 全局状态；若卖团队版，需按租户命名空间隔离 `state/`、锁与会话送达。
4. **image_api**：README/配置里只是展示字符串，代码未实现；商用宣传中应删除或标注为路线图。
5. **跨平台**：Edge 截图与 `CREATE_NO_WINDOW` 限定 Windows；需明确支持矩阵。

## 兼容性

- DSH 0.1.7-rc.2（最低声明）/ 0.2.1-rc.5（timer 教训）/ 0.2.2-rc.5（当前实测）。
- `inject` 保持 `['commands','timer']`；`llm/sessions/agents` 仍用 `ctx.get` 按需取，避免 PENDING。
- surface `replace` 失败自动降级为 `append`；`timer` dispose/id 双形态兼容保留。
- 状态文件只增字段不改语义；旧 `state/*.json` 原地可读。
