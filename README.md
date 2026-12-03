# @ai-workspace-lab/dsh-workbench-analytics

Optional standalone Workbench Analytics Dashboard plugin for **DeepSeek Harness (`dsh`)** and **XWorkmate**.

- **Non-built-in / Optional**: Designed to be installed, enabled, disabled, or uninstalled independently via `dshmarket` or `dsh` profile configuration without modifying core distro manifests.
- **6 Views**: Overview (`数据总览`), Model Analytics (`模型分析`), My Todos (`我的待办`), Projects (`项目 / 专项`), Task Board (`任务看板`), and Inbox (`收件箱`).
- **Merged Task Board Tab**: Native 5-column Kanban board (`待规划` / `待办` / `进行中` / `已完成` / `已失败`) inside `工作台`, migrating legacy `task-board/ledger-v2.json` tasks while keeping `自动化任务` (`schedules`) independent.
- **GitHub Connector Sync**: Uses configured `@ai-workspace-lab/dsh-connectors` (`github`) Host credentials cleanly on the Host side (never exposing tokens to the browser) to sync **Organizations**, **Projects v2 / Repositories**, and **Issues / Checklist Tasks** directly into `工作台` and `任务看板`.
- **Live Host Aggregation**: Reads local `DSH_HOME/sessions/` records (`.jsonl` and multi-frame `.v4.jsonl.zstd`) via desktop-verified HTTP routes (`/plugins/workbench-analytics/{summary,board,board/sync-github,github/*}`).


## Screenshots

![XWorkmate Workbench Analytics Dashboard](assets/screenshot-1.jpg)

## Quick Prompt（C+V 直接执行）

```text
汇总我最近 7 天在 XWorkmate 的各模型线程数、Token 消耗与 GitHub 待办任务，按工作负荷排序并给出今日优先收口建议。
```

## Development

```bash
pnpm install
pnpm run typecheck
pnpm run test
pnpm run build
```
