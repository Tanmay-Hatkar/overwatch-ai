/**
 * focusSession.test.js — the clock and the view of a session, and the task
 * it is saved as (ADR-0054).
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import { Platform } from 'react-native'

const mockDevice = new Map()
jest.mock('./deviceStore', () => ({
  readDevice: async (key) => mockDevice.get(key) ?? null,
  writeDevice: async (key, value) => void mockDevice.set(key, value),
}))
jest.mock('../api', () => ({ createCommitment: jest.fn(), updateCommitment: jest.fn(() => Promise.resolve({})) }))
jest.mock('./focusGuard', () => ({ syncFocusPlan: jest.fn() }))

import TaskNudges from '../../modules/task-nudges'
import { createCommitment, updateCommitment } from '../api'
import { syncFocusPlan } from './focusGuard'
import {
  DEFAULT_SESSION_MINUTES,
  answerSession,
  clockText,
  elapsedMs,
  lastMinutes,
  needsAnswer,
  phaseOf,
  remainingMs,
  saveSessionTask,
  startSession,
} from './focusSession'

const MIN = 60_000
const AT = Date.parse('2027-01-02T09:00:00Z')
const at = (min) => new Date(AT + min * MIN)
const running = { phase: 'running', commitmentId: 'c1', text: 'Write', startedAt: AT, elapsedMs: 5 * MIN, remainingMs: 20 * MIN, at: AT }

beforeEach(() => {
  jest.clearAllMocks()
  mockDevice.clear()
})

describe('the clock', () => {
  it('moves on from when it was read', () => {
    expect(remainingMs(running, at(3))).toBe(17 * MIN)
    expect(elapsedMs(running, at(3))).toBe(8 * MIN)
  })

  it('stands still while paused', () => {
    const paused = { ...running, phase: 'paused' }
    expect(remainingMs(paused, at(30))).toBe(20 * MIN)
    expect(elapsedMs(paused, at(30))).toBe(5 * MIN)
  })

  it('reads as minutes and seconds, never 0:00 while it runs', () => {
    expect(clockText(24 * MIN + 5_000)).toBe('24:05')
    expect(clockText(84 * MIN + 5_000)).toBe('1:24:05')
    expect(clockText(1)).toBe('0:01')
  })
})

describe('which view', () => {
  it('asks once the time is up, and not before', () => {
    expect(phaseOf(running, at(19))).toBe('running')
    expect(phaseOf(running, at(20))).toBe('time_up')
    expect(needsAnswer(running, at(20))).toBe(true)
    expect(needsAnswer(running, at(19))).toBe(false)
  })

  it('never ends one without a length', () => {
    expect(phaseOf({ ...running, remainingMs: null }, at(900))).toBe('running')
  })

  it('follows the phone for the rest', () => {
    expect(phaseOf(null, at(0))).toBe('idle')
    expect(phaseOf({ ...running, phase: 'paused' }, at(900))).toBe('paused')
    expect(phaseOf({ phase: 'asking' }, at(0))).toBe('asking')
    expect(phaseOf({ phase: 'answered' }, at(0))).toBe('answered')
  })
})

describe('starting', () => {
  it('saves the words for now, with the length, guarded', async () => {
    createCommitment.mockResolvedValue({ id: 'c1' })
    await saveSessionTask('Write', 25)
    const [body] = createCommitment.mock.calls[0]
    expect(body).toMatchObject({ text: 'Write', duration_minutes: 25, focus: true, kind: 'focus' })
    expect(Math.abs(Date.parse(body.due_at) - Date.now())).toBeLessThan(5_000)
  })

  it('remembers the length for next time, once it really started', async () => {
    expect(await lastMinutes()).toBe(DEFAULT_SESSION_MINUTES)
    expect(await startSession({ id: 'c1' }, 45)).toBeNull()
    expect(await lastMinutes()).toBe(DEFAULT_SESSION_MINUTES)
    expect(syncFocusPlan).not.toHaveBeenCalled()

    TaskNudges.startSession.mockResolvedValueOnce(running)
    expect(await startSession({ id: 'c1' }, 45)).toEqual(running)
    expect(TaskNudges.startSession).toHaveBeenLastCalledWith('{"id":"c1"}', 45)
    expect(await lastMinutes()).toBe(45)
    expect(syncFocusPlan).toHaveBeenCalledTimes(1)
  })

  it('gives null when the phone fails, instead of throwing', async () => {
    TaskNudges.startSession.mockRejectedValueOnce(new Error('no alarm manager'))
    expect(await startSession({ id: 'c1' }, 45)).toBeNull()
  })
})

describe('answering', () => {
  const realOS = Platform.OS
  it('leaves closing the task to the phone, and does it here only in the browser', async () => {
    Platform.OS = 'android'
    await answerSession(running, true)
    expect(TaskNudges.answerSession).toHaveBeenCalledWith('c1', true)
    expect(updateCommitment).not.toHaveBeenCalled()

    Platform.OS = 'web'
    await answerSession(running, false)
    expect(updateCommitment).not.toHaveBeenCalled()
    await answerSession(running, true)
    expect(updateCommitment).toHaveBeenCalledWith('c1', { status: 'done' })
    Platform.OS = realOS
  })
})
