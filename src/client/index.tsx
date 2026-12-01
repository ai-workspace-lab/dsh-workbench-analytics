import { createElement, useEffect, useState, type ReactElement } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { WorkbenchTabId } from '../types.js'
import { WORKBENCH_ANALYTICS_CSS } from './styles.js'
import { WorkbenchAnalyticsPage } from './WorkbenchAnalyticsPage.js'

export * from './WorkbenchAnalyticsPage.js'
export * from '../types.js'

interface PanelInfoSnapshot {
  readonly activePanelId?: string | null
}

interface ObservableLike<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

interface ClientContextLike {
  slots: {
    inject(slotName: string, factory: () => () => void): () => void
    register(
      options: Record<string, unknown>,
      component: (props: Record<string, unknown>) => ReactElement | null,
    ): () => void
  }
  layout?: {
    selectPanel(panelId: string | null): void
    readonly panelInfo?: ObservableLike<PanelInfoSnapshot>
  }
  get<T = unknown>(name: string): T | undefined
  effect(fn: () => (() => void) | void, label?: string): void
}

function WorkbenchSidebarIcon({ size = 16 }: { readonly size?: number }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2" y="2" width="5" height="5" rx="1.2" />
      <rect x="9" y="2" width="5" height="5" rx="1.2" />
      <rect x="2" y="9" width="5" height="5" rx="1.2" />
      <rect x="9" y="9" width="5" height="5" rx="1.2" />
    </svg>
  )
}

export const inject = ['slots']

export function apply(ctx: Context): void {
  const client = ctx as unknown as ClientContextLike
  if (!client.slots) return

  let activeExternalSignal: { readonly tab: WorkbenchTabId; readonly seq: number } | undefined
  const tabListeners = new Set<(sig: { readonly tab: WorkbenchTabId; readonly seq: number }) => void>()
  let tabSeq = 0

  const requestTab = (tab: WorkbenchTabId): void => {
    tabSeq += 1
    activeExternalSignal = { tab, seq: tabSeq }
    for (const listener of tabListeners) {
      listener(activeExternalSignal)
    }
  }

  function WorkbenchPageHost({
    onOpenSession,
    onCreateSession,
    onStartPrompt,
  }: {
    readonly onOpenSession: (sessionId: string) => void
    readonly onCreateSession: () => void
    readonly onStartPrompt: (prompt: string) => void
  }): ReactElement {
    const [signal, setSignal] = useState(activeExternalSignal)
    useEffect(() => {
      const listener = (next: { readonly tab: WorkbenchTabId; readonly seq: number }) => {
        setSignal(next)
      }
      tabListeners.add(listener)
      return () => {
        tabListeners.delete(listener)
      }
    }, [])

    return createElement(WorkbenchAnalyticsPage, {
      externalTabSignal: signal,
      onOpenSession,
      onCreateSession,
      onStartPrompt,
    })
  }

  if (typeof document !== 'undefined') {
    client.effect(() => {
      const styleEl = document.createElement('style')
      styleEl.dataset.plugin = '@ai-workspace-lab/dsh-workbench-analytics'
      styleEl.textContent = WORKBENCH_ANALYTICS_CSS
      document.head.appendChild(styleEl)
      return () => {
        styleEl.remove()
      }
    }, 'dsh-workbench-analytics: stylesheet')
  }

  // Redirect any external navigation to standalone 'schedules' panel into the merged 工作台 tab.
  if (client.layout?.panelInfo) {
    client.effect(() => {
      const panelInfo = client.layout?.panelInfo
      if (!panelInfo) return
      const handleChange = (): void => {
        if (panelInfo.getSnapshot()?.activePanelId === 'schedules') {
          requestTab('schedules')
          try {
            client.layout?.selectPanel('workbench-analytics')
          } catch {
            // Panel might be unmounted during teardown.
          }
        }
      }
      handleChange()
      return panelInfo.subscribe(handleChange)
    }, 'dsh-workbench-analytics: redirect-schedules-panel')
  }

  const openSession = (sessionId: string): void => {
    const controller = client.get<{ openSession?: (id: string) => void }>('sessionController')
    if (typeof controller?.openSession === 'function') {
      controller.openSession(sessionId)
    } else {
      const workspace = client.get<{ openSession?: (id: string) => void }>('uiWorkspace')
      workspace?.openSession?.(sessionId)
    }
    client.layout?.selectPanel(null)
  }

  const createSession = (): void => {
    client.layout?.selectPanel(null)
  }

  const startPrompt = (prompt: string): void => {
    const workspace = client.get<{
      startSession?: (
        workspaceId: string | undefined,
        opts?: { readonly prompt?: string; readonly whenDraftExists?: string },
      ) => void
    }>('uiWorkspace')
    workspace?.startSession?.(undefined, { prompt, whenDraftExists: 'append' })
    client.layout?.selectPanel(null)
  }

  client.slots.inject('sidebar.panellist', () =>
    client.slots.register(
      {
        name: 'sidebar.panellist',
        id: 'workbench-analytics',
        order: 1,
        label: () => '工作台',
      },
      ({ size }: { size?: number }) => createElement(WorkbenchSidebarIcon, { size }),
    ),
  )

  client.slots.inject('main', () =>
    client.slots.register(
      { name: 'main', key: 'workbench-analytics' },
      () =>
        createElement(WorkbenchPageHost, {
          onOpenSession: openSession,
          onCreateSession: createSession,
          onStartPrompt: startPrompt,
        }),
    ),
  )
}
