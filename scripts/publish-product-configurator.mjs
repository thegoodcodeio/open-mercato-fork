#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const USAGE = `Publish packages/product-configurator to GitHub Packages as @<owner>/product-configurator.

Usage: node scripts/publish-product-configurator.mjs [options]

  --version <semver>   Version to publish. Defaults to packages/product-configurator/package.json.
  --peer-range <range> Peer range for @open-mercato/core, ui, shared and ai-assistant. Defaults to the
                       workspace version plus prereleases of the next patch, e.g. \`^0.11.0 || >=0.11.1-0 <0.12.0\`.
  --tag <dist-tag>     Dist-tag to publish under (default: latest). Prereleases cannot use latest.
  --publish            Actually publish. Without it the script builds, packs and verifies only.
  --skip-build         Do not run yarn build:packages.
  --skip-checks        Do not run the package typecheck and tests.
  --help               Show this help.

The owner is read from the origin remote and must be the GitHub org or user that owns the package.
The token comes from GITHUB_PACKAGES_TOKEN, falling back to \`gh auth token\`. For gh, grant the scopes once:
  gh auth refresh -h github.com -s write:packages,read:packages

The monorepo manifest is never modified: the published manifest is written to a temporary directory.`

const REGISTRY = 'https://npm.pkg.github.com'
const PACKAGE_PATH = 'packages/product-configurator'
const WORKSPACE_PACKAGE_NAME = '@open-mercato/product-configurator'
const PEER_WORKSPACES = ['core', 'ui', 'shared', 'ai-assistant']
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/
const DIST_TAG_PATTERN = /^[A-Za-z][0-9A-Za-z._-]*$/

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')

class PublishError extends Error {}

function fail(message) {
  throw new PublishError(message)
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

function resolveRepository() {
  const originUrl = capture('git', ['remote', 'get-url', 'origin'])
  const match = originUrl?.match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/)
  if (!match) fail('cannot read the GitHub owner and repository from the origin remote')
  return { owner: match[1].toLowerCase(), repo: match[2] }
}

function resolveToken() {
  const token = process.env.GITHUB_PACKAGES_TOKEN || capture('gh', ['auth', 'token'])
  if (!token) fail('no token: set GITHUB_PACKAGES_TOKEN or log in with gh (gh auth login)')
  return token
}

function defaultPeerRange(workspaceVersion) {
  const [major, minor, patch] = workspaceVersion.split(/[-+]/)[0].split('.').map(Number)
  const nextBoundary = major === 0 ? `0.${minor + 1}.0` : `${major + 1}.0.0`
  return `^${major}.${minor}.${patch} || >=${major}.${minor}.${patch + 1}-0 <${nextBoundary}`
}

function buildPublishedManifest({ manifest, name, version, repository, peerRange }) {
  const peerRanges = Object.fromEntries(
    PEER_WORKSPACES.map((workspace) => {
      const workspaceManifest = readJson(join(rootDir, 'packages', workspace, 'package.json'))
      return [`@open-mercato/${workspace}`, peerRange ?? defaultPeerRange(workspaceManifest.version)]
    }),
  )
  const dependencies = Object.fromEntries(
    Object.entries(manifest.dependencies ?? {}).filter(([dependency]) => !(dependency in peerRanges)),
  )
  const { devDependencies: omittedDevDependencies, ...rest } = manifest
  return {
    ...rest,
    name,
    version,
    dependencies,
    peerDependencies: { ...manifest.peerDependencies, ...peerRanges },
    repository: {
      type: 'git',
      url: `https://github.com/${repository.owner}/${repository.repo}`,
      directory: PACKAGE_PATH,
    },
    publishConfig: { registry: REGISTRY, access: 'restricted' },
    files: ['dist', 'src'],
  }
}

function verifyTarball(tarballPath, expectedName) {
  const listing = capture('tar', ['-tzf', tarballPath])
  if (!listing) fail('cannot list the tarball')
  const entries = listing.split('\n')
  if (!entries.includes('package/dist/index.js')) fail('dist/index.js is missing from the tarball')
  if (!entries.some((entry) => entry.startsWith('package/src/'))) fail('src/ is missing from the tarball')
  const packedManifestText = capture('tar', ['-xzOf', tarballPath, 'package/package.json'])
  if (!packedManifestText) fail('cannot read package.json from the tarball')
  if (packedManifestText.includes('workspace:')) fail('the packed manifest still has workspace: references')
  if (JSON.parse(packedManifestText).name !== expectedName) fail('the packed manifest has an unexpected name')
  console.log(`Tarball verified: ${entries.length} entries`)
}

