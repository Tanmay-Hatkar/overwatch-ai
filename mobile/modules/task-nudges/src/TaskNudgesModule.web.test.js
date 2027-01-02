/**
 * TaskNudgesModule.web.test.js — the web preview's session counts at most
 * the time asked for, like the phone's (ADR-0054).
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'

jest.mock('expo', () => ({ NativeModule: class {}, registerWebModule: (Module) => new Module() }))

import preview from './TaskNudgesModule.web'

const MINUTE = 60_000
const wait = (minutes) => jest.setSystemTime(Date.now() + minutes * MINUTE)

describe('the web preview session', () => {
  beforeEach(async () => {
    jest.useFakeTimers()
    await preview.startSession(JSON.stringify({ id: 'c1', text: 'Write' }), 25)
  })
  afterEach(() => jest.useRealTimers())

  it('counts only the planned length when it is answered hours later', async () => {
    wait(300)
    expect((await preview.answerSession('c1', true)).line).toBe('25 minutes.')
  })

  it('counts the minutes run when it is ended early', async () => {
    wait(10)
    expect((await preview.finishSession()).line).toBe('10 minutes.')
  })

  it('counts time added after the end, not the wait before it', async () => {
    wait(45)
    const extended = await preview.extendSession()
    expect(extended.remainingMs).toBe(15 * MINUTE)
    expect(extended.elapsedMs).toBe(25 * MINUTE)
    wait(5)
    expect((await preview.finishSession()).line).toBe('30 minutes.')
  })

  it('counts all the added time once that has run out too', async () => {
    wait(10)
    await preview.extendSession()
    wait(200)
    expect((await preview.finishSession()).line).toBe('40 minutes.')
  })
})
