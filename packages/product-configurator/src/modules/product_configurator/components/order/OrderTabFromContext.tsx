"use client"

import type { InjectionWidgetComponentProps } from '@open-mercato/shared/modules/widgets/injection'
import { OrderConfigurationsTab } from './OrderConfigurationsTab'
import { orderTabContextSchema } from './orderApi'

/** The order tab for the injection context of the sales order page; nothing for any other document. */
export function OrderTabFromContext({ context }: Pick<InjectionWidgetComponentProps, 'context'>) {
  const parsed = orderTabContextSchema.safeParse(context)
  if (!parsed.success || parsed.data.kind !== 'order') return null
  const orderId = parsed.data.documentId ?? parsed.data.record?.id ?? null
  if (!orderId) return null
  return <OrderConfigurationsTab orderId={orderId} />
}
