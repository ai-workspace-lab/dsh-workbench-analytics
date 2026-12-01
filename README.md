# @ai-workspace-lab/dsh-workbench-analytics

Optional standalone Workbench Analytics Dashboard plugin for **DeepSeek Harness (`dsh`)** and **XWorkmate**.

- **Non-built-in / Optional**: Designed to be installed, enabled, disabled, or uninstalled independently via `dshmarket` or `dsh` profile configuration without modifying core distro manifests.
- **6 Views**: Overview (`数据总览`), Model Analytics (`模型分析`), My Todos (`我的待办`), Projects (`项目 / 专项`), Automation Tasks (`自动化任务`), and Inbox (`收件箱`).
- **Merged Automation Tasks Tab**: Bridges Host `@deepseek-ai/dsh-schedule` (`ScheduleService`) directly into the `自动化任务` tab (create, pause/resume, run now, clear ended, jump to session) while deduplicating the standalone sidebar row.
- **GitHub Connector Sync**: Uses configured `@ai-workspace-lab/dsh-connectors` (`github`) Host credentials cleanly on the Host side (never exposing tokens to the browser) to sync **Organizations**, **Projects v2 / Repositories**, and **Issues / Checklist Tasks**.
- **Live Host Aggregation**: Reads local `DSH_HOME/sessions/` records (`.jsonl` and multi-frame `.v4.jsonl.zstd`) via desktop-verified HTTP routes (`/plugins/workbench-analytics/{summary,schedules,github/*}`).

## Development

```bash
pnpm install
pnpm run typecheck
pnpm run test
pnpm run build
```
