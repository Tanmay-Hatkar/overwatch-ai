/**
 * ringAlarm.test.js — covers the Tier-2 reconcile logic in ringAlarm.js.
 * Pure JS + mocked native module calls, no component rendering involved.
 *
 * Mock factories are deliberately fully inline (no outer `const mockX =
 * jest.fn()` referenced from inside them) -- see notifications.test.js's
 * header comment for why. Platform is mocked to 'android' since jest-expo
 * defaults the test platform to 'ios', and ringAlarm.js is Android-only.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
}))

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
}))

jest.mock('../../modules/ring-alarm', () => ({
  __esModule: true,
  default: {
    ring: jest.fn(() => Promise.resolve()),
    cancelRing: jest.fn(() => Promise.resolve()),
    checkFullScreenIntentPermission: jest.fn(() => Promise.resolve(true)),
    openFullScreenIntentSettings: jest.fn(() => Promise.resolve()),
    drainPendingRingActions: jest.fn(() => Promise.resolve([])),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  },
}))

jest.mock('./phoneClock', () => ({ is24HourClock: jest.fn(() => null) }))

jest.mock('./notifications', () => ({
  notifId: jest.fn((id) => `reminder:${id}`),
  applyReminderAction: jest.fn(() => Promise.resolve()),
}))

import * as SecureStore from 'expo-secure-store'
import RingAlarm from '../../modules/ring-alarm'
import { applyReminderAction } from './notifications'
import {
  ESCALATE_AFTER_MINUTES,
  isRingEscalationEnabled,
  setRingEscalationEnabled,
  reconcileRingAlarms,
  cancelRing,
  initRingActionListener,
} from './ringAlarm'
import { clockTime } from './today'

function commitment(overrides = {}) {
  return {
    id: 'c1',
    text: 'Call mom',
    status: 'open',
    due_at: null,
    reminder_phrase: null,
    kind: 'meeting',
    ...overrides,
  }
}

describe('isRingEscalationEnabled', () => {
  beforeEach(() => jest.clearAllMocks())

  it('defaults to enabled when nothing has been stored yet', async () => {
    SecureStore.getItemAsync.mockResolvedValueOnce(null)
    expect(await isRingEscalationEnabled()).toBe(true)
  })

  it('respects a persisted false value', async () => {
    SecureStore.getItemAsync.mockResolvedValueOnce('false')
    expect(await isRingEscalationEnabled()).toBe(false)
  })

  it('setRingEscalationEnabled persists the toggle', async () => {
    await setRingEscalationEnabled(false)
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('ow.ring.enabled', 'false')
  })
})

describe('reconcileRingAlarms', () => {
  const NOW = Date.parse('2026-05-13T16:00:00Z')
  const RING_ID = 3118 // the id native code gets for commitment 'c1' ('c' * 31 + '1')

  /** What an earlier sync saved about the rings it set. */
  const alreadySet = (saved) =>
    SecureStore.getItemAsync.mockImplementation((key) =>
      Promise.resolve(key === 'ow.ring.scheduledIds' ? JSON.stringify(saved) : null),
    )

  beforeEach(() => {
    jest.clearAllMocks()
    SecureStore.getItemAsync.mockResolvedValue(null)
  })

  it('schedules a ring ESCALATE_AFTER_MINUTES after due_at for an open commitment', async () => {
    const dueAt = new Date('2026-05-13T17:00:00Z')
    await reconcileRingAlarms([commitment({ due_at: dueAt.toISOString() })], NOW)

    expect(RingAlarm.ring).toHaveBeenCalledTimes(1)
    const [, commitmentId, title, body, atMillis] = RingAlarm.ring.mock.calls[0]
    expect(commitmentId).toBe('c1')
    expect(title).toBe('Hyperfocus')
    expect(body).toBe(`Still pending: Call mom (${clockTime(dueAt)})`)
    expect(atMillis).toBe(dueAt.getTime() + ESCALATE_AFTER_MINUTES * 60_000)
  })

  it("states a moved task's real time range, not the one its saved phrase names", async () => {
    await reconcileRingAlarms([
      commitment({
        due_at: new Date(2026, 11, 23, 21, 5).toISOString(),
        duration_minutes: 15,
        reminder_phrase: 'You said you would study till 9:15',
      }),
    ], NOW)
    const [, , , body] = RingAlarm.ring.mock.calls[0]
    const range = `${clockTime(new Date(2026, 11, 23, 21, 5))} – ${clockTime(new Date(2026, 11, 23, 21, 20))}`
    expect(body).toBe(`Still pending: Call mom (${range})`)
  })

  it('skips commitments with no due date', async () => {
    await reconcileRingAlarms([commitment({ due_at: null })], NOW)
    expect(RingAlarm.ring).not.toHaveBeenCalled()
  })

  it('rings only for meetings and events, not todos (ADR-0044)', async () => {
    const dueAt = new Date('2026-05-13T17:00:00Z').toISOString()
    await reconcileRingAlarms([
      commitment({ id: 'todo', kind: 'todo', due_at: dueAt }),
      commitment({ id: 'focus', kind: 'focus', due_at: dueAt }),
      commitment({ id: 'event', kind: 'event', due_at: dueAt }),
    ], NOW)
    expect(RingAlarm.ring.mock.calls.map((call) => call[1])).toEqual(['event'])
  })

  it('skips done commitments', async () => {
    await reconcileRingAlarms([commitment({ due_at: new Date(NOW).toISOString(), status: 'done' })], NOW)
    expect(RingAlarm.ring).not.toHaveBeenCalled()
  })

  it('schedules nothing when escalation is disabled', async () => {
    SecureStore.getItemAsync.mockResolvedValue('false')
    await reconcileRingAlarms([commitment({ due_at: new Date(NOW).toISOString() })], NOW)
    expect(RingAlarm.ring).not.toHaveBeenCalled()
  })

  it('cancels a previously scheduled id that is no longer in the new set', async () => {
    SecureStore.getItemAsync.mockImplementation((key) =>
      Promise.resolve(key === 'ow.ring.scheduledIds' ? '[999]' : null),
    )
    await reconcileRingAlarms([], NOW)
    expect(RingAlarm.cancelRing).toHaveBeenCalledWith(999)
  })

  it('stays silent for a meeting whose ring time had passed before the app heard of it', async () => {
    const dueAt = new Date(NOW - 30 * 60_000).toISOString()
    await reconcileRingAlarms([commitment({ due_at: dueAt })], NOW)
    expect(RingAlarm.ring).not.toHaveBeenCalled()
  })

  it('still rings for a meeting already started but not yet at its ring time', async () => {
    const dueAt = NOW - 9 * 60_000
    await reconcileRingAlarms([commitment({ due_at: new Date(dueAt).toISOString() })], NOW)
    expect(RingAlarm.ring.mock.calls.map((call) => call[4])).toEqual([dueAt + ESCALATE_AFTER_MINUTES * 60_000])
  })

  it.each([
    ['this version', { [RING_ID]: NOW - 60_000 }],
    ['an older version', [RING_ID]],
  ])('neither repeats nor cuts short a ring that went off (set by %s)', async (_, saved) => {
    alreadySet(saved)
    const dueAt = new Date(NOW - 11 * 60_000).toISOString()
    await reconcileRingAlarms([commitment({ due_at: dueAt })], NOW)
    expect(RingAlarm.ring).not.toHaveBeenCalled()
    expect(RingAlarm.cancelRing).not.toHaveBeenCalled()
  })

  it('cancels the pending ring of a meeting moved to a time already gone', async () => {
    alreadySet({ [RING_ID]: NOW + 60 * 60_000 })
    const dueAt = new Date(NOW - 30 * 60_000).toISOString()
    await reconcileRingAlarms([commitment({ due_at: dueAt })], NOW)
    expect(RingAlarm.ring).not.toHaveBeenCalled()
    expect(RingAlarm.cancelRing).toHaveBeenCalledWith(RING_ID)
  })
})

