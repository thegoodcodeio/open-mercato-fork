import { expect, test, type APIRequestContext } from '@playwright/test'
import { apiRequest, getAuthToken } from '@open-mercato/core/helpers/integration/api'
import { readJsonSafe } from '@open-mercato/core/helpers/integration/generalFixtures'
import { uniqueSuffix } from './helpers/fixtures'
import { createConfiguredSession, documentLines, finalise } from './helpers/finalise'
import {
  Cleanup,
  createPrice,
  createPriceKind,
  createProduct,
  createPublishedModel,
  createQuote,
  evaluateOk,
  evaluateSession,
  openSessionId,
  readSession,
} from './helpers/sessions'

type ErrorBody = { code?: string; result?: { finalisable: boolean; errors: Array<{ code?: string }> } }

/** A published model with one part line whose quantity comes from `formula`, on a fresh bound product; returns an open session. */
async function openFormulaSession(
  request: APIRequestContext,
  token: string,
  cleanup: Cleanup,
  input: { label: string; unitPriceNet: string; features: Array<Record<string, unknown>>; formula: Record<string, unknown> },
): Promise<{ quoteId: string; sessionId: string }> {
  const suffix = uniqueSuffix()
  const productId = await createProduct(request, token, cleanup, { title: `QA PCFG 052 ${input.label} ${suffix}`, sku: `QA-PCFG-052-${input.label}-${suffix}` })
  const partSku = `QA-PCFG-052-${input.label}-PART-${suffix}`
  const partId = await createProduct(request, token, cleanup, { title: `QA PCFG 052 ${input.label} part ${suffix}`, sku: partSku })
  const priceKindId = await createPriceKind(request, token, cleanup)
  await createPrice(request, token, cleanup, { productId: partId, priceKindId, unitPriceNet: input.unitPriceNet })
  const model = await createPublishedModel(request, token, cleanup, {
    productId,
    priceKindId,
    title: `QA PCFG 052 ${input.label} ${suffix}`,
    definition: {
      schemaVersion: 1,
      fixedSpecification: [],
      features: input.features,
      rules: [],
      formulas: [{ key: 'parts', label: 'Parts', expr: input.formula, unit: 'pc', decimals: 0 }],
      lookups: [],
      bom: [{ id: 'part', sku: partSku, uom: 'pc', quantity: { formulaKey: 'parts' }, when: [], order: 1 }],
    },
  })
  const quoteId = await createQuote(request, token, cleanup)
  const sessionId = await openSessionId(request, token, cleanup, { quoteId, modelId: model.modelId })
  return { quoteId, sessionId }
}

const COUNT_FEATURE = { key: 'count', label: 'Count', type: 'number', min: 0, max: 5, step: 1, default: 1, order: 1, inSummary: true }

