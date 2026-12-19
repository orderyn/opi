// `just release <version>`: bumps the three version files, commits and tags. It never pushes.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import {
  SEMVER,
  VERSION_PATHS,
  compareSemver,
  readVersion,
  writeVersion,
} from '../src/lib/versioning.ts'
import type { VersionFile } from '../src/lib/versioning.ts'

const git = (...args: string[]) =>
  execFileSync('git', args, { encoding: 'utf8' }).trim()
const fail = (message: string): never => {
  console.error(`release: ${message}`)
  process.exit(1)
}

const version = process.argv[2] ?? ''
if (!SEMVER.test(version)) fail(`"${version}" is not <major>.<minor>.<patch>`)
const tag = `v${version}`

if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'master')
  fail('not on master: releases are tagged on master')
if (git('status', '--porcelain') !== '')
  fail('the working tree is not clean: commit or stash first')
if (git('tag', '--list', tag) !== '') fail(`the tag ${tag} already exists`)

const files = Object.keys(VERSION_PATHS) as VersionFile[]
const texts = Object.fromEntries(
  files.map((f) => [f, readFileSync(VERSION_PATHS[f], 'utf8')]),
) as Record<VersionFile, string>
const current = readVersion('package.json', texts['package.json']) ?? ''
for (const f of files) {
  if (readVersion(f, texts[f]) !== current)
    fail(
      `${VERSION_PATHS[f]} does not match package.json (${current}): fix that first`,
    )
}

// The updater only offers a higher version. The very first tag may reuse the version that is already there.
const order = compareSemver(version, current)
if (order < 0) fail(`${version} is lower than the current ${current}`)

if (order > 0) {
  for (const f of files) {
    writeFileSync(VERSION_PATHS[f], writeVersion(f, texts[f], version))
  }
  // Cargo.lock records the package version too
  execFileSync(
    'cargo',
    ['update', '--workspace', '--manifest-path', 'src-tauri/Cargo.toml'],
    { stdio: 'inherit' },
  )
  git('add', ...Object.values(VERSION_PATHS), 'src-tauri/Cargo.lock')
  git('commit', '-m', `chore(release): ${tag}`)
}
git('tag', '-a', tag, '-m', `Opi ${tag}`)

console.log(
  `\nTagged ${tag}. Check it, then publish it with:\n\n  git push origin master ${tag}\n`,
)
