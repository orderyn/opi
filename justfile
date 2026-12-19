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

# Build the Windows installers (NSIS and MSI) into src-tauri/target/release/bundle
build:
    bun tauri build
