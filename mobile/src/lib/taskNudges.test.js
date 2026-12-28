/**
 * taskNudges.test.js — the JS hand-off to the native task nudges (ADR-0044):
 * token, commitments, intensity, and natively recorded usage events.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: { currentState: 'active', addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
}))
jest.mock('../api', () => ({ listCommitments: jest.fn(() => Promise.resolve([{ id: 'c1' }])) }))
jest.mock('./apiBase', () => ({ apiBase: () => 'https://api.example' }))

import { AppState } from 'react-native'
import TaskNudges from '../../modules/task-nudges'
import { listCommitments } from '../api'
import { track, trackNativeError } from './usageLog'
import {
  clearTaskNudges,
  configureTaskNudges,
  drainNativeUsageEvents,
  getNudgeIntensity,
  onTaskNudgesChanged,
  refreshTaskNudges,
  setNudgeIntensity,
  startTaskNudges,
  canUseFullScreenAlerts,
  reopenTask,
  stopTaskTimer,
  syncTaskNudges,
} from './taskNudges'

beforeEach(() => jest.clearAllMocks())

describe('taskNudges', () => {
  it('hands the token and API base to the native side, and clears on sign-out', async () => {
    await configureTaskNudges('tok')
    expect(TaskNudges.configure).toHaveBeenCalledWith('https://api.example', 'tok')
    await configureTaskNudges(null)
    expect(TaskNudges.configure).toHaveBeenCalledTimes(1)
    await clearTaskNudges()
    expect(TaskNudges.clear).toHaveBeenCalled()
  })

  it('syncs the commitments as JSON and returns the plan', async () => {
    TaskNudges.sync.mockResolvedValueOnce([{ key: 'task:c1:2026-12-21' }])
    const planned = await syncTaskNudges([{ id: 'c1', text: 'XYZ' }])
    expect(JSON.parse(TaskNudges.sync.mock.calls[0][0])).toEqual([{ id: 'c1', text: 'XYZ' }])
    expect(planned).toEqual([{ key: 'task:c1:2026-12-21' }])
  })

  it('refreshes from the API (app start, foreground, after chat)', async () => {
    await refreshTaskNudges()
    expect(listCommitments).toHaveBeenCalled()
    expect(JSON.parse(TaskNudges.sync.mock.calls[0][0])).toEqual([{ id: 'c1' }])
  })

  it('tells the native side a task closed in the app, and survives a native error', async () => {
    await stopTaskTimer('c1', 'done')
    expect(TaskNudges.stopTimer).toHaveBeenCalledWith('c1', 'done')
    TaskNudges.stopTimer.mockRejectedValueOnce(new Error('boom'))
    await expect(stopTaskTimer('c1', 'deleted')).resolves.toBeUndefined()
    expect(trackNativeError).toHaveBeenCalledWith('task_nudges', 'stopTimer', expect.any(Error))
  })

  it('tells the native side a task was reopened, and survives a native error', async () => {
    await reopenTask('c1')
    expect(TaskNudges.reopenTask).toHaveBeenCalledWith('c1')
    TaskNudges.reopenTask.mockRejectedValueOnce(new Error('boom'))
    await expect(reopenTask('c1')).resolves.toBeUndefined()
  })

  it('numbers each fetch when it starts, so a slow older list is known to be older', async () => {
    let answerFirst
    listCommitments.mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
    const first = refreshTaskNudges()
    await refreshTaskNudges()
    answerFirst([{ id: 'older' }])
    await first

    const sent = TaskNudges.sync.mock.calls.map(([json, order]) => ({ id: JSON.parse(json)[0].id, order }))
    expect(sent.map((s) => s.id)).toEqual(['c1', 'older'])
    expect(sent[1].order).toBeLessThan(sent[0].order)
  })

  it('keeps the last plan when the refresh fetch fails', async () => {
    listCommitments.mockRejectedValueOnce(new Error('offline'))
    expect(await refreshTaskNudges()).toEqual([])
    expect(TaskNudges.sync).not.toHaveBeenCalled()
  })

  it('never throws when the native side fails', async () => {
    TaskNudges.sync.mockRejectedValueOnce(new Error('boom'))
    expect(await syncTaskNudges([])).toEqual([])
    expect(trackNativeError).toHaveBeenCalledWith('task_nudges', 'sync', expect.any(Error))
  })

  it('moves natively recorded events into the usage log with their own time', async () => {
    TaskNudges.drainEvents.mockResolvedValueOnce([
      { id: 'e1', type: 'reminder_scheduled', at: 1000, properties: { commitment_id: 'c1', kind: 'task', fire_at_ms: 5 } },
      { id: 'e2', type: 'timer_stopped', at: 2000, properties: { commitment_id: 'c1', actual_minutes: 75 } },
    ])
    await drainNativeUsageEvents()
    expect(track).toHaveBeenCalledWith('reminder_scheduled', { commitment_id: 'c1', kind: 'task', fire_at_ms: 5 }, 1000)
    expect(track).toHaveBeenCalledWith('timer_stopped', { commitment_id: 'c1', actual_minutes: 75 }, 2000)
  })

  it('reads and sets the must-do intensity', async () => {
    TaskNudges.getSettings.mockResolvedValueOnce({ intensity: 'unhinged', dailyBudget: 3 })
    expect(await getNudgeIntensity()).toBe('unhinged')
    await setNudgeIntensity('chill')
    expect(TaskNudges.setIntensity).toHaveBeenCalledWith('chill')
  })

  it('tells listeners when a notification answer changed something', () => {
    const listener = jest.fn()
    const unsubscribe = onTaskNudgesChanged(listener)
    const [, handler] = TaskNudges.addListener.mock.calls[0]
    handler()
    expect(listener).toHaveBeenCalled()
    expect(TaskNudges.drainEvents).toHaveBeenCalled()
    unsubscribe()
  })

  it('on start hands over the stored token, re-plans, and re-plans on each return to the foreground', async () => {
    const stop = startTaskNudges(() => Promise.resolve('stored-token'))
    await new Promise((r) => setTimeout(r, 0))
    expect(TaskNudges.configure).toHaveBeenCalledWith('https://api.example', 'stored-token')
    expect(TaskNudges.sync).toHaveBeenCalledTimes(1)

    const [, onChange] = AppState.addEventListener.mock.calls[0]
    onChange('background')
    onChange('active')
    await new Promise((r) => setTimeout(r, 0))
    expect(TaskNudges.sync).toHaveBeenCalledTimes(2)
    stop()
  })

  it('reports whether the full-screen last call is allowed', async () => {
    TaskNudges.canUseFullScreen.mockResolvedValueOnce(false)
    expect(await canUseFullScreenAlerts()).toBe(false)
    TaskNudges.canUseFullScreen.mockRejectedValueOnce(new Error('no module'))
    expect(await canUseFullScreenAlerts()).toBe(true)
  })
})
