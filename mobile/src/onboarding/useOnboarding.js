import { useCallback, useEffect, useState } from 'react'
import { hasSeenOnboarding, markOnboardingSeen } from './onboardingStore'

/**
 * useOnboarding — whether the first-run walkthrough is open (ADR-0032).
 *
 * Opens it once, on first mount, when this device hasn't seen it yet.
 * Closing it (finish, skip, or the example button) remembers that, and
 * `replay()` opens it again on demand from "How it works".
 *
 * Returns:
 *   { visible, close, replay } — `close` hides it and records it as seen.
 */
export function useOnboarding() {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    let cancelled = false
    hasSeenOnboarding().then((seen) => {
      if (!cancelled && !seen) setVisible(true)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const close = useCallback(() => {
    setVisible(false)
    markOnboardingSeen()
  }, [])

  const replay = useCallback(() => setVisible(true), [])

  return { visible, close, replay }
}
