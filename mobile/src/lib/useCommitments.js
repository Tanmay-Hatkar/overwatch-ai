import { useCallback, useEffect, useState } from 'react'
import { Alert } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { createCommitment, deleteCommitment, getTodayCalendarEvents, listCommitments, updateCommitment } from '../api'
import { movesOnWhenDone, reopenChanges } from './dayTasks'
import { syncFocusPlan } from './focusGuard'
import { syncCommitmentReminders } from './notifications'
import { logDelete, logEdit, logToggle } from './planLog'
import { reconcileRingAlarms } from './ringAlarm'
import { onTaskNudgesChanged, refreshTaskNudges, reopenTask, stopTaskTimer } from './taskNudges'
import { startNudgeFetch } from './taskNudgesConfig'
import { planProps } from './usageEvents'
import { track } from './usageLog'

/**
 * The user's commitments and today's calendar events, with the changes a
 * screen can make to them. Today and Upcoming share it, so ticking, editing
 * or moving a task does the same thing on both, including the phone's
 * reminders and guard plan.
 *
 * Loads whenever the screen gains focus, and when a task nudge's answer
 * changed the plan (ADR-0044).
 *
 * Args:
 *   screen: 'today' | 'upcoming', for the usage log.
 *
 * Returns:
 *   {
 *     commitments, events, loading, refreshing,
 *     asking: follow-ups just finished that have a question (ADR-0049),
 *     load(), refresh(), remove(commitment, now),
 *     toggle(commitment): resolves true once saved. Only the status and
 *       updated_at change here; load() shows a repeating task's next day,
 *     save(editing, fields, source): create (editing null) or update;
 *       resolves true once saved,
 *     turnOff(alarm): drop an alarm (ADR-0050), so a daily one stops for good,
 *     stopAsking(id),
 *   }
 *   Every change shows an alert if it fails, and none of them throws.
 */
export function useCommitments(screen) {
  const [commitments, setCommitments] = useState([])
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [asking, setAsking] = useState([])

  // Calendar events are context, not the plan: a failure (offline, Google
  // down) just leaves them off the timeline, with no alert.
  const loadEvents = useCallback(async () => {
    try {
      setEvents((await getTodayCalendarEvents()) ?? [])
    } catch {
      setEvents([])
    }
  }, [])

  const load = useCallback(async () => {
    loadEvents()
    const order = startNudgeFetch()
    try {
      const data = await listCommitments()
      setCommitments(data)
      // Reconcile the OS notification schedule with whatever's actually
      // in the list now -- best-effort, never blocks the UI on failure.
      syncCommitmentReminders(data, order)
      reconcileRingAlarms(data)
      syncFocusPlan()
    } catch (err) {
      Alert.alert('Could not load todos', err.message || 'Try again.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [loadEvents])

  // Refetch every time this screen regains focus, not just on mount --
  // commitments created via ChatScreen need to show up on the way back.
  useFocusEffect(
    useCallback(() => {
      load()
    }, [load]),
  )

  // A Done / Drop / Start answered on a task nudge (ADR-0044), or the
  // background refresh, changed the plan: show it.
  useEffect(() => onTaskNudgesChanged(() => load()), [load])

  async function refresh() {
    setRefreshing(true)
    await load()
  }

  function stopAsking(id) {
    setAsking((prev) => prev.filter((c) => c.id !== id))
  }

  async function toggle(commitment) {
    const newStatus = commitment.status === 'done' ? 'open' : 'done'
    logToggle(commitment, newStatus, screen)
    setCommitments((prev) => prev.map((c) => (c.id === commitment.id ? { ...c, status: newStatus, updated_at: new Date().toISOString() } : c)))
    // Finishing a day task or a repeating one moved it on (ADR-0049), so unticking puts it back.
    const changes = newStatus === 'open' && movesOnWhenDone(commitment) ? reopenChanges(commitment) : { status: newStatus }
    stopAsking(commitment.id)
    try {
      const updated = await updateCommitment(commitment.id, changes)
      if (updated?.follow_up_questions?.length) setAsking((prev) => [...prev, updated])
      if (newStatus === 'done') stopTaskTimer(commitment.id, 'done')
      else await reopenTask(commitment.id)
      refreshTaskNudges()
      syncFocusPlan()
      return true
    } catch (err) {
      Alert.alert("Couldn't update", err.message || 'Try again.')
      load()
      return false
    }
  }

  async function remove(commitment, now) {
    stopAsking(commitment.id)
    setCommitments((prev) => prev.filter((c) => c.id !== commitment.id))
    logDelete(commitment, now)
    try {
      await deleteCommitment(commitment.id)
      stopTaskTimer(commitment.id, 'deleted')
      refreshTaskNudges()
      syncFocusPlan()
    } catch (err) {
      Alert.alert("Couldn't delete", err.message || 'Try again.')
      load()
    }
  }

  async function turnOff(alarm) {
    try {
      await updateCommitment(alarm.id, { status: 'abandoned' })
      track('plan_changed', { commitment_id: alarm.id, source: 'manual', fields: 'status', status: 'abandoned' })
      await stopTaskTimer(alarm.id, 'dropped')
      await load()
    } catch (err) {
      Alert.alert("Couldn't turn it off", err.message || 'Try again.')
    }
  }

  async function save(editing, fields, source = 'manual') {
    try {
      if (editing) {
        await updateCommitment(editing.id, fields)
        logEdit(editing, fields, source)
      } else {
        const created = await createCommitment(fields)
        track('plan_created', { ...planProps(created ?? fields), source: 'manual' })
      }
      await load()
      return true
    } catch (err) {
      Alert.alert("Couldn't save", err.message || 'Try again.')
      return false
    }
  }

  return { commitments, events, loading, refreshing, asking, load, refresh, toggle, remove, turnOff, save, stopAsking }
}
