import { useEffect, useState } from 'react'

// How often the Today screen re-reads the clock, so "35 min left" and the
// now line keep moving while the screen stays open.
export const NOW_TICK_MS = 30 * 1000

/**
 * The current time, refreshed every `tickMs`.
 *
 * @param {number} tickMs - refresh interval in milliseconds
 * @returns {Date}
 */
export function useNow(tickMs = NOW_TICK_MS) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), tickMs)
    return () => clearInterval(id)
  }, [tickMs])
  return now
}