test.describe('TC-PCFG-052: evaluate and finalise refusals over HTTP', () => {
  test('an evaluate body over 64 KB answers 413 payload_too_large', async ({ request }) => {
    test.setTimeout(120_000)
    const token = await getAuthToken(request, 'admin')
    const cleanup = new Cleanup()
    try {
      const { sessionId } = await openFormulaSession(request, token, cleanup, {
        label: 'SIZE',
        unitPriceNet: '10.00',
        features: [COUNT_FEATURE],
        formula: { kind: 'feature', featureKey: 'count' },
      })
      const response = await evaluateSession(request, token, { id: sessionId, revision: 0, selections: { count: 1, padding: 'x'.repeat(70 * 1024) } })
      expect(response.status()).toBe(413)
      expect((await readJsonSafe<ErrorBody>(response))?.code).toBe('payload_too_large')
      expect(await readJsonSafe(await readSession(request, token, `id=${sessionId}`))).toMatchObject({ revision: 0, evaluation: null })
    } finally {
      await cleanup.run()
    }
  })

  test('a formula dividing by a number feature set to 0 answers 422 expression_error', async ({ request }) => {
    test.setTimeout(120_000)
    const token = await getAuthToken(request, 'admin')
    const cleanup = new Cleanup()
    try {
      const { sessionId } = await openFormulaSession(request, token, cleanup, {
        label: 'DIV',
        unitPriceNet: '10.00',
        features: [{ ...COUNT_FEATURE, key: 'divisor', label: 'Divisor' }],
        formula: { kind: 'op', op: '/', left: { kind: 'const', value: 4 }, right: { kind: 'feature', featureKey: 'divisor' } },
      })
      const valid = await evaluateOk(request, token, { id: sessionId, revision: 0, selections: { divisor: 2 } })
      expect(valid.evaluation.netPrice).toBe('20.00')
      const response = await evaluateSession(request, token, { id: sessionId, revision: valid.revision, selections: { divisor: 0 } })
      expect(response.status()).toBe(422)
      expect((await readJsonSafe<ErrorBody>(response))?.code).toBe('expression_error')
    } finally {
      await cleanup.run()
    }
  })

  // Catalog keeps 12.34567 exactly (unbounded numeric, no decimal limit), but the configurator prices with at most 4 decimals.
  test('a result with a blocking error (price_precision_unsupported) is refused with 422 and adds no quote line', async ({ request }) => {
    test.setTimeout(120_000)
    const token = await getAuthToken(request, 'admin')
    const cleanup = new Cleanup()
    try {
      const { quoteId, sessionId } = await openFormulaSession(request, token, cleanup, {
        label: 'FINE',
        unitPriceNet: '12.34567',
        features: [COUNT_FEATURE],
        formula: { kind: 'feature', featureKey: 'count' },
      })
      const evaluated = await evaluateOk(request, token, { id: sessionId, revision: 0, selections: { count: 2 } })
      expect(evaluated.evaluation.finalisable).toBe(false)
      expect(evaluated.evaluation.errors).toEqual([
        expect.objectContaining({ code: 'price_precision_unsupported', params: expect.objectContaining({ bomIds: ['part'], unitPrices: ['12.34567'] }) }),
      ])
      const before = await documentLines(request, token, 'quote', quoteId)

      const response = await finalise(request, token, { id: sessionId, expectedHash: evaluated.evaluation.hash, revision: evaluated.revision })
      expect(response.status()).toBe(422)
      const body = await readJsonSafe<ErrorBody>(response)
      expect(body?.code).toBe('not_finalisable')
      expect(body?.result).toMatchObject({ finalisable: false, errors: [{ code: 'price_precision_unsupported' }] })
      expect(await documentLines(request, token, 'quote', quoteId)).toHaveLength(before.length)
      expect(await readJsonSafe(await readSession(request, token, `id=${sessionId}`))).toMatchObject({ status: 'open' })
    } finally {
      await cleanup.run()
    }
  })

  test('finalise after the part price was removed answers 422 price_missing and adds no quote line', async ({ request }) => {
    test.setTimeout(120_000)
    const token = await getAuthToken(request, 'admin')
    const cleanup = new Cleanup()
    try {
      const fixture = await createConfiguredSession(request, token, cleanup, '052')
      expect(fixture.evaluation.finalisable).toBe(true)
      const removed = await apiRequest(request, 'DELETE', `/api/catalog/prices?id=${encodeURIComponent(fixture.priceId)}`, { token })
      expect(removed.ok(), `DELETE /api/catalog/prices failed: ${removed.status()}`).toBeTruthy()
      const before = await documentLines(request, token, 'quote', fixture.quoteId)

      const response = await finalise(request, token, { id: fixture.sessionId, expectedHash: fixture.evaluation.hash, revision: fixture.revision })
      expect(response.status()).toBe(422)
      expect((await readJsonSafe<ErrorBody>(response))?.code).toBe('price_missing')
      expect(await documentLines(request, token, 'quote', fixture.quoteId)).toHaveLength(before.length)
      expect(await readJsonSafe(await readSession(request, token, `id=${fixture.sessionId}`))).toMatchObject({ status: 'open' })
    } finally {
      await cleanup.run()
    }
  })
})
