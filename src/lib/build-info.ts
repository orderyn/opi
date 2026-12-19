/** What was built: shown in About. Tests and plain `vite` runs outside a define-aware build say "dev". */
export const BUILD_INFO = {
  commit: typeof __OPI_COMMIT__ === 'string' ? __OPI_COMMIT__ : 'dev',
  date: typeof __OPI_BUILD_DATE__ === 'string' ? __OPI_BUILD_DATE__ : 'dev',
}
