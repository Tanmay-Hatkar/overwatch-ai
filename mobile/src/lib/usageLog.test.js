/**
 * usageLog.test.js — the usage log's queue, persistence and batched upload
 * (ADR-0035). The store is an in-memory fake standing in for the file, and
 * fetch is mocked, so these pin: events survive a restart, uploads go in
 * batches, failures keep events for later, a bad batch is dropped, the
 * server's off switch empties the queue, and nothing ever throws.
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals'

jest.unmock('./usageLog')

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: { currentState: 'active', addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
}))
jest.mock('./apiBase', () => ({ apiBase: () => 'https://api.test' }))
jest.mock('./auth', () => ({ getStoredToken: jest.fn(() => Promise.resolve('session-token')) }))
jest.mock('../preview/previewMode', () => ({ isPreviewActive: jest.fn(() => false) }))
jest.mock('./usageStore', () => {
  let saved = null
  return {
    readUsageState: jest.fn(() => (saved ? JSON.parse(saved) : { queue: [], seen: [], enabled: true })),
    writeUsageState: jest.fn((state) => {
      saved = JSON.stringify(state)
    }),
    __saved: () => (saved ? JSON.parse(saved) : null),
    __clear: () => {
      saved = null
    },
  }
})
jest.mock('../../modules/focus-guard', () => ({
  __esModule: true,
  default: {
    drainUsageEvents: jest.fn(() => Promise.resolve('[]')),
    setUsageLogEnabled: jest.fn(() => Promise.resolve()),
  },
}))

import * as store from './usageStore'
import { getStoredToken } from './auth'
import { isPreviewActive } from '../preview/previewMode'
import FocusGuard from '../../modules/focus-guard'
import {
  BATCH_SIZE,
  MAX_QUEUE,
  MAX_PROP_LENGTH,
  PERSIST_DELAY_MS,
  __resetForTests,
  cleanProperties,
  endUsageSession,
  endpointName,
  flushUsageEvents,
  isUsageLogEnabled,
  newEventId,
  onUsageLogEnabledChange,
  startUsageLog,
  track,
  trackApiError,
  trackError,
  trackOnce,
  trackPermission,
  trackScreen,
} from './usageLog'

function respond(status, body = { accepted: 1, duplicates: 0, rejected: 0, enabled: true }) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) })
}

/** Bodies of every POST /usage/events so far. */
function uploads() {
  return global.fetch.mock.calls
    .filter(([url]) => url.endsWith('/usage/events'))
    .map(([, init]) => JSON.parse(init.body).events)
}

beforeEach(() => {
  __resetForTests()
  store.__clear()
  jest.clearAllMocks()
  getStoredToken.mockResolvedValue('session-token')
  global.fetch = jest.fn(() => respond(200))
})

afterEach(() => {
  jest.useRealTimers()
})

describe('recording', () => {
  it('queues an event with an id, a type, an ISO time and clean properties', async () => {
    track('screen_viewed', { screen: 'Today', nested: { a: 1 }, skip: undefined }, Date.UTC(2026, 11, 16, 9))
    await flushUsageEvents()
    const [batch] = uploads()
    expect(batch).toHaveLength(1)
    expect(batch[0]).toEqual({
      id: expect.stringMatching(/^[a-z0-9-]{8,64}$/),
      type: 'screen_viewed',
      occurred_at: '2026-12-16T09:00:00.000Z',
      properties: { screen: 'Today' },
    })
  })

  it('saves the queue to the store shortly after recording', () => {
    jest.useFakeTimers()
    track('app_opened', { source: 'launch' })
    expect(store.writeUsageState).not.toHaveBeenCalled()
    jest.advanceTimersByTime(PERSIST_DELAY_MS)
    expect(store.__saved().queue.map((e) => e.type)).toEqual(['app_opened'])
  })

  it('keeps only the newest MAX_QUEUE events', async () => {
    getStoredToken.mockResolvedValue(null) // signed out: nothing uploads
    jest.useFakeTimers()
    for (let i = 0; i < MAX_QUEUE + 5; i++) track('screen_viewed', { screen: `s${i}` })
    jest.advanceTimersByTime(PERSIST_DELAY_MS)
    const { queue } = store.__saved()
    expect(queue).toHaveLength(MAX_QUEUE)
    expect(queue.at(-1).properties.screen).toBe(`s${MAX_QUEUE + 4}`)
  })

  it('trackOnce logs a key once, even across a restart', async () => {
    expect(trackOnce('block_started:b1@t', 'block_started', { block_id: 'b1' })).toBe(true)
    expect(trackOnce('block_started:b1@t', 'block_started', { block_id: 'b1' })).toBe(false)
    await flushUsageEvents()
    __resetForTests()
    expect(trackOnce('block_started:b1@t', 'block_started', { block_id: 'b1' })).toBe(false)
  })

  it('is a no-op in the web preview', async () => {
    isPreviewActive.mockReturnValue(true)
    track('app_opened')
    expect(isUsageLogEnabled()).toBe(false)
    await flushUsageEvents()
    expect(global.fetch).not.toHaveBeenCalled()
    isPreviewActive.mockReturnValue(false)
  })

  it('never throws, even when the store fails', () => {
    store.writeUsageState.mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    jest.useFakeTimers()
    expect(() => {
      track('app_opened')
      jest.advanceTimersByTime(PERSIST_DELAY_MS)
    }).not.toThrow()
  })
})

