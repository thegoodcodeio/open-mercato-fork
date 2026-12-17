import { Page, PageBody } from '@open-mercato/ui/backend/Page'
import { SnapshotDetailLoader } from '../../../../components/snapshots/SnapshotDetailLoader'

export default function ConfigurationDetailsPage({ params }: { params?: { id?: string } }) {
  const id = params?.id
  if (!id) return null
  return (
    <Page>
      <PageBody>
        <SnapshotDetailLoader snapshotId={id} />
      </PageBody>
    </Page>
  )
}
