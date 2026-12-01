import { createElement, type ReactElement } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { WORKBENCH_ANALYTICS_CSS } from './styles.js'
import { WorkbenchAnalyticsPage } from './WorkbenchAnalyticsPage.js'

export * from './WorkbenchAnalyticsPage.js'
export * from '../types.js'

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

  const openSession = (sessionId: string): void => {
    const controller = client.get<{ openSession?: (id: string) => void }>('sessionController')
    controller?.openSession?.(sessionId)
    client.layout?.selectPanel(null)
  }

  const createSession = (): void => {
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
        createElement(WorkbenchAnalyticsPage, {
          onOpenSession: openSession,
          onCreateSession: createSession,
        }),
    ),
  )
}
