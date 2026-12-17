"use client"

import type { InjectionWidgetComponentProps } from '@open-mercato/shared/modules/widgets/injection'
import { LazyClient } from '../../../components/lazy/LazyClient'

const loadOrderTab = () => import('../../../components/order/OrderTabFromContext').then((module) => module.OrderTabFromContext)

export default function OrderConfigurationsTabWidget({ context }: InjectionWidgetComponentProps) {
  return <LazyClient load={loadOrderTab} props={{ context }} />
}
