/**
 * notifications.android.test.js — on Android the native task nudges
 * (ADR-0044) take over: no expo-notifications reminders or stale checks are
 * scheduled, anything scheduled before is cancelled, and the commitments go
 * to the native planner, which covers tasks with no time.
 */
import { describe, it, expect, jest } from '@jest/globals'

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }))
jest.mock('expo-notifications', () => ({
  scheduleNotificationAsync: jest.fn(() => Promise.resolve('id')),
  cancelAllScheduledNotificationsAsync: jest.fn(() => Promise.resolve()),
  SchedulableTriggerInputTypes: { DATE: 'date' },
}))
jest.mock('../api', () => ({ updateCommitment: jest.fn(), listCommitments: jest.fn() }))
jest.mock('./apiBase', () => ({ apiBase: () => '' }))

import * as Notifications from 'expo-notifications'
import TaskNudges from '../../modules/task-nudges'
import { syncCommitmentReminders } from './notifications'

describe('syncCommitmentReminders on Android', () => {
  it('hands every commitment, timed or not, to the native task nudges', async () => {
    const commitments = [
      { id: 'xyz', text: 'XYZ', status: 'open', due_at: null, updated_at: new Date().toISOString() },
      { id: 'mtg', text: 'Meeting', status: 'open', due_at: new Date(Date.now() + 3600e3).toISOString() },
    ]
    await syncCommitmentReminders(commitments)

    expect(Notifications.cancelAllScheduledNotificationsAsync).toHaveBeenCalled()
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled()
    expect(JSON.parse(TaskNudges.sync.mock.calls[0][0]).map((c) => c.id)).toEqual(['xyz', 'mtg'])
  })
})
