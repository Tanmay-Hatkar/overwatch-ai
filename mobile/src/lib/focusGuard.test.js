/**
 * focusGuard.test.js — the JS bridge to the native distraction guard
 * (ADR-0034): consent, plan hand-over, distracting-app targets, and
 * posting answered nudges as outcome-only events. The native module and
 * the API client are mocked; Platform is forced to Android because
 * jest-expo defaults to iOS and the guard is Android-only.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'

jest.mock('./phoneClock', () => ({ is24HourClock: jest.fn(() => null) }))
jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
}))

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
}))

jest.mock('../../modules/focus-guard', () => ({
  __esModule: true,
  default: {
    setPlan: jest.fn(() => Promise.resolve()),
    clearPlan: jest.fn(() => Promise.resolve()),
    setEnabled: jest.fn(() => Promise.resolve()),
    getServiceStatus: jest.fn(() => Promise.resolve({ enabled: true, running: true, popupBlockedAt: 0 })),
    openPhoneSettings: jest.fn(() => Promise.resolve(true)),
    openAccessibilitySettings: jest.fn(() => Promise.resolve()),
    listLaunchableApps: jest.fn(() => Promise.resolve([])),
    drainAnsweredNudges: jest.fn(() => Promise.resolve([])),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  },
}))

jest.mock('../api', () => ({
  getFocusToday: jest.fn(),
  listCommitments: jest.fn(() => Promise.resolve([])),
  addFocusTarget: jest.fn(),
  deleteFocusTarget: jest.fn(() => Promise.resolve(null)),
  postFocusEvent: jest.fn(() => Promise.resolve({})),
}))

import * as SecureStore from 'expo-secure-store'
import FocusGuard from '../../modules/focus-guard'
import { addFocusTarget, deleteFocusTarget, getFocusToday, listCommitments, postFocusEvent } from '../api'
import {
  addDefaultDistractions,
  startGuardTest,
  subscribeGuardTestAnswers,
  clearFocusPlan,
  DISCLOSURE_VERSION,
  MOVE_FRESH_MS,
  __resetForTests,
  flushAnsweredNudges,
  grantConsent,
  hasConsent,
  initFocusGuard,
  isFocusGuardSupported,
  setAppDistracting,
  subscribeFocusPlan,
  subscribeMoveRequests,
  syncFocusPlan,
  toFocusEvent,
  toNativePlan,
  withdrawConsent,
  guardServiceStatus,
  openPhoneSettings,
} from './focusGuard'

const TODAY = {
  day: '2026-11-30',
  timezone: 'America/Toronto',
  blocks: [
    {
      id: 'b1',
      text: 'Interview prep',
      reminder_phrase: "You said you'd start interview prep at 2:30",
      start: '2026-11-30T19:30:00Z',
      end: '2026-11-30T20:30:00Z',
    },
  ],
  targets: [
    { id: 't1', kind: 'android_package', value: 'com.instagram.android' },
    { id: 't2', kind: 'web_domain', value: 'youtube.com' },
  ],
}

/** In-memory SecureStore so consent and the outbox persist across calls. */
function useMemoryStore(initial = {}) {
  const store = { ...initial }
  SecureStore.getItemAsync.mockImplementation((k) => Promise.resolve(store[k] ?? null))
  SecureStore.setItemAsync.mockImplementation((k, v) => {
    store[k] = v
    return Promise.resolve()
  })
  SecureStore.deleteItemAsync.mockImplementation((k) => {
    delete store[k]
    return Promise.resolve()
  })
  return store
}

const CONSENTED = { 'ow.focusGuard.consent': DISCLOSURE_VERSION }

beforeEach(() => {
  jest.clearAllMocks()
  __resetForTests()
  useMemoryStore()
  listCommitments.mockResolvedValue([])
})

