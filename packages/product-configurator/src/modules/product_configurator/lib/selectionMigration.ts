import type { ConfigurationDefinition, Feature, SelectionValue } from '../data/validators'
import { indexDefinition } from './evaluator/context'
import { ConfiguratorEvaluationError, type SelectionIssueReason } from './evaluator/errors'
import { normaliseSelections, settle } from './evaluator/structure'
import { sortByOrder } from './values'

export type MigrationReason =
  | 'kept'
  | 'feature_removed'
  | 'option_removed'
  | 'out_of_range'
  | 'type_changed'
  | 'unit_changed'
  | 'default_changed'
  | 'rule_changed'

export type MigrationItem = {
  featureKey: string
  label: string
  oldValue: SelectionValue
  oldDisplay: SelectionValue
  /** Unit of a copied number in the old version; absent when the value has none. */
  oldUnit?: string
  reason: MigrationReason
}

export type MigrationVersionRef = { id: string; version: number }

export type SelectionMigration = {
  fromVersion: MigrationVersionRef
  toVersion: MigrationVersionRef
  kept: MigrationItem[]
  dropped: MigrationItem[]
  reset: MigrationItem[]
}

export type MigratedSelections = {
  selections: Record<string, SelectionValue>
  migration: SelectionMigration | null
}

const RESET_REASONS: Record<Exclude<SelectionIssueReason, 'unknown_feature'>, MigrationReason> = {
  not_an_option: 'option_removed',
  below_min: 'out_of_range',
  above_max: 'out_of_range',
  step: 'out_of_range',
  type: 'type_changed',
}

function isSelectionValue(value: unknown): value is SelectionValue {
  return typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
}

/** Stored visibility: only boolean entries survive. */
export function readVisibility(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'))
}

/** The copied intent: only plain selection values survive; anything else in stored JSON is ignored. */
export function readIntent(value: unknown): Record<string, SelectionValue> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, SelectionValue] => isSelectionValue(entry[1])))
}

function displayOf(feature: Feature | undefined, value: SelectionValue): Pick<MigrationItem, 'oldDisplay' | 'oldUnit'> {
  const oldDisplay = feature?.options?.find((option) => option.value === String(value))?.label ?? value
  return typeof value === 'number' && feature?.unit ? { oldDisplay, oldUnit: feature.unit } : { oldDisplay }
}

/** The per-feature problems the target version has with the copied intent, as the strict evaluate would report them. */
function selectionIssues(definition: ConfigurationDefinition, intent: Record<string, SelectionValue>): Map<string, SelectionIssueReason> {
  try {
    normaliseSelections(indexDefinition(definition), intent)
    return new Map()
  } catch (error) {
    if (!(error instanceof ConfiguratorEvaluationError) || error.code !== 'invalid_selection') throw error
    return new Map(error.issues.map((issue) => [issue.featureKey, issue.reason]))
  }
}

/** What the target version settles the surviving intent to; `null` when it cannot settle (the caller then compares defaults). */
function settledOn(
  definition: ConfigurationDefinition,
  intent: Record<string, SelectionValue>,
): { selections: Record<string, SelectionValue>; visibility: Record<string, boolean> } | null {
  try {
    const index = indexDefinition(definition)
    const result = settle(index, sortByOrder(definition.features), normaliseSelections(index, intent))
    return { selections: result.selections, visibility: result.visibility }
  } catch (error) {
    if (error instanceof ConfiguratorEvaluationError) return null
    throw error
  }
}

/** A new declared default is `default_changed`; the same default settled to another value means a force rule set it. */
function settledChangeReason(oldDefault: SelectionValue, newFeature: Feature): MigrationReason {
  return newFeature.default !== oldDefault ? 'default_changed' : 'rule_changed'
}

function unitChanged(oldFeature: Feature, newFeature: Feature): boolean {
  return newFeature.type === 'number' && (oldFeature.unit ?? null) !== (newFeature.unit ?? null)
}

