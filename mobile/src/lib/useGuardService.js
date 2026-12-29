import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { guardServiceStatus } from './focusGuard'

/**
 * What the guard's Android service is doing (ADR-0047). STARTING is the short
 * wait after the phone restarted it; STOPPED means it is switched on in
 * Accessibility but Android is not running it. BLOCKED means it runs, but the
 * phone kept its latest popup from appearing.
 */
export const GUARD_SERVICE = {
  OFF: 'off',
  STARTING: 'starting',
  RUNNING: 'running',
  STOPPED: 'stopped',
  BLOCKED: 'blocked',
}

/** Android normally has the service back within a second or two of the app opening. */
export const RESTART_GRACE_MS = 10_000

const RECHECK_MS = 1_000

/**
 * The guard service's state, re-read when the screen gains focus, when the
 * app returns to the front (coming back from Android settings doesn't
 * refocus), and every second while it is switched on but not running.
 *
 * @returns {{service: {state: string, popupBlockedAt: number}|null, refresh: () => Promise<void>}}
 *   service is null until first read
 */
export function useGuardService() {
  const [service, setService] = useState(null)
  const downSince = useRef(null)
  const timer = useRef(null)
  const mounted = useRef(true)

  const refresh = useCallback(async () => {
    const { enabled, running, popupBlockedAt } = await guardServiceStatus()
    if (!mounted.current) return
    clearTimeout(timer.current)
    if (!enabled || running) {
      downSince.current = null
      const on = popupBlockedAt > 0 ? GUARD_SERVICE.BLOCKED : GUARD_SERVICE.RUNNING
      setService({ state: enabled ? on : GUARD_SERVICE.OFF, popupBlockedAt })
      return
    }
    downSince.current ??= Date.now()
    const stopped = Date.now() - downSince.current >= RESTART_GRACE_MS
    setService({ state: stopped ? GUARD_SERVICE.STOPPED : GUARD_SERVICE.STARTING, popupBlockedAt })
    timer.current = setTimeout(refresh, RECHECK_MS)
  }, [])

  useFocusEffect(
    useCallback(() => {
      refresh()
    }, [refresh]),
  )

  useEffect(() => {
    mounted.current = true
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh()
    })
    return () => {
      mounted.current = false
      clearTimeout(timer.current)
      sub.remove()
    }
  }, [refresh])

  return { service, refresh }
}