describe('toNativePlan', () => {
  it('turns GET /focus/today into epoch-ms blocks and android packages only', () => {
    expect(toNativePlan(TODAY)).toEqual({
      blocks: [
        {
          id: 'b1',
          text: 'Interview prep',
          reminderPhrase: "You said you'd start interview prep at 2:30",
          startMillis: Date.parse('2026-11-30T19:30:00Z'),
          endMillis: Date.parse('2026-11-30T20:30:00Z'),
        },
      ],
      packages: ['com.instagram.android'],
    })
  })

  it('drops blocks with unusable times and tolerates an empty payload', () => {
    const bad = { blocks: [{ id: 'x', text: 't', start: 'nope', end: '2026-11-30T20:30:00Z' }], targets: [] }
    expect(toNativePlan(bad)).toEqual({ blocks: [], packages: [] })
    expect(toNativePlan(null)).toEqual({ blocks: [], packages: [] })
  })
})

describe('consent', () => {
  it('is supported on Android with the native module present', () => {
    expect(isFocusGuardSupported()).toBe(true)
  })

  it('has no consent until the disclosure is accepted', async () => {
    expect(await hasConsent()).toBe(false)
  })

  it('grantConsent stores the disclosure version, switches the guard on, and syncs the plan', async () => {
    getFocusToday.mockResolvedValue(TODAY)
    await grantConsent()
    expect(await hasConsent()).toBe(true)
    expect(FocusGuard.setEnabled).toHaveBeenCalledWith(true)
    expect(JSON.parse(FocusGuard.setPlan.mock.calls[0][0]).packages).toEqual(['com.instagram.android'])
  })

  it('consent to an older disclosure does not count', async () => {
    useMemoryStore({ 'ow.focusGuard.consent': '0' })
    expect(await hasConsent()).toBe(false)
  })

  it('withdrawConsent switches the guard off and forgets the plan', async () => {
    useMemoryStore(CONSENTED)
    await withdrawConsent()
    expect(await hasConsent()).toBe(false)
    expect(FocusGuard.setEnabled).toHaveBeenCalledWith(false)
    expect(FocusGuard.clearPlan).toHaveBeenCalled()
  })
})

describe('clearFocusPlan', () => {
  it('forgets the native plan but keeps consent and the guard switch', async () => {
    await clearFocusPlan()
    expect(FocusGuard.clearPlan).toHaveBeenCalledTimes(1)
    expect(FocusGuard.setEnabled).not.toHaveBeenCalled()
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled()
  })

  it('swallows a native failure', async () => {
    FocusGuard.clearPlan.mockRejectedValueOnce(new Error('boom'))
    await expect(clearFocusPlan()).resolves.toBeUndefined()
  })
})

describe('syncFocusPlan', () => {
  it('does nothing without consent', async () => {
    await syncFocusPlan()
    expect(getFocusToday).not.toHaveBeenCalled()
    expect(FocusGuard.setPlan).not.toHaveBeenCalled()
  })

  it('hands the converted plan to the native guard', async () => {
    useMemoryStore(CONSENTED)
    getFocusToday.mockResolvedValue(TODAY)
    await syncFocusPlan()
    expect(JSON.parse(FocusGuard.setPlan.mock.calls[0][0])).toEqual(toNativePlan(TODAY))
  })

  it('keeps the cached plan when the fetch fails', async () => {
    useMemoryStore(CONSENTED)
    getFocusToday.mockRejectedValue(new TypeError('Network request failed'))
    await syncFocusPlan()
    expect(FocusGuard.setPlan).not.toHaveBeenCalled()
    expect(FocusGuard.clearPlan).not.toHaveBeenCalled()
  })
})

describe('days the app is not opened', () => {
  const at = (day, hour) => new Date(2026, 10, day, hour)
  const TOMORROW = {
    id: 'c1',
    text: 'Interview prep',
    status: 'open',
    focus: true,
    recurrence: 'none',
    due_at: at(24, 14).toISOString(),
    duration_minutes: 60,
  }
  const nativePlan = () => JSON.parse(FocusGuard.setPlan.mock.calls.at(-1)[0])

  beforeEach(() => {
    useMemoryStore(CONSENTED)
    getFocusToday.mockResolvedValue({ ...TODAY, day: '2026-11-23', blocks: [] })
    listCommitments.mockResolvedValue([TOMORROW])
  })

  it("hands over tomorrow's block today, so it is guarded if the app stays closed", async () => {
    await syncFocusPlan()
    expect(nativePlan().blocks).toEqual([
      expect.objectContaining({ id: 'c1', startMillis: at(24, 14).getTime(), endMillis: at(24, 15).getTime() }),
    ])
  })

  it('still tells the card only about today', async () => {
    const seen = jest.fn()
    subscribeFocusPlan(seen)
    await syncFocusPlan()
    expect(seen).toHaveBeenLastCalledWith({ day: '2026-11-23', blocks: [] })
  })

  it('keeps the cached days when the commitments cannot be loaded', async () => {
    listCommitments.mockRejectedValue(new TypeError('Network request failed'))
    expect(await syncFocusPlan()).toBe(false)
    expect(FocusGuard.setPlan).not.toHaveBeenCalled()
  })
})

