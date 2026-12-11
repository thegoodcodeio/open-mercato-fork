import { expect, test } from '@playwright/test'
import { apiRequest, getAuthToken } from '@open-mercato/core/helpers/integration/api'
import { readJsonSafe } from '@open-mercato/core/helpers/integration/generalFixtures'
import { Cleanup } from './helpers/sessions'
import { configuredLines, convertQuote, createConfiguredSession, documentLines, finaliseOk, lineField } from './helpers/finalise'

test.describe('TC-PCFG-036: the guard protects configured order lines after conversion', () => {
  test('the order line keeps its configured inputs and the documents their currency; name and discount changes pass', async ({ request }) => {
    test.setTimeout(180_000)
    const token = await getAuthToken(request, 'admin')
    const cleanup = new Cleanup()
    try {
      const fixture = await createConfiguredSession(request, token, cleanup, '036')
      const result = await finaliseOk(request, token, { id: fixture.sessionId, expectedHash: fixture.evaluation.hash, revision: fixture.revision })
      const quoteCurrency = await apiRequest(request, 'PUT', '/api/sales/quotes', { token, data: { id: fixture.quoteId, currencyCode: 'USD' } })
      expect(quoteCurrency.status(), 'quote currency change').toBe(409)
      expect(await readJsonSafe<{ code: string; fields: string[] }>(quoteCurrency)).toMatchObject({ code: 'configured_line_locked', fields: ['currencyCode'] })
      const orderId = await convertQuote(request, token, cleanup, fixture.quoteId)
      const [orderLine] = configuredLines(await documentLines(request, token, 'order', orderId))
      expect(orderLine.id).toBe(result.quoteLineId)

      const update = (change: Record<string, unknown>) =>
        apiRequest(request, 'PUT', '/api/sales/order-lines', { token, data: { id: orderLine.id, orderId, currencyCode: 'EUR', quantity: 1, ...change } })
      const locked: Array<[string, Record<string, unknown>]> = [
        ['net price', { unitPriceNet: 1 }],
        ['quantity', { quantity: 3 }],
        ['unit', { quantityUnit: 'm' }],
        ['product', { productId: fixture.partProductId }],
        ['marker', { configuration: {} }],
        ['tax amount', { taxAmount: 5 }],
        ['total gross', { totalGrossAmount: 1 }],
        [
          'discount with the stored totals resent',
          { discountPercent: 10, totalNetAmount: lineField(orderLine, 'totalNetAmount'), totalGrossAmount: lineField(orderLine, 'totalGrossAmount') },
        ],
      ]
      for (const [label, change] of locked) {
        const response = await update(change)
        expect(response.status(), `${label} change`).toBe(409)
        expect((await readJsonSafe<{ code: string }>(response))?.code, `${label} change`).toBe('configured_line_locked')
      }
      const orderCurrency = await apiRequest(request, 'PUT', '/api/sales/orders', { token, data: { id: orderId, currencyCode: 'USD' } })
      expect(orderCurrency.status(), 'order currency change').toBe(409)
      expect(await readJsonSafe<{ code: string; fields: string[] }>(orderCurrency)).toMatchObject({ code: 'configured_line_locked', fields: ['currencyCode'] })

      expect((await update({ name: 'Pump, ordered' })).status()).toBe(200)
      const discounted = await update({ discountPercent: 5 })
      expect(discounted.status(), `a discount change without totals: ${await discounted.text()}`).toBe(200)

      const [after] = configuredLines(await documentLines(request, token, 'order', orderId))
      expect(lineField(after, 'name')).toBe('Pump, ordered')
      expect(Number(lineField(after, 'unitPriceNet'))).toBe(100)
      expect(Number(lineField(after, 'quantity'))).toBe(1)
      expect(Number(lineField(after, 'discountPercent'))).toBe(5)
      expect(Number(lineField(after, 'totalNetAmount'))).toBe(95)
      expect(lineField(after, 'productId')).toBe(fixture.productId)
    } finally {
      await cleanup.run()
    }
  })
})
