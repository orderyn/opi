// Run by release.yml before building: the tag, the three versions and the updater key must all be in order.
import { readFileSync } from 'node:fs'
import {
  VERSION_PATHS,
  checkVersions,
  pubkeyProblem,
  readVersion,
} from '../src/lib/versioning.ts'
import type { VersionFile } from '../src/lib/versioning.ts'

const tag = process.argv[2] ?? ''
const files = Object.keys(VERSION_PATHS) as VersionFile[]
const versions = Object.fromEntries(
  files.map((f) => [f, readVersion(f, readFileSync(VERSION_PATHS[f], 'utf8'))]),
) as Record<VersionFile, string | null>

const problems = checkVersions(tag, versions)
const key = pubkeyProblem(
  readFileSync(VERSION_PATHS['tauri.conf.json'], 'utf8'),
)
if (key) problems.push(key)

if (problems.length > 0) {
  for (const p of problems) console.error(`::error::${p}`)
  process.exit(1)
}
console.log(`${tag}: versions match and the updater key is set.`)
