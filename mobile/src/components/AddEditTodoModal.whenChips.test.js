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
  it('starts a new task on the next slot, so a quick save still has a when (ADR-0044)', async () => {
    const onSave = jest.fn()
    const screen = await render(<AddEditTodoModal visible initial={null} onSave={onSave} onCancel={jest.fn()} />)
    expect(screen.getByLabelText('Evening').props.accessibilityState).toMatchObject({ selected: true })

    await fireEvent.changeText(screen.getByPlaceholderText('What do you need to do?'), 'Record the video')
    await fireEvent.press(screen.getByText('Save'))

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ due_at: new Date(2026, 9, 13, 19, 0).toISOString(), must_do: false }),
    )
  })

  it('saves After lunch as 2 PM tomorrow once today\'s has passed, with a length and guard', async () => {
    const onSave = jest.fn()
    const screen = await render(<AddEditTodoModal visible initial={null} onSave={onSave} onCancel={jest.fn()} />)

    await fireEvent.changeText(screen.getByPlaceholderText('What do you need to do?'), 'Deep work')
    await fireEvent.press(screen.getByLabelText('After lunch'))
    expect(screen.getByLabelText('After lunch').props.accessibilityState).toMatchObject({ selected: true })
    await fireEvent.press(screen.getByLabelText('Duration 3 hr'))
    await fireEvent(screen.getByLabelText('Guard this block'), 'valueChange', true)
    await fireEvent.press(screen.getByText('Save'))

    expect(onSave).toHaveBeenCalledWith({
      text: 'Deep work',
      due_at: new Date(2026, 9, 14, 14, 0).toISOString(),
      duration_minutes: 180,
      focus: true,
      kind: 'todo',
      must_do: false,
    })
  })

  it('stars the task as today\'s must-do', async () => {
    const onSave = jest.fn()
    const screen = await render(<AddEditTodoModal visible initial={null} onSave={onSave} onCancel={jest.fn()} />)

    await fireEvent.changeText(screen.getByPlaceholderText('What do you need to do?'), 'Edit the video')
    await fireEvent(screen.getByLabelText("Today's must-do"), 'valueChange', true)
    expect(screen.getByText(/keep nudging until it’s done/)).toBeTruthy()
    await fireEvent.press(screen.getByText('Save'))

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ text: 'Edit the video', must_do: true }))
  })

  it('stars and unstars by tapping anywhere on the must-do card, not just the switch', async () => {
    const screen = await render(<AddEditTodoModal visible initial={null} onSave={jest.fn()} onCancel={jest.fn()} />)

    await fireEvent.press(screen.getByText("Today's must-do"))
    expect(screen.getByLabelText("Today's must-do").props.value).toBe(true)
    await fireEvent.press(screen.getByTestId('must-do-card'))
    expect(screen.getByLabelText("Today's must-do").props.value).toBe(false)
  })

  it('keeps an existing must-do starred when editing', async () => {
    const onSave = jest.fn()
    const initial = { id: 'c1', text: 'Edit the video', due_at: null, must_do: true, kind: 'todo' }
    const screen = await render(<AddEditTodoModal visible initial={initial} onSave={onSave} onCancel={jest.fn()} />)
    expect(screen.getByLabelText("Today's must-do").props.value).toBe(true)
    expect(screen.getByLabelText('Anytime').props.accessibilityState).toMatchObject({ selected: true })
  })
})