describe('cancelRing', () => {
  beforeEach(() => jest.clearAllMocks())

  it('delegates to the native module', async () => {
    await cancelRing(42)
    expect(RingAlarm.cancelRing).toHaveBeenCalledWith(42)
  })
})

describe('initRingActionListener', () => {
  beforeEach(() => jest.clearAllMocks())

  it('registers a ringAction listener and drains queued actions through applyReminderAction', async () => {
    RingAlarm.drainPendingRingActions.mockResolvedValueOnce([
      { id: 7, commitmentId: 'c2', action: 'DONE' },
    ])

    const unsubscribe = initRingActionListener()
    expect(RingAlarm.addListener).toHaveBeenCalledWith('ringAction', expect.any(Function))

    // flush the drainPendingRingActions().then(...) microtask
    await Promise.resolve()
    await Promise.resolve()

    expect(applyReminderAction).toHaveBeenCalledWith('DONE', { id: 'reminder:c2', commitmentId: 'c2' })

    unsubscribe()
  })

  it('forwards a live ringAction event through applyReminderAction', () => {
    initRingActionListener()
    const liveHandler = RingAlarm.addListener.mock.calls[0][1]
    liveHandler({ id: 7, commitmentId: 'c3', action: 'SNOOZE' })
    expect(applyReminderAction).toHaveBeenCalledWith('SNOOZE', { id: 'reminder:c3', commitmentId: 'c3' })
  })
})
