# @ai-workspace-lab/dsh-workbench-analytics

适用于 **DeepSeek Harness (`dsh`)** 与 **XWorkmate** 的独立可选工作台数据统计看板插件。

- **独立非内置**：不强制写入发行版默认清单，可通过 `dshmarket` 或本地路径自由安装、启停与卸载。
- **五大视图**：`数据总览`、`模型分析`、`我的待办`、`项目 / 专项`、`收件箱`，支持 `全部 / 30日 / 7日` 时间窗口实时联动。
- **真实数据聚合**：Host 侧只读接口 `GET /plugins/workbench-analytics/summary` 直接聚合 `DSH_HOME/sessions/`（兼容 `.v4.jsonl.zstd` 与 `.jsonl`），受 `webServer.verifyDesktop` 保护。

## 开发与校验

```bash
pnpm install
pnpm run typecheck
pnpm run test
pnpm run build
```
