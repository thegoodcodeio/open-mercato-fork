import type { ConfigurationDefinition, Feature } from '../../data/validators'
import { buildEmptyDefinition } from '../modelDraft'
import { migrateSelections, readIntent } from '../selectionMigration'

const PRICE_KIND_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const FROM = { id: '11111111-1111-4111-8111-111111111111', version: 3 }
const TO = { id: '22222222-2222-4222-8222-222222222222', version: 4 }

function definition(features: Feature[]): ConfigurationDefinition {
  return { ...buildEmptyDefinition({ currencyCode: 'EUR', priceKindId: PRICE_KIND_ID }), features }
}

const color = (options: Array<[string, string]>): Feature => ({
  key: 'color',
  label: 'Color',
  type: 'color',
  options: options.map(([value, label], order) => ({ value, label, order, swatch: '#112233' })),
  default: options[0][0],
  order: 0,
  inSummary: true,
})

const width = (range: { min?: number; max?: number; step?: number }): Feature => ({
  key: 'width',
  label: 'Width',
  type: 'number',
  ...range,
  unit: 'mm',
  default: 1000,
  order: 1,
  inSummary: true,
})

const lighting: Feature = { key: 'lighting', label: 'Lighting', type: 'boolean', default: false, order: 2, inSummary: true }

describe('migrateSelections', () => {
  it('keeps the intent and reports nothing on the same version', () => {
    const def = definition([color([['navy', 'Navy']])])
    expect(migrateSelections({ intent: { color: 'navy' }, from: { ref: FROM, definition: def }, to: { ref: FROM, definition: def } })).toEqual({
      selections: { color: 'navy' },
      migration: null,
    })
  })

  it('reports nothing when every copied choice is still valid on the new version', () => {
    const from = definition([color([['navy', 'Navy'], ['red', 'Red']]), width({ min: 500, max: 3000 })])
    const to = definition([color([['red', 'Red']]), width({ min: 500, max: 4000 })])
    expect(migrateSelections({ intent: { color: 'red', width: 2500 }, from: { ref: FROM, definition: from }, to: { ref: TO, definition: to } })).toEqual({
      selections: { color: 'red', width: 2500 },
      migration: null,
    })
  })

  it('drops removed features and resets removed options, out-of-range numbers and changed types', () => {
    const from = definition([color([['navy', 'Navy'], ['red', 'Signal red']]), width({ min: 500, max: 3000, step: 10 }), lighting])
    const to = definition([color([['navy', 'Navy']]), width({ min: 500, max: 2000, step: 10 })])
    const result = migrateSelections({
      intent: { color: 'red', width: 2500, lighting: true },
      from: { ref: FROM, definition: from },
      to: { ref: TO, definition: to },
    })
    expect(result.selections).toEqual({})
    expect(result.migration).toEqual({
      fromVersion: FROM,
      toVersion: TO,
      kept: [],
      dropped: [{ featureKey: 'lighting', label: 'Lighting', oldValue: true, oldDisplay: true, reason: 'feature_removed' }],
      reset: [
        { featureKey: 'color', label: 'Color', oldValue: 'red', oldDisplay: 'Signal red', reason: 'option_removed' },
        { featureKey: 'width', label: 'Width', oldValue: 2500, oldDisplay: 2500, oldUnit: 'mm', reason: 'out_of_range' },
      ],
    })
  })

  it('resets a value off the new step and a value whose feature changed its type, and keeps the rest', () => {
    const from = definition([width({ step: 5 }), { ...lighting }])
    const to = definition([width({ step: 10 }), { ...lighting, type: 'number', default: 0 }])
    const result = migrateSelections({ intent: { width: 1005, lighting: true }, from: { ref: FROM, definition: from }, to: { ref: TO, definition: to } })
    expect(result.migration?.reset.map((item) => [item.featureKey, item.reason])).toEqual([
      ['width', 'out_of_range'],
      ['lighting', 'type_changed'],
    ])

    const kept = migrateSelections({
      intent: { width: 1010, lighting: true },
      from: { ref: FROM, definition: from },
      to: { ref: TO, definition: definition([width({ step: 10 })]) },
    })
    expect(kept.selections).toEqual({ width: 1010 })
    expect(kept.migration?.kept).toEqual([{ featureKey: 'width', label: 'Width', oldValue: 1010, oldDisplay: 1010, oldUnit: 'mm', reason: 'kept' }])
    expect(kept.migration?.dropped.map((item) => item.featureKey)).toEqual(['lighting'])
  })
})

