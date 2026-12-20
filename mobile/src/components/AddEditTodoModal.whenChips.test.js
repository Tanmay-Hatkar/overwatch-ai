/**
 * AddEditTodoModal.whenChips.test.js — the "When?" quick picks set the
 * due time, and Anytime clears it (ADR-0033).
 */
import { describe, it, expect, jest, beforeAll, afterAll } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import AddEditTodoModal from './AddEditTodoModal'

// 2:07pm local; only Date is faked.
const NOW = new Date(2026, 9, 13, 14, 7)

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

describe('AddEditTodoModal (When? quick picks)', () => {
  it('saves Tonight as 8 PM today with the length and guard that then appear', async () => {
    const onSave = jest.fn()
    const screen = await render(<AddEditTodoModal visible initial={null} onSave={onSave} onCancel={jest.fn()} />)
    expect(screen.getByLabelText('Anytime').props.accessibilityState).toMatchObject({ selected: true })

    await fireEvent.changeText(screen.getByPlaceholderText('What do you need to do?'), 'Deep work')
    await fireEvent.press(screen.getByLabelText('Tonight'))
    expect(screen.getByLabelText('Tonight').props.accessibilityState).toMatchObject({ selected: true })
    await fireEvent.press(screen.getByLabelText('Duration 1.5 hr'))
    await fireEvent(screen.getByLabelText('Guard this block'), 'valueChange', true)
    await fireEvent.press(screen.getByText('Save'))

    expect(onSave).toHaveBeenCalledWith({
      text: 'Deep work',
      due_at: new Date(2026, 9, 13, 20, 0).toISOString(),
      duration_minutes: 90,
      focus: true,
      kind: 'todo',
    })
  })
})
