/**
 * ReflectionScreen.openItems.test.js — the evening's "Still open" list:
 * Move to tomorrow keeps the clock time, Let it go marks the item abandoned
 * after a confirm, and a repeating item is listed without either (it rolls
 * forward on its own; letting it go would end the series). Each change
 * re-plans the phone's task nudges (ADR-0044). One scenario per file; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest, beforeAll, afterAll } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

// 9pm local; only Date is faked so promises and timers run normally.
const NOW = new Date(2026, 9, 9, 21, 0)
const at = (h, m = 0, dayOffset = 0) => new Date(2026, 9, 9 + dayOffset, h, m).toISOString()

jest.mock('../api', () => ({
  getEveningReflection: jest.fn(() => Promise.resolve({ content: 'A calm day.', done_count: 1, open_count: 2 })),
  listCommitments: jest.fn(),
  updateCommitment: jest.fn(() => Promise.resolve({})),
}))
jest.mock('../lib/taskNudges', () => ({
  onTaskNudgesChanged: jest.fn(() => () => {}),
  refreshTaskNudges: jest.fn(() => Promise.resolve([])),
  stopTaskTimer: jest.fn(() => Promise.resolve()),
}))

import { listCommitments, updateCommitment } from '../api'
import { refreshTaskNudges, stopTaskTimer } from '../lib/taskNudges'
import ReflectionScreen from './ReflectionScreen'

beforeAll(() => {
  jest.useFakeTimers({
    now: NOW,
    doNotFake: [
      'nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval',
      'clearInterval', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame',
      'requestIdleCallback', 'cancelIdleCallback', 'hrtime', 'performance',
    ],
  })
})
afterAll(() => jest.useRealTimers())

describe('ReflectionScreen — still open', () => {
  it('moves an item to tomorrow at the same time and lets another go after a confirm', async () => {
    listCommitments.mockResolvedValue([
      { id: 'a', text: 'Send invoice', status: 'open', due_at: at(16, 30, -1) },
      { id: 'b', text: 'Call mom', status: 'open', due_at: at(18) },
      { id: 'c', text: 'Run', status: 'done', due_at: at(7) },
      { id: 'e', text: 'Follow up with Acme', status: 'open', kind: 'follow_up', due_at: null, due_on: '2026-10-09' },
      { id: 'd', text: 'Stretch', status: 'open', due_at: at(8), recurrence: 'daily' },
    ])
    const screen = await render(
      <NavigationContainer>
        <ReflectionScreen navigation={{ navigate: jest.fn() }} />
      </NavigationContainer>,
    )
    await waitFor(() => screen.getByLabelText('Move Send invoice to tomorrow'))
    // Done items aren't "still open".
    expect(screen.queryByLabelText('Move Run to tomorrow')).toBeNull()
    // A repeating item is still listed, but without Move or Let it go.
    expect(screen.getByText('Stretch')).toBeTruthy()
    expect(screen.queryByLabelText('Move Stretch to tomorrow')).toBeNull()
    expect(screen.queryByLabelText('Let Stretch go')).toBeNull()

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Move Send invoice to tomorrow'))
    })
    expect(updateCommitment).toHaveBeenCalledWith('a', { due_at: new Date(2026, 9, 10, 16, 30).toISOString() })
    expect(screen.queryByLabelText('Move Send invoice to tomorrow')).toBeNull()
    expect(refreshTaskNudges).toHaveBeenCalledTimes(1)
    // Moving it is an edit, not a close: a running timer keeps going.
    expect(stopTaskTimer).not.toHaveBeenCalled()

    // A follow-up moves to the day only, so it gets no time and no reminder (ADR-0049).
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Move Follow up with Acme to tomorrow'))
    })
    expect(updateCommitment).toHaveBeenCalledWith('e', { due_on: '2026-10-10' })

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Let Call mom go'))
    })
    expect(updateCommitment).not.toHaveBeenCalledWith('b', expect.anything())
    // The dialog's confirm button is the only button named just "Let it go".
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Let it go' }))
    })
    expect(updateCommitment).toHaveBeenCalledWith('b', { status: 'abandoned' })
    expect(refreshTaskNudges).toHaveBeenCalledTimes(3) // once per change above
    expect(stopTaskTimer).toHaveBeenCalledWith('b', 'dropped')
  })
})
