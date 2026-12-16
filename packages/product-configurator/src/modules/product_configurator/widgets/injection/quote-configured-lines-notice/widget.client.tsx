"use client"

import type { InjectionWidgetComponentProps } from '@open-mercato/shared/modules/widgets/injection'
import { LazyClient } from '../../../components/lazy/LazyClient'

const loadNotice = () =>
  import('../../../components/quote/ConfiguredLinesNoticeFromContext').then((module) => module.ConfiguredLinesNoticeFromContext)

/** Renders nothing while its code loads, like the notice itself while it counts the configured lines. */
export default function QuoteConfiguredLinesNoticeWidget({ context }: InjectionWidgetComponentProps) {
  return <LazyClient load={loadNotice} props={{ context }} loading={null} />
}
