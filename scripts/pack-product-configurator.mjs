#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const USAGE = `Pack packages/product-configurator as a tarball that a standalone Open Mercato app installs by path.

Usage: node scripts/pack-product-configurator.mjs --out <dir> [options]

  --out <dir>          Where to write the tarball, e.g. <on-level-om>/vendor/product-configurator. Required.
  --allow-dirty        Pack a working tree with uncommitted changes (the version gets a .dirty suffix).
  --skip-checks        Do not run the package typecheck and tests.
  --help               Show this help.

The version is <core version>-cpq.<short commit hash>, e.g. 0.11.0-cpq.3d85641, so every source commit
gives a new file name. The monorepo manifest is never modified: the packed manifest is written to a
temporary directory.`

const PACKAGE_PATH = 'packages/product-configurator'
const WORKSPACE_PACKAGE_NAME = '@open-mercato/product-configurator'
const PACKED_NAME = '@thegoodcodeio/product-configurator'
const SOURCE_REPOSITORY = 'https://github.com/thegoodcodeio/open-mercato-fork'
// Workspaces the app installs itself: peers in the packed manifest, never bundled dependencies.
const PEER_WORKSPACES = ['core', 'ui', 'shared', 'ai-assistant']

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const packageDir = join(rootDir, PACKAGE_PATH)

class PackError extends Error {}

function fail(message) {
  throw new PackError(message)
}

function capture(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: rootDir, encoding: 'utf8', ...options })
  if (result.status !== 0) return null
  return result.stdout.trim()
}

function run(command, args, options = {}) {
  console.log(`$ ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, { cwd: rootDir, stdio: 'inherit', ...options })
  if (result.status !== 0) fail(`${command} ${args.join(' ')} exited with ${result.status ?? result.signal}`)
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function workspaceVersion(workspace) {
  return readJson(join(rootDir, 'packages', workspace, 'package.json')).version
}

// `^0.11.0 || >=0.11.1-0 <0.12.0`: the release line plus prereleases (e.g. develop builds) of later patches.
function peerRange(version) {
  const [major, minor, patch] = version.split(/[-+]/)[0].split('.').map(Number)
  const nextBoundary = major === 0 ? `0.${minor + 1}.0` : `${major + 1}.0.0`
  return `^${major}.${minor}.${patch} || >=${major}.${minor}.${patch + 1}-0 <${nextBoundary}`
}

function buildPackedManifest(manifest, version) {
  const peers = Object.fromEntries(
    PEER_WORKSPACES.map((workspace) => [`@open-mercato/${workspace}`, peerRange(workspaceVersion(workspace))]),
  )
  const dependencies = Object.fromEntries(
    Object.entries(manifest.dependencies ?? {}).filter(([dependency]) => !(dependency in peers)),
  )
  // Never published: drop the registry settings; `repository` points at the fork that holds the source.
  const { devDependencies: omittedDevDependencies, publishConfig: omittedPublishConfig, ...rest } = manifest
  return {
    ...rest,
    name: PACKED_NAME,
    version,
    private: true,
    dependencies,
    peerDependencies: { ...manifest.peerDependencies, ...peers },
    repository: { type: 'git', url: SOURCE_REPOSITORY, directory: PACKAGE_PATH },
    files: ['dist', 'src'],
  }
}

function verifyTarball(tarballPath) {
  const listing = capture('tar', ['-tzf', tarballPath])
  if (!listing) fail('cannot list the tarball')
  const entries = listing.split('\n')
  const expectEntry = (entry, why) => {
    if (!entries.includes(entry)) fail(`${entry.replace(/^package\//, '')} is missing from the tarball${why ? `: ${why}` : ''}`)
  }
  expectEntry('package/dist/index.js')
  expectEntry('package/dist/generated/entities.ids.generated.js', 'the app could not register the module entities')
  if (!entries.some((entry) => entry.startsWith('package/src/'))) fail('src/ is missing from the tarball')
  if (entries.some((entry) => entry.startsWith('package/dist/') && entry.includes('/__integration__/'))) {
    fail('dist/ contains __integration__ specs')
  }
  const packedManifest = capture('tar', ['-xzOf', tarballPath, 'package/package.json'])
  if (!packedManifest) fail('cannot read package.json from the tarball')
  if (packedManifest.includes('workspace:')) fail('the packed manifest still has workspace: references')
  console.log(`Tarball verified: ${entries.length} entries`)
}

function main() {
  const { values: options } = parseArgs({
    options: {
      out: { type: 'string' },
      'allow-dirty': { type: 'boolean', default: false },
      'skip-checks': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  })

  if (options.help) {
    console.log(USAGE)
    return
  }
  if (!options.out) fail('--out <dir> is required (see --help)')

  const commit = capture('git', ['rev-parse', '--short', 'HEAD'])
  if (!commit) fail('cannot read the current commit')
  const dirty = Boolean(capture('git', ['status', '--porcelain']))
  if (dirty && !options['allow-dirty']) {
    fail('the working tree has uncommitted changes; commit them first, or pass --allow-dirty for a test build')
  }
  const version = `${workspaceVersion('core').split(/[-+]/)[0]}-cpq.${commit}${dirty ? '.dirty' : ''}`
  console.log(`Packing ${PACKED_NAME}@${version}`)

  run('yarn', ['build:packages'])
  // `yarn generate` writes packages/product-configurator/generated only while the app enables the module;
  // standalone apps read the entity ids from its dist/generated build.
  run('yarn', ['generate'], { env: { ...process.env, OM_ENABLE_PRODUCT_CONFIGURATOR: 'true' } })
  if (!existsSync(join(packageDir, 'generated', 'entities.ids.generated.ts'))) {
    fail(`yarn generate did not write ${PACKAGE_PATH}/generated/entities.ids.generated.ts`)
  }
  // Build the package directly: turbo's cache key does not cover the gitignored generated/ folder.
  run('yarn', ['workspace', WORKSPACE_PACKAGE_NAME, 'build'])

  if (!options['skip-checks']) {
    run('yarn', ['workspace', WORKSPACE_PACKAGE_NAME, 'typecheck'])
    run('yarn', ['workspace', WORKSPACE_PACKAGE_NAME, 'test'])
  }

  const stagingDir = mkdtempSync(join(tmpdir(), 'product-configurator-pack-'))
  try {
    cpSync(join(packageDir, 'dist'), join(stagingDir, 'dist'), { recursive: true })
    cpSync(join(packageDir, 'src'), join(stagingDir, 'src'), { recursive: true })
    const manifest = buildPackedManifest(readJson(join(packageDir, 'package.json')), version)
    writeFileSync(join(stagingDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)

    const packResult = spawnSync('npm', ['pack', '--pack-destination', stagingDir], { cwd: stagingDir, encoding: 'utf8' })
    if (packResult.status !== 0) fail(`npm pack failed:\n${packResult.stderr}`)
    const tarballPath = join(stagingDir, packResult.stdout.trim().split('\n').pop())
    verifyTarball(tarballPath)

    const outDir = resolve(options.out)
    const outPath = join(outDir, basename(tarballPath))
    if (existsSync(outPath)) fail(`${outPath} already exists; yarn.lock pins its checksum, so never overwrite it`)
    mkdirSync(outDir, { recursive: true })
    copyFileSync(tarballPath, outPath)
    console.log(`Wrote ${outPath}`)
    console.log(`Next, in the app: point "${PACKED_NAME}" in package.json at this file and run yarn install.`)
  } finally {
    rmSync(stagingDir, { recursive: true, force: true })
  }
}

try {
  main()
} catch (error) {
  console.error(`error: ${error.message}`)
  process.exitCode = 1
}