describe('subscribeFocusPlan', () => {
  beforeEach(() => useMemoryStore(CONSENTED))

  it('delivers the synced plan, also to a late subscriber, and null once cleared', async () => {
    getFocusToday.mockResolvedValue(TODAY)
    const early = jest.fn()
    subscribeFocusPlan(early)
    expect(early).toHaveBeenLastCalledWith(null)
    await syncFocusPlan()
    const plan = { day: '2026-11-30', blocks: [expect.objectContaining({ id: 'b1' })] }
    expect(early).toHaveBeenLastCalledWith(plan)
    const late = jest.fn()
    subscribeFocusPlan(late)
    expect(late).toHaveBeenLastCalledWith(plan)
    await clearFocusPlan()
    expect(late).toHaveBeenLastCalledWith(null)
  })

  it('goes back to unknown when a later sync fails', async () => {
    getFocusToday.mockResolvedValueOnce(TODAY).mockRejectedValueOnce(new TypeError('Network request failed'))
    const seen = jest.fn()
    subscribeFocusPlan(seen)
    await syncFocusPlan()
    await syncFocusPlan()
    expect(seen).toHaveBeenLastCalledWith(null)
  })

  it('ignores an older sync that answers after a newer one', async () => {
    let answerOld
    getFocusToday
      .mockReturnValueOnce(new Promise((resolve) => (answerOld = resolve)))
      .mockResolvedValueOnce({ ...TODAY, blocks: [] })
    const seen = jest.fn()
    subscribeFocusPlan(seen)
    const old = syncFocusPlan()
    await new Promise((r) => setTimeout(r, 0))
    await syncFocusPlan()
    answerOld(TODAY)
    await old
    expect(seen).toHaveBeenLastCalledWith({ day: '2026-11-30', blocks: [] })
    expect(JSON.parse(FocusGuard.setPlan.mock.calls.at(-1)[0]).blocks).toEqual([])
  })

  it('leaves the guard test out', async () => {
    getFocusToday.mockResolvedValue({ ...TODAY, blocks: [] })
    const seen = jest.fn()
    subscribeFocusPlan(seen)
    expect(await startGuardTest()).toBe(true)
    expect(seen).toHaveBeenLastCalledWith({ day: '2026-11-30', blocks: [] })
  })
})

describe('sync racing a clear', () => {
  function pendingToday() {
    let resolve
    getFocusToday.mockReturnValueOnce(new Promise((r) => (resolve = r)))
    return (value) => resolve(value)
  }

  it('does not write the plan back when cleared (sign-out) mid-fetch', async () => {
    useMemoryStore(CONSENTED)
    const respond = pendingToday()
    const sync = syncFocusPlan()
    await new Promise((r) => setTimeout(r, 0))
    await clearFocusPlan()
    respond(TODAY)
    await sync
    expect(FocusGuard.setPlan).not.toHaveBeenCalled()
  })

  it('does not write the plan back when consent is withdrawn mid-fetch', async () => {
    useMemoryStore(CONSENTED)
    const respond = pendingToday()
    const sync = syncFocusPlan()
    await new Promise((r) => setTimeout(r, 0))
    await withdrawConsent()
    respond(TODAY)
    await sync
    expect(FocusGuard.setPlan).not.toHaveBeenCalled()
  })

  it('a sync started after the clear writes the new plan', async () => {
    useMemoryStore(CONSENTED)
    await clearFocusPlan()
    getFocusToday.mockResolvedValueOnce(TODAY)
    await syncFocusPlan()
    expect(JSON.parse(FocusGuard.setPlan.mock.calls[0][0])).toEqual(toNativePlan(TODAY))
  })
})

