"use client"

import { LazyClient } from '../../lazy/LazyClient'
import type { SessionConfiguratorProps } from './SessionConfigurator'

const loadSessionConfigurator = () => import('./SessionConfigurator').then((module) => module.SessionConfigurator)

/** The configure page workspace, loaded on demand. */
export function SessionConfiguratorLoader(props: SessionConfiguratorProps) {
  return <LazyClient load={loadSessionConfigurator} props={props} />
}
