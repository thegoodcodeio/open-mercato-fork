"use client"

import * as React from 'react'
import { useT } from '@open-mercato/shared/lib/i18n/context'
import { ErrorMessage, LoadingMessage } from '@open-mercato/ui/backend/detail'

type LoadState<P> = { status: 'loading' } | { status: 'ready'; Component: React.ComponentType<P> } | { status: 'failed' }

type LazyClientProps<P> = {
  /** A module-level function around a static `import()`, so the bundler emits the component as its own chunk. */
  load: () => Promise<React.ComponentType<P>>
  props: P
  /** Shown while the code loads; a widget that renders nothing until it knows it applies passes `null`. */
  loading?: React.ReactNode
}

/**
 * Fetches a component's code only when this mounts, so it stays out of the chunks every backend page
 * loads (the same pattern as `DependencyGraph`). A late import after unmount is ignored.
 */
export function LazyClient<P extends object>({ load, props, loading }: LazyClientProps<P>) {
  const t = useT()
  const [state, setState] = React.useState<LoadState<P>>({ status: 'loading' })
  const loadRef = React.useRef(load)

  React.useEffect(() => {
    let disposed = false
    loadRef.current().then(
      (Component) => {
        if (!disposed) setState({ status: 'ready', Component })
      },
      () => {
        if (!disposed) setState({ status: 'failed' })
      },
    )
    return () => {
      disposed = true
    }
  }, [])

  if (state.status === 'ready') return <state.Component {...props} />
  if (state.status === 'failed') {
    return <ErrorMessage label={t('product_configurator.lazy.failed', 'Could not load this part of the page. Reload the page to try again.')} />
  }
  if (loading !== undefined) return <>{loading}</>
  return <LoadingMessage label={t('product_configurator.lazy.loading', 'Loading...')} />
}