describe('setAppDistracting', () => {
  it('adds an android_package target', async () => {
    const created = { id: 't9', kind: 'android_package', value: 'com.reddit.frontpage' }
    addFocusTarget.mockResolvedValue(created)
    const next = await setAppDistracting('com.reddit.frontpage', true, TODAY.targets)
    expect(addFocusTarget).toHaveBeenCalledWith({ kind: 'android_package', value: 'com.reddit.frontpage' })
    expect(next).toEqual([...TODAY.targets, created])
  })

  it('removes the matching target by id', async () => {
    const next = await setAppDistracting('com.instagram.android', false, TODAY.targets)
    expect(deleteFocusTarget).toHaveBeenCalledWith('t1')
    expect(next).toEqual([TODAY.targets[1]])
  })

  it('is a no-op when already in the requested state', async () => {
    const next = await setAppDistracting('com.instagram.android', true, TODAY.targets)
    expect(addFocusTarget).not.toHaveBeenCalled()
    expect(next).toBe(TODAY.targets)
  })
})

describe('flushAnsweredNudges', () => {
  const NOW = Date.parse('2026-11-30T19:40:00Z')
  const answer = (outcome, occurredAt = NOW - 1000) => ({ blockId: 'b1', outcome, occurredAt })

  it('posts exactly {block_id, outcome, occurred_at} — nothing about the app', async () => {
    FocusGuard.drainAnsweredNudges.mockResolvedValueOnce([answer('went_back')])
    await flushAnsweredNudges({ now: NOW })
    expect(postFocusEvent).toHaveBeenCalledTimes(1)
    const body = postFocusEvent.mock.calls[0][0]
    expect(Object.keys(body).sort()).toEqual(['block_id', 'occurred_at', 'outcome'])
    expect(body).toEqual(toFocusEvent(answer('went_back')))
    expect(body.occurred_at).toBe(new Date(NOW - 1000).toISOString())
  })

  it('keeps an event for retry when offline, and posts it on the next flush', async () => {
    const store = useMemoryStore()
    FocusGuard.drainAnsweredNudges.mockResolvedValueOnce([answer('snoozed')])
    postFocusEvent.mockRejectedValueOnce(new TypeError('Network request failed'))
    await flushAnsweredNudges({ now: NOW })
    expect(JSON.parse(store['ow.focusGuard.outbox'])).toHaveLength(1)

    await flushAnsweredNudges({ now: NOW })
    expect(postFocusEvent).toHaveBeenCalledTimes(2)
    expect(postFocusEvent.mock.calls[1][0].outcome).toBe('snoozed')
    expect(JSON.parse(store['ow.focusGuard.outbox'])).toEqual([])
  })

  it('drops an event the server rejects (e.g. the block was deleted)', async () => {
    const store = useMemoryStore()
    FocusGuard.drainAnsweredNudges.mockResolvedValueOnce([answer('dismissed')])
    postFocusEvent.mockRejectedValueOnce(Object.assign(new Error('HTTP 404'), { status: 404 }))
    await flushAnsweredNudges({ now: NOW })
    expect(JSON.parse(store['ow.focusGuard.outbox'])).toEqual([])
  })

  it('serializes overlapping flushes so nothing posts twice', async () => {
    FocusGuard.drainAnsweredNudges.mockResolvedValueOnce([answer('went_back')]).mockResolvedValue([])
    await Promise.all([flushAnsweredNudges({ now: NOW }), flushAnsweredNudges({ now: NOW })])
    expect(postFocusEvent).toHaveBeenCalledTimes(1)
  })

  it('a fresh "moved" answer asks Today to open the block', async () => {
    const onMove = jest.fn()
    subscribeMoveRequests(onMove)
    FocusGuard.drainAnsweredNudges.mockResolvedValueOnce([answer('moved')])
    await flushAnsweredNudges({ now: NOW })
    expect(onMove).toHaveBeenCalledWith('b1')
    expect(postFocusEvent.mock.calls[0][0].outcome).toBe('moved')
  })

  it('a stale "moved" answer is posted but does not open anything', async () => {
    const onMove = jest.fn()
    subscribeMoveRequests(onMove)
    FocusGuard.drainAnsweredNudges.mockResolvedValueOnce([answer('moved', NOW - MOVE_FRESH_MS - 1)])
    await flushAnsweredNudges({ now: NOW })
    expect(onMove).not.toHaveBeenCalled()
    expect(postFocusEvent).toHaveBeenCalledTimes(1)
  })

  it('a move requested before Today subscribed is delivered on subscribe', async () => {
    FocusGuard.drainAnsweredNudges.mockResolvedValueOnce([answer('moved')])
    await flushAnsweredNudges({ now: NOW })
    const late = jest.fn()
    subscribeMoveRequests(late)
    expect(late).toHaveBeenCalledWith('b1')
  })
})

