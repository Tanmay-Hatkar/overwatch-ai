/**
 * api.test.js — covers the chat/briefing/reflection additions to the API
 * client. Mocks global.fetch and SecureStore directly rather than relying
 * on jest-expo's auto-mocks, so the request shape (method, body, auth
 * header) is asserted explicitly against what the backend actually expects.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve('test-token')),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
}))

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { apiBaseUrl: 'https://api.test' } } },
}))

// auth.js mirrors token writes into the home-screen widget's native config
// store (ADR-0020) -- mocked here since api.js -> auth.js -> widget.js pulls
// in the real native module, which throws in the jest-expo test environment.
jest.mock('../modules/widget', () => ({
  __esModule: true,
  default: {
    configure: jest.fn(() => Promise.resolve()),
    clear: jest.fn(() => Promise.resolve()),
    refreshNow: jest.fn(() => Promise.resolve()),
  },
}))

import {
  sendChatMessage,
  lockDayPlan,
  getChatHistory,
  clearChatHistory,
  getMorningBriefing,
  getEveningReflection,
  createCommitment,
  updateCommitment,
  getFocusToday,
  listFocusTargets,
  addFocusTarget,
  deleteFocusTarget,
  postFocusEvent,
  startCalendarConnect,
  completeCalendarConnect,
} from './api'
import { trackApiError } from './lib/usageLog'

function mockFetchOnce(body, { status = 200 } = {}) {
  global.fetch = jest.fn(() =>
    Promise.resolve({
      ok: status < 400,
      status,
      statusText: 'OK',
      json: () => Promise.resolve(body),
    }),
  )
}

describe('api.js — chat', () => {
  beforeEach(() => jest.clearAllMocks())

  it('sendChatMessage POSTs to /chat with message, history, timezone, and bearer auth', async () => {
    mockFetchOnce({ reply: 'Got it.', intent: 'general', commitment: null })

    await sendChatMessage('hi', [{ role: 'user', content: 'earlier' }], 'America/Toronto')

    expect(global.fetch).toHaveBeenCalledTimes(1)
    const [url, options] = global.fetch.mock.calls[0]
    expect(url).toBe('https://api.test/chat')
    expect(options.method).toBe('POST')
    expect(options.headers.Authorization).toBe('Bearer test-token')
    expect(JSON.parse(options.body)).toEqual({
      message: 'hi',
      history: [{ role: 'user', content: 'earlier' }],
      timezone: 'America/Toronto',
    })
  })

  it('sendChatMessage sends a pending day plan only when there is one', async () => {
    const plan = [{ text: 'Gym', start: '2026-10-13T18:00:00Z', duration_minutes: 60, kind: 'task' }]
    mockFetchOnce({ reply: 'Moved.', intent: 'plan_day', plan })
    mockFetchOnce({ reply: 'Hi.', intent: 'general' })

    await sendChatMessage('move gym', [], 'UTC', plan)
    await sendChatMessage('hi', [], 'UTC', [])

    expect(JSON.parse(global.fetch.mock.calls[0][1].body).pending_plan).toEqual(plan)
    expect(JSON.parse(global.fetch.mock.calls[1][1].body)).not.toHaveProperty('pending_plan')
  })

  it('lockDayPlan POSTs the blocks and timezone to /chat/plan/lock', async () => {
    const blocks = [{ text: 'Write', start: '2026-10-13T09:00:00Z', duration_minutes: 90, kind: 'task' }]
    mockFetchOnce({ reply: 'Locked in.', created: [], scheduled: [], skipped: 0 })

    await lockDayPlan(blocks, 'America/Toronto')

    const [url, options] = global.fetch.mock.calls[0]
    expect(url).toBe('https://api.test/chat/plan/lock')
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toEqual({ blocks, timezone: 'America/Toronto' })
  })

  it('sendChatMessage returns clarify_kind/clarify_options through untouched', async () => {
    mockFetchOnce({
      reply: 'Repeat every day?',
      intent: 'clarify',
      commitment: null,
      clarify_kind: 'confirm_recurring',
      clarify_options: ['Yes, daily', 'No, just once'],
    })

    const result = await sendChatMessage('add it to my routine')

    expect(result.clarify_kind).toBe('confirm_recurring')
    expect(result.clarify_options).toEqual(['Yes, daily', 'No, just once'])
  })

  it('getChatHistory GETs /chat/history with a limit param', async () => {
    mockFetchOnce([])
    await getChatHistory(10)
    expect(global.fetch.mock.calls[0][0]).toBe('https://api.test/chat/history?limit=10')
  })

  it('clearChatHistory DELETEs /chat/history', async () => {
    global.fetch = jest.fn(() => Promise.resolve({ ok: true, status: 204 }))
    await clearChatHistory()
    expect(global.fetch.mock.calls[0][1].method).toBe('DELETE')
  })
})

describe('api.js — briefings & reflections', () => {
  beforeEach(() => jest.clearAllMocks())

  it('getMorningBriefing GETs /briefings/today with the device timezone by default', async () => {
    mockFetchOnce({ content: 'x', today_count: 0, overdue_count: 0, cached: false })
    await getMorningBriefing()
    const url = global.fetch.mock.calls[0][0]
    expect(url).toMatch(/^https:\/\/api\.test\/briefings\/today\?timezone=/)
  })

  it('getMorningBriefing sets force_regenerate when requested', async () => {
    mockFetchOnce({ content: 'x' })
    await getMorningBriefing({ forceRegenerate: true, timezone: 'UTC' })
    const url = global.fetch.mock.calls[0][0]
    expect(url).toBe('https://api.test/briefings/today?force_regenerate=true&timezone=UTC')
  })

  it('getEveningReflection GETs /reflections/today', async () => {
    mockFetchOnce({ content: 'x' })
    await getEveningReflection({ timezone: 'UTC' })
    expect(global.fetch.mock.calls[0][0]).toBe('https://api.test/reflections/today?timezone=UTC')
  })
})

// Which local day a day task lands on depends on it (ADR-0049).
const TZ = `?timezone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`

describe('api.js — commitments (timed blocks, ADR-0027)', () => {
  beforeEach(() => jest.clearAllMocks())

  it('createCommitment sends duration_minutes, focus, the kind picked and the must-do star', async () => {
    mockFetchOnce({ id: 'c1' }, { status: 201 })
    await createCommitment({
      text: 'Interview prep',
      due_at: '2026-05-12T18:30:00.000Z',
      duration_minutes: 90,
      focus: true,
      kind: 'focus',
      must_do: true,
    })
    const [url, options] = global.fetch.mock.calls[0]
    expect(url).toBe(`https://api.test/commitments${TZ}`)
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toEqual({
      text: 'Interview prep',
      due_at: '2026-05-12T18:30:00.000Z',
      duration_minutes: 90,
      focus: true,
      kind: 'focus',
      must_do: true,
    })
  })

  it('createCommitment defaults to no length and unguarded', async () => {
    mockFetchOnce({ id: 'c2' }, { status: 201 })
    await createCommitment({ text: 'Call mom' })
    const body = JSON.parse(global.fetch.mock.calls[0][1].body)
    expect(body.duration_minutes).toBeNull()
    expect(body.focus).toBe(false)
    expect(body.kind).toBeNull() // the server infers it
    expect(body.must_do).toBe(false)
  })

  it('updateCommitment PATCHes an explicit null duration so the server clears it', async () => {
    mockFetchOnce({ id: 'c1' })
    await updateCommitment('c1', { duration_minutes: null, focus: false })
    const [url, options] = global.fetch.mock.calls[0]
    expect(url).toBe(`https://api.test/commitments/c1${TZ}`)
    expect(options.method).toBe('PATCH')
    expect(JSON.parse(options.body)).toEqual({ duration_minutes: null, focus: false })
  })
})

describe('api.js — focus rules (ADR-0029)', () => {
  beforeEach(() => jest.clearAllMocks())

  it('getFocusToday GETs /focus/today with the timezone', async () => {
    mockFetchOnce({ blocks: [], targets: [] })
    await getFocusToday('America/Toronto')
    expect(global.fetch.mock.calls[0][0]).toBe('https://api.test/focus/today?timezone=America%2FToronto')
  })

  it('listFocusTargets GETs /focus/targets', async () => {
    mockFetchOnce([])
    await listFocusTargets()
    expect(global.fetch.mock.calls[0][0]).toBe('https://api.test/focus/targets')
  })

  it('addFocusTarget POSTs exactly {kind, value}', async () => {
    mockFetchOnce({ id: 't1' }, { status: 201 })
    await addFocusTarget({ kind: 'android_package', value: 'com.instagram.android' })
    const [url, options] = global.fetch.mock.calls[0]
    expect(url).toBe('https://api.test/focus/targets')
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toEqual({ kind: 'android_package', value: 'com.instagram.android' })
  })

  it('deleteFocusTarget DELETEs the target', async () => {
    mockFetchOnce(null, { status: 204 })
    await deleteFocusTarget('t1')
    const [url, options] = global.fetch.mock.calls[0]
    expect(url).toBe('https://api.test/focus/targets/t1')
    expect(options.method).toBe('DELETE')
  })

  it('postFocusEvent sends the outcome and nothing else', async () => {
    mockFetchOnce({ id: 'e1' }, { status: 201 })
    await postFocusEvent({ block_id: 'b1', outcome: 'went_back', occurred_at: '2026-11-30T19:40:00.000Z' })
    const [url, options] = global.fetch.mock.calls[0]
    expect(url).toBe('https://api.test/focus/events')
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toEqual({
      block_id: 'b1',
      outcome: 'went_back',
      occurred_at: '2026-11-30T19:40:00.000Z',
    })
  })

  it('HTTP errors carry their status so callers can tell retryable from rejected', async () => {
    mockFetchOnce({ detail: 'nope' }, { status: 404 })
    await expect(postFocusEvent({ block_id: 'b1', outcome: 'moved', occurred_at: 'x' })).rejects.toMatchObject({
      status: 404,
    })
  })
})

describe('api.js — calendar connect (ADR-0031)', () => {
  beforeEach(() => jest.clearAllMocks())

  it('startCalendarConnect sends the PKCE challenge', async () => {
    mockFetchOnce({ auth_url: 'https://accounts.google.com/x' })
    await startCalendarConnect('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
    const [url, options] = global.fetch.mock.calls[0]
    expect(url).toBe('https://api.test/calendar/connect/google/start')
    expect(JSON.parse(options.body)).toEqual({ code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM' })
  })

  it('completeCalendarConnect surfaces the server\'s error code', async () => {
    mockFetchOnce({ detail: 'state_invalid' }, { status: 400 })
    const body = { code: 'c', state: 's', code_verifier: 'v'.repeat(43) }
    await expect(completeCalendarConnect(body)).rejects.toMatchObject({ status: 400, detail: 'state_invalid' })
    const [url, options] = global.fetch.mock.calls[0]
    expect(url).toBe('https://api.test/calendar/connect/google/complete')
    expect(options.headers.Authorization).toBe('Bearer test-token')
    expect(JSON.parse(options.body)).toEqual(body)
  })
})

describe('api.js — usage log (ADR-0036)', () => {
  beforeEach(() => jest.clearAllMocks())

  it('reports a failed call with method, path, status and latency', async () => {
    mockFetchOnce({ detail: 'boom' }, { status: 500 })
    await expect(updateCommitment('c1', { status: 'done' })).rejects.toMatchObject({ status: 500 })
    expect(trackApiError).toHaveBeenCalledWith({
      method: 'PATCH',
      path: `/commitments/c1${TZ}`,
      status: 500,
      latencyMs: expect.any(Number),
      network: false,
    })
  })

  it('reports a network failure once, after the last retry', async () => {
    global.fetch = jest.fn(() => Promise.reject(new TypeError('Network request failed')))
    await expect(createCommitment({ text: 'x' })).rejects.toBeInstanceOf(TypeError)
    expect(trackApiError).toHaveBeenCalledTimes(1)
    expect(trackApiError).toHaveBeenCalledWith(expect.objectContaining({ method: 'POST', status: null, network: true }))
  })

  it('does not report successful calls', async () => {
    mockFetchOnce([])
    await listFocusTargets()
    expect(trackApiError).not.toHaveBeenCalled()
  })
})
