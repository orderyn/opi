/** Puts the `dark` class on <html> while the system is dark, and keeps it in sync. */
export function followSystemTheme(): void {
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const apply = () =>
    document.documentElement.classList.toggle('dark', media.matches)
  apply()
  media.addEventListener('change', apply)
}
