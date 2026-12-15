import { asFunction } from 'awilix'
import { defineProcessDiRegistrar } from '@open-mercato/shared/lib/di/process-registrar'
import type { AppContainer } from '@open-mercato/shared/lib/di/container'
import { DefaultCatalogPriceRowService } from './services/catalogPriceRowService'

export function register(container: AppContainer): void {
  container.register({
    catalogPriceRowService: asFunction(() => new DefaultCatalogPriceRowService())
      .singleton()
      .proxy(),
  })
}

defineProcessDiRegistrar(register, { legacy: register })
