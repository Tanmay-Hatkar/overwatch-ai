/**
 * AddEditTodoModal.timedBlock.test.js — the duration field and "Guard this
 * block" toggle (timed blocks, ADR-0027).
 */
import { describe, it, expect, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import AddEditTodoModal from './AddEditTodoModal'

const TIMED = {
  id: 'c1',
  text: 'Interview prep',
  due_at: '2026-05-12T18:30:00.000Z',
  group_name: '',
  duration_minutes: 90,
  focus: true,
}

function renderModal(props) {
  return render(
    <AddEditTodoModal
      visible
      onSave={jest.fn()}
      onCancel={jest.fn()}
      {...props}
    />,
  )
}

describe('AddEditTodoModal (timed blocks)', () => {
  it('hides duration and guard for Anytime, and saves them as null/false', async () => {
    const onSave = jest.fn()
    const screen = await renderModal({ initial: null, onSave })

    // A new task starts on a slot (ADR-0044), so its length shows at once.
    expect(screen.getByLabelText('Duration in minutes')).toBeTruthy()
    await fireEvent.press(screen.getByLabelText('Anytime'))
    expect(screen.queryByLabelText('Duration in minutes')).toBeNull()
    expect(screen.queryByLabelText('Guard this block')).toBeNull()

    await fireEvent.changeText(screen.getByPlaceholderText('What do you need to do?'), 'Call mom')
    await fireEvent.press(screen.getByText('Save'))

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Call mom', due_at: null, duration_minutes: null, focus: false }),
    )
    // The section-tag UI is gone (ADR-0028): no picker, and saves never send group_name.
    expect(screen.queryByText('Section')).toBeNull()
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('group_name')
  })

  it('prefills an existing block and saves an edited length and guard', async () => {
    const onSave = jest.fn()
    const screen = await renderModal({ initial: TIMED, onSave })

    expect(screen.getByLabelText('Duration in minutes').props.value).toBe('90')
    expect(screen.getByLabelText('Guard this block').props.value).toBe(true)

    await fireEvent.press(screen.getByLabelText('Duration 2 hr'))
    await fireEvent(screen.getByLabelText('Guard this block'), 'valueChange', false)
    await fireEvent.press(screen.getByText('Save'))

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ due_at: TIMED.due_at, duration_minutes: 120, focus: false }),
    )
  })

  it('saves an explicit null when the length is cleared, so the server drops it', async () => {
    const onSave = jest.fn()
    const screen = await renderModal({ initial: TIMED, onSave })

    await fireEvent.changeText(screen.getByLabelText('Duration in minutes'), '')
    await fireEvent.press(screen.getByText('Save'))

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ duration_minutes: null }))
  })

  it('blocks Save on an invalid length', async () => {
    const onSave = jest.fn()
    const screen = await renderModal({ initial: TIMED, onSave })

    await fireEvent.changeText(screen.getByLabelText('Duration in minutes'), '5000')
    expect(screen.getByText('Use whole minutes, up to 1440 (a day).')).toBeTruthy()
    await fireEvent.press(screen.getByText('Save'))

    expect(onSave).not.toHaveBeenCalled()
  })

  it('does not block Save on a leftover invalid length once the due date is off', async () => {
    const onSave = jest.fn()
    const screen = await renderModal({ initial: TIMED, onSave })

    await fireEvent.changeText(screen.getByLabelText('Duration in minutes'), '5000')
    // "Anytime" takes the due time off.
    await fireEvent.press(screen.getByLabelText('Anytime'))
    await fireEvent.press(screen.getByText('Save'))

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ due_at: null, duration_minutes: null, focus: false }),
    )
  })
})