describe('the phone’s own state', () => {
  it('reports a service that is switched on but not running as such', async () => {
    FocusGuard.getServiceStatus.mockResolvedValueOnce({ enabled: true, running: false, popupBlockedAt: 5 })
    expect(await guardServiceStatus()).toEqual({ enabled: true, running: false, popupBlockedAt: 5 })
  })

  it('never claims a running guard or an opened page when the native call fails', async () => {
    FocusGuard.getServiceStatus.mockRejectedValueOnce(new Error('gone'))
    expect(await guardServiceStatus()).toEqual({ enabled: false, running: false, popupBlockedAt: 0 })
    FocusGuard.openPhoneSettings.mockRejectedValueOnce(new Error('gone'))
    expect(await openPhoneSettings('popups')).toBe(false)
  })
})

describe('initFocusGuard', () => {
  it('drains on start and again on every nudgeAnswered signal', async () => {
    const unsubscribe = initFocusGuard()
    expect(FocusGuard.addListener).toHaveBeenCalledWith('nudgeAnswered', expect.any(Function))
    await flushAnsweredNudges()
    expect(FocusGuard.drainAnsweredNudges).toHaveBeenCalledTimes(2)

    FocusGuard.drainAnsweredNudges.mockResolvedValueOnce([{ blockId: 'b1', outcome: 'went_back', occurredAt: Date.now() }])
    FocusGuard.addListener.mock.calls[0][1]()
    await flushAnsweredNudges()
    expect(postFocusEvent).toHaveBeenCalledWith(expect.objectContaining({ block_id: 'b1', outcome: 'went_back' }))
    unsubscribe()
  })
})

