/**
 * notifications.android.test.js — on Android the native task nudges
 * (ADR-0044) take over: no expo-notifications reminders or stale checks are
 * scheduled, anything scheduled before is cancelled, and the commitments go
 * to the native planner, which covers tasks with no time.
 */
import { beforeEach, describe, it, expect, jest } from '@jest/globals'

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }))
jest.mock('expo-notifications', () => ({
  scheduleNotificationAsync: jest.fn(() => Promise.resolve('id')),
  cancelAllScheduledNotificationsAsync: jest.fn(() => Promise.resolve()),
  SchedulableTriggerInputTypes: { DATE: 'date' },
}))
jest.mock('../api', () => ({
  updateCommitment: jest.fn(),
  listCommitments: jest.fn(),
  getFocusToday: jest.fn(() => Promise.resolve({ day: '2026-12-28', blocks: [], targets: [] })),
}))
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn((key) => Promise.resolve(key === 'ow.focusGuard.consent' ? '1' : null)),
}))
jest.mock('../../modules/focus-guard', () => ({
  __esModule: true,
  default: { setPlan: jest.fn(() => Promise.resolve()) },
}))
jest.mock('./apiBase', () => ({ apiBase: () => '' }))

import * as Notifications from 'expo-notifications'
import FocusGuard from '../../modules/focus-guard'
import TaskNudges from '../../modules/task-nudges'
import { listCommitments, updateCommitment } from '../api'
import { clearTaskNudges, taskNudgesSession } from './taskNudgesConfig'
import { applyReminderAction, syncCommitmentReminders } from './notifications'

beforeEach(() => jest.clearAllMocks())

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

describe('syncCommitmentReminders after a sign-out', () => {
  it('drops a list fetched before it', async () => {
    const session = taskNudgesSession()
    await clearTaskNudges()
    await syncCommitmentReminders([{ id: 'old', text: 'Old', status: 'open', due_at: null }], session)
    expect(TaskNudges.sync).not.toHaveBeenCalled()
  })
})

describe('applyReminderAction on Android', () => {
  it('re-plans the task nudges from the server after Done on a ring alarm', async () => {
    const order = []
    updateCommitment.mockImplementation(async () => order.push('update'))
    listCommitments.mockImplementation(async () => {
      order.push('list')
      return [{ id: 'gym', text: 'Gym', status: 'done', due_at: null }]
    })

    await applyReminderAction('DONE', { id: 'reminder:gym', commitmentId: 'gym' })

    expect(updateCommitment).toHaveBeenCalledWith('gym', { status: 'done' })
    // A routine stays open when done, so the re-plan can't see it closed:
    // its running timer is stopped explicitly.
    expect(TaskNudges.stopTimer).toHaveBeenCalledWith('gym', 'done')
    // Both the nudges and the distraction guard re-read the list, after the write.
    expect(order).toEqual(['update', 'list', 'list'])
    expect(FocusGuard.setPlan).toHaveBeenCalledTimes(1)
    expect(JSON.parse(TaskNudges.sync.mock.calls[0][0])).toEqual([
      { id: 'gym', text: 'Gym', status: 'done', due_at: null },
    ])
  })
})
