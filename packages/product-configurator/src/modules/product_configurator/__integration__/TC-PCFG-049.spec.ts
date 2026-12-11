import { expect, test } from '@playwright/test'
import { getAuthToken } from '@open-mercato/core/helpers/integration/api'
import { uniqueSuffix } from './helpers/fixtures'
import {
  Cleanup,
  createPrice,
  createPriceKind,
  createProduct,
  createPublishedModel,
  createQuote,
  evaluateOk,
  openSessionId,
  type Evaluation,
} from './helpers/sessions'
import { buildStudioReferenceDefinition, studioReferenceParts } from './helpers/studioReference'

const CURRENCY = 'USD'
const HOSE_BASE_PRICE = '7.4125'
const HOSE_TIER_PRICE = '6.9875'

/**
 * The reference telehandler uses the hose SKU on two BOM lines: `aux_hose` (hose_m = boom x 2 + 0.5 m) and
 * `spare_hose` (5 m), both only with auxiliary hydraulics. Catalog picks the tier by the total quantity of the
 * SKU, so both lines get the same unit price. Worked out by hand, not from the engine:
 * - boom 10 with auxiliary hydraulics, bucket, enclosed cab and heater: hose 20.5 + 5 = 25.5 m < 30, base price 7.4125
 *   aux_hose 7.4125 x 20.5 = 151.95625 -> 151.96; spare_hose 7.4125 x 5 = 37.0625 -> 37.06
 *   net = 41250.00 + 6400.00 + 1625.75 + 3990.00 + 412.34 + 845.00 + 151.96 + 37.06 = 54712.11
 * - boom 14 (forces auxiliary hydraulics, the heater stays hidden): hose 28.5 + 5 = 33.5 m >= 30, tier price 6.9875,
 *   although aux_hose alone (28.5 m) is below the tier
 *   aux_hose 6.9875 x 28.5 = 199.14375 -> 199.14; spare_hose 6.9875 x 5 = 34.9375 -> 34.94
 *   net = 41250.00 + 9150.50 + 1180.00 + 845.00 + 199.14 + 34.94 = 52659.58
 */
test.describe('TC-PCFG-049: a SKU on two BOM lines is priced from the tier of its total quantity', () => {
  test('both hose lines switch to the 30 m tier price once the summed hose length reaches it', async ({ request }) => {
    test.setTimeout(180_000)
    const token = await getAuthToken(request, 'admin')
    const suffix = uniqueSuffix()
    const cleanup = new Cleanup()
    try {
      const parts = studioReferenceParts(suffix, '049')
      const hose = parts.find((part) => part.sku === 'TH-HOSE-M')
      if (!hose) throw new Error('[internal] the reference model has no hose part')
      const priceKindId = await createPriceKind(request, token, cleanup, CURRENCY)
      for (const part of parts) {
        const partId = await createProduct(request, token, cleanup, { title: part.fixtureTitle, sku: part.fixtureSku, unit: part.unit })
        await createPrice(request, token, cleanup, { productId: partId, priceKindId, unitPriceNet: part.unitPriceNet, currencyCode: CURRENCY })
        if (part === hose) {
          await createPrice(request, token, cleanup, { productId: partId, priceKindId, unitPriceNet: HOSE_TIER_PRICE, currencyCode: CURRENCY, minQuantity: 30 })
        }
      }
      const productId = await createProduct(request, token, cleanup, { title: `QA PCFG 049 telehandler ${suffix}`, sku: `QA-PCFG-049-${suffix}` })
      const definition = buildStudioReferenceDefinition({ priceKindId, currencyCode: CURRENCY, parts })
      const model = await createPublishedModel(request, token, cleanup, {
        productId,
        priceKindId,
        currencyCode: CURRENCY,
        title: `QA PCFG 049 ${suffix}`,
        definition,
      })
      const quoteId = await createQuote(request, token, cleanup, { currencyCode: CURRENCY })
      const sessionId = await openSessionId(request, token, cleanup, { quoteId, modelId: model.modelId })
      const hoseLines = (evaluation: Evaluation) =>
        evaluation.bom.filter((line) => line.sku === hose.fixtureSku).map((line) => [line.bomId, line.quantity, line.unitPrice, line.total])

      const short = await evaluateOk(request, token, {
        id: sessionId,
        revision: 0,
        selections: { boom: '10', attachment: 'bucket', cab: 'enclosed', heater: true, aux_hydraulics: true },
      })
      expect(hoseLines(short.evaluation)).toEqual([
        ['aux_hose', '20.5', HOSE_BASE_PRICE, '151.96'],
        ['spare_hose', '5', HOSE_BASE_PRICE, '37.06'],
      ])
      expect(short.evaluation.netPrice).toBe('54712.11')
      expect(short.evaluation.finalisable).toBe(true)

      const long = await evaluateOk(request, token, { id: sessionId, revision: short.revision, selections: { boom: '14' } })
      expect(hoseLines(long.evaluation)).toEqual([
        ['aux_hose', '28.5', HOSE_TIER_PRICE, '199.14'],
        ['spare_hose', '5', HOSE_TIER_PRICE, '34.94'],
      ])
      expect(long.evaluation.netPrice).toBe('52659.58')
      expect(long.evaluation.finalisable).toBe(true)
    } finally {
      await cleanup.run()
    }
  })
})