/**
 * Maps a snapshot onto another model version. A choice whose feature is gone is dropped; a value the new
 * version refuses (removed option, out of range), a feature whose type changed, or a number whose unit changed
 * (even when the old value would still pass) is reset, so the field takes its default or a force rule.
 * Values the source took from a default (in `settled` but not in `intent`, equal to the old default, and visible in
 * the source) are checked the same way, plus whether the new version settles them to another value (`default_changed`
 * for a new declared default, `rule_changed` when the default is the same and a force rule sets another value), because a copy would otherwise change them silently. A field hidden in the new version is not
 * reported. They stay defaults and are never added to `selections`. Nothing is replaced silently: the migration lists every
 * copied choice, and it is null when the version is the same or nothing was dropped or reset.
 */
export function migrateSelections(input: {
  intent: Record<string, SelectionValue>
  settled?: Record<string, SelectionValue>
  /** Visibility of the source; hidden fields hold their default without the rep having seen them. */
  visibility?: Record<string, boolean>
  from: { ref: MigrationVersionRef; definition: ConfigurationDefinition }
  to: { ref: MigrationVersionRef; definition: ConfigurationDefinition }
}): MigratedSelections {
  const { intent, from, to } = input
  if (from.ref.id === to.ref.id) return { selections: { ...intent }, migration: null }

  const oldFeatures = new Map(from.definition.features.map((feature) => [feature.key, feature]))
  const newFeatures = new Map(to.definition.features.map((feature) => [feature.key, feature]))
  const defaulted = Object.entries(input.settled ?? {}).filter(
    ([featureKey, value]) => !(featureKey in intent) && input.visibility?.[featureKey] !== false && oldFeatures.get(featureKey)?.default === value,
  )
  const issues = selectionIssues(to.definition, { ...Object.fromEntries(defaulted), ...intent })
  const selections: Record<string, SelectionValue> = {}
  const kept: MigrationItem[] = []
  const dropped: MigrationItem[] = []
  const reset: MigrationItem[] = []

  const problem = (featureKey: string, oldFeature: Feature | undefined, newFeature: Feature): MigrationReason | null => {
    if (oldFeature && oldFeature.type !== newFeature.type) return 'type_changed'
    if (oldFeature && unitChanged(oldFeature, newFeature)) return 'unit_changed'
    const issue = issues.get(featureKey)
    return issue && issue !== 'unknown_feature' ? RESET_REASONS[issue] : null
  }

  for (const [featureKey, oldValue] of Object.entries(intent)) {
    const oldFeature = oldFeatures.get(featureKey)
    const newFeature = newFeatures.get(featureKey)
    const display = displayOf(oldFeature, oldValue)
    if (!newFeature) {
      dropped.push({ featureKey, label: oldFeature?.label ?? featureKey, oldValue, ...display, reason: 'feature_removed' })
      continue
    }
    const reason = problem(featureKey, oldFeature, newFeature)
    if (reason) {
      reset.push({ featureKey, label: newFeature.label, oldValue, ...display, reason })
      continue
    }
    selections[featureKey] = oldValue
    kept.push({ featureKey, label: newFeature.label, oldValue, ...display, reason: 'kept' })
  }

  const targetSettled = defaulted.length ? settledOn(to.definition, selections) : null
  for (const [featureKey, oldValue] of defaulted) {
    const oldFeature = oldFeatures.get(featureKey)
    const newFeature = newFeatures.get(featureKey)
    const display = displayOf(oldFeature, oldValue)
    if (!newFeature) {
      dropped.push({ featureKey, label: oldFeature?.label ?? featureKey, oldValue, ...display, reason: 'feature_removed' })
      continue
    }
    if (targetSettled?.visibility[featureKey] === false) continue
    const settledValue = targetSettled ? targetSettled.selections[featureKey] : newFeature.default
    const reason = problem(featureKey, oldFeature, newFeature) ?? (settledValue !== oldValue ? settledChangeReason(oldValue, newFeature) : null)
    if (reason) reset.push({ featureKey, label: newFeature.label, oldValue, ...display, reason })
  }

  if (!dropped.length && !reset.length) return { selections, migration: null }
  return { selections, migration: { fromVersion: from.ref, toVersion: to.ref, kept, dropped, reset } }
}
