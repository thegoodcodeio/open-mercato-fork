import type { PrivacyModuleDeclaration } from '@open-mercato/shared/modules/privacy'

export const privacy: PrivacyModuleDeclaration = {
  dataClasses: [],
  exemptTables: {
    product_configurator_models: { reason: 'Product model definitions; no personal data' },
    product_configurator_model_versions: { reason: 'Published product model definitions; no personal data' },
    product_configurator_sessions: { reason: 'Configuration sessions; only user and quote ids as references, no personal data' },
    product_configurator_snapshots: { reason: 'Finalised configurations; only quote and quote line ids as references, no personal data' },
  },
}

export default privacy