async function main() {
  const { values: options } = parseArgs({
    options: {
      version: { type: 'string' },
      tag: { type: 'string', default: 'latest' },
      'peer-range': { type: 'string' },
      publish: { type: 'boolean', default: false },
      'skip-build': { type: 'boolean', default: false },
      'skip-checks': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  })

  if (options.help) {
    console.log(USAGE)
    return
  }

  const packageDir = join(rootDir, PACKAGE_PATH)
  const manifest = readJson(join(packageDir, 'package.json'))
  const repository = resolveRepository()
  const publishedName = `@${repository.owner}/product-configurator`
  const version = options.version ?? manifest.version
  const tag = options.tag

  if (!SEMVER_PATTERN.test(version)) fail(`'${version}' is not a valid semver version`)
  if (!DIST_TAG_PATTERN.test(tag)) fail(`'${tag}' is not a valid dist-tag`)
  if (version.includes('-') && tag === 'latest') fail(`prerelease ${version} must use a dist-tag other than latest`)

  const commit = capture('git', ['rev-parse', '--short', 'HEAD'])
  const dirty = Boolean(capture('git', ['status', '--porcelain']))
  console.log(`Package: ${publishedName}@${version}  tag: ${tag}  commit: ${commit}${dirty ? ' (working tree has uncommitted changes)' : ''}`)
  console.log(options.publish ? 'Mode: publish' : 'Mode: dry run (add --publish to publish)')

  if (options.publish && dirty) fail('refusing to publish with uncommitted changes; commit or stash them first')

  if (!options['skip-build']) run('yarn', ['build:packages'])
  if (!options['skip-checks']) {
    run('yarn', ['workspace', WORKSPACE_PACKAGE_NAME, 'typecheck'])
    run('yarn', ['workspace', WORKSPACE_PACKAGE_NAME, 'test'])
  }

  const stagingDir = mkdtempSync(join(tmpdir(), 'product-configurator-publish-'))
  try {
    cpSync(join(packageDir, 'dist'), join(stagingDir, 'dist'), { recursive: true })
    cpSync(join(packageDir, 'src'), join(stagingDir, 'src'), { recursive: true })
    const publishedManifest = buildPublishedManifest({
      manifest,
      name: publishedName,
      version,
      repository,
      peerRange: options['peer-range'],
    })
    writeFileSync(join(stagingDir, 'package.json'), `${JSON.stringify(publishedManifest, null, 2)}\n`)
    console.log(JSON.stringify({
      name: publishedManifest.name,
      version: publishedManifest.version,
      dependencies: publishedManifest.dependencies,
      peerDependencies: publishedManifest.peerDependencies,
      publishConfig: publishedManifest.publishConfig,
    }, null, 2))

    const packResult = spawnSync('npm', ['pack', '--pack-destination', stagingDir], {
      cwd: stagingDir,
      encoding: 'utf8',
    })
    if (packResult.status !== 0) fail(`npm pack failed:\n${packResult.stderr}`)
    const tarballPath = join(stagingDir, packResult.stdout.trim().split('\n').pop())
    verifyTarball(tarballPath, publishedName)

    if (!options.publish) {
      console.log(`Dry run complete. Would publish ${publishedName}@${version} under tag ${tag}.`)
      return
    }

    const npmrcPath = join(stagingDir, '.npmrc')
    writeFileSync(
      npmrcPath,
      `@${repository.owner}:registry=${REGISTRY}\n//npm.pkg.github.com/:_authToken=${resolveToken()}\n`,
      { mode: 0o600 },
    )

    const existing = spawnSync('npm', ['view', `${publishedName}@${version}`, 'version', '--userconfig', npmrcPath], {
      cwd: stagingDir,
      encoding: 'utf8',
    })
    if (existing.status === 0) {
      console.log(`${publishedName}@${version} is already published; nothing to do`)
      return
    }

    const publishResult = spawnSync(
      'npm',
      ['publish', tarballPath, '--tag', tag, '--userconfig', npmrcPath],
      { cwd: stagingDir, stdio: 'inherit' },
    )
    if (publishResult.status !== 0) {
      fail('npm publish failed. For 401/403 grant the token scopes: gh auth refresh -h github.com -s write:packages,read:packages (and authorize the token for the org SSO)')
    }
    console.log(`Published ${publishedName}@${version} under tag ${tag}`)
  } finally {
    rmSync(stagingDir, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(`error: ${error.message}`)
  process.exitCode = 1
})
