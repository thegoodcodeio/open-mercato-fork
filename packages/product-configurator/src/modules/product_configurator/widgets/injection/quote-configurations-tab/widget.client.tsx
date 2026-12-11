"use client"

import type { InjectionWidgetComponentProps } from '@open-mercato/shared/modules/widgets/injection'
import { LazyClient } from '../../../components/lazy/LazyClient'

const loadQuoteTab = () => import('../../../components/quote/QuoteTabFromContext').then((module) => module.QuoteTabFromContext)

export default function QuoteConfigurationsTabWidget({ context }: InjectionWidgetComponentProps) {
  return <LazyClient load={loadQuoteTab} props={{ context }} />
}
