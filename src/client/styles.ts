export const WORKBENCH_ANALYTICS_CSS = `
.wb-root {
  --wb-bg: #ffffff;
  --wb-insight-bg: #f8fafc;
  --wb-surface: #ffffff;
  --wb-surface-muted: #f3f6fb;
  --wb-border: #e6ebf2;
  --wb-text: #111827;
  --wb-text-muted: #6b7280;
  --wb-accent: #0b57d0;
  --wb-accent-soft: rgba(11, 87, 208, 0.14);
  --wb-heat-0: #eef2f7;
  --wb-heat-1: #dbeafe;
  --wb-heat-2: #93c5fd;
  --wb-heat-3: #3b82f6;
  --wb-heat-4: #1d4ed8;
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--wb-bg);
  color: var(--wb-text);
  overflow: hidden;
  font-size: 13px;
}

body[data-ds-dark-theme] .wb-root {
  --wb-bg: #141422;
  --wb-insight-bg: #171c28;
  --wb-surface: #1b2030;
  --wb-surface-muted: #22293b;
  --wb-border: #2b3347;
  --wb-text: #f3f4f6;
  --wb-text-muted: #9ca3af;
  --wb-accent: #4b8fe8;
  --wb-accent-soft: rgba(75, 143, 232, 0.18);
  --wb-heat-0: #1f2536;
  --wb-heat-1: #1e3a5f;
  --wb-heat-2: #1d4ed8;
  --wb-heat-3: #3b82f6;
  --wb-heat-4: #60a5fa;
}

.wb-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: calc(10px + var(--dsh-frame-top-clearance, 0px)) 24px 0;
  border-bottom: 1px solid var(--wb-border);
  background: var(--wb-bg);
  flex-shrink: 0;
}

.wb-tabs {
  display: flex;
  align-items: center;
  gap: 24px;
  overflow-x: auto;
}

.wb-tab {
  position: relative;
  padding: 10px 2px 13px;
  border: none;
  background: transparent;
  color: var(--wb-text-muted);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.wb-tab[data-active='true'] {
  color: var(--wb-text);
  font-weight: 600;
}

.wb-tab[data-active='true']::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  border-radius: 999px;
  background: var(--wb-accent);
}

.wb-controls {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-bottom: 9px;
}

.wb-segmented {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: var(--wb-surface-muted);
  border: 1px solid var(--wb-border);
}

.wb-range-btn {
  padding: 4px 11px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--wb-text-muted);
  font-size: 12px;
  cursor: pointer;
}

.wb-range-btn[data-active='true'] {
  background: var(--wb-surface);
  color: var(--wb-text);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}

.wb-new-btn {
  width: 32px;
  height: 32px;
  border-radius: 999px;
  border: none;
  background: #111827;
  color: #ffffff;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

body[data-ds-dark-theme] .wb-new-btn {
  background: var(--wb-accent);
}

.wb-insight-toggle {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  border: 1px solid var(--wb-border);
  background: var(--wb-surface);
  color: var(--wb-text-muted);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.wb-insight-toggle:hover {
  color: var(--wb-text);
  background: var(--wb-surface-muted);
}

.wb-workspace-split {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.wb-main-scroll {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: 20px 24px 32px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.wb-insight-pane {
  width: 300px;
  flex-shrink: 0;
  border-left: 1px solid var(--wb-border);
  background: var(--wb-insight-bg);
  overflow-y: auto;
  padding: 18px 16px 28px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

@media (max-width: 980px) {
  .wb-workspace-split {
    flex-direction: column;
    overflow-y: auto;
  }
  .wb-main-scroll {
    overflow-y: visible;
  }
  .wb-insight-pane {
    width: 100%;
    border-left: none;
    border-top: 1px solid var(--wb-border);
    overflow-y: visible;
  }
}

.wb-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 1180px) {
  .wb-kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.wb-card {
  background: var(--wb-surface);
  border: 1px solid var(--wb-border);
  border-radius: 12px;
  padding: 15px 16px;
}

.wb-kpi-label {
  font-size: 12px;
  color: var(--wb-text-muted);
  margin-bottom: 14px;
}

.wb-kpi-value {
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.01em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wb-heatmap-months {
  display: grid;
  grid-template-columns: 36px repeat(52, minmax(9px, 1fr));
  gap: 3px;
  font-size: 11px;
  color: var(--wb-text-muted);
  margin-bottom: 6px;
}

.wb-heatmap-grid {
  display: grid;
  grid-template-columns: 36px repeat(52, minmax(9px, 1fr));
  gap: 3px;
  align-items: center;
}

.wb-heatmap-day-label {
  font-size: 11px;
  color: var(--wb-text-muted);
}

.wb-heat-cell {
  width: 100%;
  aspect-ratio: 1 / 1;
  border-radius: 3px;
  background: var(--wb-heat-0);
}

.wb-heat-cell[data-level='1'] { background: var(--wb-heat-1); }
.wb-heat-cell[data-level='2'] { background: var(--wb-heat-2); }
.wb-heat-cell[data-level='3'] { background: var(--wb-heat-3); }
.wb-heat-cell[data-level='4'] { background: var(--wb-heat-4); }

.wb-heatmap-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 12px;
  font-size: 11px;
  color: var(--wb-text-muted);
}

.wb-link-btn {
  border: none;
  background: transparent;
  padding: 0;
  color: var(--wb-accent);
  font-size: 12px;
  cursor: pointer;
}

.wb-table-wrap {
  overflow-x: auto;
}

.wb-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  min-width: 660px;
}

.wb-table th {
  text-align: left;
  font-size: 12px;
  font-weight: 500;
  color: var(--wb-text-muted);
  padding: 8px 10px;
  border-bottom: 1px solid var(--wb-border);
}

.wb-table td {
  padding: 10px;
  border-bottom: 1px solid var(--wb-border);
  vertical-align: middle;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wb-table tbody tr:hover {
  background: var(--wb-surface-muted);
  cursor: pointer;
}

.wb-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.wb-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  display: inline-block;
  background: var(--wb-accent);
}

.wb-dot[data-status='completed'] { background: #16a34a; }
.wb-dot[data-status='in_progress'] { background: #2563eb; }
.wb-dot[data-status='pending'] { background: #0b57d0; }

.wb-section-title {
  margin: 0 0 12px;
  font-size: 13px;
  font-weight: 600;
}

.wb-suggestion-item {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--wb-text-muted);
}

.wb-suggestion-badge {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  border-radius: 999px;
  background: var(--wb-accent-soft);
  color: var(--wb-accent);
  font-size: 11px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-top: 1px;
}

.wb-bar-track {
  height: 8px;
  border-radius: 999px;
  background: var(--wb-surface-muted);
  overflow: hidden;
}

.wb-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--wb-accent);
}

.wb-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.wb-toolbar-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.wb-chip-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.wb-chip {
  padding: 5px 11px;
  border-radius: 999px;
  border: 1px solid var(--wb-border);
  background: var(--wb-surface-muted);
  color: var(--wb-text-muted);
  font-size: 12px;
  cursor: pointer;
}

.wb-chip[data-active='true'] {
  background: var(--wb-accent-soft);
  border-color: var(--wb-accent);
  color: var(--wb-accent);
  font-weight: 600;
}

.wb-btn {
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--wb-border);
  background: var(--wb-surface);
  color: var(--wb-text);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
}

.wb-btn:hover:not(:disabled) {
  background: var(--wb-surface-muted);
}

.wb-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.wb-btn-primary {
  background: var(--wb-accent);
  border-color: var(--wb-accent);
  color: #ffffff;
}

.wb-btn-primary:hover:not(:disabled) {
  filter: brightness(0.95);
  background: var(--wb-accent);
}

.wb-btn-danger {
  color: #dc2626;
}

.wb-input {
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--wb-border);
  background: var(--wb-surface);
  color: var(--wb-text);
  font-size: 12px;
  min-width: 180px;
}

.wb-textarea {
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  font-family: inherit;
}

.wb-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.wb-form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 14px;
}

@media (max-width: 780px) {
  .wb-form-grid {
    grid-template-columns: 1fr;
  }
}

.wb-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--wb-text-muted);
}

.wb-schedule-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.wb-schedule-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.wb-schedule-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12px;
  color: var(--wb-text-muted);
}

.wb-schedule-prompt {
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--wb-surface-muted);
  font-size: 12px;
  color: var(--wb-text);
  white-space: pre-wrap;
  word-break: break-word;
}

.wb-gh-bar {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.wb-gh-bar-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.wb-gh-bar-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.wb-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  background: var(--wb-surface-muted);
  color: var(--wb-text-muted);
  border: 1px solid var(--wb-border);
}

.wb-pill[data-tone='info'] {
  background: var(--wb-accent-soft);
  border-color: transparent;
  color: var(--wb-accent);
}

.wb-pill[data-tone='success'] {
  background: rgba(22, 163, 74, 0.12);
  border-color: transparent;
  color: #16a34a;
}

.wb-subcard {
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--wb-border);
  background: var(--wb-surface-muted);
}

.wb-card-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 780px) {
  .wb-card-grid {
    grid-template-columns: 1fr;
  }
}

/* Task Board 5-column Kanban layout */
.wb-board-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(195px, 1fr));
  gap: 10px;
  align-items: start;
  overflow-x: auto;
  padding-bottom: 6px;
}

.wb-board-col {
  background: var(--wb-surface-muted);
  border: 1px solid var(--wb-border);
  border-radius: 12px;
  padding: 10px;
  min-height: 220px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.wb-board-col[data-drag-over='true'] {
  border-color: var(--wb-accent);
  background: var(--wb-accent-soft);
}

.wb-board-col-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 2px 4px 6px;
  border-bottom: 1px solid var(--wb-border);
  font-size: 12px;
}

.wb-board-col-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.wb-board-card {
  background: var(--wb-surface);
  border: 1px solid var(--wb-border);
  border-radius: 10px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  cursor: grab;
}

.wb-board-card:hover {
  border-color: var(--wb-accent);
}

.wb-board-card-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 2px;
}

/* Hide redundant standalone 任务看板 sidebar row while merged inside 工作台 (keep 自动化任务 independent) */
div[class*="panelEntry"]:has(button[aria-label="任务看板"]),
div[class*="panelEntry"]:has(button[aria-label="Task Board"]) {
  display: none !important;
}
`