describe('migrateSelections type changes', () => {
  it('resets a choice whose feature changed its type even when the new type accepts the old value', () => {
    const choice: Feature = { ...color([['navy', 'Navy']]), type: 'choice', options: [{ value: 'navy', label: 'Navy', order: 0 }] }
    const result = migrateSelections({
      intent: { color: 'navy' },
      from: { ref: FROM, definition: definition([choice]) },
      to: { ref: TO, definition: definition([color([['navy', 'Navy']])]) },
    })
    expect(result.selections).toEqual({})
    expect(result.migration?.reset).toEqual([{ featureKey: 'color', label: 'Color', oldValue: 'navy', oldDisplay: 'Navy', reason: 'type_changed' }])
    expect(result.migration?.kept).toEqual([])
  })
})

describe('migrateSelections units and defaults', () => {
  it('resets a number whose unit changed even when the old value still fits', () => {
    const from = definition([width({ min: 500, max: 3000 })])
    const to = definition([{ ...width({ min: 500, max: 3000 }), unit: 'cm' }])
    const result = migrateSelections({ intent: { width: 1200 }, from: { ref: FROM, definition: from }, to: { ref: TO, definition: to } })
    expect(result.selections).toEqual({})
    expect(result.migration?.reset).toEqual([
      { featureKey: 'width', label: 'Width', oldValue: 1200, oldDisplay: 1200, oldUnit: 'mm', reason: 'unit_changed' },
    ])
  })

  it('reports a value the source took from a removed default option, and keeps it a default', () => {
    const from = definition([color([['yellow', 'Signal yellow'], ['green', 'Farm green']])])
    const to = definition([color([['orange', 'Safety orange'], ['green', 'Farm green']])])
    const result = migrateSelections({
      intent: {},
      settled: { color: 'yellow' },
      from: { ref: FROM, definition: from },
      to: { ref: TO, definition: to },
    })
    expect(result.selections).toEqual({})
    expect(result.migration?.reset).toEqual([
      { featureKey: 'color', label: 'Color', oldValue: 'yellow', oldDisplay: 'Signal yellow', reason: 'option_removed' },
    ])
  })

  it('reports a default-derived value whose default changed while the old value is still an option', () => {
    const from = definition([color([['yellow', 'Signal yellow'], ['green', 'Farm green']])])
    const to = definition([{ ...color([['yellow', 'Signal yellow'], ['green', 'Farm green']]), default: 'green' }])
    const result = migrateSelections({ intent: {}, settled: { color: 'yellow' }, from: { ref: FROM, definition: from }, to: { ref: TO, definition: to } })
    expect(result.migration?.reset).toEqual([
      { featureKey: 'color', label: 'Color', oldValue: 'yellow', oldDisplay: 'Signal yellow', reason: 'default_changed' },
    ])
  })

  it('reports rule_changed, not default_changed, when the default is the same and a new force rule sets another value', () => {
    const size: Feature = {
      key: 'size',
      label: 'Size',
      type: 'choice',
      options: [
        { value: 's', label: 'Small', order: 1 },
        { value: 'l', label: 'Large', order: 2 },
      ],
      default: 's',
      order: 0,
      inSummary: true,
    }
    const cover: Feature = { key: 'cover', label: 'Weather cover', type: 'boolean', default: false, order: 1, inSummary: true }
    const largeForcesCover = {
      id: 'large-cover',
      effect: 'force' as const,
      when: [{ kind: 'compare' as const, featureKey: 'size', op: 'eq' as const, value: 'l' }],
      action: { kind: 'set' as const, featureKey: 'cover', value: true },
      messageTemplate: '',
      featureKeys: ['cover'],
      order: 1,
    }
    const from = definition([size, cover])
    const to = { ...definition([size, cover]), rules: [largeForcesCover] }
    const result = migrateSelections({
      intent: { size: 'l' },
      settled: { size: 'l', cover: false },
      from: { ref: FROM, definition: from },
      to: { ref: TO, definition: to },
    })
    expect(result.selections).toEqual({ size: 'l' })
    expect(result.migration?.reset).toEqual([
      { featureKey: 'cover', label: 'Weather cover', oldValue: false, oldDisplay: false, reason: 'rule_changed' },
    ])
  })

  it('does not report a changed default when a force rule keeps the value the copy had', () => {
    const forceOn = {
      id: 'always-lit',
      effect: 'force' as const,
      when: [],
      action: { kind: 'set' as const, featureKey: 'lighting', value: true },
      messageTemplate: '',
      featureKeys: ['lighting'],
      order: 1,
    }
    const from = { ...definition([{ ...lighting, default: true }]), rules: [forceOn] }
    const to = { ...definition([{ ...lighting, default: false }]), rules: [forceOn] }
    const result = migrateSelections({ intent: {}, settled: { lighting: true }, from: { ref: FROM, definition: from }, to: { ref: TO, definition: to } })
    expect(result.migration).toBeNull()
  })

  it('drops a default-derived value whose feature is gone, and ignores unchanged defaults and forced values', () => {
    const from = definition([color([['navy', 'Navy'], ['red', 'Red']]), width({ min: 500, max: 3000 }), lighting])
    const to = definition([color([['navy', 'Navy'], ['red', 'Red']]), width({ min: 500, max: 3000 })])
    const result = migrateSelections({
      intent: {},
      settled: { color: 'navy', width: 2000, lighting: false },
      from: { ref: FROM, definition: from },
      to: { ref: TO, definition: to },
    })
    expect(result.selections).toEqual({})
    expect(result.migration?.dropped).toEqual([
      { featureKey: 'lighting', label: 'Lighting', oldValue: false, oldDisplay: false, reason: 'feature_removed' },
    ])
    expect(result.migration?.reset).toEqual([])
  })

  it('does not report a field that was hidden in the source or is hidden in the new version', () => {
    const cover: Feature = { key: 'cover', label: 'Cover', type: 'boolean', default: false, order: 0, inSummary: true }
    const coverColor = (options: Array<[string, string]>, defaultValue: string): Feature => ({
      key: 'cover_color',
      label: 'Cover colour',
      type: 'choice',
      options: options.map(([value, label], order) => ({ value, label, order })),
      default: defaultValue,
      order: 1,
      inSummary: true,
      visibleWhen: [{ kind: 'compare', featureKey: 'cover', op: 'eq', value: true }],
    })
    const from = definition([cover, coverColor([['grey', 'Grey'], ['green', 'Green']], 'grey')])
    const to = definition([cover, coverColor([['green', 'Green']], 'green')])
    const hiddenInSource = migrateSelections({
      intent: {},
      settled: { cover: false, cover_color: 'grey' },
      visibility: { cover: true, cover_color: false },
      from: { ref: FROM, definition: from },
      to: { ref: TO, definition: to },
    })
    expect(hiddenInSource.migration).toBeNull()
    const hiddenInTarget = migrateSelections({
      intent: {},
      settled: { cover: false, cover_color: 'grey' },
      from: { ref: FROM, definition: from },
      to: { ref: TO, definition: to },
    })
    expect(hiddenInTarget.migration).toBeNull()
  })
})

describe('readIntent', () => {
  it('keeps only plain selection values', () => {
    expect(readIntent({ a: 'x', b: 2, c: true, d: null, e: { nested: 1 }, f: Number.NaN })).toEqual({ a: 'x', b: 2, c: true })
    expect(readIntent(null)).toEqual({})
    expect(readIntent(['x'])).toEqual({})
  })
})
