import { Page, PageBody } from '@open-mercato/ui/backend/Page'
import { SessionConfiguratorLoader } from '../../../../components/configurator/session/SessionConfiguratorLoader'

export default function ConfigureProductPage({ params }: { params?: { sessionId?: string } }) {
  const sessionId = params?.sessionId
  if (!sessionId) return null
  return (
    <Page>
      <PageBody>
        <SessionConfiguratorLoader sessionId={sessionId} />
      </PageBody>
    </Page>
  )
}
