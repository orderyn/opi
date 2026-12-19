import { useEffect, useState } from 'react'
import { getVersion } from '@tauri-apps/api/app'
import { readAutoCheck, writeAutoCheck } from './store'

/** The version of this build, or "dev" outside the Opi window. */
export function useAppVersion(): string {
  const [version, setVersion] = useState('…')
  useEffect(() => {
    getVersion().then(setVersion, () => setVersion('dev'))
  }, [])
  return version
}

/** "Check for updates automatically", remembered between runs. */
export function useAutoCheck(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => readAutoCheck(localStorage))
  return [
    on,
    (next) => {
      writeAutoCheck(localStorage, next)
      setOn(next)
    },
  ]
}