describe('uploading', () => {
  it('sends events queued before a restart (offline / app killed)', async () => {
    global.fetch.mockImplementationOnce(() => Promise.reject(new TypeError('offline')))
    track('nudge_shown', { block_id: 'b1' })
    await flushUsageEvents() // offline: kept, and saved
    __resetForTests() // the app is killed and restarted
    await flushUsageEvents()
    expect(uploads()).toHaveLength(2)
    expect(uploads()[1].map((e) => e.type)).toEqual(['nudge_shown'])
    expect(store.__saved().queue).toEqual([])
  })

  it('uploads in batches of BATCH_SIZE with the session token', async () => {
    getStoredToken.mockResolvedValueOnce(null)
    for (let i = 0; i < BATCH_SIZE + 10; i++) track('screen_viewed', { screen: 'Today' })
    await flushUsageEvents()
    getStoredToken.mockResolvedValue('session-token')
    await flushUsageEvents()
    expect(uploads().map((b) => b.length)).toEqual([BATCH_SIZE, 10])
    const [url, init] = global.fetch.mock.calls.at(-1)
    expect(url).toBe('https://api.test/usage/events')
    expect(init.headers.Authorization).toBe('Bearer session-token')
  })

  it.each([
    ['a network error', () => Promise.reject(new TypeError('Network request failed'))],
    ['a 500', () => respond(500)],
    ['a 401', () => respond(401)],
  ])('keeps events for later after %s', async (_name, failure) => {
    global.fetch.mockImplementationOnce(failure)
    track('app_opened')
    await flushUsageEvents()
    await flushUsageEvents()
    expect(uploads()).toHaveLength(2)
    expect(uploads()[1].map((e) => e.type)).toEqual(['app_opened'])
  })

  it('drops a batch the server rejects as malformed (4xx), instead of retrying forever', async () => {
    global.fetch.mockImplementationOnce(() => respond(422, { detail: 'bad' }))
    track('app_opened')
    await flushUsageEvents()
    await flushUsageEvents()
    expect(uploads()).toHaveLength(1)
  })

  it('stops collecting and empties the queue when the server says the log is off', async () => {
    global.fetch.mockImplementationOnce(() => respond(200, { accepted: 0, duplicates: 0, rejected: 0, enabled: false }))
    track('app_opened')
    await flushUsageEvents()
    expect(isUsageLogEnabled()).toBe(false)
    expect(FocusGuard.setUsageLogEnabled).toHaveBeenCalledWith(false)
    track('screen_viewed', { screen: 'Today' })
    await flushUsageEvents()
    expect(uploads()).toHaveLength(1)
    expect(store.__saved()).toMatchObject({ enabled: false, queue: [] })
  })

  it('shares one upload between overlapping flushes', async () => {
    track('app_opened')
    await Promise.all([flushUsageEvents(), flushUsageEvents(), flushUsageEvents()])
    expect(uploads()).toHaveLength(1)
  })

  it('pulls in what the Android guard queued, at the time it happened', async () => {
    FocusGuard.drainUsageEvents.mockResolvedValueOnce(
      JSON.stringify([
        { type: 'nudge_shown', at: Date.UTC(2026, 11, 16, 10), properties: { block_id: 'b1', package: 'com.x' } },
        { type: 'broken' },
      ]),
    )
    await flushUsageEvents()
    expect(uploads()[0]).toEqual([
      expect.objectContaining({
        type: 'nudge_shown',
        occurred_at: '2026-12-16T10:00:00.000Z',
        properties: { block_id: 'b1', package: 'com.x' },
      }),
    ])
  })

  it('survives the native queue failing', async () => {
    FocusGuard.drainUsageEvents.mockRejectedValueOnce(new Error('no context'))
    track('app_opened')
    await expect(flushUsageEvents()).resolves.toBeUndefined()
    expect(uploads()).toHaveLength(1)
  })
})

