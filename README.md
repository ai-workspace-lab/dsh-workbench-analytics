# @ai-workspace-lab/dsh-workbench-analytics

Optional standalone Workbench Analytics Dashboard plugin for **DeepSeek Harness (`dsh`)** and **XWorkmate**.

- **Non-built-in / Optional**: Designed to be installed, enabled, disabled, or uninstalled independently via `dshmarket` or `dsh` profile configuration without modifying core distro manifests.
- **5 Views**: Overview (`数据总览`), Model Analytics (`模型分析`), My Todos (`我的待办`), Projects (`项目 / 专项`), and Inbox (`收件箱`).
- **Live Host Aggregation**: Reads local `DSH_HOME/sessions/` records (`.jsonl` and `.v4.jsonl.zstd`) via a read-only `GET /plugins/workbench-analytics/summary` endpoint guarded by `webServer.verifyDesktop`.

## Development

```bash
pnpm install
pnpm run typecheck
pnpm run test
pnpm run build
```
