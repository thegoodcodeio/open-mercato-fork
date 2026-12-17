"use client"

import type { InjectionWidgetComponentProps } from '@open-mercato/shared/modules/widgets/injection'
import { ConfiguredLinesNotice } from './ConfiguredLinesNotice'
import { quoteTabContextSchema } from './quoteTabApi'

/** The configured-lines notice for the injection context of the sales quote page; nothing for any other document. */
export function ConfiguredLinesNoticeFromContext({ context }: Pick<InjectionWidgetComponentProps, 'context'>) {
  const parsed = quoteTabContextSchema.safeParse(context)
  if (!parsed.success || parsed.data.kind !== 'quote') return null
  const quoteId = parsed.data.documentId ?? parsed.data.record?.id ?? null
  if (!quoteId) return null
  return <ConfiguredLinesNotice quoteId={quoteId} quoteUpdatedAt={parsed.data.record?.updatedAt ?? null} />
}
