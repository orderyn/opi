set windows-shell := ["powershell.exe", "-NoLogo", "-Command"]

manifest := "src-tauri/Cargo.toml"

# List the recipes
default:
    @just --list

# Install the JS dependencies exactly as locked
install:
    bun install --frozen-lockfile

# Open Opi in a window with hot reload (Vite on port 1420 + the Rust shell)
dev:
    bun tauri dev

# Prettier check, ESLint, tsc and vitest: what CI runs for the frontend
check:
    bun run format:check
    bun run lint
    bun run typecheck
    bun run test

# rustfmt, clippy and cargo test: what CI runs for the Rust side
check-rust:
    cargo fmt --check --manifest-path {{manifest}}
    cargo clippy --manifest-path {{manifest}} --all-targets -- -D warnings
    cargo test --manifest-path {{manifest}}

# Unit tests, frontend and Rust
test:
    bun run test
    cargo test --manifest-path {{manifest}}

# ESLint and clippy
lint:
    bun run lint
    cargo clippy --manifest-path {{manifest}} --all-targets -- -D warnings

# Build the Windows installers (NSIS and MSI) into src-tauri/target/release/bundle. Unsigned and without update
# artifacts: the real release is built by CI, which has the signing key.
build:
    bun tauri build --config src-tauri/tauri.local.conf.json

# Bump the three versions, commit and tag (does not push), e.g. just release 0.1.1
release version:
    bun scripts/release.ts {{version}}
