import { syncFocusPlan } from './focusGuard'
import { syncCommitmentReminders } from './notifications'
import { reconcileRingAlarms } from './ringAlarm'

/**
 * Bring the phone's reminders, alarms and distraction guard in line with
 * commitments that were just loaded. Best-effort: nothing waits for it, and
 * a failure never reaches the screen.
 *
 * Args:
 *   commitments: as GET /commitments returned them.
 *   order: startNudgeFetch() from just before they were fetched.
 */
export function syncPhone(commitments, order) {
  syncCommitmentReminders(commitments, order)
  reconcileRingAlarms(commitments)
  syncFocusPlan()
}
