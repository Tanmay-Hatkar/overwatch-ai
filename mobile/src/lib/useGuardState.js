import { useCallback, useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { listFocusTargets } from '../api'
import { androidTargets, hasConsent, isFocusGuardSupported } from './focusGuard'
import { blockers } from './guardReadiness'
import { GUARD_SERVICE, useGuardService } from './useGuardService'

/**
 * The guard's setup state, re-read when the screen gains focus and when the app
 * returns to the front (coming back from Android settings doesn't refocus).
 *
 * @returns {{state: object|null, refresh: () => Promise<void>}} state is
 *   {consent, appCount}, or null until loaded or if unsupported
 */
export function useGuardState() {
  const [state, setState] = useState(null)

  const refresh = useCallback(async () => {
    if (!isFocusGuardSupported()) return
    const [consent, appCount] = await Promise.all([
      hasConsent(),
      listFocusTargets().then(
        (targets) => androidTargets(targets).length,
        () => null, // offline: keep the last known count, never claim the list is empty
      ),
    ])
    setState((prev) => ({ consent, appCount: appCount ?? prev?.appCount ?? null }))
  }, [])

  useFocusEffect(
    useCallback(() => {
      refresh()
    }, [refresh]),
  )

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh()
    })
    return () => sub.remove()
  }, [refresh])

  return { state, refresh }
}

/**
 * What keeps the popup from showing, in short, for a screen that only wants
 * to point at the setup on Today (GuardStatusCard says it in full).
 *
 * @returns {'consent'|'setup'|null} 'consent': the disclosure comes first;
 *   'setup': something on Today's card needs doing; null when it works, can't
 *   be told yet, or the phone has no guard
 */
export function useGuardProblem() {
  const { state } = useGuardState()
  const { service } = useGuardService()
  if (!state || !service) return null
  if (!state.consent) return 'consent'
  const missing = blockers({ ...state, serviceOn: service.state !== GUARD_SERVICE.OFF })
  const notWorking = [GUARD_SERVICE.STOPPED, GUARD_SERVICE.BLOCKED].includes(service.state)
  return missing.length || notWorking ? 'setup' : null
}
