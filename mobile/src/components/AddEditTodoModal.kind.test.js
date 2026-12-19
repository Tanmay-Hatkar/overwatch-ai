/**
 * AddEditTodoModal.kind.test.js — the "What is it?" kind picker (ADR-0041).
 */
import { describe, it, expect, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import AddEditTodoModal from './AddEditTodoModal'

const MEETING = {
  id: 'c1',
  text: 'Sync with Sam',
  due_at: '2026-12-22T20:00:00.000Z',
  group_name: '',
  duration_minutes: 30,
  focus: false,
  kind: 'meeting',
}

function renderModal(props) {
  return render(<AddEditTodoModal visible onSave={jest.fn()} onCancel={jest.fn()} {...props} />)
}

describe('AddEditTodoModal (kind)', () => {
  it('saves a new item as a todo unless another kind is picked', async () => {
    const onSave = jest.fn()
    const screen = await renderModal({ initial: null, onSave })

    expect(screen.getByLabelText('Kind: Todo').props.accessibilityState).toEqual({ selected: true })
    await fireEvent.changeText(screen.getByPlaceholderText('What do you need to do?'), 'Call mom')
    await fireEvent.press(screen.getByLabelText('Kind: Reminder'))
    await fireEvent.press(screen.getByText('Save'))

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ text: 'Call mom', kind: 'reminder' }))
  })

  it('prefills the kind of an existing item and saves a change', async () => {
    const onSave = jest.fn()
    const screen = await renderModal({ initial: MEETING, onSave })

    expect(screen.getByLabelText('Kind: Meeting').props.accessibilityState).toEqual({ selected: true })
    await fireEvent.press(screen.getByLabelText('Kind: Event'))
    await fireEvent.press(screen.getByText('Save'))

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ kind: 'event' }))
  })

  it('turns the guard on for a focus block and off for a meeting', async () => {
    const onSave = jest.fn()
    const screen = await renderModal({ initial: MEETING, onSave })

    await fireEvent.press(screen.getByLabelText('Kind: Focus'))
    expect(screen.getByLabelText('Guard this block').props.value).toBe(true)
    await fireEvent.press(screen.getByLabelText('Kind: Meeting'))
    expect(screen.getByLabelText('Guard this block').props.value).toBe(false)
  })
})
