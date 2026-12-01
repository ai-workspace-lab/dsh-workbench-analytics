# @ai-workspace-lab/dsh-workbench-analytics

适用于 **DeepSeek Harness (`dsh`)** 与 **XWorkmate** 的独立可选工作台数据统计看板插件。

- **独立非内置**：不强制写入发行版默认清单，可通过 `dshmarket` 或本地路径自由安装、启停与卸载。
- **六大视图**：`数据总览`、`模型分析`、`我的待办`、`项目 / 专项`、`任务看板`、`收件箱`，支持 `全部 / 30日 / 7日` 时间窗口实时联动。
- **合并任务看板页签**：将 `任务看板` 合并到 `工作台` Tab（5 列拖拽看板：`待规划` / `待办` / `进行中` / `已完成` / `已失败`，自动兼容迁移既有 `task-board/ledger-v2.json` 任务，同时保留左侧 `自动化任务` 独立标签页）。
- **连接器 -> GitHub 同步**：在 Host 侧复用 `@ai-workspace-lab/dsh-connectors` 的 `github` 授权凭据（零 Token 泄露给前端或缓存文件），同步 **组织 (Organizations)**、**Projects v2 / 仓库 (Repos)** 与 **Issues / 任务清单**，并支持一键导入看板卡片。
- **真实数据聚合**：`/plugins/workbench-analytics/{summary,board,board/sync-github,github/*}` 全量受 `webServer.verifyDesktop` 保护，兼容 `.v4.jsonl.zstd` 多帧会话与 `.jsonl` 记录。

## 开发与校验

```bash
pnpm install
pnpm run typecheck
pnpm run test
pnpm run build
```
