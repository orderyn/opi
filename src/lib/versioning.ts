/**
 * The version lives in three files that must always match (DESIGN.md 6.2). This is the pure part of
 * `just release` and of the release workflow's check; the scripts in `scripts/` do the file and git work.
 */

export const SEMVER = /^\d+\.\d+\.\d+$/

export type VersionFile = 'package.json' | 'tauri.conf.json' | 'Cargo.toml'

export const VERSION_PATHS: Record<VersionFile, string> = {
  'package.json': 'package.json',
  'tauri.conf.json': 'src-tauri/tauri.conf.json',
  'Cargo.toml': 'src-tauri/Cargo.toml',
}

/** The first `"version": "x"` of a JSON file, or the first `version = "x"` line of Cargo.toml (the package). */
const PATTERNS: Record<VersionFile, RegExp> = {
  'package.json': /("version"\s*:\s*")([^"]+)(")/,
  'tauri.conf.json': /("version"\s*:\s*")([^"]+)(")/,
  'Cargo.toml': /^(version\s*=\s*")([^"]+)(")/m,
}

export function readVersion(file: VersionFile, text: string): string | null {
  return PATTERNS[file].exec(text)?.[2] ?? null
}

/** Replaces the version and leaves every other byte of the file as it was. */
export function writeVersion(
  file: VersionFile,
  text: string,
  version: string,
): string {
  if (!PATTERNS[file].test(text)) {
    throw new Error(`${VERSION_PATHS[file]} has no version to replace`)
  }
  return text.replace(PATTERNS[file], `$1${version}$3`)
}

/** Negative when a is older than b. Both must be `major.minor.patch`. */
export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i]
  }
  return 0
}

/** What is wrong with the version files for a tag like `v0.1.1`; empty when the release can go ahead. */
export function checkVersions(
  tag: string,
  versions: Record<VersionFile, string | null>,
): string[] {
  const problems: string[] = []
  const wanted = tag.replace(/^v/, '')
  if (!tag.startsWith('v') || !SEMVER.test(wanted)) {
    problems.push(`The tag "${tag}" is not v<major>.<minor>.<patch>.`)
    return problems
  }
  for (const [file, found] of Object.entries(versions)) {
    if (found !== wanted) {
      problems.push(
        `${VERSION_PATHS[file as VersionFile]} says ${found ?? 'nothing'}, the tag says ${wanted}.`,
      )
    }
  }
  return problems
}

/** The updater's public key is still the placeholder from the repository (or missing). */
export const PUBKEY_PLACEHOLDER =
  'REPLACE_WITH_THE_PUBLIC_KEY_FROM_tauri_signer_generate'

export function pubkeyProblem(tauriConf: string): string | null {
  const key = /"pubkey"\s*:\s*"([^"]*)"/.exec(tauriConf)?.[1]
  if (!key || key === PUBKEY_PLACEHOLDER) {
    return 'plugins.updater.pubkey in src-tauri/tauri.conf.json is not set: generate the signing key (README, "Releases and updates") and put the public key there.'
  }
  return null
}
