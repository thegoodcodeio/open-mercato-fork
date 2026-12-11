"use client"

import type { InjectionWidgetComponentProps } from '@open-mercato/shared/modules/widgets/injection'
import { QuoteConfigurationsTab } from './QuoteConfigurationsTab'
import { quoteTabContextSchema } from './quoteTabApi'

/** The quote tab for the injection context of the sales quote page; nothing for any other document. */
export function QuoteTabFromContext({ context }: Pick<InjectionWidgetComponentProps, 'context'>) {
  const parsed = quoteTabContextSchema.safeParse(context)
  if (!parsed.success || parsed.data.kind !== 'quote') return null
  const quoteId = parsed.data.documentId ?? parsed.data.record?.id ?? null
  const currencyCode = parsed.data.record?.currencyCode ?? null
  if (!quoteId || !currencyCode) return null
  return <QuoteConfigurationsTab quoteId={quoteId} currencyCode={currencyCode} quoteUpdatedAt={parsed.data.record?.updatedAt ?? null} />
}