describe('guard test and defaults (ADR-0034)', () => {
  beforeEach(async () => {
    jest.clearAllMocks()
    __resetForTests()
    SecureStore.getItemAsync.mockImplementation((k) =>
      Promise.resolve(k === 'ow.focusGuard.consent' ? DISCLOSURE_VERSION : null),
    )
    getFocusToday.mockResolvedValue({ day: '2026-11-30', blocks: [], targets: [] })
  })

  it('startGuardTest hands the native guard a running test block, kept by later syncs', async () => {
    expect(await startGuardTest()).toBe(true)
    await syncFocusPlan()
    const plan = JSON.parse(FocusGuard.setPlan.mock.calls.at(-1)[0])
    expect(plan.blocks).toHaveLength(1)
    expect(plan.blocks[0].id).toMatch(/^guard-test-/)
  })

  it('drops the test when the plan is cleared (sign-out)', async () => {
    await startGuardTest()
    await clearFocusPlan()
    await syncFocusPlan()
    expect(JSON.parse(FocusGuard.setPlan.mock.calls.at(-1)[0]).blocks).toEqual([])
  })

  it('startGuardTest reports failure when the plan cannot be fetched', async () => {
    getFocusToday.mockRejectedValue(new TypeError('offline'))
    expect(await startGuardTest()).toBe(false)
  })

  it('reports a test answer to the card, but never posts it or opens an edit sheet', async () => {
    const onAnswer = jest.fn()
    const onMove = jest.fn()
    subscribeGuardTestAnswers(onAnswer)
    subscribeMoveRequests(onMove)
    FocusGuard.drainAnsweredNudges.mockResolvedValueOnce([
      { blockId: 'guard-test-1', outcome: 'moved', occurredAt: Date.now() },
    ])
    await flushAnsweredNudges()
    expect(onAnswer).toHaveBeenCalledWith('moved')
    expect(onMove).not.toHaveBeenCalled()
    expect(postFocusEvent).not.toHaveBeenCalled()
  })

  describe('once the test popup is answered', () => {
    const nativePlan = () => JSON.parse(FocusGuard.setPlan.mock.calls.at(-1)[0])

    async function answerTest(blockId, outcome) {
      FocusGuard.drainAnsweredNudges.mockResolvedValueOnce([{ blockId, outcome, occurredAt: Date.now() }])
      await flushAnsweredNudges()
      await new Promise((r) => setTimeout(r, 0))
    }

    it('guards nothing when there is no focus block today', async () => {
      await startGuardTest()
      await answerTest(nativePlan().blocks[0].id, 'went_back')
      expect(getFocusToday).toHaveBeenCalledTimes(2)
      expect(nativePlan().blocks).toEqual([])
    })

    it('hands the guard back to a real block that is running', async () => {
      const start = new Date(Date.now() - 60_000).toISOString()
      const end = new Date(Date.now() + 3_600_000).toISOString()
      getFocusToday.mockResolvedValue({ ...TODAY, blocks: [{ ...TODAY.blocks[0], start, end }] })
      await startGuardTest()
      const test = nativePlan().blocks.find((b) => b.id !== 'b1')
      await answerTest(test.id, 'snoozed')
      expect(nativePlan().blocks.map((b) => b.id)).toEqual(['b1'])
      expect(nativePlan().packages).toEqual(['com.instagram.android'])
    })

    it('leaves the native plan to expire when that sync fails, and later syncs drop the test', async () => {
      await startGuardTest()
      getFocusToday.mockRejectedValueOnce(new TypeError('Network request failed'))
      await answerTest(nativePlan().blocks[0].id, 'moved')
      expect(FocusGuard.setPlan).toHaveBeenCalledTimes(1)
      expect(FocusGuard.clearPlan).not.toHaveBeenCalled()
      await syncFocusPlan()
      expect(nativePlan().blocks).toEqual([])
    })

    it('keeps a newer test running when an older one is answered', async () => {
      const now = Date.now()
      await startGuardTest(now - 1000)
      const older = nativePlan().blocks[0].id
      await startGuardTest(now)
      const newer = nativePlan().blocks[0].id
      await answerTest(older, 'dismissed')
      expect(newer).not.toBe(older)
      expect(nativePlan().blocks.map((b) => b.id)).toEqual([newer])
    })
  })

  it('addDefaultDistractions saves nothing when the installed list cannot be read', async () => {
    FocusGuard.listLaunchableApps.mockRejectedValueOnce(new Error('boom'))
    expect(await addDefaultDistractions([])).toEqual([])
    expect(addFocusTarget).not.toHaveBeenCalled()
  })

  it('addDefaultDistractions still syncs the apps saved before a failure', async () => {
    const saved = { id: 'n1', kind: 'android_package', value: 'com.instagram.android' }
    FocusGuard.listLaunchableApps.mockResolvedValueOnce([
      { packageName: 'com.instagram.android', label: 'Instagram' },
      { packageName: 'com.google.android.youtube', label: 'YouTube' },
    ])
    addFocusTarget.mockResolvedValueOnce(saved).mockRejectedValueOnce(new TypeError('Network request failed'))
    getFocusToday.mockResolvedValue({ day: '2026-11-30', blocks: [], targets: [saved] })
    await expect(addDefaultDistractions([])).rejects.toThrow('Network request failed')
    expect(JSON.parse(FocusGuard.setPlan.mock.calls.at(-1)[0]).packages).toEqual(['com.instagram.android'])
  })

  it('addDefaultDistractions adds installed defaults only', async () => {
    FocusGuard.listLaunchableApps.mockResolvedValueOnce([
      { packageName: 'com.google.android.youtube', label: 'YouTube' },
      { packageName: 'com.notes', label: 'Notes' },
    ])
    addFocusTarget.mockResolvedValue({ id: 'n1', kind: 'android_package', value: 'com.google.android.youtube' })
    const next = await addDefaultDistractions([])
    expect(addFocusTarget).toHaveBeenCalledTimes(1)
    expect(addFocusTarget).toHaveBeenCalledWith({ kind: 'android_package', value: 'com.google.android.youtube' })
    expect(next).toHaveLength(1)
  })
})
