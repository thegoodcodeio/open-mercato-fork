"use client"

import { LazyClient } from '../lazy/LazyClient'

const loadSnapshotDetail = () => import('./SnapshotDetail').then((module) => module.SnapshotDetail)

/** The snapshot detail page content, loaded on demand. */
export function SnapshotDetailLoader({ snapshotId }: { snapshotId: string }) {
  return <LazyClient load={loadSnapshotDetail} props={{ snapshotId }} />
}