describe('session', () => {
  it('logs the launch, checks the server switch and turns the native half on', async () => {
    global.fetch.mockImplementation((url) => (url.endsWith('/usage/settings') ? respond(200, { enabled: true }) : respond(200)))
    const stop = startUsageLog()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flushUsageEvents()
    expect(uploads().flat().map((e) => [e.type, e.properties.source])).toEqual([['app_opened', 'launch']])
    expect(FocusGuard.setUsageLogEnabled).toHaveBeenCalledWith(true)
    stop()
  })

  it('sign-out uploads what it can, then forgets the queue and stops the native half', async () => {
    global.fetch.mockImplementation(() => respond(503))
    track('app_opened')
    await endUsageSession()
    expect(store.__saved().queue).toEqual([])
    expect(FocusGuard.setUsageLogEnabled).toHaveBeenCalledWith(false)
  })

  it('records nothing while signed out, so nothing is sent under the next account', async () => {
    await endUsageSession()
    expect(isUsageLogEnabled()).toBe(false)
    trackScreen('SignIn')
    trackApiError({ method: 'POST', path: '/auth/google', status: 500, latencyMs: 5 })
    trackError(new Error('signed-out crash'))
    global.fetch.mockClear()
    global.fetch.mockImplementation((url) => (url.endsWith('/usage/settings') ? respond(200, { enabled: true }) : respond(200)))
    const stop = startUsageLog()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flushUsageEvents()
    expect(uploads().flat().map((e) => e.type)).toEqual(['app_opened'])
    stop()
  })

  it('asks again after sign-out and stays off for an account the server does not log', async () => {
    const heard = []
    onUsageLogEnabledChange((enabled) => heard.push(enabled))
    await endUsageSession()
    expect(store.__saved().enabled).toBe(false)
    global.fetch.mockClear()
    global.fetch.mockImplementation((url) => (url.endsWith('/usage/settings') ? respond(200, { enabled: false }) : respond(200)))
    const stop = startUsageLog()
    await new Promise((resolve) => setTimeout(resolve, 0))
    track('screen_viewed', { screen: 'Today' })
    await flushUsageEvents()
    expect(isUsageLogEnabled()).toBe(false)
    expect(uploads()).toEqual([])
    expect(FocusGuard.setUsageLogEnabled).toHaveBeenLastCalledWith(false)
    expect(heard.at(-1)).toBe(false)
    expect(heard).not.toContain(true)
    stop()
  })
})

describe('helpers', () => {
  it('cleanProperties keeps short scalars only', () => {
    expect(
      cleanProperties({ a: 'x'.repeat(500), n: 3, b: false, z: null, o: {}, l: [1], u: undefined, inf: Infinity }),
    ).toEqual({ a: 'x'.repeat(MAX_PROP_LENGTH), n: 3, b: false, z: null })
    expect(cleanProperties({ message: 'm'.repeat(1000) }).message).toHaveLength(500)
  })

  it('endpointName drops ids and query strings', () => {
    expect(endpointName('/commitments/3f2a9c1e-0000-4000-8000-1234567890ab?status=open')).toBe('/commitments/:id')
    expect(endpointName('/goals/3f2a9c1e-0000-4000-8000-1234567890ab/log?timezone=UTC')).toBe('/goals/:id/log')
  })

  it('event ids are unique and look like the server expects', () => {
    const ids = new Set(Array.from({ length: 500 }, newEventId))
    expect(ids.size).toBe(500)
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/)
  })

  it('trackError records the stack and kind', async () => {
    trackError(new TypeError('x is undefined'), { kind: 'unhandled_rejection' })
    trackApiError({ method: 'get', path: '/focus/today?timezone=UTC', status: 500, latencyMs: 12.4 })
    await flushUsageEvents()
    const [err, api] = uploads()[0]
    expect(err).toMatchObject({ type: 'client_error', properties: { kind: 'unhandled_rejection', name: 'TypeError', message: 'x is undefined', fatal: false } })
    expect(err.properties.stack).toContain('TypeError')
    expect(api.properties).toMatchObject({ method: 'GET', endpoint: '/focus/today', status: 500, latency_ms: 12, network: false })
  })

  it('trackPermission logs a permission only when its state changes', async () => {
    trackPermission('notifications', true)
    trackPermission('notifications', true)
    trackPermission('notifications', false)
    await flushUsageEvents()
    expect(uploads()[0].map((e) => e.properties.granted)).toEqual([true, false])
  })
})
