import { useCallback, useState } from 'react'
import { useFocusEffect } from '@react-navigation/native'
import { getTodayCalendarEvents, listCommitments } from '../api'
import { syncPhone } from './phoneSync'
import { pickSuggestions } from './suggestions'
import { startNudgeFetch } from './taskNudgesConfig'

/**
 * What the Focus tab may offer to type, loaded each time it gains focus.
 * They are only a convenience, so a failure leaves them out without a word.
 * The commitments also refresh the phone's reminders and guard, as on Today.
 *
 * Returns:
 *   pickSuggestions()'s list; [] until loaded.
 */
export function useSuggestions() {
  const [suggestions, setSuggestions] = useState([])

  const load = useCallback(async () => {
    const order = startNudgeFetch()
    const [commitments, events] = await Promise.all([
      listCommitments().catch(() => null),
      getTodayCalendarEvents().catch(() => null),
    ])
    if (commitments) syncPhone(commitments, order)
    setSuggestions(pickSuggestions(commitments ?? [], events ?? [], new Date()))
  }, [])

  useFocusEffect(
    useCallback(() => {
      load()
    }, [load]),
  )
  return suggestions
}
