import { glob } from 'glob'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildPackage } from '../../scripts/build-package.mjs'

const packageDir = dirname(fileURLToPath(import.meta.url))

await buildPackage(packageDir, {
  name: 'product-configurator',
  // Playwright specs are app-level tests: keep them in src/, never in dist/.
  extraIgnore: ['**/__integration__/**'],
  // Also removes outputs of sources that are now ignored, e.g. old __integration__ builds.
  clearDist: true,
})

// A standalone app reads the entity ids and fields of an installed package from
// dist/generated (see the CLI's entity-ids generator), so ship them like core does.
// `generated/` is written by the monorepo's `yarn generate` while the module is enabled
// (OM_ENABLE_PRODUCT_CONFIGURATOR=true); scripts/pack-product-configurator.mjs runs it.
const generatedEntryPoints = await glob('generated/**/*.{ts,tsx}', {
  cwd: packageDir,
  ignore: ['**/__tests__/**', '**/*.test.ts', '**/*.test.tsx'],
  absolute: true,
})

if (generatedEntryPoints.length > 0) {
  await buildPackage(packageDir, {
    name: 'product-configurator:generated',
    entryPoints: generatedEntryPoints,
    outbase: 'generated',
    outdir: 'dist/generated',
    clearDist: true,
  })
}
