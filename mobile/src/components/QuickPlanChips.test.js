/**
 * QuickPlanChips.test.js — one-tap "When?" then "How long?" under a chat
 * receipt (ADR-0044).
 */
import { describe, it, expect, jest, beforeAll, afterAll } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({ updateCommitment: jest.fn(() => Promise.resolve({})) }))

import { updateCommitment } from '../api'
import QuickPlanChips, { quickWhenOptions } from './QuickPlanChips'

// 3:07 PM local; only Date is faked.
const NOW = new Date(2026, 11, 21, 15, 7)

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

describe('QuickPlanChips', () => {
  it('offers only the slots still ahead today, then Tomorrow', () => {
    expect(quickWhenOptions(NOW).map((o) => o.label)).toEqual(['Evening', 'Tomorrow'])
    expect(quickWhenOptions(new Date(2026, 11, 21, 8, 0)).map((o) => o.label)).toEqual([
      'Morning', 'After lunch', 'Evening', 'Tomorrow',
    ])
  })

  it('saves the when, then the length, and re-plans nudges after each', async () => {
    const onChanged = jest.fn()
    const screen = await render(<QuickPlanChips plan={{ id: 'c1', needsWhen: true, needsLength: true }} onChanged={onChanged} />)
    expect(screen.queryByText('How long?')).toBeNull()

    await fireEvent.press(screen.getByLabelText('Evening'))
    await waitFor(() => expect(screen.getByText('How long?')).toBeTruthy())
    expect(updateCommitment).toHaveBeenCalledWith('c1', { due_at: new Date(2026, 11, 21, 19, 0).toISOString() })

    await fireEvent.press(screen.getByLabelText('2 hr'))
    await waitFor(() => expect(screen.getByText(/Evening, .* · 2 hr\. I'll nudge you then\./)).toBeTruthy())
    expect(updateCommitment).toHaveBeenCalledWith('c1', { duration_minutes: 120 })
    expect(onChanged).toHaveBeenCalledTimes(2)
  })

  it('says so when a pick could not be saved', async () => {
    updateCommitment.mockRejectedValueOnce(new Error('offline'))
    const screen = await render(<QuickPlanChips plan={{ id: 'c1', needsWhen: false, needsLength: true }} />)
    await fireEvent.press(screen.getByLabelText('30 min'))
    await waitFor(() => expect(screen.getByText("Couldn't save that. Try again.")).toBeTruthy())
  })
})
