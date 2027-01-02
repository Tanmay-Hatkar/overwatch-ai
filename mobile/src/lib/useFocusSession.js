import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { getSession, needsAnswer, phaseOf } from './focusSession'
import { onTaskNudgesChanged } from './taskNudges'

const TICK_MS = 1000

/**
 * The session the phone is keeping (ADR-0054), for the Focus tab. Read again
 * when the tab gains focus, when the app returns to the front and when a
 * notification button or the clock changed it, since all of that happens
 * natively, with or without the app.
 *
 * Args:
 *   onQuestionWaiting: called when the app returns to the front and "Did you
 *     do it?" is waiting for an answer.
 *
 * Returns:
 *   {
 *     session: see lib/focusSession.js; undefined until first read, null for none,
 *     phase: phaseOf(session, now),
 *     now: ticks every second while the clock runs,
 *     apply(call): show the session that `call()` resolves to; resolves to it.
 *       While one is under way, another is ignored and resolves to undefined,
 *   }
 */
export function useFocusSession(onQuestionWaiting) {
  const [session, setSession] = useState(undefined)
  const [now, setNow] = useState(() => new Date())
  const busy = useRef(false)
  const reads = useRef(0)
  const waiting = useRef(onQuestionWaiting)
  waiting.current = onQuestionWaiting

  const show = useCallback((next) => {
    setNow(new Date())
    setSession(next)
  }, [])

  // A read that began before a change was made must not bring the old session back.
  const read = useCallback(async () => {
    const id = (reads.current += 1)
    const next = await getSession()
    if (id === reads.current && !busy.current) show(next)
    return next
  }, [show])

  const apply = useCallback(
    async (call) => {
      if (busy.current) return undefined
      busy.current = true
      try {
        const next = await call()
        reads.current += 1
        show(next)
        return next
      } finally {
        busy.current = false
      }
    },
    [show],
  )

  useFocusEffect(
    useCallback(() => {
      read()
    }, [read]),
  )

  useEffect(() => onTaskNudgesChanged(read), [read])

  useEffect(() => {
    const sub = AppState.addEventListener('change', async (state) => {
      if (state !== 'active') return
      if (needsAnswer(await read(), new Date())) waiting.current?.()
    })
    return () => sub.remove()
  }, [read])

  const ticking = session?.phase === 'running'
  useEffect(() => {
    if (!ticking) return undefined
    const id = setInterval(() => setNow(new Date()), TICK_MS)
    return () => clearInterval(id)
  }, [ticking])

  return { session, phase: phaseOf(session, now), now, apply }
}
