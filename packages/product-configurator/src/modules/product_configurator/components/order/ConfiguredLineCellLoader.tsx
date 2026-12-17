"use client"

import * as React from 'react'
import { useT } from '@open-mercato/shared/lib/i18n/context'
import { Spinner } from '@open-mercato/ui/primitives/spinner'

type CellProps = { getValue: () => unknown }
type CellComponent = React.ComponentType<CellProps>

/**
 * A table cell whose code is loaded on demand: one import shared by every row, and a failed import is
 * forgotten so the next mount tries again. It shows the same small spinner as the cell does while it reads
 * the configured lines, so loading the code adds no layout jump.
 */
export function createLazyCell(importCell: () => Promise<CellComponent>): (props: CellProps) => React.ReactElement {
  let cellImport: Promise<CellComponent> | null = null
  const loadCell = () => {
    cellImport ??= importCell().catch((error: unknown) => {
      cellImport = null
      throw error
    })
    return cellImport
  }

  return function LazyCell(props: CellProps) {
    const t = useT()
    const [Cell, setCell] = React.useState<CellComponent | null>(null)
    const [failed, setFailed] = React.useState(false)

    React.useEffect(() => {
      let disposed = false
      loadCell().then(
        (component) => {
          if (!disposed) setCell(() => component)
        },
        () => {
          if (!disposed) setFailed(true)
        },
      )
      return () => {
        disposed = true
      }
    }, [])

    if (Cell) return <Cell {...props} />
    if (failed) return <span className="text-xs text-muted-foreground">{t('product_configurator.orderItems.unavailable', 'Not available')}</span>
    return <Spinner size="sm" />
  }
}

/** The "Configured" cell of the order items table, loaded on demand. */
export const ConfiguredLineCellLoader = createLazyCell(() => import('./ConfiguredLineColumn').then((module) => module.ConfiguredLineCell))
