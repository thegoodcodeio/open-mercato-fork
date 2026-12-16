# Product Configurator (CPQ) Module

**Date:** 2026-10-23
**Status:** Draft; implementation follows the proposed defaults for Q1-Q6 until maintainers answer
**Scope:** OSS - new package `packages/product-configurator` (module `product_configurator`), one additive service in `packages/core/src/modules/catalog`
**Related:** PR #6749 (review of an optional vertical module: placement and data access), PR #1589 (closed window-coverings configurator spec), [`2026-09-30-forms-module-into-core.md`](./2026-09-30-forms-module-into-core.md)

## TLDR

**Key Points:**
- A rule-based product configurator. An admin authors a versioned model (features, conditions, rules, formulas, lookups, BOM). A sales rep configures it from a quote. The result becomes a quote line with a net price built from catalog prices, plus an immutable snapshot that follows the line to the order.
- It fills a gap in `catalog`: variants and option schemas describe options, but not rules between them, computed quantities, or a price built from a bill of materials.
- The source is a working hackathon build on 0.8.0. It is reduced to a product-agnostic core and brought in line with upstream contracts: commands with audit and optimistic locking, selected-organization scoping, sales RBAC respected, no reads of other modules' tables, crash-safe finalisation.

**Scope:**
- Deterministic evaluator and definition DSL with a canonical hash
- Model studio with full UI authoring, validation and versioned publishing
- Configuration sessions launched from a quote, priced through `catalogPricingService`
- Finalisation into a sales quote line (`configuration` jsonb) plus a snapshot, shown on the quote and on the converted order
- An admin test mode for the saved draft, and "Add another identical" / "Configure again" to add a re-priced copy of a configuration
- Opt-in: the module is off unless `OM_ENABLE_PRODUCT_CONFIGURATOR=true`

**Non-goals (v1):**
- 3D or any visualization
- Customer share link and customer accept / request-change flow (sales already has the public quote page and accept-to-order)
- Printable configuration document
- Cost price and margin
- Tax and discount logic in the configurator (sales owns both)
- Translating authored model content
- Dashboard widgets (follow-up spec: needs a defined audience, thresholds and actions)
- Quantity above 1 on a configured line (one configured unit is one line; "Add another identical" creates more)
- Re-configure in place (replacing a configured line and carrying over its terms), proposed for a follow-up spec (Q6). In v1 a rep changes a configured machine by adding a changed copy, re-entering the commercial terms that differ (name if renamed, comment, discount, a changed tax rate) and removing the old line in Items

## Open Questions for Maintainers *(remove before finalizing)*

- **Q1 Placement**: own package `packages/product-configurator`, enabled in `apps/mercato` and the create-app template behind `OM_ENABLE_PRODUCT_CONFIGURATOR` (default off), following the merged `OM_ENABLE_STORAGE_S3` pattern (`apps/mercato/src/modules.ts:227`, `packages/create-app/template/src/modules.ts:218`). Acceptable, or do you prefer another placement?
- **Q2 Sales command contract**: v1 (Phases A-D) depends on `sales.quotes.lines.upsert`, the line `configuration` field, and command interceptors on `sales.quotes.lines.upsert`, `sales.orders.lines.upsert`, `sales.quotes.create`, `sales.orders.create` and `sales.quotes.convert_to_order` (an `afterExecute` cleanup only). Command ids are not a category in `BACKWARD_COMPATIBILITY.md`. Can these ids and input schemas be treated as STABLE?
- **Q3 Catalog seam**: is a new `catalogPriceRowService` in `catalog` (below) the right way for another module to fetch price rows and resolve SKUs? It ships as the first commit of PR A, next to its only consumer. We can split it into its own PR if you prefer.
- **Q4 CI for opt-in modules**: the integration specs declare `requiredEnvVars: ['OM_ENABLE_PRODUCT_CONFIGURATOR']`, so CI skips them unless the flag is set. Should CI set it, or is there a preferred mechanism?
- **Q5 Quote items integration**: the standard sales line dialog requires a variant for a catalog line (`LineItemDialog.tsx:1490`) and has no discount or comment field, so a configured line (product, no variant) cannot be saved from Items. v1 edits a configured line's commercial fields from the Configurations tab instead. Would you accept an additive quote-items host (like `data-table:sales.order.items:columns`, which today is order-only) for a "Configured" column and row action, and is a variant-less product line in the dialog something sales plans to support? The dialog's field widgets also cannot tell which line is open (`LineFormState` has no id or `configuration`, `LineItemDialog.tsx:162-178`), so v1 shows its notice in the details spot instead; could sales pass the line id or `configuration` to `crud-form:sales.sales_quote_line:fields` widgets? Also, the sales document page has no URL parameter that opens a tab, so after "Add to quote" the rep lands on the quote page and opens the Configurations tab, where the new line is highlighted; would sales accept an additive `?tab=<id>` parameter on the quote and order pages so a widget tab can be opened by link?
- **Q6 Scope**: re-configure in place (replace a configured line and carry over its commercial terms) is a separate capability with its own data, commands, UI states and an open sales question (two sales writes vs a sales-owned atomic replace). This spec leaves it out, and we propose it as a follow-up spec after v1. Do you agree, or should it be part of this spec?

## Decisions

| Decision | Outcome |
|---|---|
| Naming | Module id `product_configurator`, package `@open-mercato/product-configurator`. Avoids the `cpq` id and `/backend/cpq/*` routes of the third-party `@dainamite/cpq` |
| Dependencies | `requires: ['catalog', 'sales']` |
| Spec shape | One spec, one PR per phase: A engine, B studio, C configure and add to quote, D configured lines on quotes and orders. B and C depend only on A; each phase ships something a user can use |
| Re-configure in place | Follow-up spec (Q6). Replacing a line needs two sales writes, a conversion guard with a residual race, and carried-over commercial terms. v1 offers a re-priced copy and manual removal of the old line |
| Catalog data | New `catalogPriceRowService` (Q3), first commit of PR A. Price selection stays in `catalogPricingService` |
| Sales data | Existing seams only: sales commands via the command bus, `queryEngine` reads of quotes and lines, widget spots, public line APIs. No `sales` change (Q2) |
| Sales RBAC | Every session operation requires sales visibility of its quote; finalising requires `sales.quotes.manage` |
| Price ownership | The configurator produces a net unit price. Sales applies tax (the bound product's `taxRateId`) and discounts through `salesCalculationService`, like any other line |
| Currency precision | Minor-unit exponent from `Intl.NumberFormat` for the currency code, the same source `formatCurrency` uses. No `currencies` change |
| Price kind | Fixed `commercial.priceKindId` per model in v1; a price kind from customer-group terms is not applied |
| Quote line product | The line carries the `productId` of the catalog product the model is bound to. A product can have several models (for example one per currency) |
| Feature visibility | Features can declare `visibleWhen` conditions. A hidden feature takes its default and is left out of the summary |
| Configured line edits | Command interceptors protect the configuration marker and the configured inputs (product, currency, quantity, unit, net unit price). Name, comment, discount and tax are edited from the Configurations tab (the standard sales dialog cannot save a variant-less product line, Q5); gross and totals are derived by sales |
| Quantity | One configured unit is one line. "Add another identical" opens a session prefilled from a snapshot and adds a separate, re-priced line |
| Dashboard widgets | Not in v1; a follow-up spec defines audience, thresholds and actions |

---

## Overview

Sales teams that sell engineered or made-to-order products (machines, pumps, windows, furniture, industrial equipment) cannot express their offer as a fixed list of variants. The number of combinations is too large, some combinations are invalid, some choices force others, and the price depends on computed quantities of parts. Open Mercato has no place to model this today. Reps fall back to spreadsheets and type a free-text quote line.

The module gives an admin a studio to describe such a product as data, and gives a rep a guided configurator inside the quote. The configurator never lets an invalid configuration reach the quote, and the price always comes from the catalog prices of the parts.

> **Market Reference**: Odoo's product configurator (product attributes with exclusions and per-value price extras) is the closest open-source reference. Adopted: declarative compatibility rules evaluated on the server, and the configured result stored on the sales line. Rejected: per-attribute price extras. They cannot express quantities computed from other choices (for example, cable length from mounting height), which is why this module prices a generated BOM against catalog SKUs instead. The third-party `@dainamite/cpq` covers a different scope (attributes, multi-charge pricing tables, guided wizards, customer inventory, amend / renew / cancel) and is not a basis for this design.

### Relation to catalog `configurable` products and option schemas

- Catalog `productType: 'configurable'` is a variant parent: the product create page sets it when the product has variants (`catalog/backend/catalog/products/create/page.tsx:1495-1503`), and the customer picks one of the pre-built variants, each with its own SKU and price. Option schema templates (`catalog_product_option_schemas`) describe those variant options (select, text, number).
- A configurator model is different: there is no pre-built variant to pick. The result is computed (BOM, quantities, price) from rules.
- The two coexist. A model binds to any catalog product. A product without variants is the expected case; the quote line carries `productId` and no `productVariantId`. A model does not read or change the product's option schema or variants. Variant SKUs may still appear as BOM parts.

## Problem Statement

1. Catalog variants and option schema templates describe which options exist. They cannot express that option A forbids option B, that choosing X forces Y, or that a part quantity is a formula of other choices.
2. Prices of configured products are a sum of parts whose quantities depend on the configuration. Catalog prices single SKUs well (`catalogPricingService`), but nothing composes them.
3. A quote line has a `configuration` jsonb column (`sales/data/entities.ts:1097`) that is cloned to the order (`sales/commands/documents.ts:6933-6935`), but nothing fills it with a validated, reproducible configuration.
4. A configured quote must stay explainable after the model changes. Today there is no record of which rules and prices produced a line.

Evidence of demand: a community spec for a window-coverings configurator (PR #1589) was proposed and closed without an implementation, and the hackathon build was made for a machinery dealer scenario. Screenshots of the working hackathon build are in `assets/product-configurator/current-*.png` (see Mockups).

## Proposed Solution

The module has four parts, each owned by one phase.

1. **Engine (Phase A).** A pure, deterministic evaluator in two steps: structure (`definition, selections -> settled selections, visibility, formulas, BOM quantities`) and price (`structure, unit prices, currency exponent -> totals, hash`). The definition is a versioned JSON document validated by zod and by publication checks. Publishing freezes a version and stores its hash.
2. **Studio (Phase B).** Backend pages to author a model through forms and tables only, including a text expression editor and a BOM row editor, plus an advanced JSON view of the whole draft.
3. **Configure and add to quote (Phase C).** A session bound to a quote and a published model version. Every change re-evaluates on the server; unit prices come from catalog price rows selected by `catalogPricingService`. "Add to quote" writes a snapshot, then a quote line through `sales.quotes.lines.upsert`, with reconciliation so a retry never creates a second line, and the line guard protects it.
4. **Configured lines on quotes and orders (Phase D).** "Add another identical" and "Configure again" add re-priced copies, the Configurations tab edits a configured line's commercial fields, and the converted order shows a tab and an items column that link each configured line to its snapshot.

### Design Decisions

| Decision | Rationale |
|---|---|
| Evaluator is a pure function in the module's `lib/` | Deterministic, unit-testable without a database, safe to run on every change |
| Evaluator split into structure and price steps | Tiered catalog prices depend on quantities, which depend on the evaluation |
| Hash covers settled values and scaled integers only | Formatting and rendered messages change with locale and copy. The hash must not |
| Prices come from BOM SKUs, not from option price extras | Quantities can be formulas. The catalog stays the single source of prices |
| Net price only, sales owns tax and discount | `sales/AGENTS.md`: document math goes through `salesCalculationService`, never inline |
| Finalise reconciles before writing | Sales commits independently, and an upsert with a predetermined `id` is an update, not an insert (`documents.ts:8051,8165`). Looking up the line by snapshot id is the only way to make retries safe without a sales change |
| Command interceptors for the line guard | An API interceptor on `sales/quote-lines` misses inline `lines` on quote create, inbox actions and undo. Command interceptors run on every execute |
| `auto_add` rule effect dropped | In the hackathon build it behaves exactly like `force` |
| Several models per product | One product may be sold in several currencies, and the model currency must match the quote |

### Alternatives Considered

| Alternative | Why Rejected |
|---|---|
| Extend catalog option schemas with rules, formulas and BOM | Turns `catalog` into a rule engine for one vertical use case, and option schemas exist to pick pre-built variants, not to compute a BOM |
| Module inside `packages/core` | The #6749 review would rule it out for a vertical module. `forms` went to core because it is a central primitive that imports core internals |
| Read catalog price rows through DI-resolved entity classes (inbox_ops pattern) | Still queries catalog tables, which the #6749 review asked to avoid |
| `GET /api/catalog/prices` from the server | One product per call, no SKU filter, page size capped at 100 |
| Ship `catalogPriceRowService` as its own PR before PR A | An API without a consumer is hard to justify in review, and a blocked core PR would block every phase. Kept as an option (Q3) |
| Read `Currency.decimalPlaces` | No service exposes it and `sales` does not use it either (it stores unbounded `numeric`). `Intl` matches what the UI shows |
| VAT and customer discount in the model (hackathon) | Duplicates sales math and conflicts with `sales/AGENTS.md` |
| Price each BOM line at its own quantity | The same SKU on two lines could land in different tiers. Pricing by total SKU quantity is deterministic and matches how a supplier prices an order |

## User Stories

- **Admin** wants to **author a configurable product as rules and a BOM in a UI** so that **sales can quote it without spreadsheets**.
- **Admin** wants to **see publication errors before publishing** so that **reps never meet a broken model**.
- **Admin** wants to **publish a new version without changing quotes already sent** so that **old quotes stay explainable**.
- **Sales rep** wants to **configure a product from a quote and see the price, BOM and rule messages live** so that **the quote is correct the first time**.
- **Sales rep** wants to **leave the configurator and come back to the same session** so that **work is not lost on refresh**.
- **Sales rep** wants to **re-open a configured line and change it** so that **customer feedback is handled without configuring from scratch**. v1: a changed copy plus manual removal of the old line; in place with the terms carried over is proposed for a follow-up spec (Q6).
- **Back office** wants to **see on the order which configuration was sold** so that **fulfilment builds the right product**.
- **Sales rep** wants to **add another identical configuration** so that **five machines do not mean configuring five times**.
- **Admin** wants to **try the saved draft with real choices before publishing** so that **the first tester of a rule is not a rep on a live quote**.

## Architecture

### Package layout

```
packages/product-configurator/
  package.json (version = workspace version), build.mjs, watch.mjs, jest.config.cjs, tsconfig.json
  src/modules/product_configurator/
    AGENTS.md, index.ts, acl.ts, setup.ts, events.ts, di.ts
    data/{validators.ts, entities.ts}   definition schema, input schemas and z.infer types
    lib/evaluator/*          pure engine (no I/O)
    lib/validation/*         publication checks
    lib/{hash,exprParse,exprFormat,summary,money,expression,conditions,messages}.ts
    lib/{pricing,finalise,quoteAccess}.ts
    commands/{models,sessions,interceptors}.ts
    api/**                   routes (see API Contracts)
    backend/product_configurator/**
    components/**, widgets/injection/**
    i18n/{en,de,es,ko,pl}.json
    migrations/
    __integration__/ (meta.ts with requiredEnvVars and dependsOnModules)
```

The env-gated registration follows the merged `OM_ENABLE_STORAGE_S3` pattern: `enabledModules.push` behind the flag in `apps/mercato/src/modules.ts` and `packages/create-app/template/src/modules.ts`. A UI package also needs what `storage-s3` does not: an `apps/mercato/package.json` dependency and the same dependency in `packages/create-app/template/package.json.template` with a review of the template lockfile (`packages/create-app/AGENTS.md` rule 6), `@xyflow/react` declared in the new package's own `package.json`, commented `# OM_ENABLE_PRODUCT_CONFIGURATOR=false` in both `.env.example` files, the three Dockerfile `COPY` lines, the package in `SYNC_INTERNAL_PACKAGE_KEYS` of `scripts/template-sync.ts`, peer dependencies declared in the package itself, an error-severity `om-ds/*` block in `eslint.ds.config.mjs` (as for `tillio`), and ACL feature labels in `packages/core/src/modules/auth/i18n/*` (`auth.acl.features.product_configurator.*`). An env-gated module needs no create-app fact-sheet harness entry (confirmed in Phase A).

Entity ids of other modules are read with `getEntityIds()` from `@open-mercato/shared/lib/encryption/entityIds`, with optional chaining (`E.sales?.sales_quote`).

### Cross-module seams

| Need | Seam | Owner change |
|---|---|---|
| Quote header (`status`, `currency_code`, `channel_id`, `customer_entity_id`, `customer_snapshot`, `quote_number`, `updated_at`) | `queryEngine` on `E.sales.sales_quote` (decrypts). Same pattern as `wms/lib/salesOrderInventoryAutomation.ts` | none |
| Lines of one quote or order (reconcile, guard, order tab) | `queryEngine` on `E.sales.sales_quote_line` / `sales_order_line` filtered by parent id. The hybrid engine reads base-table columns and only uses the index for custom fields (`query_index/lib/engine.ts:420-425,519-521`), so `configuration` is live. `queryEngine` returns 20 rows by default, so every line read here pages through all lines (`pageSize` 100) until the last page. Never `omitAutomaticTenantOrgScope`, with one exception: the line guard without a trusted tenant finds the tenant of the named line ids with it (`id` and `tenant_id` only, `decryptEncryptedFields: false`, used to judge and never returned), then reads each line in its own tenant | none |
| Write the configured line | `commandBus.execute('sales.quotes.lines.upsert', { input: { body }, ctx })`, returns `{ quoteId, lineId }` | none |
| Quote / order tabs | Spots `sales.document.detail.quote:tabs` and `sales.document.detail.order:tabs`; lines via `/api/sales/{quote,order}-lines` | none |
| Bound product, SKUs, price rows | New `catalogPriceRowService` (below) | additive `catalog` service |
| Price selection | `catalogPricingService.resolvePriceMany(Array<{ rows, context }>)` | none |
| Customer groups of the quote customer | `customerGroupsService.resolveGroups({ customerId, customerIds, tenantId, at })`, resolved through a module-local `tryResolve` (try/catch around `container.resolve`, as `promotions/lib/buyer-visibility.ts:33-39` does for this service), because `customer_groups` is not a required module; when it is not registered, `customerGroupIds` is `[]` | none |
| Currency exponent | `new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits` | none |
| Guard configured lines | Command interceptors (see Configured line guard) | none |

`catalogPriceRowService` (new, `packages/core/src/modules/catalog/services/catalogPriceRowService.ts`, DI key `catalogPriceRowService`, interface plus `DefaultCatalogPriceRowService` like `catalogPricingService`):

```ts
type CatalogScope = { tenantId: string; organizationId: string }
type BoundProductRef = {
  productId: string
  sku: string | null
  title: string
  taxRateId: string | null
}
type CatalogItemRef = {
  sku: string
  productId: string
  variantId: string | null
  title: string
  unit: string | null              // the product's base unit (defaultUnit); a variant uses its product's
  salesUnitQuantity: string        // product's defaultSalesUnitQuantity (publication needs 1)
}
type SkuResolution = { items: Map<string, CatalogItemRef>; ambiguous: string[] }
type PriceKindRef = { id: string; code: string; currencyCode: string | null; isPromotion: boolean }

interface CatalogPriceRowService {
  resolveProducts(em: EntityManager, ids: string[], scope: CatalogScope): Promise<Map<string, BoundProductRef>>
  resolveSkus(em: EntityManager, skus: string[], scope: CatalogScope): Promise<SkuResolution>
  resolvePriceKinds(em: EntityManager, ids: string[], scope: CatalogScope): Promise<Map<string, PriceKindRef>>
  findPriceRows(
    em: EntityManager,
    items: CatalogItemRef[],
    context: PricingContext,
    scope: CatalogScope,
    options?: { excludePromotions?: boolean },
  ): Promise<Map<string, PriceRow[]>>   // keyed by CatalogItemRef.sku
}
```

- Every method takes the caller's `EntityManager` first, like `catalogScopedProductService.loadScopedProducts` and `catalogBuyerPricingService`, and filters by tenant and organization in its queries.
- `unit` is the base unit because catalog price tiers are quantities in the base unit (`catalog/api/prices/route.ts` converts to `defaultUnit` before matching tiers).
- A variant's `title` is the variant name, or the product title when the variant has none. A variant whose product is soft-deleted is not resolved; inactive products are resolved. `findPriceRows` drops rows whose price kind is deleted or inactive.
- `resolvePriceKinds` backs the `price_kind` publication check and the create dialog's price kind picker. It includes price kinds with no organization (`catalog_price_kinds.organization_id` is nullable, `catalog/data/entities.ts:743`). Variants have no unit column, so a variant item carries its product's unit and sales unit quantity.
- `resolveProducts` returns the bound product even when it has no SKU (`CatalogProduct.sku` is nullable, `catalog/data/entities.ts:101`). `resolveSkus` matches products and variants by SKU and carries the item's unit (`catalog/data/entities.ts:122`). Both exclude soft-deleted rows. Product and variant SKUs are unique in separate tables (`catalog/data/entities.ts:66,550-553`), so a SKU found in both is returned in `ambiguous`.
- `findPriceRows` uses `findWithDecryption` with `buildPriceRowFilter(context)` and populates price kind and offer. A product item gets product-level rows only (`variant_id IS NULL`). A variant item gets its product's product-level rows plus its own variant rows, narrowed with the existing `filterRowsForVariant` (`catalog/lib/pricing.ts:57-61`, as `cart` reprices variant lines), so a variant without its own row falls back to its product's price and a sibling variant's row never applies. This fixes the hackathon bug where a variant price could win for a product SKU. `excludePromotions` drops `isPromotion` price kinds inside catalog, because `buildPriceRowFilter` admits them when `priceKindId` is set.
- At most 500 SKUs per call (the BOM limit).

### Pricing

1. The structure step returns BOM lines with SKUs and quantities.
2. Quantities are summed per SKU. This is safe because publication rejects a BOM line whose `uom` differs from the catalog item's base unit (`defaultUnit`), or an item whose `defaultSalesUnitQuantity` is not 1 (`bom_unit_mismatch`); unit conversion is not supported in v1. One `PricingContext` per SKU: `currencyCode` = model currency, `priceKindId` = `commercial.priceKindId`, `channelId` = quote channel, `customerId` and `customerIds` = quote customer when present, `customerGroupIds` = what `resolveGroups` returns for the quote customer at the evaluation date (see Cross-module seams). The service is called whenever it is registered, also with no customer: it then returns the tenant default group, as it does for a customer without memberships, so group price rows apply as they do elsewhere; `at` filters membership validity. Only a disabled `customer_groups` gives `[]`. `quantity` = total SKU quantity, used as `max(1, total)` to pick the price tier because a row's `minQuantity` defaults to 1 and a total such as 0.5 m would match no row (`catalog/lib/pricing.ts:102`); the line total still uses the real quantity. `date` = evaluation time. The price kind is always `commercial.priceKindId` in v1: a price kind from customer-group terms is not applied, unlike the storefront, which takes it from the group terms first (`ecommerce/lib/buyerContext.ts:291-305`). The quantity-independent part of this context is shared by `findPriceRows` (row fetching, `buildPriceRowFilter` ignores quantity) and the per-SKU contexts go to `resolvePriceMany` (selection); both carry `customerGroupIds`, because `catalog/lib/pricing.ts` drops group rows when they are missing.
3. `findPriceRows` and `resolvePriceMany` select one unit price per SKU. Promotions are excluded unless `commercial.allowPromotions` is true. A SKU with no row or a null `unitPriceNet` fails with `price_missing`.
4. The price step multiplies each BOM line by the SKU unit price.

The model currency must equal the quote currency, otherwise opening a session fails with `currency_mismatch`.

### Money

- Catalog stores unit prices as unbounded `numeric`. The configurator prices with at most 4 decimals as scaled BigInt; a catalog price with more decimals is the blocking error `price_precision_unsupported` (params `bomIds`, `skus` and their raw `unitPrices`), the line is left out of the priced BOM, and finalise answers 422 `not_finalisable` instead of a 500. Quantities keep the formula precision (at most 6 decimals).
- A BOM line total is `unitPrice x quantity`, rounded half-up to the currency exponent once. The net price is the sum of rounded line totals.
- The line sent to sales uses `unitPriceNet` = net price as a decimal string with `quantity: 1`, so sales receives an amount already rounded to the currency.
- Sales line amounts and the snapshot `net_price` are unbounded `numeric`, so no upper limit applies to the net price.

### Quote line write

```ts
commandBus.execute('sales.quotes.lines.upsert', {
  input: {
    body: {
      organizationId, tenantId, quoteId,
      productId,                         // product bound to the model
      name: modelTitle, description: summary,
      quantity: 1,
      currencyCode,
      unitPriceNet: '<decimal string>',
      priceMode: 'net',
      taxRateId,                         // bound product's taxRateId, omitted when null
      configuration: { productConfigurator: { snapshotId, modelVersionId, hash, summary } },
    },
  },
  ctx,                                   // auth and scope kept; request replaced, see Session flow step 5
})
```

Gross, tax and totals are computed by sales, which recalculates the whole quote on every line write. One configured unit is one line; "Add another identical" creates more lines.

A copy ("Add another identical", "Configure again") gets the defaults of a new line: name = model title, the bound product's tax rate, no comment and no discount. The rep re-enters what differs through "Edit line details". Carrying the source line's terms over belongs to re-configure in place (Q6).

### Summary

The summary goes into the line `description`, which the customer sees on the public quote page.

- Visible features with `inSummary`, in `order`, as `<label>: <value>[ <unit>]`, joined with `; `.
- A choice or color shows the option `label`. A number is formatted with `Intl.NumberFormat` in the app default locale. A boolean appears only when true, as its label.
- Authored text is used as is (no translation in v1). Maximum 1000 characters, cut at the last whole entry.

### Session flow

Finalise is serialized per quote with a Postgres session-level advisory lock, `pg_try_advisory_lock(hashtextextended('product_configurator:quote:' || quote_id, 0))`, taken on a connection of a small process-wide lock pool outside the app pool (at most 4 connections per process, shared by every quote; no free one within 2 s answers the retryable `finalise_busy`, which is about load, not about this quote) and held until finalise ends. The repo already uses the transaction-scoped form for similar serialization (`currencies/commands/currencies.ts:99`, `wms/commands/inventory-actions.ts:745`); the session-scoped form is needed here because finalise spans the module's own writes and a sales transaction. If the process dies, its connection closes and Postgres releases the lock, so there is no time-based takeover and a paused worker keeps its lock instead of being overtaken. The canonical `withAdvisoryXactLock` (`packages/shared/src/lib/db/advisoryLock.ts`) does not fit: its callback must do all I/O on one transaction and never fork, while the sales upsert forks its own EntityManager (`sales/commands/documents.ts:7981`). The lock connection must be a direct database connection, never a transaction-mode pooler, which silently drops session-level locks (same requirement as `2026-07-27-mercato-upgrade-reconcile-command.md`); this goes into the module docs. If the lock connection breaks while the process lives, finalise stops before its next write and the session stays `finalising`, which the next call reconciles.

```
open(quoteId, modelId?, fromSnapshotId?, mode?) -> session(open, revision 0)
evaluate(selections, revision) -> structure -> prices -> result (stored; revision + 1 when the selections changed)
finalise(expectedHash, revision)
  1. lock the quote (held by another finalise -> finalise_in_progress; no free lock connection -> finalise_busy); CAS open|finalising -> finalising
  2. if the session already has a snapshot:
       linked (quote_line_id set)   -> go to 6
       unlinked                     -> read the quote's lines, or, when the quote is gone, the lines
                                       of the order with the quote's id (conversion's default
                                       order id); if one carries this snapshotId, adopt it as
                                       quote_line_id (no re-evaluation) and go to 6; when the snapshot
                                       hash differs from expectedHash the answer is 200 with
                                       outcome added_with_earlier_choices
  3. re-read quote (exists, currency, updatedAt) and bound product; check revision (stale -> session_changed);
     re-evaluate; reject unless finalisable; hash differs from expectedHash -> result_changed
     (no write, returns the new result so the rep confirms the new price)
  4. write the snapshot (insert, or replace the unlinked one); it is immutable once quote_line_id is set
  5. dispatch sales.quotes.lines.upsert with a trusted server-side Request carrying
     OPTIMISTIC_LOCK_HEADER_NAME = quote updatedAt from step 3; store quote_line_id.
     Sales 409 -> status open, error quote_changed. Any failure after which a fresh read
     finds no quote (converted or deleted) -> status cancelled, error quote_converted.
     Other failure (also a 404 while the quote exists) -> status open, error
     quote_line_write_failed with status open.
     Every failure is first reconciled against the committed lines (sales can fail after its
     commit): a line carrying the snapshot is adopted (go to 6); unreadable lines keep finalising
     (quote_line_write_failed with status finalising).
     A crash here is handled by step 2 on the next call.
  6. CAS finalising -> finalised; emit snapshot.created; release the lock (always, in finally)
```

- **Conversion during finalise (v1)**: no blocking guard is needed. Conversion takes `FOR UPDATE` on the quote row before it reads the lines (`sales/commands/documents.ts:6730-6747`) and deletes lines and quote in the same transaction (`:7061-7063`); a line insert takes `FOR KEY SHARE` on the quote row through the `quote_id` foreign key (`sales/migrations/Migration20251030150038.ts:87`). So the two serialize: either the line commits first and conversion copies it with its `configuration` (`:6933-6935`), or conversion commits first and the insert fails, which step 5 maps to `quote_converted`. A configured line is never lost; a transaction can still abort under contention and is then retried like any write failure. `TC-PCFG-062` pins this.
- The lock header uses `OPTIMISTIC_LOCK_HEADER_NAME` from `@open-mercato/shared/lib/crud/optimistic-lock-headers`, which `enforceSalesDocumentOptimisticLock` reads from `ctx.request` (`sales/commands/shared.ts:38-49`). It is a no-op when optimistic locking is disabled for `sales.quote`; step 3's re-read still applies.
- Converting a quote deletes the quote and its lines (`documents.ts:7061-7062`). The upsert then fails, mapped to `quote_converted`: the session can never finish, so it is cancelled and the UI offers a way out instead of a retry.
- Errors before the line write (`model_deleted`, `product_missing`, `price_missing`, `currency_mismatch`, `not_finalisable`, `result_changed`, `session_changed`, `quote_changed`) set the session back to `open`; the rep can fix, retry or discard. `quote_converted` cancels it. `quote_line_write_failed` carries `status`: `open` (nothing committed, Retry) or `finalising` (the outcome is unknown; the next finalise with the same body reconciles it).
- Recovery never re-evaluates before checking for a committed line, so a crash between the sales commit and storing `quote_line_id` never attaches a new price to an old line.
- There is no quote status rule: quote statuses are tenant dictionary values and sales has no "editable" rule. A session can be opened and finalised while the quote exists; conversion deletes the quote, which ends that.
- **Revision**: a successful `evaluate` whose selections (intent) differ from the stored ones increments the session `revision`; every successful `evaluate` returns the current one. Re-evaluating the stored selections refreshes the stored result (current catalog prices) and keeps the revision, so loading a session, which evaluates its stored choices again, is not a change and never makes another window on the same session stale; a changed price reaches that window at finalise as `result_changed`. `evaluate` and `finalise` carry the revision the client last saw; a stale one is rejected with 409 `session_changed` and the current state, so an older request can never overwrite a newer one and two windows on a shared session cannot silently overwrite each other. The UI keeps the rejected local choices and shows them next to the current ones, with "Keep current" or "Apply my choices" (re-sent on the current revision).
- **Price confirmation**: `finalise` carries the `expectedHash` of the result the rep saw. Re-evaluation in step 3 uses current catalog prices; if the hash differs, nothing is written and 409 `result_changed` returns the new result. A replay of a finalised session still returns the stored result.
- **Intent vs result**: `selections` stores only what the user chose. Values set by `force` rules live only in `evaluation`. When the condition of a force rule stops holding, the user's own value (or the default) comes back. Hidden and shown features keep the user's value in `selections`.
- **Modes**: v1 has `new` and `duplicate`. `fromSnapshotId` without `mode` means `duplicate`: the session is prefilled from the snapshot, re-priced, and finalise adds a separate line. `source_snapshot_id` records the copy source, which the header uses ("Copy of: <line name>"); it has no replacement meaning in v1. Any other mode, such as `replace`, returns 400 `mode_not_supported`; a later re-configure spec would add it as an explicit value and keep `duplicate` as the default.
- **Selection migration**: opening from a snapshot whose model version is older than the latest maps the old selections onto the new version and returns `migration: { kept[], dropped[], reset[] }`, each item with the feature label, the old value and the reason (feature removed, option removed, out of range, type or unit changed, or a value taken from a default that the new version settles differently: `default_changed` when the declared default changed, `rule_changed` when the default is the same and a force rule now sets another value). Nothing is silently replaced. It applies to `duplicate`, so "Add another identical" shows a review when the latest version changed the copied choices. When the list is not empty, `finalise` requires `migrationAcknowledged: true` (else 422 `migration_unconfirmed`). Plain `evaluate` stays strict.
- **Orphaned sessions**: an `afterExecute` hook on the `sales.quotes.convert_to_order` interceptor (`packages/shared/src/lib/commands/command-interceptor.ts:25`) cancels the quote's `open` sessions with reason `quote_converted`. For the quote's `finalising` sessions it tries the quote lock: when free, it runs the step-2 reconcile against the lines of the order in the command result (`result.orderId`, which also covers a conversion with an explicit `orderId`; order lines keep the quote line ids, `documents.ts:6897`) (a line carrying the snapshot -> adopt and finalise, none -> cancel); when busy, the running finalise ends the session itself. It is idempotent. This covers a crash between the sales commit and storing `quote_line_id` followed by a conversion, which would otherwise leave the session in `finalising`. Undoing a conversion restores the quote but not the sessions the hook cancelled; the rep starts a new configuration. Redo of a finalise line write is rejected by the guard (`configured_line_forged`), because redo runs the interceptors with an untrusted request; the rep configures again.
- `fromSnapshotId` must belong to the same quote and model (`snapshot_not_in_quote`).
- Finalise failures are logged with `createLogger('product_configurator.finalise')` and reported with `reportError` (`packages/telemetry/src/facade/report-error.ts`).

### Access control at runtime

Routes declare `requireFeatures` in metadata. Commands and custom read routes re-check through `rbacService.userHasAllFeatures` / `authorizeFeatures` from `@open-mercato/shared/security/featurePolicy` (wildcard-aware), as `packages/shared/AGENTS.md` requires:

| Operation | Features |
|---|---|
| `sessions.open`, `sessions.evaluate`, `sessions.cancel`, `GET /sessions` | `product_configurator.sessions.manage`, `sales.quotes.view` |
| `sessions.finalise` | `product_configurator.sessions.manage`, `sales.quotes.manage` |
| `GET /snapshots` by `quoteId` or `id`, quote tab, snapshot page opened from a quote | `product_configurator.snapshots.view`, `sales.quotes.view` |
| `GET /snapshots` by `orderId` (alone or with `id`), order tab, snapshot page opened from an order | `product_configurator.snapshots.view`, `sales.orders.view`; with `id`, the order must have a line carrying that snapshot |
| `POST /models/preview` (studio Test tab) | `product_configurator.models.manage`, `catalog.products.view` (it returns catalog prices, also customer-specific ones) |
| `GET /catalog-items` (studio BOM and lookup editors) | `product_configurator.models.manage`, `catalog.products.view` |
| `POST /lines/update` (edit line details) | `product_configurator.sessions.manage`, `sales.quotes.manage` |

Sessions are shared within the organization: any user who passes the checks can continue another rep's session. `created_by` is kept for audit and shown as "Started by". Concurrent edits are caught by the session revision. `createdBy.displayName` is read at request time from the auth user and never stored; the exact auth read is confirmed in Phase C. When the selected organization is "all", the session, snapshot, validate, publish, preview, `lines/update` and `catalog-items` routes return `organizationScopeRequiredResponse()` (400); `makeCrudRoute` routes keep the factory behaviour.

### Configured line guard

`commands/interceptors.ts` registers interceptors without `features` (an interceptor with features is skipped for users without them) and with `priority: 1000`, so they run after every other interceptor and see the final input (lower priority runs earlier). The context has no `em`; the guard resolves `queryEngine` from `container`. It runs before the sales transaction, so the read is not transactional (see risks).

- **`sales.quotes.lines.upsert` and `sales.orders.lines.upsert` with `input.body.id`**: read the stored line. If it carries `configuration.productConfigurator`, reject with 409 `configured_line_locked` when the body changes the marker (including `configuration: {}` or `null`) or a configured input: `productId`, `productVariantId`, `currencyCode`, `quantity`, `quantityUnit`, `unitPriceNet`. Numbers are compared as exact decimals at any scale (`1` equals `1.0000`, `1.00004` does not), because sales calculates totals with the submitted value and stores it as an unbounded `numeric`; the standard line dialog resends the stored values and passes. Sales accepts explicit `taxAmount`, `totalNetAmount` and `totalGrossAmount` and uses them as given (`sales/data/validators.ts:348`, `sales/lib/calculations.ts:164`), so on a configured line the guard also rejects a body that carries any of them with a value different from the stored one, and any of them at all when the body changes the discount or the tax (`discountAmount`, `discountPercent`, `taxRate`, or a `taxRateId` without `taxRate`), because sales would then keep the old totals. On an order in external amounts mode sales requires those totals on every line write, so the discount and tax of a configured order line cannot be changed there (400 from sales without them, 409 from the guard with them); configured lines keep their price anyway, and the configurator edits discount and tax only on quotes; `product_configurator.lines.update` never sends them and lets sales derive them from net, tax and discount. If the stored line has no marker and the body adds one, reject with 422 `configured_line_forged`.
- **Line inserts (no `id`) carrying the marker**: allowed only when all of these hold, otherwise 422 `configured_line_forged`:
  - `ctx.request` is a Request the finalise command created itself (kept in a process-local `WeakSet`; commands run in-process on the command bus, so no public route can present one);
  - the referenced snapshot exists in the same scope and quote, has no `quote_line_id`, and its session is `finalising`;
  - the body matches the snapshot: `productId`, `currencyCode`, `quantity: 1`, `unitPriceNet` equal to the snapshot net price, and the marker's `hash` equal to the snapshot hash.
- **`sales.quotes.create` and `sales.orders.create` with inline `lines`** (flat input): lines carrying the marker are rejected the same way.
- **`sales.quotes.update` and `sales.orders.update`** (flat `documentUpdateSchema` input `{ id, currencyCode?, ... }` mapped by the document CRUD route): a `currencyCode` different from the stored one (compared trimmed and upper case) is rejected with 409 `configured_line_locked`, `fields: ['currencyCode']`, when the document has at least one line carrying the marker, because the configured net price was computed in the old currency. The document is read by id in the trusted tenant (without one, found by id in any tenant like the line guard, and a body naming no tenant is 403 `configured_line_unverified`), its lines in its own organization. An update without `currencyCode`, or with the stored one, reads nothing more and passes.
- **Standard line dialog**: it cannot save a configured line at all, because a catalog line without a variant fails its validation (`sales/components/documents/LineItemDialog.tsx:1490`) before reaching the guard, and it has no discount or comment field. v1 does not change it. Commercial fields of a configured line are edited from the Configurations tab (see UI/UX); Q5 asks maintainers about a quote-items host and about exposing the line to dialog field widgets. The guard still protects every other write path (API, inline lines, inbox actions).
- **`sales.quotes.convert_to_order`**: no guard, only the `afterExecute` cleanup (see Conversion during finalise). The order line keeps price and configuration, and the order-line guard protects it from then on.
- **Undo**: not intercepted. Sales undo restores the stored quote graph.
- Deletion stays allowed. Messages go through `resolveTranslations`.

### Commands & Events

| Command | Audit | Undo | Lock |
|---|---|---|---|
| `product_configurator.models.create` | yes | soft-deletes the model | - |
| `product_configurator.models.update` | yes | restores previous title and draft | `updatedAt` |
| `product_configurator.models.delete` | yes | restores the model | `updatedAt` |
| `product_configurator.models.publish` | yes | no - versions are immutable and may be referenced by snapshots | `updatedAt` |
| `product_configurator.sessions.open` | yes | no - transient work item, cancel instead | - |
| `product_configurator.sessions.evaluate` | no - runs on every change, stores draft selections only | no | session `revision` |
| `product_configurator.sessions.cancel` | yes | no | - |
| `product_configurator.sessions.finalise` | yes | no - see below | per-quote advisory lock, `revision`, `expectedHash` |
| `product_configurator.lines.update` | yes | sales undo of the line write | quote `updatedAt` (lock header) |

`product_configurator.lines.update` edits `name`, `comment`, the discount and the tax rate of a configured line by dispatching `sales.quotes.lines.upsert` with the stored configured inputs unchanged, so the guard passes. Discount modes are explicit because a non-zero percentage always wins in sales (`sales/lib/calculations.ts:97`): choosing an amount sends `discountPercent: 0`, choosing a percentage sends `discountAmount: 0`, choosing none sends both 0. A tax change sends the chosen `taxRateId` and its numeric `taxRate`; Phase D verifies that gross is recomputed on an existing line (`TC-PCFG-055`). Commands return domain results and throw `CrudHttpError` helpers (`badRequest`, `notFound`, `conflict`). HTTP mapping stays in routes. Reference: `customers/commands/interactions.ts` (`buildLog`, undo via `extractUndoPayload`, `emitCrudSideEffects`, `enforceCommandOptimisticLockWithGuards`). Events are declared with `createModuleEvents`.

Finalise has no undo of its own. The line write is a sales command with its own undo entry (`undoQuoteGraph`, `documents.ts:4093`). Sales treats an undo as stale only when the set of line or adjustment ids, notes, tags or addresses changed (`documents.ts:4076-4091`). Edits to line content or the quote header made later are silently reverted by such an undo. This is sales behaviour, not changed by this module. The quote tab shows a snapshot whose line is gone as "line removed" and offers "Configure again".

| Event | Payload |
|---|---|
| `product_configurator.model.created` / `.updated` / `.deleted` | `{ id, tenantId, organizationId }` |
| `product_configurator.model_version.published` | `{ modelId, modelVersionId, version, hash, tenantId, organizationId }` |
| `product_configurator.snapshot.created` | `{ snapshotId, sessionId, modelVersionId, quoteId, quoteLineId, hash, tenantId, organizationId }` |

Events are emitted from commands after commit. None are `clientBroadcast` in v1.

## Definition DSL

`schemaVersion: 1`. The definition is tenant data. Authored labels and messages are model content, not UI strings.

- **Keys**: feature, formula and lookup keys match `^[A-Za-z_][A-Za-z0-9_]*$` (at most 64 characters) and must not be a name inherited from `Object.prototype` (`constructor`, `toString`, `__proto__` and the like), which fails `schema` with reason `reserved_key`. Option values and SKUs stay free text, so `map` tables and unit prices are read as own properties only.
- **`commercial`**: `currencyCode` (ISO 4217), `priceKindId` (uuid), `allowPromotions` (boolean, default false), `priceDisclaimer?`. Both `currencyCode` and `priceKindId` are chosen in the create dialog; there are no hidden defaults.
- **`fixedSpecification[]`**: `{ label, value }`, display only.
- **`features[]`**: `key`, `label`, `type: 'choice' | 'boolean' | 'number' | 'color'`, `options?: { value, label, order, swatch? }[]`, `optionsFromLookup?: lookupKey` (a `permitted` lookup), `min?`, `max?`, `step?`, `unit?`, `group?`, `default`, `order`, `inSummary` (replaces the hackathon `drivesGeometry`), `visibleWhen?: Condition[]`. `color` is a choice whose options carry a `swatch` validated as `#RRGGBB`.
- **Conditions** (AND-combined, empty = true): `compare { featureKey, op: eq|neq|gt|gte|lt|lte, value }` (`eq`/`neq` as strings, ordering ops as numbers), `includes` / `not_includes { featureKey, value }` (one whitespace tokenisation shared by evaluator and validator), `not_in_lookup { featureKey, lookupKey, keyedBy }`, `calculated { formulaKey, op: gt|gte|lt|lte, value }`.
- **Rules**: `id`, `label?` (friendly name shown with the id in the studio and validation reports), `effect: 'error' | 'warning' | 'force' | 'surcharge'`, `when`, `action?` (required for `force`), `messageTemplate`, `featureKeys`, `order`.
- **Actions**: `set { featureKey, value }` writes a value; `map { featureKey, from: Record<string, string> }` replaces the current value of the feature using the table (no entry = no write); `lookup_default { featureKey, lookupKey, keyedBy }` writes the `default` of the `permitted` row matching the `keyedBy` feature (no row = no write).
- **Message placeholders**: `{feature.<key>}` (option label for choices), `{formula.<key>}` (with formula decimals), `{lookup.<key>}` (a `value` lookup renders its value; a `permitted` lookup renders the allowed values joined with `, `), `{line.<bomId>.total}`. Rendered as plain text, never as HTML.
- **Expressions**: AST `const | feature | formula | lookup | op(+,-,*,/)`. Phase B adds a hand-written text parser (`feature.boom_reach * lookup.weight / 2`) that round-trips with the printer and never uses `eval` or `new Function`.
- **Formulas**: `key`, `label?`, `expr`, `unit?`, `decimals?` (0-6).
- **Lookups**: `value { key, label?, keyedBy, rows: { match, value }[] }` and `permitted { key, label?, keyedBy, rows: { match, values[], default }[] }`. `label` is the friendly name shown in the studio, autocomplete and errors (the key when absent). `match` is compared with the string form of the `keyedBy` selection.
- **BOM**: `id`, `sku` or `skuFromLookup { lookupKey, keyedBy }` (a `value` lookup whose values are SKUs), `uom`, `quantity` (number or `{ formulaKey }`), `when`, `ruleId?` (binding to a `surcharge` rule), `order`. The line label comes from the catalog title.
- **Missing SKU mapping**: when a BOM line's `when` holds but its `skuFromLookup` has no row for the selection, evaluation adds the blocking error `bom_sku_unmapped { bomId, featureKey, value }`. A part is left out only through an explicit `when`, never through a gap in a lookup.
- **Units**: a fixed-SKU line takes its `uom` from the catalog (read-only in the studio). A `skuFromLookup` line needs one common catalog unit across all reachable SKUs; none, or a missing unit, fails publication with `bom_unit_mismatch`.
- **Surcharge**: a `surcharge` rule never changes selections. A BOM line bound to it is included when the line's own `when` holds. The rule's own `when` only decides whether its message is shown, with `{line.<bomId>.total}` filled in; the message is never shown for a line that is not in the BOM.

### Limits

Enforced by the zod schema and the evaluate route: at most 200 features, 500 rules, 100 formulas, 100 lookups with 1000 rows each, 500 BOM lines, 50 conditions per rule; a definition of at most 512 KB; an evaluate request of at most 64 KB; expression nesting of at most 32 levels and JSON nesting of at most 64 levels, checked before any recursive step so deep input returns 422, never a stack overflow.

### Evaluator contract

- **Structure step** input: definition, version id and hash, raw selections. Output: settled selections, visibility, forced changes (each with `params` for its rule's message placeholders when the template has any, read from the settled context like warnings), `calculated` formula values, BOM lines with quantities, availability, errors and warnings, `finalisable`.
  1. Normalise: unknown keys rejected, types coerced, `min` / `max` / `step` / option membership enforced (`invalid_selection`), defaults applied.
  2. Settle: each pass applies visibility (a hidden feature takes its default) and then `force` rules in `order`. Max 3 passes plus one confirming pass. Every pass rebuilds the context, so `calculated` conditions read formulas computed from the current selections. Still changing after the last pass: `fixed_point_not_reached`.
  3. Validate forced values against bounds and options (`forced_value_invalid`).
  4. Formulas, BOM, then `error` / `warning` rules in `order`.
  5. Availability: a feature with `optionsFromLookup` allows the `values` of the `permitted` row matching its `keyedBy` selection; no row means no allowed values and reason code `no_permitted_values`. Other features allow all their options.
  6. Enforce availability: a visible feature whose settled value is not allowed adds the blocking error `option_not_available`; a visible feature with no allowed values adds the blocking error `no_permitted_values`. Hidden features are exempt. This holds without any authored rule, so a direct API call cannot finalise a disallowed value.
- **Price step** input: structure, unit prices per SKU, currency exponent. Output: BOM line totals, net price, errors (the structure errors plus `price_precision_unsupported`, see Money), `finalisable`, `hash`.
- Errors and warnings are `{ ruleId, params }`, rendered in the UI.
- Expression failures (missing lookup row, division by zero, non-numeric input) become typed evaluation errors (422 `expression_error`), never a 500.
- Hash: sha256 of canonical JSON over version id and hash, settled selections, `calculated`, forced changes (`featureKey`, `ruleId`, `from`, `to`; their `params` are left out, so results stored before forced changes carried them keep their hash), error and warning rule ids with params, BOM `{ sku, quantity, unitPrice, total }` as scaled integers, currency and price kind. No formatted strings, no rendered messages.

### Publication checks

`schema`, `limits`, `lookup_coverage` (every option of a choice, color or boolean feature used as `keyedBy` by `skuFromLookup`, `optionsFromLookup`, or a `value` lookup read by a formula or a `{lookup.<key>}` placeholder has a row), `duplicate_key` (features, formulas, lookups, BOM ids, rule ids), `referential_integrity` (SKUs and the bound product through `catalogPriceRowService`), `ambiguous_sku`, `bom_unit_mismatch`, `formula_cycle`, `fixed_point` (including reads through `calculated` and `visibleWhen` conditions), `numeric_expr_reference`, `default_valid` (defaults inside options and bounds; a `permitted` row's `default` is one of its `values` and fits the target feature of every `lookup_default` action that reads it: `lookup_default_not_permitted`, `lookup_default_invalid`), `surcharge_binding` (a surcharge rule bound to at most one BOM line), `placeholder_reference`, `price_kind`. Each issue is `{ check, code, params, refs }` with an i18n message key. Additional codes from Phase A: `lookup_keyed_by_mismatch` (under `referential_integrity`: a condition, action, `skuFromLookup` or `optionsFromLookup` must use the lookup's own `keyedBy`), `placeholder_malformed` (also a `{feature.`, `{formula.`, `{lookup.` or `{line.` token that is never closed) and the rule that `{line.<bomId>.total}` is allowed only in the surcharge rule bound to that BOM line (under `placeholder_reference`), `expression_too_deep` and `definition_too_deep` (under `limits`), `bom_unit_missing` and `bom_sales_unit_quantity` (under `bom_unit_mismatch`), and `bom_negative_quantity` (a static negative quantity fails `schema`; a formula quantity that evaluates negative is a blocking evaluation error). `fixed_point` reuses the evaluator's settle step over the features that `force` rules and `visibleWhen` read and write. A number feature with `min`, `max` and `step` contributes every value of its step grid, so the check is exhaustive while the combinations fit in 512 runs. Above that, a number falls back to its default, bounds, `compare` thresholds and 15 evenly spaced interior values, and the runs cover the defaults, each single-feature change and a few mixed combinations. That sampled check, and any number without all of `min`, `max` and `step`, is an approximation: a draft can still publish and then fail `fixed_point_not_reached` at evaluate.

## Data Models

All tables carry `tenant_id` and `organization_id`. Cross-module references are uuid columns, never ORM relations. No column stores customer personal data, so no `encryption.ts` entry is needed. `privacy.ts` lists every table of the module as exempt, with a reason: they hold no personal data, only user, quote and quote line ids as references. Content fingerprints are stored in `digest`, `draft_digest` and `model_version_digest` columns (the API fields keep the name `hash`), so the data exit secret check does not treat them as secrets. The customer name shown in the configurator header is read from the quote at request time and never stored.

```mermaid
flowchart LR
    classDef newEntity fill:#2f6feb,color:#fff,stroke:#1b4fb0
    classDef existingEntity fill:#e5e7eb,color:#111,stroke:#9ca3af

    entity_1["ConfigurationModel"]:::newEntity
    entity_2["ConfigurationModelVersion"]:::newEntity
    entity_3["ConfigurationSession"]:::newEntity
    entity_4["ConfigurationSnapshot"]:::newEntity
    entity_5["CatalogProduct (id)"]:::existingEntity
    entity_6["SalesQuote (id)"]:::existingEntity
    entity_7["SalesQuoteLine (id, configuration)"]:::existingEntity
    entity_8["SalesOrderLine (configuration)"]:::existingEntity

    entity_2 -->|"n-1 model_id"| entity_1
    entity_3 -->|"n-1 model_version_id"| entity_2
    entity_4 -->|"1-1 session_id"| entity_3
    entity_4 -->|"n-1 model_version_id"| entity_2
    entity_3 -->|"n-1 source_snapshot_id"| entity_4
    entity_1 -->|"n-1 product_id"| entity_5
    entity_3 -->|"n-1 quote_id"| entity_6
    entity_4 -->|"n-1 quote_id"| entity_6
    entity_4 -->|"1-1 quote_line_id"| entity_7
    entity_7 -->|"n-1 configuration snapshotId"| entity_4
    entity_8 -->|"n-1 configuration snapshotId"| entity_4
```

Blue: new entities. Grey: existing entities, with only the fields the relation uses. Every arrow is a uuid column or a jsonb reference, never an ORM relation. BOM SKUs are resolved through `catalogPriceRowService` and stored as values, not as references.

### ConfigurationModel (`product_configurator_models`)
- `id` uuid PK, `tenant_id`, `organization_id`
- `product_id` uuid (catalog product, FK id only)
- `model_key` text, `title` text
- `currency_code` text (set in the create dialog, kept equal to `commercial.currencyCode`; the studio does not change it)
- `draft_definition` jsonb, `draft_digest` text
- `latest_version_id` uuid nullable
- `created_at`, `updated_at` (optimistic lock), `deleted_at` nullable
- unique `(tenant_id, organization_id, model_key)` where `deleted_at is null`; indexes `(tenant_id, organization_id, product_id)`, `(tenant_id, organization_id, currency_code)`
- Derived state: "not published" when `latest_version_id` is null; "unpublished changes" when `draft_digest` differs from the latest version digest. Editing the draft never hides a published model: newly opened sessions use the latest published version, and an open session stays on the version it was opened with.

### ConfigurationModelVersion (`product_configurator_model_versions`)
- `id`, `tenant_id`, `organization_id`, `model_id`, `version` int, `definition` jsonb, `validation_report` jsonb, `digest` text, `published_at`
- unique `(model_id, version)`
- Immutable by design: no `updated_at`, no edit or delete API, so exempt from optimistic locking.

### ConfigurationSession (`product_configurator_sessions`)
- `id`, `tenant_id`, `organization_id`, `model_version_id`, `quote_id`, `source_snapshot_id` nullable (copy source)
- `selections` jsonb (user intent only), `evaluation` jsonb nullable (settled result), `revision` int default 0, `mode` text (`new` | `duplicate`), `migration` jsonb nullable
- `status` text (`open` | `finalising` | `finalised` | `cancelled`; the hackathon called the last one `abandoned`)
- `created_by`, `created_at`, `updated_at`
- indexes `(tenant_id, organization_id, quote_id)`, `(tenant_id, organization_id, status)`
- Concurrency: `revision` guards `evaluate` and `finalise`; finalise is also serialized by the per-quote advisory lock. Open sessions do not expire in v1; they are cancelled from the UI, and automatically when their quote is converted.

### ConfigurationSnapshot (`product_configurator_snapshots`)
- `id`, `tenant_id`, `organization_id`, `model_version_id`, `model_version_digest`, `session_id`, `quote_id`, `quote_line_id` nullable
- `selections`, `calculated`, `bom`, `warnings`, `price_context` jsonb (the pricing context used: channel, customer ids, `customerGroupIds`, price kind, currency, date), so a group-dependent price can be explained later; `net_price` numeric; `currency_code` text; `summary` text; `hash` text; `created_at`
- unique `(session_id)`; indexes `(tenant_id, organization_id, quote_id)`, `(tenant_id, organization_id, created_at)`
- No `updated_at`. While `quote_line_id` is null the snapshot belongs to an unfinished finalise; the next call first looks for a committed line carrying it and only replaces it when there is none. Once `quote_line_id` is set it is immutable. Errors are not stored: a finalised configuration has none.

### Lifecycle rules

- Deleting a model (soft) blocks new sessions. Open sessions of that model fail on finalise with `model_deleted`. Versions and snapshots stay.
- A deleted bound product or SKU fails publish (`referential_integrity`) and finalise (`product_missing`, `price_missing`).
- After conversion the quote and its lines no longer exist. The snapshot's `quote_id` and `quote_line_id` keep their values as history; the order tab finds snapshots through `configuration.productConfigurator.snapshotId` on order lines.

## API Contracts

All routes live under `/api/product_configurator/`, export `openApi`, and scope with the selected organization. CRUD routes use `makeCrudRoute` with command-backed writes and `indexer: { entityType }`, so mutation guards run through the factory. Custom routes call `resolveOrganizationScopeForRequest`, then `runRouteMutationGuards` (`shared/lib/crud/route-mutation-guard.ts`), re-validate its `modifiedPayload`, and call its `runAfterSuccess`. The deprecated `validateCrudMutationGuard` is not used, because it bypasses the guard registry. The definition is documented as an opaque object in OpenAPI, because the recursive schema overflows the generator. Responses return only the fields the UI needs.

| Method + path | Feature | Request -> Response | Errors |
|---|---|---|---|
| `GET /models` | `models.view` | Lists the selected organization only (child organizations are not included, the same scope that writes use; with "all organizations" the automatic organization scope applies). `page`, `pageSize` (max 100), `search`, `productId`, `published`, `currencyCode`, `sortField` (`title`, `modelKey`, `updatedAt`), `sortDir` -> items with `updatedAt`, latest version, unpublished-changes flag, no definition (one grouped query, no N+1); `id` -> detail with `draftDefinition`, `title`, `modelKey`, `productId`, `updatedAt` for the studio | 404 |
| `POST /models` | `models.manage` | `{ productId, modelKey, title, currencyCode, priceKindId, draftDefinition? }` (empty skeleton with these commercial values when omitted) -> `{ id }` | 409 `duplicate_model_key` |
| `PUT /models` | `models.manage` | `{ id, title?, draftDefinition? }` + lock header -> `{ id, updatedAt, draftHash }` (`draftHash` equals `latestVersion.hash` when the saved draft matches the latest published version; the studio uses it for the unpublished-changes flag) | 400 `invalid_definition` (only over 512 KB, nested too deep, or a `commercial.currencyCode` different from the model; the price kind is matched against the draft on create only; other problems are reported by validate and block publish), 409 lock |
| `DELETE /models` | `models.manage` | `{ id }` + lock header | 409 lock |
| `POST /models/validate` | `models.manage` + `catalog.products.view` | `{ id }` -> validation report (read-only, so no mutation guards) | 404 |
| `POST /models/publish` | `models.manage` + `catalog.products.view` | `{ id }` + lock header -> `{ modelVersionId, version, hash, updatedAt }` (`updatedAt` is the new lock token of the model). The row is locked and the lock header is checked again against the locked row, so a title edit or another publish in between is a 409 | 422 `validation_failed`, 409 lock, 409 `draft_changed` |
| `GET /model-versions` | `models.view` | `modelId` -> versions without definition; `id` -> one version with definition | 404 |
| `GET /sessions` | see Access control | `id` or `quoteId` -> `{ id, status, mode, revision, quoteId, quote: { number, customerName }, modelVersion, selections, evaluation, sourceSnapshotId, migration, createdBy: { id, displayName }, createdAt }` | 404 |
| `POST /sessions` | see Access control | `{ quoteId, modelId?, fromSnapshotId?, mode? }` -> `{ sessionId, revision, modelVersion, quote: { id, number, customerName }, migration? }` | 404, 400 `mode_not_supported`, 409 `currency_mismatch`, 409 `no_published_version`, 409 `model_required` (with candidate ids), 422 `snapshot_not_in_quote` |
| `POST /sessions/evaluate` | see Access control | `{ id, selections, revision }` -> evaluation result with the new `revision`; blocking errors such as `bom_sku_unmapped`, `option_not_available` and `price_precision_unsupported` (a catalog unit price with more than 4 decimals, see Money) come inside a 200 result with `finalisable: false` | 409 `session_not_open`, 409 `session_changed`, 413 `payload_too_large`, 422 `invalid_selection`, 422 `forced_value_invalid`, 422 `fixed_point_not_reached`, 422 `price_missing`, 422 `expression_error` |
| `POST /sessions/cancel` | see Access control | `{ id }` -> `{ status }` | 409 `session_not_open` |
| `POST /sessions/finalise` | see Access control | `{ id, expectedHash, revision, migrationAcknowledged? }` -> `{ snapshotId, quoteLineId, hash, replay, outcome }`; `outcome` is `added`, or `added_with_earlier_choices` when the line added (adopted from an earlier attempt, or a replay) carries another result than `expectedHash`: the session is finalised, `hash` is the added one and later changes were not added | 409 `result_changed` (with the new result), 409 `session_changed`, 409 `session_not_open` (discarded or cancelled; a finalised session returns its stored result with `replay: true`), 422 `migration_unconfirmed`, 409 `finalise_in_progress`, 409 `finalise_busy` (no free quote lock connection in the process within 2 s; retry), 409 `quote_changed` (quote edited after step 3), 409 `quote_converted` (quote converted or deleted), 409 `currency_mismatch`, 409 `model_deleted`, 422 `not_finalisable` (with `result`, also for `price_precision_unsupported`), 422 `product_missing`, 422 `price_missing`, 422 `expression_error`, 422 `fixed_point_not_reached`, 502 `quote_line_write_failed` with `status: 'open'` (nothing committed, session open) or `status: 'finalising'` (unknown, the next finalise reconciles) |
| `POST /lines/update` | `sessions.manage` + `sales.quotes.manage` | `{ quoteId, lineId, name?, comment?, discount?: { mode: 'percent' \| 'amount' \| 'none', value? }, taxRateId? }` + quote lock header -> `{ lineId, updatedAt }`; the body is strict, so any other field (for example `discountPercent`) is 400 `invalid_request` instead of being ignored | 400 `invalid_request`, 404, 409 lock, 422 `not_a_configured_line` |
| `POST /models/preview` | `models.manage` | `{ id, selections, context?: { channelId?, customerId?, date? } }` -> evaluation of the saved draft priced from the catalog for the given context (or a labelled reference context), plus `trace: { firedRules: [{ ruleId, label, effect }] }`; customer groups are resolved server-side for `context.customerId` at `context.date` in the same way; the channel and the customer (company or person) must be in the selected organization; no session, no finalise | 404 `model_not_found`, 404 `channel_not_found`, 404 `customer_not_found`, 422 evaluation errors |
| `GET /price-kinds` | `models.manage` | `search`, `ids` (max 100), `isActive`, `pageSize` (max 100) -> `{ items: [{ id, code, title, isActive }] }`, catalog price kinds of the selected organization and tenant-wide kinds sorted by title, read through `queryEngine`; read-only, for the create dialog and the studio header | 400 invalid query |
| `GET /catalog-items` | `models.manage` + `catalog.products.view` | `skus` (comma-separated, max 100) -> `{ items: [{ sku, title, unit }], unknown[], ambiguous[] }` through `catalogPriceRowService.resolveSkus`, so the studio shows catalog titles and units and marks unknown or ambiguous SKUs while a row is edited | 400 over the limit |
| `GET /snapshots` | see Access control | `quoteId`, `orderId`, `ids` (max 100) or `id` -> snapshot read model (below) | 404 |

Snapshot read model: `id`, `sessionId`, `quoteId`, `quoteLineId`, `lineState`, `lineName` (name of the document line that carries the snapshot, read through `queryEngine`; null when the line is gone, and the UI then shows `modelTitle`), `modelTitle`, `modelVersion { id, version, hash }`, `summary`, `selectionRows[{ label, value, unit }]` (visible features), `calculatedRows[{ label, value, unit }]` (labelled formulas), `specification[{ label, value }]`, `bom[{ sku, label, quantity, uom, unitPrice, total }]`, `netPrice`, `currencyCode`, `warnings[{ ruleId, label, message }]` (`label` is the rule label, null when it has none), `hash`, `createdAt`. `orderId` reads the order's lines and returns the snapshots they reference; a line marker whose `snapshotId` is not a uuid references nothing and is ignored, so one malformed marker never fails the whole list. The `quoteId` list reads at most 500 snapshots, oldest first, and answers `truncated: true` when the quote has more.

`lineState` is computed against the document asked for. By `quoteId` or `orderId`: `present` or `removed` (no line of that document carries the snapshot). By `id` alone: `present` when the quote line `quote_line_id` exists, or an order line with the same id carries the snapshot (order lines keep the quote line ids), otherwise `removed`. A snapshot that finalise has not linked counts only when a line of its quote (or, once the quote is gone, of the order with the quote's id) carries it, the same rule as the `quoteId` list; otherwise it is pending and `id` answers 404.

Feature ids are prefixed with `product_configurator.`. Model candidates for `model_required` are all non-deleted models with a published version in the organization whose `currency_code` matches the quote; the `currencyCode` filter of `GET /models` uses the same column. The quote tab shows them in a picker and sends `modelId`.

No caching in v1. Every read goes to the database. Each read is bounded: lists by `pageSize` ≤ 100, snapshots by quote, price rows by the BOM limit.

## Access Control

`acl.ts`: `product_configurator.models.view`, `product_configurator.models.manage` (depends on view), `product_configurator.sessions.manage`, `product_configurator.snapshots.view`.

Routes that read catalog data also need `catalog.products.view`: `POST /models/validate` and `POST /models/publish` (the report reveals which SKUs exist and their catalog units), `GET /catalog-items` and `POST /models/preview`.

The create dialog needs `product_configurator.models.manage` and `catalog.products.view` (product picker); `currencies.view` is optional and only adds currency suggestions.

`setup.ts` `defaultRoleFeatures`: `superadmin` and `admin` get `product_configurator.*`. `employee` gets `product_configurator.sessions.manage`, `product_configurator.models.view` and `product_configurator.snapshots.view`, matching the sales quote features employees already hold (`sales/setup.ts:60-61`). Existing tenants pick these up with `yarn mercato auth sync-role-acls`. No demo roles and no `seedDefaults` users.

`seedExamples` creates one neutral reference model with its catalog products and prices through catalog commands. It reads the `regular` price kind through `queryEngine` on `E.catalog.catalog_price_kind` and can run again after a partial failure: missing products and prices are created, and a reference model without a published version is published. Integration tests never depend on it.

## Internationalization (i18n)

- Namespaces: `product_configurator.models`, `.studio`, `.versions`, `.configurator`, `.snapshot`, `.quoteTab`, `.orderTab`, `.validation`, `.errors`, `.nav`; ACL labels under `auth.acl.features.product_configurator.*`.
- Validation issues and evaluation errors carry `code` and `params`. The UI renders them with `useT`. The line guard uses `resolveTranslations`.
- Every locale the app ships (`en`, `de`, `es`, `ko`, `pl`), checked by `i18n:check-sync` and `i18n:check-usage`.

## UI/UX

- `/backend/product_configurator/models`: `DataTable` of models with publish state (`StatusBadge`) and unpublished-changes flag, filters and sort; create dialog as `CrudForm` (title, key, catalog product, currency, price kind).
- `/backend/product_configurator/models/[id]`: studio with tabs Overview (`CrudForm`), Features, Formulas, Lookups, Rules, BOM, Dependencies, Test, and an advanced JSON view of the whole draft (validated, same lock).
  - Features, Lookups, Rules and BOM use `DataTable` row editors with `ConditionRows`, including `visibleWhen`. The feature editor covers key, label, type, options (order, swatch) and, on top of them or instead of them, `optionsFromLookup` (a feature may carry both: the options give the labels and the order, the permitted lookup narrows which of them are allowed), min/max/step and unit for numbers, group, order, default, `inSummary` and `visibleWhen`. The rule editor covers effect, all condition kinds, the force action (set a value, map values, or default from a permitted lookup), the message and "Fields highlighted for the rep" (`featureKeys`), prefilled with the features used in the conditions and editable. Rules show `label` and id. Large lookups (up to 1000 rows) are edited in the row editor or, for bulk changes, in the advanced JSON view, which is a supported path with the same validation. Spreadsheet paste is not in v1.
  - Formulas use a text input with autocomplete by friendly name (a combobox: arrows, Enter, Escape; picking a suggestion inserts the key), live parse errors and a preview. Errors name both the friendly name and the key and offer a one-click fix for a close match.
  - BOM units are read-only from the catalog for a fixed SKU; for a SKU from a lookup the common unit is shown and checked. BOM and lookup editors read titles and units through `GET /catalog-items` when a row is edited and mark unknown or ambiguous SKUs; there is no fuzzy SKU suggestion in v1. Validate runs the same checks on the saved draft.
  - Draft save and publish go through `useGuardedMutation` with `retryLastMutation` and the optimistic-lock header. Validate and Publish act on the saved draft, so they are disabled while there are unsaved edits. "Discard unsaved changes" (with confirmation) restores the last saved draft. Publish shows the validation report inline.
  - A 409 on save shows the conflict bar through `surfaceRecordConflict` with a custom `onRefresh`: before refreshing, the admin confirms losing local edits and can copy them first ("Copy my draft (JSON)").
  - **Test tab**: the configurator workspace runs against the saved draft through `POST /models/preview`, with no session and no finalise. The admin picks a pricing context (channel from `/api/sales/channels`, customer, date) or uses the reference context: the model's price kind with no channel and no customer at today's date (so the tenant default customer group applies when one exists), labelled as such. With unsaved edits the tab says that it tests the saved draft. Needs `models.manage`.
- `/backend/product_configurator/models/[id]/versions/[versionId]`: read-only published version.
- `/backend/product_configurator/configure/[sessionId]`: loads the session through `GET /sessions?id=`, then a two-panel workspace.
  - Options grouped by `group` in collapsible sections, hidden features left out. Controls by type: a choice with up to 5 options as a radio group (segmented look), more as a select; boolean as a switch; color as a radio group of swatches; number as a text field with unit. Disabled options keep the reason linked as their description: in a radio group arrow keys skip them (see Phase C decisions), so the reason is also part of the group's description; in a select they stay focusable and the reason is part of the option's name.
  - A number field keeps its own text while typing; it sends to `evaluate` on Enter, blur or a 400 ms pause, and only a valid number. Range and step errors show under the field. While any field holds text that is not a valid, evaluated value, the primary action stays disabled and the summary names the first invalid field with a "Show the field" action (which opens its group). A reset from outside ("Keep current", a forced value, a reload) drops the typed text, the pending commit and the invalid flag, also when the value stays the same.
  - A sticky summary on the right holds the net price, status and the primary action; the BOM below it is collapsible. BOM unit prices show at least the currency digits and up to the 4 decimals catalog prices keep (`$6.9875`); line totals and the net price keep the currency precision. The snapshot page shows them the same way.
  - The workspace, the snapshot detail, the quote and order tab content, the configured-lines notice and the order items "Configured" cell are loaded on demand behind small client wrappers (`components/lazy/LazyClient.tsx`; the cell uses `ConfiguredLineCellLoader`, one import shared by all rows behind the cell's own spinner; the notice renders nothing while it loads), the `DependencyGraph` pattern), so their code is not in the chunks every backend page loads; page roots stay server components. On a narrow screen the summary becomes a bottom bar.
  - Messages link to the fields they concern (`featureKeys`): clicking one scrolls to and highlights the field.
  - While a change is evaluated the result is shown as updating (previous result greyed, primary action disabled). Errors map to states: `invalid_selection` under the field; `bom_sku_unmapped` and `price_missing` name the part (and channel) and say an admin must fix the model or the catalog; `expression_error`, `fixed_point_not_reached` and `forced_value_invalid` block with "This model needs a fix by an admin" and the reference; `session_changed` reloads the current state and explains that someone else changed it; `session_not_open` says the configuration was added or discarded elsewhere and links to the quote; network errors and 5xx keep the last good result with Retry. A partial BOM is shown only when marked incomplete.
  - Header shows quote number, customer name and, for a copy, "Copy of: <line name>". When `migration` is not empty, every dropped or reset field is marked inline from the moment the workspace opens ("Reset to Navy: Signal red was removed in v4"), so nothing changes without a visible reason.
  - Copy review: when `migration` is not empty, "Add to quote" first shows the choices that moved (old and new value with the reason), "I reviewed the changed choices" and "Add to quote"; "Edit choices" returns to the workspace. No commercial terms are shown, because a copy does not carry them. Without migration items a copy goes straight to "Add to quote".
  - Primary action: "Add to quote". "Back to quote" keeps the session; "Discard configuration" ends it after a confirmation. A value set by a force rule shows the other options locked with the reason in plain words. Its message is the rule's own `messageTemplate`, rendered like warnings; a rule without a template (or a result stored before forced changes carried `params`, when the template has value placeholders) falls back to "Set automatically (<rule label>): <field> is <value>.".
  - Outcomes: success returns to the quote page; when the rep opens the Configurations tab, the new line is highlighted and focused (the sales page has no URL parameter that opens a tab, Q5). `result_changed` shows "The price changed from X to Y" with confirm; `quote_changed`, `finalise_in_progress`, `finalise_busy` ("Adding is busy right now", with Try again) and `session_changed` explain and keep the rep's work; `quote_converted` explains that the session cannot finish; `model_deleted`, `product_missing` and `currency_mismatch` explain why it cannot be added and offer Discard; `quote_line_write_failed` uses the `status` of the answer: `open` keeps the choices and offers Try again, `finalising` reloads into the finalising view (without a `status` the client reads the session and stays in the workspace only when it is `open`); `added_with_earlier_choices` is a terminal warning: the workspace turns read-only without Discard, says the configuration was already added with an earlier result and the later changes were not added, and "Open the quote" highlights the added snapshot (on the finalising page the warning is flashed and the rep is taken to the quote); a replay says the configuration was already added and returns to the quote, where the Configurations tab highlights the line; `session_not_open` reloads the session, which then shows what happened: added, discarded, or ended by a quote conversion. A rep without quote edit rights sees "Your choices are saved. Someone who can edit this quote can finish it from the Configurations tab."
  - Other errors and their way out: `no_published_version` or `currency_mismatch` on open reloads the model candidates and explains why the model is no longer offered; "all organizations" selected (400) asks to pick one organization; a lost permission (403) shows `ErrorMessage`. Work already saved in the session is kept in every case.
  - Evaluate, discard and finalise go through `useGuardedMutation`.
- `/backend/product_configurator/snapshots/[id]`: "Configuration details" (read model above). Links from the quote and order tabs carry `?quoteId=` or `?orderId=`, and the page authorizes against that document.
- Quote tab "Configurations" (`sales.document.detail.quote:tabs`):
  - A quote the tab cannot read in the selected organization (`quote_not_found`: after an organization switch, or deleted in another window) shows "This quote is not available in the selected organization. It may belong to another organization or have been deleted." without Retry; an organization change reloads the tab, so switching back recovers.
  - The model candidates load with the tab: "Configure product" opens a picker when several fit and an empty state with a link for admins when none fits; an API error shows `ErrorMessage`, not an empty list.
  - Configured lines with "Configured net price, before quote discounts", "Configuration details", "Add another identical" and "Edit line details" (name, comment, discount, tax through `POST /lines/update`). The discount control offers None, % and Amount (in the quote currency); None sends `mode: 'none'`. The tax rate list comes from `/api/sales/tax-rates`. Quantity, unit and configured net price are shown read-only. Through the API, a user with `sales.quotes.manage` may set any known `taxRateId` without `sales.settings.manage`, like sales' own quote line route (`sales/api/quote-lines/route.ts` needs only `sales.quotes.manage`); the dialog keeps the current tax for such a user only because listing tax rates needs `sales.settings.manage`. The "Configurations tab" link of the configured-lines notice uses `LinkButton` with `underline="always"`, so it reads as a link inside the notice text.
  - "Add another identical" opens the workspace prefilled from the snapshot (header "Copy of: <line name>"), so the rep sees the current price before "Add to quote". Next to it the tab says how to change a configured machine in v1: add a changed copy, re-enter the name (if renamed), comment, discount and a changed tax rate in "Edit line details", then remove the old line in Items before sending or converting the quote.
  - "Configurations in progress" with "Started by <name>, <date>", "Continue" and "Discard".
  - "Line removed" state: a configuration whose line was deleted in Items stays as history and offers "Configure again" (`duplicate`).
- Configured-lines notice: a widget in `sales.document.detail.quote:details` says "This quote has N configured lines. Edit their name, comment, discount and tax in the Configurations tab" with a link, so a rep who opens a configured line in Items and meets the dialog's variant error knows where to go. It renders below the totals. A notice inside the line dialog itself is not possible in v1, because its field widgets cannot tell which line is open (Q5). Orders show configured lines through the "Configured" column.
- Order: tab "Configurations" (`sales.document.detail.order:tabs`), read-only: one card per configured order line with name, summary, model version, configured net price and "Configuration details"; no configure or edit actions. A "Configured" badge column with a link to the snapshot is added to the order items table through `data-table:sales.order.items:columns`. The quote items table has no column host yet (Q5); the configured-lines notice below the quote totals covers quotes meanwhile.
- Copy for rep-facing screens: "Add to quote", "Add another identical", "Configure again", "Configuration details", "Discard configuration", "Configurations in progress". The model version is secondary information. Rep-facing screens never show rule codes or technical keys; rule messages are plain authored text.
- Accessibility: choice groups are native radio groups or DS equivalents with arrow-key navigation; a disabled option's reason is its accessible description; after each evaluation one polite live-region message announces the price and message changes (not on every keystroke); field errors are linked to their controls; after finalise, opening the Configurations tab moves focus to the new line. Formula autocomplete follows the combobox pattern.
- All data calls use `apiCall` / `readApiResultOrThrow`. Loading uses `LoadingMessage`; a failed call shows `ErrorMessage`, never an empty state; empty lists use the DS empty state. Icon-only buttons carry `aria-label`. Every dialog supports `Cmd/Ctrl+Enter` and `Escape`. DS tokens only, no status colors.

### Mockups

Low-fidelity UX wireframes of the proposed v1 flow. Each one annotates behaviour and states with numbered notes; they show flow, not visual design, and the implementation uses the Open Mercato design system. They become a binding `Prototype:` reference only after maintainers accept them. Source HTML sits next to each PNG.

| Wireframe | What it shows |
|---|---|
| ![Flow](assets/product-configurator/mockup-00-flow.png) | End-to-end flow by role (admin, sales rep, customer, back office) and the module behind each step |
| ![Configurator](assets/product-configurator/mockup-01-configurator.png) | Configurator: controls by type, disabled option with reason, value set by a rule, conditional field, sticky summary, messages that link to fields, the result states (field error with the primary action disabled, evaluating, missing price, model problem, network error), and a copy with inline reset markers |
| ![Studio formulas](assets/product-configurator/mockup-02-studio-formulas.png) | Studio formulas: draft vs published, text expressions, autocomplete, live preview, inline errors with a fix |
| ![Studio BOM](assets/product-configurator/mockup-03-studio-bom.png) | Studio BOM: SKU from lookup, formula quantity, conditions, units from the catalog, surcharge binding, row editor |
| ![Quote tab](assets/product-configurator/mockup-04-quote-tab.png) | Quote tab: start, model picker, configurations in progress, add another identical with the copy review, edit line details, line removed with Configure again, nothing fits |
| ![Publish states](assets/product-configurator/mockup-05-publish-states.png) | Studio: validation report with links, concurrent-edit conflict with draft copy, discard, successful publish |
| ![Edit line details](assets/product-configurator/mockup-06-line-edit-lock.png) | Editing a configured line from the Configurations tab (discount none, percent or amount; quantity, unit and price read-only), why the standard Items dialog cannot save it, and the configured-lines notice below the quote totals |
| ![Order](assets/product-configurator/mockup-07-order-snapshot.png) | Back office: "Configured" column in order items, configuration details, read-only Configurations tab on the order |
| ![Adding to the quote](assets/product-configurator/mockup-08-finalise-outcomes.png) | Add to quote outcomes: success, price changed, changed in another window, quote edited, quote converted, another add running, added or discarded in another window, cannot finish with the actual reason, write failed, no edit rights |
| ![Studio rules](assets/product-configurator/mockup-10-studio-rules.png) | Studio rules: names and ids, effects, condition builder with all condition kinds, message with placeholders, fields highlighted for the rep, the three ways a rule sets a value |
| ![Studio lookups](assets/product-configurator/mockup-11-studio-lookups.png) | Studio lookups: typed tables with friendly names, catalog SKU check when a row is edited, coverage, bulk edits through Advanced (JSON) |
| ![Studio test](assets/product-configurator/mockup-12-studio-test.png) | Studio Test tab: the saved draft with a pricing context, rule trace, nothing saved |
| ![Studio features](assets/product-configurator/mockup-13-studio-features.png) | Studio features: types, options with swatches or from a permitted lookup, number range and step, groups, defaults, summary flag, shown-when conditions |

Current state, from the hackathon build this spec is based on (it still contains out-of-scope parts: the 3D viewer, the 3D studio tab, the customer decision badge and the share and document actions):

| Screen | Hackathon build |
|---|---|
| Studio, Rules tab | ![Hackathon studio rules](assets/product-configurator/current-01-studio-rules.png) |
| Configurator | ![Hackathon configurator](assets/product-configurator/current-02-configurator.png) |
| Quote tab | ![Hackathon quote tab](assets/product-configurator/current-03-quote-tab.png) |
| Snapshot detail | ![Hackathon snapshot](assets/product-configurator/current-04-snapshot.png) |

### Frontend architecture contract

| Route / surface | Server root | Client islands | Data owner | Notes |
|---|---|---|---|---|
| models list | `page.tsx` | `ModelsTable` | `GET /models` | |
| studio | `page.tsx` | `ModelStudio`, one leaf per tab | `GET /models?id=`, `PUT /models`, `GET /catalog-items` | each tab under 300 LOC or justified |
| dependencies tab | - | `DependencyGraph` | studio draft | `@xyflow/react` (declared in the package's own `package.json`) via dynamic import |
| version page | `page.tsx` | `ModelVersionView` | `GET /model-versions?id=` | read-only |
| configure | `page.tsx` | `SessionConfigurator` (header, outcomes, `ConfiguratorWorkspace` in session mode) | `GET /sessions`, `POST /sessions/*` | no viewer, no `three`; also renders the copy review. `ConfiguratorEvaluationState.resetGeneration` changes on every reset from outside, so number fields drop typed text, a pending commit and the invalid flag even when the value is unchanged |
| studio Test tab | - | `TestTab` with `ConfiguratorWorkspace` (preview mode) | `POST /models/preview` | same component, no session |
| snapshot page | `page.tsx` | `SnapshotDetail` | `GET /snapshots?id=` or `?quoteId=&ids=` | |
| quote / order tabs | injected widget | `QuoteConfigurationsTab` with `ModelPickerDialog`; `OrderConfigurationsTab` (Phase D) | `GET /snapshots`, `GET /sessions`, `GET /models`, `POST /lines/update`, `/api/sales/tax-rates`, sales line APIs | loaded only on the sales document page |
| order items column; configured-lines notice | injected widget | `ConfiguredLineColumn`, `ConfiguredLinesNotice` | `GET /snapshots`; for a truncated list also `GET /api/sales/order-lines` / `GET /api/sales/quote-lines` (configuration markers) | `sales.document.detail.quote:details`, `data-table:sales.order.items:columns`; reload on organization scope change |

`"use client"` ledger:

| File | Reason | Imported by | Heavy deps? | Cleanup / hydration risk | Alternative rejected |
|---|---|---|---|---|---|
| `ModelsTable` | DataTable state, filters | models page | no | none | server table (no inline actions) |
| `ModelStudio` + tab leaves | stateful form editing, dirty tracking, lock header | studio page | no | unsaved-changes guard | server form (no live validation) |
| `DependencyGraph` | canvas graph | dependencies tab | `@xyflow/react` | dispose on unmount | static SVG (no navigation) |
| `SessionConfigurator` + session leaves | session state, revision, finalise outcomes | configure page | no | none | server page with form posts (no live evaluation) |
| `ConfiguratorWorkspace` | live evaluation on change | `SessionConfigurator`, `TestTab` | no | debounce timer cleared on unmount | form submit per change |
| `TestTab` | preview context and evaluation | studio | no | none | separate preview page (loses the draft context) |
| `SnapshotDetail` | client read through `apiCall`, scoped by `?quoteId=` | snapshot page | no | none | server read (no shared data-call helpers) |
| `QuoteConfigurationsTab`, `ModelPickerDialog` | injected tab with dialogs and guarded mutations | quote tab widget | no | none | none (spots are client-side) |

No provider is added at page or app root. Budgets: 0 new page-root `"use client"`, 0 heavy libraries at page root, a hydration smoke test per interactive route in the phase that ships it (`TC-PCFG-014`, `-019`, `-045`, `-046`), `yarn check:client-boundaries` in the gate. Performance evidence per UI phase PR: configurator evaluate round-trip under 300 ms for the reference model on a local build, and the client bundle size of each new route, attached to the PR body.

## Configuration

- `OM_ENABLE_PRODUCT_CONFIGURATOR` (boolean, default false) in `apps/mercato` and the create-app template.
- With the flag on, the dev console logs that `product_configurator` is missing from the browser-evaluated module list. This is expected: the flag is not a `NEXT_PUBLIC_` variable, and the module declares no `widgets` or `notifications` overrides, so nothing is lost on the client. The dev-only check in `ClientBootstrap.tsx` warns for every module gated this way.

## Migration & Compatibility

- New tables only, one migration per phase that adds tables (A: models and versions; C: sessions, with `mode` and `migration` columns used from D on, and snapshots; D: `source_snapshot_id` on sessions), each with its snapshot file.
- New contract surfaces (all additive): module id, routes, ACL features, event ids, widget ids, DI key `catalogPriceRowService`.
- `catalog`: one new service and DI registration, additive under `BACKWARD_COMPATIBILITY.md` (new DI key, new export). No change to existing signatures.
- `sales`: no change. Dependency on line commands, the `configuration` field and command interceptors (Q2).
- Disabling the module leaves sales lines intact. Their `configuration` jsonb stays as plain data. The line guard disappears with the module.

## Edge Cases & Failure Scenarios

| Scenario | Behaviour |
|---|---|
| Process dies after the sales line commits, before `quote_line_id` is stored | Next finalise finds the line by snapshot id and adopts it without re-evaluating |
| Two finalise calls on the same quote | Second gets `finalise_in_progress` while the first holds the advisory lock; a dead process releases it with its connection |
| Prices change between a failed attempt (no line committed) and the retry | The unlinked snapshot is replaced with the new evaluation |
| Conversion while finalise writes the line | Serialized by the quote row lock and the line's foreign key: the line is either copied to the order or not written (`quote_converted`) |
| Crash after the sales commit, then conversion before a retry | The conversion hook reconciles the `finalising` session against the order lines, adopts the line and finalises the session |
| Rep adds a changed copy and forgets to remove the old line | Both lines stay on the quote, as for any two lines; the tab hint asks to remove the old one before sending |
| A BOM line in `cm` for an item sold in `m` | Publish fails with `bom_unit_mismatch` |
| API submits a value outside the permitted lookup row | Blocking error `option_not_available`; finalise refused |
| Quote converted during configuration | Step 3 or the upsert finds no quote, mapped to `quote_converted`; session cancelled; no line written |
| Quote edited between finalise step 3 and step 5 | Sales rejects the upsert with 409, mapped to `quote_changed`; earlier edits do not conflict |
| Rep wants to change a line deleted in Items | The tab offers "Configure again", which adds a new line with new-line defaults |
| Finalise of a session discarded in another window | 409 `session_not_open`; nothing is added |
| Rep edits net price, quantity, UOM or product of a configured line through the API | 409 `configured_line_locked`; name, comment, discount and tax edits from the Configurations tab pass |
| Rep opens a configured line in the standard Items dialog | The dialog cannot save it (variant required); the notice below the totals points to the Configurations tab (Q5) |
| API sends `taxAmount` or `totalGrossAmount` for a configured line | 409 `configured_line_locked` unless equal to the stored value and the body leaves discount and tax unchanged |
| Quote with more than 100 lines, crash, then retry | Step 2 pages through all lines and adopts the committed line; no duplicate |
| Catalog price changes between the rep's last view and finalise | 409 `result_changed`; nothing written; the rep confirms the new price |
| Two windows or two reps evaluate the same session | The older revision gets 409 `session_changed` and the current state |
| Rep switches a line discount from 5% to 1,000.00 | `discountPercent` is set to 0 so the amount applies |
| "Add another identical" from v3 after v4 removed an option | The copy review lists the dropped value; finalise needs `migrationAcknowledged` |
| A lookup has no SKU row for a selected option | Blocking `bom_sku_unmapped`; publication's `lookup_coverage` catches it for choice, color and boolean features |
| Quote converted while sessions are still open | The sessions are cancelled by the conversion hook |
| Someone writes a line with a fake configuration marker | 422 `configured_line_forged` |
| Model deleted while a session is open | Finalise fails with `model_deleted` |
| Bound product or a BOM SKU deleted | Publish fails; finalise fails with `product_missing` / `price_missing` |
| A SKU exists as both product and variant | Publish fails with `ambiguous_sku` |
| Hidden feature referenced by a rule | Rule reads the feature's default |
| Rules that keep changing each other | Publish fails `fixed_point`; evaluate fails `fixed_point_not_reached` |
| Division by zero or missing lookup row in a formula | 422 `expression_error` |
| Sales undo of the line write after later quote edits | Sales reverts the later edits (sales behaviour, documented) |

## Phasing

| Phase | PR | Ships | Usable after merge |
|---|---|---|---|
| A | engine | `catalogPriceRowService` (first commit), package, models and versions, evaluator, validation, publish, `GET /catalog-items` | admins author and publish models through the API |
| B | studio | studio UI | admins author and publish models in the UI |
| C | configure and add to quote | sessions, pricing, configurator UI, quote tab, studio Test tab, snapshots, finalise (always a new line), line guard, snapshot detail page, conversion cleanup | reps configure a product on a quote and add it as a priced, protected line; admins test drafts |
| D | configured lines | "Add another identical" and "Configure again" with the copy review, line edit from the tab, configured-lines notice, order tab and items column | reps copy and adjust configured lines; back office sees what was sold on the order |

## Implementation Plan

### Phase A: Engine (PR A)
1. `catalogPriceRowService` in `catalog` with unit tests (first commit), including a variant without its own row that falls back to its product's row and a sibling variant's row that never applies. Proved by catalog unit tests.
2. Package scaffold and opt-in wiring, module `AGENTS.md`, `__integration__/meta.ts`. Proved by `TC-PCFG-007`.
3. DSL types and zod schema with limits, evaluator (structure and price steps) with scaled BigInt money and currency exponent, hash contract. Proved by evaluator unit tests with golden values.
4. Publication checks and their i18n codes. Proved by `TC-PCFG-002`.
5. Entities `ConfigurationModel`, `ConfigurationModelVersion`, one migration. Proved by `TC-PCFG-007`.
6. Model commands (create, update, delete, publish) with audit, undo, optimistic lock, events. Model routes, validate route and `GET /catalog-items`, organization scoping. Proved by `TC-PCFG-001`, `-003`, `-004`, `-006`, `-008`, `-009`.
7. ACL with labels, `setup.ts`, `seedExamples`, i18n for all locales. Proved by `TC-PCFG-005`.
8. Golden values on the neutral reference model, computed independently, including a 0-decimal (JPY) and a 3-decimal currency, sub-cent catalog prices, a repeated SKU across a tier boundary, a `force` rule reading a `calculated` condition, a hidden feature, and the summary rules (order, units, booleans only when true, cut at 1000 characters). Golden values that need catalog price selection move to Phase C step 3.

### Phase B: Studio (PR B)
1. Models list and create dialog. Proved by `TC-PCFG-010`.
2. Studio tabs in UI, expression parser and editor, BOM row editor, `visibleWhen` editor, dependency graph, advanced JSON view. Proved by `TC-PCFG-010`, `-011`.
3. Published version page, publish flow with inline report, conflict handling with draft copy, discard, draft reload. Proved by `TC-PCFG-012` to `-016`.

### Phase C: Configure and add to quote (PR C)
1. `ConfigurationSession` and `ConfigurationSnapshot` entities, one migration.
2. Session commands and routes (open without `fromSnapshotId`, evaluate, cancel, get), sales RBAC checks, selected-organization scoping, currency check, model candidates. Proved by `TC-PCFG-020` to `-028`.
3. Pricing through `catalogPriceRowService` and `catalogPricingService`, with golden values for a BOM part with a customer-group price for the quote customer's group, a variant priced from its product's row, and a 0.5 m total priced from the first tier. Proved by `TC-PCFG-020`, `-027`.
4. Configurator workspace with error states, layout and accessibility, session revision, and quote tab (configure, picker, resume, discard, configured lines). Proved by `TC-PCFG-018`, `-019`, `-029`, `-051`, `-061`.
5. `POST /models/preview` and the studio Test tab. Proved by `TC-PCFG-017`.
6. Finalise command (advisory lock, reconcile-first recovery including order lines, revision and `expectedHash` checks, trusted line write), sales RBAC on finalise, events, logging and error reporting, conversion cleanup. Proved by `TC-PCFG-030` to `-033`, `-039`, `-040`, `-042`, `-050`, `-051`, `-056`, `-060`, `-062` and finalise unit tests.
7. Configured line guard (line upserts, quote and order create, currency of a quote or order with configured lines) and the snapshot detail page opened from the quote. Proved by `TC-PCFG-035` to `-037`, `-043`, `-045`, `-047`.

### Phase D: Configured lines on quotes and orders (PR D)
1. `source_snapshot_id` on sessions, one migration; `fromSnapshotId` with `duplicate` as the default mode.
2. "Add another identical" and "Configure again" with selection migration and the copy review. Proved by `TC-PCFG-041`, `-053`, `-054`, `-057`, `-059`.
3. Edit of a configured line's commercial fields and the configured-lines notice. Proved by `TC-PCFG-048`, `-055`, `-058`.
4. Order tab, order items column, snapshot access from the order. Proved by `TC-PCFG-038`, `-044`, `-046`, `-063`, `-064`.

### Integration coverage

Tests live in `src/modules/product_configurator/__integration__/` with `meta.ts` declaring `requiredEnvVars: ['OM_ENABLE_PRODUCT_CONFIGURATOR']` and `dependsOnModules: ['catalog', 'sales', 'customer_groups', 'product_configurator']` (discovery only checks that the variable is not empty, so the flag must be unset, not `false`, to skip them; pattern of `packages/enterprise/src/modules/agent_orchestrator/__integration__/meta.ts`). They create their own data through APIs and clean up. None depends on `seedExamples`. Crash and concurrency cases that an HTTP test cannot provoke are unit tests of `lib/finalise.ts` with injected failures.

| Phase | API paths | UI paths |
|---|---|---|
| A | `TC-PCFG-001` create, update, delete model; stale `updatedAt` -> 409. `TC-PCFG-002` validate a broken model (cycle, unknown SKU, ambiguous SKU, bad default, non-settling rules, duplicate key, over limits, BOM unit different from the catalog unit, lookup without a row for an option) -> right codes; publishing the broken draft -> 422 `validation_failed` with the report and no version. `TC-PCFG-003` publish creates version 1, then 2; versions read-only (writes to `/model-versions` -> 404 or 405, never a server error; version 1 unchanged); draft edit keeps the model selectable. `TC-PCFG-004` cross-organization and cross-tenant reads and writes -> 404 (a second tenant with its own admin is created through the directory APIs); a superadmin acting in that tenant through the tenant cookie reaches its model; "all organizations" on validate and publish -> 400. `TC-PCFG-005` each feature gates its routes. `TC-PCFG-006` a registered mutation guard blocks publish. `TC-PCFG-007` module enabled on a fresh database: migrations apply and `GET /models` answers. `TC-PCFG-008` `GET /catalog-items` returns titles and units, lists unknown and ambiguous SKUs, stays in the selected organization and rejects more than 100 SKUs. `TC-PCFG-009` `GET /catalog-items`, `POST /models/validate`, `POST /models/publish` and `POST /models/preview` without `catalog.products.view` -> 403 | - |
| B | `TC-PCFG-065` `GET /price-kinds` answers a model manager and returns 403 to a view-only user | `TC-PCFG-010` build the reference model from a blank model through the UI only and publish; canonical comparison with the fixture. `TC-PCFG-011` formula parse error shown inline. `TC-PCFG-012` conflict bar on concurrent edit. `TC-PCFG-013` published version page renders. `TC-PCFG-014` hydration smoke test of the models list, studio and version page. `TC-PCFG-015` save a draft, reload the studio, keep editing, then publish. `TC-PCFG-016` conflict refresh asks for confirmation and offers a copy of the local draft; discard restores the last saved draft. `TC-PCFG-065` a view-only user opens the latest published version from the list, never the studio. `TC-PCFG-034` browser Back and Forward with unsaved studio edits: cancel keeps the studio and its draft behind one dialog, confirm leaves |
| C | `TC-PCFG-020` open, evaluate golden scenarios, prices match, including a BOM part with a price for a customer group that the quote customer belongs to (fixtures create the group and membership through `/api/customer-groups`); a unit test of the configurator's `lib/pricing.ts` with `customerGroupsService` not registered prices with `customerGroupIds: []`. `TC-PCFG-021` currency mismatch -> 409. `TC-PCFG-022` two models and no `modelId` -> `model_required`, then open with `modelId`. `TC-PCFG-023` invalid selection -> 422; a value outside the permitted lookup row sent straight to the API -> blocking `option_not_available`; a lookup gap -> blocking `bom_sku_unmapped`. `TC-PCFG-024` selected organization switch changes visible data. `TC-PCFG-025` user without `sales.quotes.view` -> 403 on open, evaluate and get. `TC-PCFG-026` cancel; evaluate after cancel -> 409. `TC-PCFG-027` channel price wins over base price. `TC-PCFG-028` another rep resumes a session; revoked sales access blocks it. `TC-PCFG-051` stale revision on evaluate and on finalise -> `session_changed`. `TC-PCFG-030` finalise writes a line with `productId`, net price, `taxRateId`, `configuration`; sales computes gross; also for a model bound to a product without SKU. `TC-PCFG-031` replay is idempotent. `TC-PCFG-032` failed line write leaves the session reopenable. `TC-PCFG-033` quote converted between open and finalise -> `quote_converted`, session cancelled, no line; quote edited between steps 3 and 5 -> `quote_changed`, session open. `TC-PCFG-035` on a configured quote line: net price, quantity, UOM, product, marker, or an explicit `taxAmount` / `totalGrossAmount` change -> 409, also when the stored totals are resent with a discount change; discount, tax and name change succeed; an earlier interceptor's `modifiedInput` cannot bypass the guard. `TC-PCFG-036` same guard on order lines after conversion: net price, quantity, UOM, product, marker, an explicit `taxAmount` or `totalGrossAmount`, and the stored totals resent with a discount change -> 409; name and a discount change without totals succeed (sales derives net 95.00); a currency change of the quote before conversion and of the order after it -> 409 `configured_line_locked` with `fields: ['currencyCode']`. `TC-PCFG-037` forged marker on line insert (including one that references a real pending snapshot), on an update of a plain line, and on inline quote and order create -> 422. `TC-PCFG-039` user without `sales.quotes.manage` cannot finalise. `TC-PCFG-040` finalise on a deleted model -> `model_deleted`. `TC-PCFG-042` a registered mutation guard blocks finalise. `TC-PCFG-043` snapshot routes by `quoteId` and `id` gated as specified; cross-organization reads -> 404. `TC-PCFG-050` catalog price changed after the last evaluate -> `result_changed`, no line; confirm then succeeds. `TC-PCFG-056` converting a quote cancels its open sessions. `TC-PCFG-060` finalise of a discarded session -> `session_not_open`, no line. `TC-PCFG-062` convert, then finalise -> `quote_converted`, no line; finalise, then convert -> the order carries the configured line. `TC-PCFG-049` the reference model's hose SKU on two BOM lines is priced from the tier of its total quantity: 25.5 m stays at the base price, 33.5 m (aux hose 28.5 m alone is below the 30 m tier) switches both lines to the tier price. `TC-PCFG-052` evaluate over 64 KB -> 413 `payload_too_large`; a division by a number feature set to 0 -> 422 `expression_error`; a part priced 12.34567 -> blocking error `price_precision_unsupported`, finalise -> 422 `not_finalisable`, no quote line; finalise after the part price was removed -> 422 `price_missing`, no quote line. Unit: crash after sales commit then retry adopts the line without re-evaluating, also with changed prices and a deleted model; crash after sales commit then conversion: the hook adopts the order line and finalises the session; a second finalise on the same quote is refused while the lock is held; against a real database, a conversion holding the quote row lock makes a concurrent configured line insert fail with nothing on the order; a reconcile read past 20 and 100 lines finds the committed line | `TC-PCFG-029` configure from the quote tab, hidden features appear when their condition holds, refresh restores state, forced values and blocking errors visible. `TC-PCFG-019` hydration smoke test of the configure page and quote tab. `TC-PCFG-017` studio Test tab evaluates the saved draft with a chosen context, without creating a session. `TC-PCFG-018` deterministic errors show their own state (no Retry); keyboard and live-region behaviour of the workspace. `TC-PCFG-061` the primary action stays disabled while a number field holds invalid text. `TC-PCFG-047` snapshot page renders the read model. `TC-PCFG-045` hydration smoke test of the snapshot page. |
| D | `TC-PCFG-038` convert to order keeps `configuration`; order tab finds the snapshot. `TC-PCFG-041` `fromSnapshotId` of another quote -> 422; `mode: 'replace'` -> 400 `mode_not_supported`. `TC-PCFG-063` an order-only user opens a snapshot from the order tab; with `id`, the order must carry it. `TC-PCFG-053` "Add another identical" across model versions returns `migration` and finalise needs `migrationAcknowledged`. `TC-PCFG-054` "Add another identical" adds a separate, re-priced line with new-line defaults and leaves the source line. `TC-PCFG-055` `POST /lines/update` changes name, comment, discount (percent to amount to none) and tax (gross recomputed) and rejects a non-configured line. `TC-PCFG-059` "Configure again" on a removed line adds a new line. | `TC-PCFG-044` quote -> configure -> finalise -> send -> the public quote page (no sign-in) shows the configured line's name and summary -> accept -> order tab links the snapshot. `TC-PCFG-046` hydration smoke test of the order tab. `TC-PCFG-048` edit a configured line's name, comment, discount and tax from the Configurations tab; quantity and price are not offered; a rep without `sales.settings.manage` edits the line with the tax select disabled; the 17 % tax rate an admin set first (tax rate and gross checked before) is unchanged after the rep's name-only save. `TC-PCFG-057` "Add another identical" across model versions shows the copy review. `TC-PCFG-058` the quote shows the configured-lines notice below the totals. `TC-PCFG-064` the order items table shows the "Configured" column with a link to the snapshot. |

## Risks & Impact Review

### Data Integrity Failures
Finalise spans the module's own writes and one sales line write, and is serialized per quote by an advisory lock. Recovery first adopts a committed line (on the quote, or on the order after a conversion) before re-evaluating, and the snapshot is replaceable only while no line carries it. A crash is repaired by the next `finalise` call or by the conversion hook. Conversion and the line write serialize on the quote row, so a configured line is never lost. Model edits use optimistic locking.

### Cascading Failures & Side Effects
Event subscribers are not required for correctness. The line guard runs on every sales line upsert with an `id`, on line inserts carrying the marker, and on quote and order create with inline lines. It returns early when neither the stored line nor the input carries `configuration.productConfigurator`, so a bug can only block configured lines. Sales recalculates the whole quote on each line write, as for any line.

### Tenant & Data Isolation Risks
Every query filters by `tenant_id` and the selected organization. Cross-module reads use `queryEngine` with its automatic tenant and organization scope and catalog services that scope the same way. Every session operation and quote-linked read requires sales visibility of the quote. `TC-PCFG-004`, `-024`, `-025`, `-028`, `-039`, `-041` and `-043` cover isolation and RBAC.

### Migration & Deployment Risks
New tables only, no backfill. The module is off by default, so an upgrade changes nothing for existing installs.

### Operational Risks
Evaluation runs on each change in the configurator. The engine is pure and bounded (limits above, 3 settle passes, no I/O), `evaluate` writes no audit entry, and price rows are fetched once per evaluation. Snapshot storage grows by one row per finalise. Open sessions accumulate until cancelled; sessions of a converted quote are cancelled automatically. Detection: finalise failures go through `reportError` and structured logs.

### Risk Register

#### Sales line command contract changes
- **Scenario**: `sales.quotes.lines.upsert` input or its `configuration` handling changes and finalise or the guard breaks.
- **Severity**: High
- **Affected area**: finalise, line guard
- **Mitigation**: Q2 asks to treat the commands as STABLE or to provide a sales-owned seam; `TC-PCFG-030`, `-035`, `-037`, `-038` fail fast once Q4 is settled.
- **Residual risk**: until then a sales refactor can break the module between releases.

#### Duplicate line after a crash
- **Scenario**: sales commits the line and the process dies before `quote_line_id` is stored.
- **Severity**: High
- **Affected area**: quote totals
- **Mitigation**: step 2 looks for a line carrying the snapshot before any re-evaluation or write (live base-table read, all pages); the advisory lock keeps a second worker out while the first is alive; unit tests with an injected crash, changed prices and a deleted model.
- **Residual risk**: none known.

#### Crash after the sales commit, then conversion
- **Scenario**: the process dies after sales commits the line and before `quote_line_id` is stored, and the quote is converted before a retry.
- **Severity**: Low
- **Affected area**: session status, `snapshot.created` event
- **Mitigation**: the order carries the line with its configuration, so the order tab is correct; the conversion hook reconciles the `finalising` session against the order lines and finalises it.
- **Residual risk**: if the hook itself fails, the session stays `finalising` with an unlinked snapshot; the order is still correct. A conversion with an explicit `orderId` different from the quote id, while a finalise holds the lock, is left to that finalise; if that finalise must then find its line on the order (the sales command failed after its commit), it looks under the quote's id, finds nothing and cancels the session although the order carries the line (the order is still correct; the session shows as cancelled).

#### Old line left after a changed copy (v1)
- **Scenario**: a rep adds a changed copy of a configured machine and does not remove the old line.
- **Severity**: Low
- **Affected area**: quote totals
- **Mitigation**: both lines are visible on the quote like any two lines; the Configurations tab says to remove the old line before sending or converting. A follow-up spec (Q6) would replace the line in place.
- **Residual risk**: the quote can be sent with both lines until a person notices.

#### Guard read is not transactional
- **Scenario**: the guard reads the stored line before the sales transaction; a concurrent write changes it in between.
- **Severity**: Low
- **Affected area**: configured line fields
- **Mitigation**: the guard runs last and compares the final input with a fresh read; sales optimistic locking on the document rejects most concurrent writes.
- **Residual risk**: a narrow race between two writers; the snapshot keeps the configured price for comparison.

#### Quote changes during configuration
- **Scenario**: the quote is converted while a rep configures, or edited between finalise step 3 and step 5.
- **Severity**: Medium
- **Affected area**: quote content
- **Mitigation**: the upsert carries the quote `updatedAt` read in step 3, so a concurrent edit fails with 409 (`quote_changed`); conversion deletes the quote, so the upsert fails with 404 (`quote_converted`).
- **Residual risk**: with optimistic locking disabled for `sales.quote`, only step 3's re-read (quote exists, currency) protects the write; a concurrent edit is not detected.

#### Configured line edited outside the guard
- **Scenario**: a write path that bypasses the sales commands changes a configured price.
- **Severity**: Medium
- **Affected area**: quote totals vs snapshot
- **Mitigation**: the guard covers every known write path and the marker itself.
- **Residual risk**: a future raw write in sales would bypass it. The snapshot keeps the configured price for comparison.

#### Rep sees one price, the quote gets another
- **Scenario**: catalog prices change between the rep's last evaluation and finalise.
- **Severity**: High
- **Affected area**: quote totals
- **Mitigation**: finalise compares the re-evaluated hash with `expectedHash` and refuses with `result_changed` until the rep confirms.
- **Residual risk**: none known.

#### Variant price wins for a product SKU
- **Scenario**: a variant row shares `product_id` and scores higher than the product row.
- **Severity**: Medium
- **Affected area**: configured prices
- **Mitigation**: `findPriceRows` returns product-level rows only for product items, and product rows plus the item's own variant rows (`filterRowsForVariant`) for variant items; a golden scenario covers a product with variants.
- **Residual risk**: none known.

#### Catalog service rejected in review
- **Scenario**: maintainers prefer a different catalog seam (Q3).
- **Severity**: Medium
- **Affected area**: Phases A and C
- **Mitigation**: the module calls catalog from one file (`lib/pricing.ts`), so swapping the seam does not touch the engine.
- **Residual risk**: rework of one file and its tests.

#### Currency exponent differs from tenant setting
- **Scenario**: an admin set `decimalPlaces` for a currency that differs from ISO / `Intl`.
- **Severity**: Low
- **Affected area**: rounding of configured prices
- **Mitigation**: `Intl` is what the UI already shows, and sales stores 4 decimals.
- **Residual risk**: documented limitation; a `currencies` seam can follow.

#### Opt-in tests not run in CI
- **Scenario**: CI never sets the flag, so the specs are skipped and regressions land unnoticed.
- **Severity**: Medium
- **Affected area**: all phases
- **Mitigation**: Q4; until settled, every phase PR attaches a local integration run.
- **Residual risk**: regressions between releases if Q4 stays open.

Product-direction calls (for maintainers, not rule violations): placement (Q1), relying on sales commands (Q2), the catalog seam (Q3), and quote items integration (Q5).

## Final Compliance Report — 2026-10-30

### AGENTS.md Files Reviewed
- `AGENTS.md` (root)
- `packages/core/AGENTS.md`
- `packages/core/src/modules/sales/AGENTS.md`
- `packages/core/src/modules/catalog/AGENTS.md`
- `packages/shared/AGENTS.md`
- `packages/ui/AGENTS.md`, `packages/ui/src/backend/AGENTS.md`
- `packages/events/AGENTS.md`, `packages/cache/AGENTS.md`
- `packages/create-app/AGENTS.md`
- `.ai/specs/AGENTS.md`, `.ai/qa/AGENTS.md`

### Compliance Matrix

| Rule Source | Rule | Status | Notes |
|---|---|---|---|
| root AGENTS.md | No direct ORM relationships between modules | Compliant | uuid columns only |
| packages/create-app/AGENTS.md | Template module registrations and package dependencies aligned | Compliant | `package.json.template` and lockfile in the wiring list |
| root AGENTS.md | Filter by organization | Compliant | selected organization in all routes and commands |
| root AGENTS.md | Optimistic locking on new editable entities | Compliant | models locked; versions immutable; snapshots immutable once linked; sessions exempt with reason |
| root AGENTS.md | Validate inputs with zod in `data/validators.ts` | Compliant | including limits |
| root AGENTS.md | No hard-coded user-facing strings | Compliant | codes + params, all locales |
| root AGENTS.md | `pageSize` at or below 100 | Compliant | |
| root AGENTS.md | DS tokens, no status colors | Compliant | `om-ds/*` error block, `StatusBadge` |
| root AGENTS.md | Encryption for PII | Compliant | no personal data stored |
| root AGENTS.md | Never bypass mutation guards | Compliant | factory for CRUD, `runRouteMutationGuards` in custom routes |
| root AGENTS.md | `apiCall`, `useGuardedMutation` for non-CrudForm writes, `LoadingMessage` / `ErrorMessage` | Compliant | UI/UX section |
| root AGENTS.md | Errors recorded are also reported | Compliant | `reportError` on finalise failures |
| packages/core/AGENTS.md | Cross-module coupling via events, widgets, FK ids, services | Compliant | sales via commands, `queryEngine`, spots, interceptors; catalog via new service; customer_groups through a module-local `tryResolve` |
| packages/core/AGENTS.md | `makeCrudRoute` with `indexer`, `openApi` on every route | Compliant | |
| packages/shared/AGENTS.md | Server authorization through `featurePolicy` | Compliant | `rbacService.userHasAllFeatures` / `authorizeFeatures` |
| packages/events/AGENTS.md | Typed events via `createModuleEvents` | Compliant | |
| packages/cache/AGENTS.md | Cache via DI with tenant-scoped tags | Compliant | no cache in v1 |
| packages/ui/AGENTS.md | `CrudForm` / `DataTable` for forms and lists | Compliant | |
| sales/AGENTS.md | Document math through `salesCalculationService` | Compliant | net price only, sales owns tax and discount |
| sales/AGENTS.md | Lines reference valid products | Compliant | bound product, re-checked on finalise |
| catalog/AGENTS.md | Pricing through `catalogPricingService` | Compliant | |
| .ai/qa/AGENTS.md | Integration tests self-contained, `TC-{CATEGORY}-{XXX}` ids | Compliant | |

### Internal Consistency Check

| Check | Status | Notes |
|---|---|---|
| Data models match API contracts | Pass | |
| API contracts match UI/UX section | Pass | |
| Risks cover all write operations | Pass | |
| Commands defined for all mutations | Pass | undo and audit per command |
| Cache strategy covers all read APIs | Pass | no cache in v1 |
| Phase boundaries | Pass | finalise in C, so each phase is usable; copies, line edits and the order surfaces in D; re-configure in place left to a follow-up spec (Q6) |

### Non-Compliant Items
None known.

### Verdict
Findings of eleven review rounds applied; pending maintainer answers to Q1-Q6. No known open data-integrity risk beyond the low-severity cases in the risk register. Re-configure in place is proposed as a follow-up spec (Q6).

## Changelog

### 2026-12-16
- QA of Phase D (D.2) applied: the "Configurations tab" link of the configured-lines notice uses `LinkButton` with a permanent underline; a copy reports `rule_changed` ("No was the default, and a rule in v2 now sets another value.") instead of `default_changed` when the declared default is the same and a force rule now sets another value; the spec states that the API lets a `sales.quotes.manage` user set a known `taxRateId` without `sales.settings.manage`, like sales' own line route; the order Configurations tab, the configured-lines notice and the order items "Configured" cell load their code on demand (`LazyClient`, `ConfiguredLineCellLoader`) so it leaves the chunks every backend page loads; `POST /lines/update` refuses unknown fields with 400 `invalid_request`.
- Fingerprint columns renamed to `digest`, `draft_digest` and `model_version_digest`, so no change to the enterprise data exit secret list is needed; API fields keep the name `hash`.

### 2026-12-11
- QA of Phase C (C.2) applied: a force rule's notice shows its own `messageTemplate`, rendered like warnings (forced changes carry `params` for their placeholders, left out of the hash so stored results keep it), with the label text as fallback; BOM unit prices show up to 4 decimals (at least the currency digits) in the configurator and on the snapshot page; the configure page workspace, the snapshot detail and the quote Configurations tab content load on demand behind `LazyClient`, so their code leaves the chunks every backend page loads; the quote tab says the quote is not available in the selected organization (another organization or deleted, no Retry) and reloads when the organization changes.

### 2026-12-10
- QA of Phase D applied: `GET /snapshots?orderId=` ignores a line marker whose snapshot id is not a uuid instead of answering 500 for the whole order; the line read of `POST /lines/update` and the source line name of a copy session are read by id within the quote, the tenant and the selected organization (`readDocumentLinesByIds`); the order and quote Configurations tabs drop the middot separators; `TC-PCFG-048` checks that a rep's name-only save keeps a non-zero tax rate and gross set by an admin; `TC-PCFG-044` opens the public quote page without signing in and checks the configured line's name and summary before accepting.
- QA of Phase C applied: a quote or order with configured lines keeps its currency (`sales.quotes.update` / `sales.orders.update` interceptors, 409 `configured_line_locked` with `fields: ['currencyCode']`); snapshot `net_price` is unbounded `numeric` like sales amounts (`Migration20261210110000`); a catalog unit price with more than 4 decimals is the blocking result error `price_precision_unsupported`, so evaluate returns the result and finalise answers 422 `not_finalisable` instead of a 500; the configurator UI drops the middot separators and the off-scale `opacity-60`; `TC-PCFG-036` adds the UOM, product, explicit tax, totals-with-discount and currency cases and a discount change without totals; new `TC-PCFG-049` (tier price by the total quantity of a SKU on two BOM lines) and `TC-PCFG-052` (413 `payload_too_large`, 422 `expression_error`, `not_finalisable` for `price_precision_unsupported` and `price_missing` on finalise without a quote line). The snapshot `netPrice` keeps the evaluated amount as written (for example `100.00`), because the column no longer pads to 4 decimals.
- QA of Phase B (B.2) applied: the create dialog is offered only with `catalog.products.view` (its product picker needs it); `seedExamples` picks a `regular` price kind without a currency or in the reference currency and skips with a warning otherwise; the studio reloads the model when the selected organization changes (asking first with unsaved edits, after a running save or publish ends; a model of another organization gets its own message and recovers when its organization is selected again); the features table keeps its Actions column visible; the rule editor's highlighted-fields input has a real label; the catalog permission hints name the permission in words; the version page uses the studio's translated name for lookups; `TC-PCFG-010` compares with the reference model without normalising booleans.
- Publication checks: a `permitted` row's `default` must be one of its values and fit the target feature of every `lookup_default` action; `placeholder_malformed` also catches a placeholder that is never closed. `TC-PCFG-003` expects 404 or 405 on `/model-versions` writes and an unchanged version 1; `TC-PCFG-004` checks the list status and a cross-organization delete; `TC-PCFG-002` publishes the broken draft (422, no version); the app has a unit test that the module is registered only behind its flag. The reference model writes its yes/no conditions as booleans, like the studio, so its definition hash changes while prices and BOM stay the same.
- New `privacy.ts` (every table exempt, no personal data) for the privacy coverage check. Two unit tests follow current `main`: `mergeAdvancedFilters` keeps the route filters as one `$and` clause, and the command bus soft-resolves `tenantEncryptionService`.

### 2026-12-09
- Internal review round 1 and QA of Phase D applied: a copy across model versions also checks the values the source took from a default (reset with the existing reasons, or `default_changed` when only the default moved), and resets a number whose unit changed (`unit_changed`); `TC-PCFG-053` and `-057` cover a removed default option; `TC-PCFG-044` seeds the system email channel and skips with a reason where channel seeding is not available.
- Internal review round 1 and QA of Phase C applied: on a configured line the guard rejects explicit tax and totals sent together with a discount or tax change, so sales derives them (unit tests and `TC-PCFG-035`); a configurator that gets `session_not_open` with status `cancelled` reloads the session, so a quote conversion shows the converted panel instead of "discarded in another window"; a field forced in the last result keeps its forced value while a change is evaluated or after a failure; the "Admins can publish one" link on the quote tab needs `models.manage`; a server error during evaluation has its own text instead of the lost-connection one.
- `TC-PCFG-010` builds the whole reference model through the studio forms instead of a reduced one; new price disclaimer editor in the Overview tab, so `commercial.priceDisclaimer` no longer needs Advanced JSON.

### 2026-12-07
- Internal review round 1 and QA of Phase B applied: `GET /models` keeps the tenant and organization scope in `$and` and its query schema no longer passes unknown params through, so advanced filters cannot replace the scope (regression in the route unit tests and `TC-PCFG-004`); Validate and Publish are disabled while a row editor, the title or Advanced JSON holds unsaved edits; without `catalog.products.view` the studio reads no catalog products or items and disables Validate, Publish and BOM "Add line" with a hint; under "All organizations" the studio shows a persistent "select one organization" message and disables Save, Save title, Validate and Publish; product and price kind show "Unknown" instead of raw ids; applying Advanced JSON replaces the whole draft, closes open row editors and asks first when they hold edits. New form editors: the fixed specification (Overview) and a unit on choice features.

### 2026-12-04
- `fixed_point` enumerates the step grid of number features with `min`, `max` and `step`, computed in exact decimals (a number read only through a `calculated` condition was tested at its default and bounds only), with tests for the exhaustive and the sampled branch; the publish route presents mutation guards the canonical resource kind `product.configurator.model` that `makeCrudRoute` uses for model writes, so one record lock covers publish, update and delete (`TC-PCFG-006` locks that kind and checks publish and save); `TC-PCFG-005` checks `DELETE /models` and gives the viewer `catalog.products.view`; `TC-PCFG-004` and a unit test check that `GET /model-versions?id=` is scoped to the tenant and the selected organization. The dev console warning about the browser module list is documented under Configuration.
- Clarified the studio feature editor: a choice or color feature may carry `options` and `optionsFromLookup` together, as the schema allows and the reference model's `tyres` feature does, so `TC-PCFG-010` can rebuild the reference model through the UI.

### 2026-11-09
- Phase D full-flow QA fixes: copy actions and the change hint need `sales.quotes.manage` like "Add to quote", switching the discount between % and Amount clears the value, the copy review shows copied numbers with their old unit (`oldUnit` on migration items, additive); see Phase D decisions.
- Phase C full-flow QA fixes: opening a session keeps its revision (evaluate bumps it only when the selections change), arrow keys choose in choice groups, "All organizations" text on the quote tab, no preselected model in the picker, closed view for a session added or discarded elsewhere, a link to the order after `quote_converted`, formula decimals on the snapshot page, plural BOM title and live region, narrow-screen and BOM table layout; see Phase C decisions.

### 2026-11-06
- Phase D code review round 2: line edit audit diff from same-shape before/after snapshots; bounded carrier and snapshot reads in `GET /snapshots` (no full document scan per `ids` batch, the order list materializes at most 500 snapshots); notice and "Configured" cells follow organization scope changes; stricter line marker parsing; loading spinner, tab-link removal and tax-rate retry stale guard; `TC-PCFG-055` foreign-tenant line case.
- Phase D code review round 1: integration evidence for the new boundaries (`TC-PCFG-055`: 403 without either feature of `lines/update`, quote, line and tax rate ids of another organization or tenant refused with the line unchanged; `TC-PCFG-063`: order snapshot reads 404 from another organization and tenant, plus a browser step as the order-only user); any feature type change resets a copied value (`type_changed`); the line edit audit carries `snapshotBefore`; invalid `lines.update` input is 400 `invalid_request` from the command; UI fixes for reps without `sales.settings.manage`, retryable tax-rate failures, fresh lock token after a 409, `organization_scope_required`, the forbidden snapshot state, order wording and truncated lists; sales UI coupling recorded.
- Phase D backend: `source_snapshot_id` migration; copies through `fromSnapshotId` (`duplicate`) with selection migration (`dropped`/`reset`, stored only when something moved) and `migrationAcknowledged`; `product_configurator.lines.update` and `POST /lines/update` (caller's request with the quote lock header, unit gross re-derived on a tax change, `taxRateId: null` removes tax); `GET /snapshots?orderId=` and `?id=&orderId=` with order-side RBAC, `lineId` in the read model; route metadata of `GET /snapshots` reduced to `snapshots.view`. Decisions under Phase D notes.
- Phase C code review round 3: decimal comparison refuses values over 64 characters before any regular expression (no slow trailing-zero scan from a caller-sized amount); a full process-wide quote lock pool answers the retryable `finalise_busy` ("Adding is busy right now") instead of `finalise_in_progress`; writing the snapshot stores its result as the session evaluation, so finishing a `finalising` session after "Add with new price" and an uncertain 502 no longer warns `added_with_earlier_choices`; the dead 409 `added_with_earlier_choices` client branch is removed; the quote tab shows a notice when `GET /snapshots` is `truncated`; the guard note now says exact decimal equality.
- Phase C code review round 2: the line guard compares amounts as exact decimals (a quantity of `1.00004` no longer passes as `1`) and caps decimal exponents; the quote lock uses one bounded process-wide pool (4 connections, 2 s wait, then `finalise_in_progress`) and destroys a connection whose unlock failed; without a trusted tenant the guard reads the named lines by id in their own tenant instead of refusing every line write; `added_with_earlier_choices` is a 200 `outcome` (audited, terminal warning in the UI) instead of a 409; 502 `quote_line_write_failed` carries `status` (`open` or `finalising`) and is documented in OpenAPI; a sales 404 while the quote exists reopens the session; chunked request bodies are streamed with a byte cap. UI: the uncertain 502, reset generation for number fields, the invalid-field hint and the terminal outcome; the quote tab's missing `truncated` notice is recorded as a known limitation.
- Phase C code review round 1: preview validates the context's channel and customer against the selected organization; a failed line write is reconciled against committed lines before the session is reopened or cancelled; an open session adopts its committed line only for the confirmed hash (`added_with_earlier_choices`); the quote lock runs on its own connection outside the app pool; the conversion cleanup pages through all sessions; the line guard fails closed without a trusted tenant and compares amounts as decimals; `GET /snapshots` by `id` treats pending snapshots like the quote list and the list signals truncation; replays write no audit entry. Phase C steps 4, 5 and 7 (UI part) recorded as done, with the return-to-quote deviation added to Q5. API table aligned with the `bom_sku_unmapped` decision; frontend contract and `"use client"` ledger list the real islands.
- Phase C steps 6 and 7 (API part) implemented: finalise (advisory lock, reconcile-first recovery, trusted line write), conversion cleanup, configured line guard (also on `sales.orders.lines.upsert_many`), `GET /snapshots` by `id` and `quoteId`; decisions recorded under Phase C notes. The snapshot detail page is still open.
- Phase C steps 1-3 implemented: session and snapshot entities, session commands and routes, pricing through catalog; decisions recorded under Phase C notes (open accepts only `new` until Phase D, `bom_sku_unmapped` is a blocking error in a 200 result, `GET /sessions?id=` returns the version definition).
- Phase B QA fixes: publication codes `action_value_invalid` and `price_kind_currency_mismatch`, plain-text list search, no catalog request for view-only users, single studio conflict bar; see Phase B decisions.
- Phase B review fixes: read-only `GET /price-kinds` for the create dialog and studio header, browser Back and forward guard in the studio, reference rename on key and id changes, lookup number coercion clarified. `TC-PCFG-065` (view-only user, `GET /price-kinds` access) joins Phase B; the Phase C studio Test tab test is renumbered to `TC-PCFG-017`.

### 2026-11-05
- Phase B (studio) implemented: models list and create dialog, studio tabs, expression editor, publish and conflict flows, published version page. `PUT /models` now also returns `draftHash` (additive) so the studio knows exactly when the draft differs from the latest version. Phase B decisions and the reduced `TC-PCFG-010` fixture are recorded under Implementation Status.
- Phase A implementation: model update and delete row-lock the model and check `updatedAt` against the locked row inside one transaction (undo snapshot taken in it); publish checks the lock header again against the locked row; custom routes take the tenant from the resolved organization scope like `makeCrudRoute`; `GET /models` lists the selected organization only; validate and publish need `catalog.products.view`; definition keys inherited from `Object.prototype` are rejected (`reserved_key`); the seed reads the price kind through `queryEngine` and can run again after a partial failure; the migration has `down()`; `TC-PCFG-004` covers a second tenant; the `PUT /models` row matches the code (price kind is checked on create only); golden values that need catalog price selection moved to Phase C.
- Aligned with current `main`: `catalogPriceRowService` methods take the caller's `EntityManager`; `unit` is the base unit (`defaultUnit`) that price tiers use; a total below 1 picks the first tier through `max(1, total)`; the price kind stays the model's `commercial.priceKindId` (customer-group terms price kind not applied, recorded as a decision); implementation follows the proposed Q1-Q6 defaults until maintainers answer; tests added for catalog permission on catalog items and preview, summary rules and the order items column.

### 2026-10-30
- Applied maintainer re-review: re-configure in place (former Phase E) removed from this spec and proposed as a follow-up spec (Q6); "Add to quote" (snapshots, finalise, line guard, snapshot page, conversion cleanup) moved into Phase C so every phase is usable; Phase D now covers copies, line edits, the configured-lines notice and the order surfaces; tests, migrations and risks re-assigned.

### 2026-10-29
- Applied maintainer review: the pricing context carries the quote customer's `customerGroupIds` from `customerGroupsService` (empty when `customer_groups` is disabled), passed to both row fetching and selection, also in preview, and stored in the snapshot `price_context`; a quote without a customer gets the tenant default group like the storefront; a variant item gets its product's rows plus its own rows through `filterRowsForVariant`; grouped-price, parent-price and disabled-module tests added.

### 2026-10-27
- Applied ninth review round (final review before upstream, two independent agents with `om-spec-writing`): the guard also locks explicit tax and gross amounts; every line read pages through all lines; recovery finds a converted order by the quote id or the conversion result; Phase E retry resumes the delete; catalog service returns the sales unit quantity and includes organization-less price kinds; model `currency_code` column; advisory lock rationale and direct-connection requirement; dialog notice replaced by a details-spot notice (Q5 asks about dialog widgets); create-app template dependency; catalog view permission on preview and catalog items; conversion undo and finalise redo documented; test placement fixed.
- Re-configure in place moved to a new Phase E after v1: v1 finalise always adds a new line; `duplicate` is the default with `fromSnapshotId` and `replace` returns `mode_not_supported`; `source_snapshot_id` kept as the copy source; carry-over of commercial terms, step 6, the conversion guard, replacement states and the two-line warning moved to Phase E with their tests, migration and risks. v1 relies on the quote row lock and the line foreign key against conversion (`TC-PCFG-062`), reconciles `finalising` sessions against order lines after a conversion, and adds a copy review for "Add another identical" across model versions. Q2 and Q5 split into v1 and Phase E parts.
- Applied eighth review round (UX flow review of the wireframes by two independent agents, against the team review and the user stories): fixed discount kept or removed explicitly (`discountAmountDecision`); re-configure review shown before every replace, with inline reset markers in the workspace and no split of the price difference; a removed line offers "Configure again" and `source_line_removed`; `session_not_open` on finalise; primary action disabled while a field holds invalid text; `GET /catalog-items` for studio titles, units and SKU checks; lookup `label`; snapshot `lineName`; `lineState` of a pending replacement; feature and rule editor contents; reference context of the Test tab; error-to-action list; read-only order tab and order-line notice; new Features wireframe.
- Applied seventh review round (agent verification of the team review against the sales code): numeric `taxRate` carry-over instead of `taxRateId`, explicit discount modes, confirmation of a fixed discount amount (now `discountAmountDecision`), migration review for duplicates, recovery of rejected local choices on `session_changed`, replacement metadata and `replaced_before_conversion`, deterministic step-6 state, `lookup_coverage` for color, preview trace, configured-line notice in the standard dialog through its CrudForm field spot, real placement of the details spot, terminal error states.
- Applied sixth review round (team UX review, verified by an agent): `expectedHash` and session `revision` with `result_changed` / `session_changed`; re-configure carries over name, comment, discount and tax; `bom_sku_unmapped` and `lookup_coverage` instead of silently dropped parts; selection migration with review for re-configure across versions; error-to-UI mapping; studio Test tab with `POST /models/preview`; intent vs result in sessions; layout and accessibility rules; orphaned sessions cancelled on conversion; conflict refresh with draft copy and discard; rule `label`; read-only BOM units; rep copy glossary; quote items integration raised as Q5; configured line edits moved to the Configurations tab (`POST /lines/update`) because the standard dialog cannot save a variant-less line.
- Decisions: dashboard widgets moved to a follow-up spec; one configured unit per line with "Add another identical".

### 2026-10-26
- Added UX wireframes (flow, configurator, studio formulas and BOM, quote tab, publish states, line edit, order snapshot, finalise outcomes) and hackathon screenshots under `assets/product-configurator/`, reviewed by two agents; resulting spec changes: `quote_converted` error, Validate and Publish on the saved draft only, evaluation progress and failure states, friendly names with keys in studio errors, no rule codes on rep-facing screens.
- Applied fifth review round (agent, `om-spec-writing`): finalise serialized by a per-quote advisory lock instead of attempt fencing, reconcile-first recovery, trusted line insert validated against the snapshot, conversion guard with detected residual case, BOM units checked against catalog units, dynamic availability enforced, snapshot detail authorized by its document, studio draft read, SKU-less bound products.
- Applied fourth review round: line guard locks only configured inputs and covers forged markers and order create, step 5 without lock header and resumable without re-evaluation, order-scoped snapshot reads and `lineState` rules, `resolvePriceKinds`, complete finalise errors, no quote status rule, Q5 for dashboard widgets, data model graph in the canonical format under Data Models, per-phase hydration tests and performance evidence.
- Applied third review round (canonical skill check, pre-implement audit, plan coverage): relation to catalog configurable products, `visibleWhen`, several models per product, `catalogPriceRowService` in PR A, exact sales command input, conversion deletes the quote, `featurePolicy` authorization, guard priority, corrected undo and `queryEngine` statements, `meta.ts` with `requiredEnvVars`, `OM_ENABLE_STORAGE_S3` as precedent, snapshot read model, summary rules, limits, error reporting, data model graph, edge cases, phasing, frontend contract, UI primitives.

### 2026-10-23
- Initial specification.
- First review: sales RBAC, net-only pricing with sales-owned tax and discount, per-command undo and audit, employee grants, maintainer open questions.
- Second review: crash-safe finalise, stricter line guard, `runRouteMutationGuards`, per-SKU tier pricing with scaled precision, session read API, shared sessions, full DSL semantics, model draft / published state.

### Review — 2026-10-23 (round 1)
- **Reviewer**: Agent (fresh context, spec checklist)
- **Security**: sales RBAC bypass on open and finalise; no PII statement (fixed)
- **Performance**: evaluate audited per change; N+1 on latest version (fixed)
- **Cache**: Passed
- **Commands**: undo not specified per command (fixed)
- **Risks**: replacement deleted all earlier lines; no quote re-check (fixed)
- **Verdict**: Needs revision (applied)

### Review — 2026-10-23 (round 2)
- **Reviewer**: Agent (fresh context)
- **Security**: session ownership and sales visibility incomplete (fixed)
- **Performance**: Passed
- **Cache**: Passed
- **Commands**: finalise not crash-idempotent; deprecated mutation guard helpers; replacement not resumable (fixed)
- **Risks**: guard bypasses; quote lock skipped; repeated SKU tiers (fixed)
- **Verdict**: Needs revision (applied)

### Review — 2026-10-26 (round 3)
- **Reviewer**: Agent (three parallel audits: canonical skill and contribution process, `om-pre-implement-spec`, plan and hackathon coverage)
- **Security**: low-level feature helper instead of `featurePolicy` (fixed)
- **Performance**: no size limits, no dashboard index (fixed)
- **Cache**: Passed
- **Commands**: wrong command input shape; conversion returns 404; guard priority (fixed)
- **Risks**: undo and query-index statements inaccurate; opt-in specs not selectable in CI (fixed)
- **Verdict**: Needs revision (applied)

### Review — 2026-10-26 (round 4)
- **Reviewer**: Agent (fresh context, `om-spec-writing`)
- **Security**: forged marker on update of a plain line; `sales.orders.create` inline lines; order tab gated by the wrong sales feature (fixed)
- **Performance**: version list returned full definitions; no performance evidence declared (fixed)
- **Cache**: Passed
- **Commands**: line guard locked derived fields so the standard dialog failed; step-5 delete hit the quote lock; retry blocked for 2 minutes (fixed)
- **Risks**: `quote_not_editable` undefined (removed); finalise error list incomplete; dashboard bundle not raised as a question (Q5 added) (fixed)
- **Verdict**: Needs revision (applied)

### Review — 2026-10-26 (round 5)
- **Reviewer**: Agent (`om-spec-writing`)
- **Security**: a public insert could reference a real pending snapshot; order-only users blocked from snapshot detail (fixed)
- **Performance**: Passed
- **Cache**: Passed
- **Commands**: recovery re-evaluated before adopting a committed line; attempt fencing did not cover the sales commit (fixed with advisory lock); conversion between insert and delete (narrowed and detected, residual raised in Q2)
- **Risks**: BOM units summed without conversion; dynamic options not enforced; studio draft read missing; SKU-less bound products (fixed)
- **Verdict**: Needs revision (applied; one residual risk documented)

### Review — 2026-10-27 (round 6)
- **Reviewer**: Team (UX review, verified by an agent)
- **Security**: Passed
- **Performance**: large models need sticky summary, collapsible BOM and groups (fixed)
- **Cache**: Passed
- **Commands**: price shown vs price saved not bound; last-write-wins on shared sessions; re-configure dropped commercial terms (fixed)
- **Risks**: standard sales dialog cannot save a configured line (moved editing to the tab, Q5); silent BOM gaps; orphaned sessions (fixed)
- **Verdict**: Needs revision (applied)

### Review — 2026-10-27 (round 7)
- **Reviewer**: Agent (verification of round 6 against the sales code)
- **Security**: Passed
- **Performance**: Passed
- **Cache**: Passed
- **Commands**: tax carried as `taxRateId` although lines store a numeric rate; discount modes implicit; state after a failed replaced-line delete not deterministic (fixed)
- **Risks**: details spot drawn above the totals; no notice in the standard line dialog; lookup coverage missed color features (fixed)
- **Verdict**: Needs revision (applied)

### Review — 2026-10-27 (round 8)
- **Reviewer**: Agent (two independent UX flow reviews of the wireframes against the team review and the user stories)
- **Security**: Passed
- **Performance**: Passed
- **Cache**: Passed
- **Commands**: a fixed discount could not be removed; re-configure of a removed line had no commercial terms; finalise on a discarded session undefined (fixed)
- **Risks**: studio SKU checks had no API; invalid local input did not disable the primary action; feature and rule editors not drawn (fixed)
- **Verdict**: Needs revision (applied)

### Review — 2026-10-27 (round 9)
- **Reviewer**: Agent (two independent final reviews with `om-spec-writing`)
- **Security**: explicit tax and gross amounts could bypass the line guard; preview and catalog items exposed catalog data without catalog permission (fixed)
- **Performance**: candidate query scanned definitions for the currency (fixed with a column)
- **Cache**: Passed
- **Commands**: reconcile read limited to the first page; converted order not found with an explicit order id; Phase E retry skipped the delete (fixed)
- **Risks**: dialog notice not buildable without a sales change (moved to the details spot, Q5); advisory lock behind a pooler; create-app template dependency (fixed)
- **Verdict**: Needs revision (applied)

### Review — 2026-10-29 (round 10)
- **Reviewer**: Maintainer (`om-auto-review-pr`)
- **Security**: No findings
- **Performance**: No findings
- **Cache**: No findings
- **Commands**: No findings
- **Risks**: customer-group prices ignored although the catalog pricing context already supports them; a variant without its own price row failed instead of using its product's row (fixed)
- **Verdict**: Needs revision (applied)

### Review — 2026-10-30 (round 11)
- **Reviewer**: Maintainer (`om-auto-review-pr`)
- **Security**: No findings
- **Performance**: No findings
- **Cache**: No findings
- **Commands**: No findings
- **Risks**: Phase E bundled without a scope decision; Phase C not usable on its own (fixed: Q6 and a follow-up spec; finalise moved into Phase C)
- **Verdict**: Needs revision (applied)

## Implementation Status

| Phase | Status | Date | Notes |
|-------|--------|------|-------|
| Phase A — Engine | Done | 2026-12-16 | All steps implemented; package unit tests and catalog service tests pass; TC-PCFG-001..005, 007..009 pass; TC-PCFG-006 needs a registered mutation guard and skips without enterprise `record_locks`; migration up/down/up covered by `migrations/__tests__/Migration20261105134035_product_configurator.integration.test.ts` (real PostgreSQL, rolled-back scratch schema, skipped without `DATABASE_URL`; TC-PCFG-007 only proves `up`) |
| Phase B — Studio | Done | 2026-11-05 | Models list and create dialog, studio with all tabs (Overview, Features, Formulas, Lookups, Rules, BOM, Dependencies, Advanced JSON), expression parser and editor, publish flow with inline report, conflict refresh with draft copy, discard, published version page; `PUT /models` returns `draftHash` so the unpublished-changes flag is exact; package unit tests pass; TC-PCFG-010..016 and 065 pass (TC-PCFG-010 builds a reduced reference model, see Phase B notes) |
| Phase C — Configure and add to quote | In Review | 2026-11-06 | All steps implemented: session API and pricing through catalog, finalise with recovery and conversion cleanup, configured line guard, `GET /snapshots`, configurator workspace (session and preview mode), configure page, quote Configurations tab, snapshot detail page, studio Test tab with `POST /models/preview`. Code review rounds 1, 2 and 3 fixes applied (see Phase C notes). Package unit tests pass, including the real-PostgreSQL finalise store and migration tests (skipped without `DATABASE_URL`); TC-PCFG-017, -030..033, -035..037, -039, -040, -043, -050, -051, -056, -060, -062 pass, 042 skips without `record_locks`; TC-PCFG-009 covers preview without `catalog.products.view`; UI specs TC-PCFG-018, -019, -029, -045, -047, -051 (UI) and -061 passed in the last full UI run; TC-PCFG-020..028 written |
| Phase D — Configured lines on quotes and orders | In Progress | 2026-11-06 | All steps implemented and code review rounds 1-2 applied: `source_snapshot_id` migration (`Migration20261106164348_product_configurator`, up/down/up test), copies with `fromSnapshotId` (`duplicate`) and selection migration with the copy review, `migrationAcknowledged` on finalise, `product_configurator.lines.update` with `POST /lines/update` and "Edit line details", the configured-lines notice, `GET /snapshots?orderId=` with the order tab, the "Configured" column and the snapshot page from an order. TC-PCFG-038, -041, -046, -048, -053, -054, -055, -057, -058, -059, -063, -064 pass; TC-PCFG-044 needs an email channel and the `APP_URL` origin (see Phase D notes) |

### Phase A — Detailed Progress
- [x] Step 1: `catalogPriceRowService` with unit tests
- [x] Step 2: package scaffold and opt-in wiring
- [x] Step 3: DSL, evaluator, money, hash
- [x] Step 4: publication checks and i18n codes
- [x] Step 5: entities and migration
- [x] Step 6: model commands, routes, validate, publish, catalog items
- [x] Step 7: ACL, setup, seedExamples (reference telehandler model), i18n
- [x] Step 8: golden values (the customer-group, variant-from-product and 0.5 m tier cases moved to Phase C step 3)

### Phase B — Detailed Progress
- [x] Step 1: models list (`DataTable`, publish state, unpublished flag, filters) and create dialog (`CrudForm`); proved by `TC-PCFG-010` (the model is created through the dialog) and `TC-PCFG-014`
- [x] Step 2: studio tabs, expression parser (`lib/exprParse.ts`) and editor with autocomplete and close-match fix, BOM row editor, `visibleWhen` editor (`ConditionRows`), dependency graph, Advanced JSON view; proved by `TC-PCFG-010`, `-011`
- [x] Step 3: published version page, publish flow with inline report, conflict bar with a confirming refresh and "Copy my draft (JSON)", discard, draft reload; proved by `TC-PCFG-012` to `-016`
- [x] `PUT /models` returns `draftHash` (additive); the studio compares it with `latestVersion.hash` after a save, so saving a draft equal to the latest version clears "Unpublished changes" (unit tests and `TC-PCFG-015`)
- [x] Error text in studio editors uses `text-status-error-text` (`text-destructive` stays for destructive actions)
- `TC-PCFG-010` builds the whole reference model of `lib/referenceModel.ts` through the studio forms, Advanced JSON never used: the fixed specification and price disclaimer (Overview), every feature with its group and order (a unit on a choice feature included), every lookup, formula and rule, and all BOM lines, parts in `m` included. The test creates its own catalog products for the reference parts. The expected definition (`__integration__/helpers/studioReference.ts`) is the reference model with the test's SKUs, currency and price kind; the reference model writes its yes/no conditions as booleans, like the studio, so nothing else is normalised. The test compares the saved draft and the published version with it canonically.

Phase B decisions:
- A saved draft that does not pass the definition schema opens in repair mode: only Advanced (JSON) is enabled until the draft is replaced with one that parses; the other tabs need a schema-valid draft.
- The feature editor shows the options list and, for choice and color features, an optional `optionsFromLookup` (a permitted lookup). Options keep giving the labels when a lookup limits them.
- The type (value or permitted) of a saved lookup is locked in the lookup editor; it changes in Advanced (JSON) only, because rules, features and BOM lines expect it.
- The BOM unit is read from the catalog (`GET /catalog-items`) and not edited; a saved `uom` that the catalog does not confirm (catalog check unavailable or the part changed elsewhere) is kept and shown as "saved, not confirmed by the catalog". Validate checks the unit against the catalog again.
- Value lookup cells in canonical number form (40, 1.5) are saved as numbers; other text (007, 1.50) is saved as typed and formulas still read it as a number; SKU cells of a lookup read by a BOM line stay text.
- Lookup row matches are saved exactly, because the evaluator matches selections exactly. A stored match keeps any spaces around it; a typed or edited match with spaces at the start or end is refused unless it is an option of the key feature. A permitted row stored with no values is kept as stored; a row the admin empties is refused (or, for an option of the key feature, saved without a row, like a blank value row).
- The expression AST has no unary minus node: `-` directly before a number is a negative constant, `-` before anything else is the parse error `unary_minus_unsupported` (write `0 - x` or `-1 * x`).
- The create dialog and the studio header read price kinds through a read-only `GET /price-kinds` (`models.manage`) that reads catalog price kinds through `queryEngine`, so a model manager does not need catalog settings access.
- `GET /price-kinds` lists the kinds of the selected organization plus tenant-wide kinds, the same scope the seed uses to pick the regular kind. This is narrower on purpose than the core catalog `price-kinds` route, which lists every kind of the tenant (`TC-PCFG-065`).
- Browser Back and forward with unsaved studio changes ask for confirmation, and so do edits still open in a row editor (including text that does not parse yet). The guard lives in the package (`useUnsavedChangesGuard`), next to its link-click and `beforeunload` guard; `packages/ui` is unchanged. A traversal is cancelled at the Navigation API `navigate` event before the app router sees it, and replayed to the same entry (`navigation.traverseTo`) after confirmation. Browsers without the Navigation API get no Back/forward prompt; `beforeunload` still covers reload and close. `TC-PCFG-034` covers Back cancel and confirm and Forward cancel.
- Renaming a feature, formula or lookup key, or a rule or BOM line id, in its editor updates every reference to it in the draft on save (`lib/renameReference.ts`). Changing the key feature (`keyedBy`) of a lookup updates the `keyedBy` of its consumers (`lib/syncLookupKeyedBy.ts`). A row editor left open in another tab applies these changes to its row when it saves, so it does not write the old key back; an editor whose own check needs the old key (a formula expression, a rule default from a renamed lookup) shows its error instead. Known limitation: the replay rewrites by key, so a reference the open editor picked after a renamed key was reused by another row also moves to the new key.
- QA fix round (2026-11-06): new publication check `action_value` with code `action_value_invalid` (a `set` value or `map` target of a force rule that the target feature does not allow, after the same coercion the evaluator applies); the rule editor refuses such a `set` value and the feature editor a number default outside the range or step. New code `price_kind_currency_mismatch` under `price_kind` when the price kind has a currency other than the model's; the create dialog refuses that pair and `GET /price-kinds` returns `currencyCode` (additive). An unclosed placeholder (`{formula.`) is reported as `placeholder_malformed`.
- List search on `GET /models` matches title and key with a plain escaped `$ilike` in the paged query itself: the list sets `omitAutomaticTenantOrgScope`, so its filters carry the tenant and organization scope (and fail closed without one) and the query engine does not answer `$ilike` through search tokens. The scope sits in `$and`, because advanced filter params are merged over plain keys, and the list query schema is strict, so unknown params (`filter[...]` included) are dropped. The models list skips the product lookup and hides the Product column without `catalog.products.view`, so a view-only user makes no catalog request.
- The studio shows one conflict bar (its own, with "Copy my draft"); the platform conflict bar is dismissed. A 409 on a model that no longer exists switches to the "not found" state directly. Formula loops are marked in Dependencies from the current draft; rule loops still come from Validate.
- The create dialog suggests currencies from `GET /api/currencies/currencies/options` only when the user has `currencies.view`; without it the currency is typed as an ISO code and no request is sent. The options call sends `x-om-forbidden-redirect: 0`, so a 403 yields no suggestions and no access toast (`TC-PCFG-065`).

### Phase C — Detailed Progress
- [x] Step 1: `ConfigurationSession` and `ConfigurationSnapshot` entities, one migration (`Migration20261106110215_product_configurator`, with `down()`); `mode` and `migration` columns are in place for Phase D, `source_snapshot_id` is not (Phase D). Up/down/up proved by a real-PostgreSQL migration test (skipped without `DATABASE_URL`)
- [x] Step 2: session commands (`product_configurator.sessions.open`, `.evaluate`, `.cancel`) and routes (`GET/POST /sessions`, `POST /sessions/evaluate`, `POST /sessions/cancel`), in-command RBAC re-check, selected-organization scoping, currency check, model candidates; unit tests in `commands/__tests__/sessions.test.ts`, `api/__tests__/sessionRoutes.test.ts`, `lib/__tests__/quoteAccess.test.ts`; integration `TC-PCFG-021` to `-028` (and the evaluate half of `-051` inside `-028`)
- [x] Step 3: `lib/pricing.ts` (`catalogPriceRowService` rows, `catalogPricingService.resolvePriceMany` selection, customer groups through `tryResolve`) and `lib/evaluation.ts` (structure, catalog prices, price step, summary); golden values for a customer-group part, a variant priced from its product row and a 0.5 m total from the first tier in `lib/__tests__/pricing.test.ts` (real catalog services over in-memory rows, plus `customerGroupIds: []` without `customer_groups`) and `TC-PCFG-020`; channel price in `TC-PCFG-027`
- [x] Step 4: configurator workspace and quote tab. `components/configurator/session/*` runs the shared `ConfiguratorWorkspace` in session mode (revision and the `session_changed` panel, header with quote number and customer, "Add to quote" with the finalise outcomes, a bottom bar with price and action below `lg`); configure page `backend/product_configurator/configure/[sessionId]`; quote tab widget `widgets/injection/quote-configurations-tab` (`QuoteConfigurationsTab`, `ModelPickerDialog`: configure, model picker, configurations in progress with continue and discard, configured lines). Proved by `TC-PCFG-018`, `-019`, `-029`, `-051` (UI), `-061` and component tests
- [x] Step 5: `POST /models/preview` (`lib/previewTrace.ts` for the fired rules) and the studio Test tab (`components/studio/tabs/TestTab.tsx`, `test/PreviewContextForm.tsx`); unit tests in `api/__tests__/previewRoute.test.ts`, `lib/__tests__/previewTrace.test.ts`, `components/studio/__tests__/testTab.test.tsx`; integration `TC-PCFG-017` (the Test tab, nothing stored, and a channel or customer of another organization refused) and `TC-PCFG-009` (preview needs `catalog.products.view`)
- [x] Step 6: finalise and conversion cleanup. `lib/finalise.ts` (algorithm over injected ports), `lib/finaliseStore.ts` (session-level advisory lock on a bounded process-wide lock pool, compare-and-set session and snapshot writes), `commands/finalise.ts` (`product_configurator.sessions.finalise`, audit, no undo, `prepare` and trusted `writeLine`), `POST /sessions/finalise`, `product_configurator.snapshot.created`, `commands/interceptors.ts` (`sales.quotes.convert_to_order` `afterExecute`). Unit tests in `lib/__tests__/finalise.test.ts` (crash after the sales commit then retry adopts without re-evaluating, also with changed prices, a deleted model and a converted quote; crash then conversion; second finalise refused while the lock is held; every error mapping), `commands/__tests__/finalise.test.ts`, `lib/__tests__/quoteAccess.test.ts` (reconcile read past 20 and 100 lines) and `lib/__tests__/finaliseStore.integration.test.ts` (real PostgreSQL, skipped without `DATABASE_URL`: lock exclusivity and release, lost lock connection, pool reuse, the connection bound and its wait, a destroyed connection after a failed unlock, a conversion holding the quote row makes a concurrent configured insert fail with nothing on the order). Integration `TC-PCFG-030` to `-033`, `-039`, `-040`, `-042`, `-050`, `-051`, `-056`, `-060`, `-062`
- [x] Step 7 (API part): configured line guard as command interceptors (`lib/lineGuard.ts`, `commands/interceptors.ts`) and `GET /snapshots` (`lib/snapshots.ts`); unit tests in `commands/__tests__/interceptors.test.ts` (with the real interceptor runner, including an earlier interceptor's `modifiedInput`) and `lib/__tests__/snapshots.test.ts`, `api/__tests__/snapshotsRoute.test.ts` (pending 404, unlinked quote and order carriers, the 500/501 boundary, `ids`); integration `TC-PCFG-035` (also quantity and price below the stored precision through the real sales command) to `-037`, `-043`
- [x] Step 7 (UI part): snapshot detail page `backend/product_configurator/snapshots/[id]` (`SnapshotDetail`, opened from the quote tab with `?quoteId=`); `TC-PCFG-045`, `-047`

Phase C decisions:
- Open accepts only the `new` mode in Phase C: `fromSnapshotId`, or a `mode` other than `new`, answers 400 `mode_not_supported` until Phase D adds `duplicate`.
- Open without `modelId`: one fitting model (live, published, currency of the quote, selected organization) opens directly, several answer 409 `model_required` with `candidateIds`, none answers 409 `no_published_version`. With `modelId`: 404 `model_not_found`, 409 `no_published_version`, 409 `currency_mismatch` (`params.modelCurrency`, `params.quoteCurrency`). `POST /sessions` answers 201.
- The quote must be in the selected organization (read through `queryEngine` with that organization); a quote of a child organization is not reachable from its parent. 404 `quote_not_found` otherwise.
- Open stores `selections: {}` and `evaluation: null` at revision 0; the workspace asks for its first result with `evaluate` at revision 0, which keeps revision 0 because the empty selections did not change.
- Evaluate stores the intent (explicit `null` values are dropped) and the whole priced `ConfigurationResult` (settled structure, BOM with catalog `label`, `unitPrice` and `total`, `netPrice`, `currencyExponent`, `hash`, `summary`, `priceContext`, `evaluatedAt`). It re-reads the quote on every call: a quote that is gone answers 404 `quote_not_found`, a quote whose currency no longer matches answers 409 `currency_mismatch`. Thrown evaluation errors answer 422 with `code`, `params` and `issues` and store nothing, so the revision does not move.
- `bom_sku_unmapped` (like `option_not_available`, `no_permitted_values` and `bom_negative_quantity`) is a blocking error inside a 200 result with `finalisable: false`, as the DSL and `TC-PCFG-023` describe; the API table's 422 `bom_sku_unmapped` is not used. `price_missing` carries `params.skus` and `params.channelId`; a SKU that is unknown or ambiguous at evaluation time is also `price_missing`.
- The status and revision checks of evaluate and cancel run again on a `PESSIMISTIC_WRITE` row inside a transaction; the price is computed before the lock. A stale revision answers 409 `session_changed` with `session: { id, status, revision, selections, evaluation }`; a session that is not `open` answers 409 `session_not_open` with its `status`. Cancel works from `open` only and does not need the quote to exist.
- Pricing context: `customerId` and `customerIds` are the quote's `customer_entity_id` (the contact person is not added); `customerGroupsService.resolveGroups` is called with them, also without a customer. The context is returned as `priceContext` and is what finalise stores in the snapshot `price_context`.
- `GET /sessions?id=` also returns `modelVersion.definition`, `modelId` and `modelTitle` (the workspace renders from the definition, and a rep does not need `models.view`), and `quote` with `currencyCode`, or `null` when the quote no longer exists. `sourceSnapshotId` comes with Phase D. `GET /sessions?quoteId=` lists the sessions in progress (`open`, `finalising`) by default, `status` takes a comma-separated list, at most 100, newest first, without `selections` and `evaluation`.
- `createdBy.displayName` is read at request time through `queryEngine` on `auth:user` (name, else email) and never stored. `created_by` keeps the actor id when it is a uuid.
- Mutation guards run on open (`create`), evaluate (`update`) and cancel (`custom`) with resource kind `product_configurator.session`. Evaluate writes no audit entry; open and cancel do, and neither is undoable.
- Snapshot `net_price` is `numeric(18,4)`, like sales line amounts.
- Finalise answers a finalised session with its stored result (`replay: true`) before taking the lock, so a replay never meets `finalise_in_progress`; any later `revision` or `expectedHash` is ignored for a replay.
- Finalise `session_changed` carries `session` with `status: 'open'` (the session is reopened before the answer). `result_changed` and `not_finalisable` carry the new `result`; nothing is stored, so the rep confirms with the new hash at the same revision.
- A cancelled session whose quote no longer exists answers `quote_converted`, not `session_not_open`: the conversion cleanup cancels open sessions before the rep's finalise arrives, and the rep must learn why it can never finish (`TC-PCFG-062`).
- An unexpected failure while writing the snapshot reopens the session; a failure after the line write (linking) or a lost lock connection leaves it `finalising`, and the next finalise or the conversion cleanup reconciles it. Mutation guards run on finalise with operation `update`.
- Line write mapping: any 409 from the sales command (CRUD or interceptor rejection) is `quote_changed`; any failure after which a fresh read finds no quote is `quote_converted`; anything else (also a 404 while the quote exists) is 502 `quote_line_write_failed` with `status: 'open'` and is reported with `reportError`. Business outcomes (`quote_changed`, `quote_converted`, an adopted line) are logged as warnings without `reportError`.
- The replaced unlinked snapshot gets a new id (delete and insert in one transaction), so a line a stalled writer might still commit can never point at a snapshot with another price.
- The trusted-request set lives on `globalThis` (like the command interceptor store), so duplicated module instances in one process share it.
- Snapshot `selections` stores `{ intent, settled, visibility }`: the read model needs the settled values and visibility, and a Phase D copy starts from the intent. `warnings` stores the rule issues (`ruleId`, `params`); messages are rendered at read time in the request locale.
- The line guard also covers `sales.orders.lines.upsert_many` (bulk order line upsert), a write path the spec did not list. Order line inserts and inline lines on quote or order create never accept the marker; only a quote line insert on a finalise request can. A line `id` that does not exist yet is judged as an insert, and an insert carrying an `id` with the marker is forged. The stored line is read by id within the tenant without narrowing the organization, so a body naming another organization cannot hide a configured line. Protected references (`productId`, `productVariantId`, `currencyCode`, `quantityUnit`) are compared exactly; `quantity`, `unitPriceNet`, `taxAmount`, `totalNetAmount` and `totalGrossAmount` as exact decimals (see below); `configuration` canonically (key order ignored). A 409 carries `fields`.
- The conversion cleanup finds the converted quote's sessions by tenant and quote id and works in each session's own organization (the sales command already checked the actor's access to the quote). It does nothing while the quote is still readable: public accept converts inside its own transaction, which is not committed when `afterExecute` runs, so those sessions end on their next finalise (`quote_converted`) or discard. Sessions in progress that carry a snapshot found on the order are adopted and finalised (also an `open` one left by a failed write); with the lock busy only `open` sessions without a snapshot are cancelled.
- `GET /snapshots` supports `id` and `quoteId` (optionally narrowed by `ids`) in Phase C; `orderId` comes with Phase D. `quoteId` needs the quote to be readable in the selected organization (404 `quote_not_found` otherwise, also across organizations), and lists snapshots that a quote line carries or that finalise linked; a pending snapshot of an unfinished finalise is left out. `id` answers 404 `snapshot_not_found` outside the selected organization.
- A forged marker that references a real pending snapshot is not reachable over HTTP without a crash; `TC-PCFG-037` forges with a copied finalised marker and the pending case is a unit test. The "quote edited between steps 3 and 5" half of `TC-PCFG-033` cannot be timed over HTTP and is a unit test; the integration test proves that an edit before finalise does not conflict. `TC-PCFG-042` skips itself without the enterprise `record_locks` module, like `TC-PCFG-006`.
- The Phase A golden values deferred to this step are the same three cases (customer-group price, variant from its product row, 0.5 m total from the first tier).
- The configurator workspace is one shared component (`components/configurator/ConfiguratorWorkspace.tsx`), built in step 5 and reused by the session in step 4: it takes an evaluate adapter (session `evaluate` or `preview`) and a `renderAction` slot for the primary action, so the Test tab and the configure page render the same fields, summary, BOM and messages.
- `POST /models/preview` answers `{ evaluation, trace: { firedRules: [{ ruleId, label, effect }] }, referenceContext }`. A rule fired when it forced a value, raised an error or warning whose condition holds, or added a surcharge whose BOM line is included; rules are listed in rule order. `context` is strict `{ channelId?, customerId?, date? }`; a date-only value means the start of that day in UTC. Preview is read-only: no mutation guards, no command, no audit. It answers 413 over 64 KB and 422 `invalid_definition` when the saved draft does not parse.
- Preview resolves the context's channel (sales channel) and customer (company or person) in the selected organization through `queryEngine` before pricing, and answers 404 `channel_not_found` / `customer_not_found` otherwise, because pricing returns the customer's group memberships and the channel's prices (`TC-PCFG-017`).
- After "Add to quote" the rep returns to the quote page with the new line in `?configuredLine=`; the Configurations tab highlights and focuses it when opened. This deviates from "returns to the Configurations tab": sales has no URL parameter that opens a tab (added to Q5).
- A value set by a force rule shows the other options locked only when the rule changed the value. A forced value that equals the rep's own choice is not shown as locked, because the engine records forced changes only (`forced[]`, which is also what the hash covers). Known behaviour, kept.
- Sessions, snapshots and model versions have no delete API (sessions end as `cancelled` or `finalised`, snapshots and versions are history). Integration tests delete what they can (quotes, models, catalog data) and leave these rows; an accepted exception to the clean-up rule.
- The sales line command can fail after its transaction committed (post-commit work, `afterExecute` interceptors, events, audit). A failed line write is therefore reconciled before the session is reopened or cancelled: a line carrying the snapshot on the quote (or, once the quote is gone, on the order with the quote's id) is adopted and the finalise succeeds; with no line the status mapping above applies; when the lines cannot be read the outcome is unknown, the session stays `finalising` and the answer is 502 `quote_line_write_failed`, and the next finalise reconciles it.
- Step 2 adopts a committed line whatever the session state (crash recovery, or an `open` session left by a failed attempt whose line exists), so the session never stays open with a line that can never be replaced. When the adopted snapshot hash differs from `expectedHash`, finalise answers 200 with `outcome: 'added_with_earlier_choices'` (`snapshotId`, `quoteLineId` and the added `hash`) instead of an error, so the state change writes its audit entry (`snapshotAfter.outcome`) and emits `snapshot.created` like any finalise; a replay with another `expectedHash` answers the same outcome. Later choices are never silently dropped: the UI shows the terminal warning.
- The quote lock runs on one lazily created lock pool per ORM configuration (one per process), built from the ORM's connection options (`createKyselyDialect`, our own `onPoolCreated` captures the `pg` pool), not on an app pool connection, so concurrent finalises cannot exhaust the app pool and do not open a server connection each. At most `QUOTE_LOCK_CONNECTIONS` (4) locks are held at once; a finalise waits up to `QUOTE_LOCK_WAIT_MS` (2 s) for a free connection and then answers 409 `finalise_busy` ("Adding is busy right now", retryable), not `finalise_in_progress`, because the limit is process-wide: a fifth concurrent finalise on any quote of the process waits, whoever holds the four connections. Both are constants: no environment variable exists for them. Idle connections do not keep the process alive (`allowExitOnIdle`). A connection whose try-lock or unlock failed is destroyed (`release(true)`), never reused, so it cannot keep the lock; unlock and release failures are reported with `reportError` and never replace the result or error of finalise.
- The conversion cleanup reads the quote's sessions in progress in batches of 100 by id until none are left (also with the lock busy), so no session is left behind.
- The line guard trusts only the tenant from auth or the resolved organization scope. Without one (a super administrator without a tenant, a system dispatch), sales writes the line of the quote it locks whatever tenant the body names, so the guard reads the named lines by id in any tenant: their tenants first (`omitAutomaticTenantOrgScope`, `id` and `tenant_id`, nothing decrypted), then each line in its own tenant; the rows only judge the write and are never returned. The body tenant only fills `queryEngine`'s required `tenantId`; a body naming no tenant at all answers 403 `configured_line_unverified`. Marker forgery is refused as before (a trusted insert needs a trusted tenant to read its pending snapshot).
- Guarded amounts (and the trusted insert's quantity and net price) are compared as exact decimals at any scale (`sameDecimal`): `1` equals `1.0000`, but `1.00004` and float noise such as `0.1 + 0.2` differ, because sales calculates totals with the submitted value while it stores `numeric(18,4)`. Decimal parsing refuses exponents beyond the range of a JS number (324), so a value like `1e100000000` cannot build a huge power, and refuses any value longer than 64 characters before a regular expression runs on it (trailing zeros are trimmed with a loop), so a caller-sized amount cannot make the guard's comparison slow; such a value counts as changed.
- `readLimitedJsonObject` answers 413 from a `content-length` above the limit before reading the body; a body without one (chunked) is streamed and reading stops at the limit with the same 413.
- `GET /snapshots` by `id` follows the quote list: an unlinked snapshot counts when a line carries it (`present`) and a pending one answers 404. The `quoteId` list returns `truncated: true` when the quote has more than 500 snapshots. The quote tab then lists the oldest 500 with a notice that more exist and that all lines are in Items. Known limitation: there is no paging, so the configurations after the 500th have no row in the tab.
- Writing the snapshot also stores its result as the session's `evaluation` (same transaction, `revision` unchanged). After "Add with new price" the stored evaluation is the confirmed result, so a finalise sent from the stored session (the finalising page after an uncertain 502 and a reload) confirms what is being added and does not report `added_with_earlier_choices`. A session whose committed line carries an earlier result than its stored evaluation still gets the warning.
- A finalise replay writes no audit entry (`skipLog`), and the audit entry of a real finalise no longer carries `replay`.
- "Try again" and "Add with new price" follow the same readiness as "Add to quote" (no field with invalid text, no evaluation pending, no unresolved `session_changed`).
- A session page that shows a `finalising` session reloads the session when finalise reports that it moved on (any outcome other than added, in progress or a transient error).
- A finalised session whose quote was later converted still reads "added to the quote" and links to the quotes list.
- The quote tab lists the configurations in progress with `product_configurator.sessions.manage` alone; the model candidates and "Configure product" also need `product_configurator.models.view`.
- The snapshot page requires `product_configurator.snapshots.view` and `sales.quotes.view` in its page metadata (Phase D revisits this for pages opened from an order).
- Snapshot warning rows carry the rule `label` (null when the rule has none), so the snapshot page shows the label instead of the rule id.
- Full-flow QA fix round (2026-11-09):
  - Opening a session no longer bumps its revision: evaluate increments `revision` only when the intent differs from the stored one (same keys and values; explicit nulls dropped first), and still stores the fresh result. A stale revision is still refused with `session_changed`, so a real change in another window keeps stopping this one (`TC-PCFG-051` UI: two windows, no change in the second, "Add to quote" in the first adds the line; a change in the second still shows the conflict panel). The evaluate route description and `TC-PCFG-020` follow the new rule.
  - Arrow keys in a choice or colour radio group choose the next option the current choices allow (skipping the others, wrapping at the ends) and move focus to it with one evaluation, like native radios; Radix only chose while the key was still down. The skipped options are never focused, so the group's description also carries their reason.
  - The quote tab answers "Select one organization in the top bar to configure a product." without Retry when the API answers `organization_scope_required` (all organizations selected) and reloads on an organization change.
  - The model picker preselects nothing; Start and Cmd/Ctrl+Enter wait for a choice.
  - A session another window added or discarded (`session_not_open` from evaluate, finalise or discard) leaves the header (without Discard) and the explanation with "Open the quote", like a reloaded closed session, instead of a workspace with the price "-". When the reported status is `finalising` (or missing), the page reloads instead, because the other window's finalise may still fail and reopen the session.
  - The `quote_converted` panel links to the order (`GET /api/sales/orders?id=<quoteId>`, because sales gives the order the quote id unless the caller chose another) when the rep has `sales.orders.view` and the order is found ("Open the order"), to the orders list when it is not found, and to the quotes list without order access (no request, so no access toast).
  - Snapshot calculated rows carry `decimals` when the formula sets them (additive in `GET /snapshots`), and the snapshot page formats the value with them (`6.0 m`).
  - The BOM title and the live region use plural forms (`bom.titleCount.*`, `liveMessages.*`, `liveBlocking.*`).
  - Layout: the configurator and snapshot grids are one shrinkable column below `lg`, BOM tables scroll inside their card, the summary BOM is compact (smaller text, tighter cells, wrapping headers); no page scrolls sideways at 390 px or 1440 px (`en`, `pl`) and the bottom bar stays in view on a phone.

### Phase D — Detailed Progress
- [x] Step 1: `source_snapshot_id` (nullable uuid, no index) on `product_configurator_sessions`, one migration (`Migration20261106164348_product_configurator`, with `down()`), applied to the dev database; up/down/up proved by `migrations/__tests__/Migration20261106164348_product_configurator.integration.test.ts` (real PostgreSQL, on top of the Phase C tables, skipped without `DATABASE_URL`). `fromSnapshotId` with `duplicate` as the default mode in `product_configurator.sessions.open`
- [x] Step 2 (API part): copies and selection migration. `lib/selectionMigration.ts` (pure) maps the snapshot `intent` onto the latest version of the snapshot's model; `commands/sessions.ts` stores `mode: 'duplicate'`, `source_snapshot_id`, the migrated intent and `migration`; finalise already refuses without `migrationAcknowledged` (422 `migration_unconfirmed` with `migration`). `GET /sessions` returns `sourceSnapshotId` (detail and list) and `sourceLineName` (detail). Unit tests in `lib/__tests__/selectionMigration.test.ts` (including a choice -> color type change whose old value still passes), `commands/__tests__/sessions.test.ts`, `api/__tests__/sessionRoutes.test.ts`; integration `TC-PCFG-041`, `-053`, `-054`, `-059`
- [x] Step 3 (API part): `product_configurator.lines.update` (`commands/lines.ts`, audit, not undoable itself) and `POST /lines/update` (mutation guards on `sales.quote`); unit tests in `commands/__tests__/lines.test.ts` (including that the body passes `changedProtectedFields`) and `api/__tests__/linesRoute.test.ts`; integration `TC-PCFG-055` (name, comment, percent -> amount -> none, tax with gross recomputed, tax removed, stale lock 409, plain line 422, unknown line 404; product, currency, net price and the configuration marker `snapshotId`/`hash` checked after every edit; a second test: 403 without `sales.quotes.manage` and 403 without `product_configurator.sessions.manage`, 404 for our quote read from another organization and from another tenant, for a quote and a line of another organization and for tax rates of another organization and another tenant, the line's commercial fields and the quote `updatedAt` unchanged afterwards)
- [x] Step 4 (API part): `GET /snapshots?orderId=` (optionally `ids`) and `?id=&orderId=`, with order-side RBAC; read model gains `lineId`; unit tests in `api/__tests__/snapshotsRoute.test.ts`; integration `TC-PCFG-038`, `-063` (order list and detail answer 404 from another organization and from another tenant, 400 `organization_scope_required` with all organizations selected; in the browser the order-only user sees the configured line on the order's Configurations tab and opens its snapshot page)
- [x] UI parts of steps 2-4: copy and "Configure again" with inline reset markers and the copy review; "Edit line details"; the configured-lines notice; the order tab, the "Configured" items column and the snapshot page opened from the order. Proved by unit tests and `TC-PCFG-046`, `-048`, `-057`, `-058`, `-063`, `-064`. `TC-PCFG-044` is written; on the local dev app it stops at `POST /api/sales/quotes/send` (no tenant email channel configured, 400) and its public accept step needs the app on its configured `APP_URL` origin, so it is proven only in an environment with both
- [x] Code review round 2: the line edit audit logs the line after the write in the `snapshotBefore` shape (`captureAfter`), proved through the real command bus (a name-only edit infers only `name`); bounded `GET /snapshots` reads for `ids` and `id` + `orderId` and for the order list (regression with 1,200 configured order lines in `api/__tests__/snapshotsRoute.test.ts`); the notice and the "Configured" cells reload on organization scope changes and the order cache is keyed by scope (tests single -> all and all -> single); line markers need a uuid `snapshotId` and accept JSON text; the cell shows a `Spinner` while loading; the notice's tab link turns back into text when the tab button goes away; a tax-rate retry answered after the dialog reloaded is dropped; `TC-PCFG-055` also refuses a line of another tenant on a readable home quote. Phase C UI specs re-run with the Phase D changes
- [x] Code review round 1: "Edit line details" opens for reps without `sales.settings.manage` (tax rates not read, current tax kept); a tax-rate server failure is a retryable inline error that keeps entered values; a 409 reloads the quote (fresh lock token) right away; `organization_scope_required` hides the notice and the Configured cell and shows a "select one organization" text on the order tab; the snapshot page shows the forbidden state on 403 and keeps the order breadcrumb and order wording in every state; truncated snapshot lists are completed from line markers; any feature type change resets the copied value; the line edit audit carries `snapshotBefore`; integration evidence for the new RBAC and scope boundaries (`TC-PCFG-055`, `-063`)

Phase D decisions:
- Mode resolution on open: `fromSnapshotId` without `mode`, or with `mode: 'duplicate'`, opens a copy; no snapshot with no mode or `new` opens a new session; everything else (`replace`, `duplicate` without a snapshot, `new` with a snapshot) answers 400 `mode_not_supported` before the quote is read.
- A copy opens on the LATEST published version of the snapshot's model, found through the snapshot's version (`modelId` is optional and must name the same model, otherwise 422 `snapshot_not_in_quote`). The snapshot must be in the selected organization and on this quote (422 `snapshot_not_in_quote` otherwise, also for an unknown id). A deleted model answers 404 `model_not_found`, a model without a published version 409 `no_published_version`, a currency change 409 `currency_mismatch`, as on a plain open. "Configure again" for a removed line is the same call: the snapshot still belongs to the quote.
- Selection migration reuses the evaluator's strict `normaliseSelections` on the target version, so a copy never stores a value the first `evaluate` would refuse. Reasons: a feature missing in the new version -> `dropped` (`feature_removed`); `not_an_option` -> `reset` (`option_removed`); `below_min`, `above_max`, `step` -> `reset` (`out_of_range`); `type` -> `reset` (`type_changed`, a refinement: the spec named three reasons). A feature whose type differs between the two versions is always `reset` with `type_changed`, even when the new type still accepts the old value (for example `choice` -> `color` with the same option values), so the rep reviews it. A number whose `unit` differs between the two versions is `reset` with `unit_changed` (m to mm would otherwise keep the number and change what it means). Values the source took from a default (in the snapshot's `settled` values, not in its intent, equal to the old default) are checked the same way, and are also `reset` when they are still valid but the new version settles them to another value: `default_changed` when the feature's declared default differs between the two versions, `rule_changed` when the declared default is the same and the target settle (a force rule) gives another value; a default that changed while a force rule keeps the same value is not reported. Known limitation, follow-up: a value a force rule set in the source is not compared, so when the new version drops that rule the copy can change it without a review; they are never added to the stored intent, so they stay defaults. Dropped and reset keys are removed from the stored intent, so the field takes its default or a force rule. Items carry `featureKey`, `label` (new version, old for dropped), `oldValue`, `oldDisplay` (option label in the old version), `oldUnit` (unit of a copied number in the old version, present only when it has one) and `reason`; `migration` also carries `fromVersion` and `toVersion` (`{ id, version }`), so the UI can say "removed in v4". The new value of a reset field is what the first evaluation settles to.
- `migration` is stored and returned only when something was dropped or reset (`kept` then lists the carried-over choices for the review); a copy on the same version, or one where every copied choice is still valid and no value taken from a default would change, has `migration: null` and goes straight to "Add to quote". So finalise needs `migrationAcknowledged` exactly when the copy review has something to show.
- The open answer adds `mode`, `sourceSnapshotId` and `migration` (null for a new session). `GET /sessions?id=` adds `sourceLineName`, the name of the quote line that carries the source snapshot (null when the line is gone, then the header falls back to the model title), so the "Copy of" header needs no snapshot read.
- `product_configurator.lines.update` dispatches `sales.quotes.lines.upsert` on the caller's own request, not a trusted one: the guard allows edits of a configured line that keep its protected fields, and the lock header (quote `updatedAt`) reaches `enforceSalesDocumentOptimisticLock` unchanged (stale -> 409 from sales). The body re-sends the stored `productId`, `currencyCode`, `quantity` and `unitPriceNet` (sales requires `quantity` on an upsert) and only the changed commercial fields; it never sends `taxAmount` or totals. Mutation guards run with resource kind `sales.quote` and the quote id, because the write changes the quote.
- Refinements of the `lines/update` contract: `comment: null` or `''` clears the comment (sales keeps the stored comment for a missing or null value, so `''` is sent); `taxRateId: null` removes the tax rate (`taxRate: 0`); the tax rate is read through `queryEngine` on `sales:sales_tax_rate` in the selected organization (404 `tax_rate_not_found`); 404 `line_not_found` for a line that is not on the quote; at least one field is required (400). The answer's `updatedAt` is the quote's new `updatedAt`, the next lock token. Discount `amount` is sent with `discountAmountBasis: 'line'` (quantity is 1, so unit and line agree). Invalid input is 400 `invalid_request` from the command as well as from the route, so other command bus callers get the same contract.
- The line edit audit entry carries `snapshotBefore` (`name`, `comment`, `discountPercent`, `discountAmount`, `taxRate` read through `queryEngine` in the selected organization by the command's `prepare`, only when the line is on the quote) and `snapshotAfter` (the same fields read again by `captureAfter` after the sales write). Both have one shape, so the changes the command bus infers list only the fields that really changed (a name-only edit records only `name`). The command stays not undoable; the sales line history keeps the full line.
- Sales keeps a stored unit gross while net and gross are both present (`documents.ts`: the tax service runs only when one of them is missing), so a tax change also sends `unitPriceGross` derived from the unchanged net and the new rate (half-up, 4 decimals). Line gross, tax and totals are still computed by sales (`TC-PCFG-055`: 100.00 net at 23 % -> 123.00 gross).
- `GET /snapshots` route metadata now requires only `product_configurator.snapshots.view`; the handler re-checks `sales.quotes.view` for `quoteId` and `id` alone, and `sales.orders.view` for `orderId` and `id` + `orderId`. Other combinations answer 400. `orderId` needs the order to be readable in the selected organization (404 `order_not_found`); its list holds the snapshots the order lines reference (`lineState: 'present'`), oldest first, capped at 500 with `truncated` like the quote list. `id` + `orderId` answers 404 `snapshot_not_found` unless a line of that order carries the snapshot. The read model gains `lineId` (the carrying line in the document asked for; null when removed), which the order items column uses to map rows.
- The snapshot page metadata needs only `product_configurator.snapshots.view` from Phase D on (the API enforces quote or order access); links from the order carry `?orderId=`.
- Sales UI coupling (no sales change, Q5): totals refresh through sales `emitSalesDocumentTotalsRefresh` (existing documented helper, client import); the order "Configured" column reads rows through sales `useOrderItemsInjectionContext` (the declared `orderItemColumns` host, as WMS does), a known coupling; the configured-lines notice opens the Configurations tab by clicking the sales tab button found by `data-tab-id` (there is no `?tab=` param) and renders the tab name as plain text while that button is not on the page (watched with a `MutationObserver` while the notice is shown, so the link also turns back into text if the button goes away). A sales change to any of these needs the widgets and their specs updated (recorded in the module `AGENTS.md`).
- "Edit line details": the tax rate select preselects the single tax rate matching the stored numeric rate, else "Keep the current tax (X %)". `GET /api/sales/tax-rates` needs `sales.settings.manage`, so the tab passes `canReadTaxRates` and the dialog reads the rates only with it; without it, or on a 403 anyway (`ForbiddenError` from `apiCall`), the select is disabled and the current tax kept. A 5xx or invalid tax-rate answer keeps the dialog usable with the current tax and shows "Could not load the tax rates" with Retry, which reloads only the rates (a still-untouched tax choice is re-preselected). On a 409 the dialog calls `onConflict` (emits the totals refresh, so the page re-reads the quote and passes the new `updatedAt`) in addition to the conflict bar.
- The copy review is a dialog listing only reset and dropped choices; a copy left `finalising` re-acknowledges on retry.
- Full-flow QA fix round (2026-11-09):
  - "Add another identical", "Configure again" and the "how to change a configured product" hint follow the same rule as "Add to quote" (`product_configurator.sessions.manage` and `sales.quotes.manage`), so a rep without quote edit rights is not offered a copy that ends with "someone who can edit this quote can finish it". Configurations in progress (Continue, Discard) and "Configure product" are unchanged.
  - "Edit line details" clears the discount value when the rep switches between % and Amount, so Save stays disabled until a value is entered for the new mode and a 10 % discount can no longer become €10.00 without typing.
  - Migration items carry `oldUnit` (additive, in the open answer, the stored `migration` and `GET /sessions`), so the copy review shows the copied number with the unit it had ("3 m" under Copied, as "2 m" under Now) and the reason text uses it too. A migration stored before this change has no `oldUnit` and shows the bare number.
- Truncated lists (more than 500 snapshots): the order "Configured" column reads the order lines (`GET /api/sales/order-lines`, 100 per page) for their configuration markers and fetches the snapshots missing from the list with `GET /snapshots?orderId=&ids=` (100 ids per call); the quote notice counts distinct marker snapshot ids on the quote lines (`GET /api/sales/quote-lines`). A marker is read only with a uuid `snapshotId` (a malformed one is skipped, not a failed batch), and a `configuration` answered as JSON text is parsed. The order tab keeps its "only the oldest N are listed" text. The "Configured" cache is keyed by order and organization scope version and drops expired entries on every read (30 s TTL); the notice and the cells reload when the organization selection changes, because the sales page keeps its widgets mounted. Known limitation: the marker read stops after 200 pages (20,000 lines) and the notice or cells then show their error state.
- Bounded snapshot reads: with `ids` (quote or order) and for `id` + `orderId`, the carrying lines are read by id (`quote_line_id` of each snapshot, order lines keep the quote line ids) within the document, at most 100 per query, so a completion batch costs the same on a document with 5,000 configured lines as on one with 5; only an unlinked snapshot (finalise stopped after the sales commit) falls back to reading all lines of the document. The order list without `ids` reads the order lines once, then the id and creation time of their snapshots, and loads in full only the oldest 500.
- The snapshot page opened from an order says "added {date}" (no "to the quote"), "Before discounts and tax." and "Summary on the order line".
- `TC-PCFG-044` sets a known acceptance token in the database, as `TC-SALES-039` does, because sending emails only the raw token; normal token issuance and delivery stay covered by the sales specs. UI specs sign in a `createUserWithFeatures` user with `signInWithToken(page, token)` (`__integration__/helpers/configuratorUi.ts`); cross-tenant specs create a tenant with `createForeignTenant` (`__integration__/helpers/users.ts`).

