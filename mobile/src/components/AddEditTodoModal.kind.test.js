/**
 * AddEditTodoModal.kind.test.js — the "What is it?" kind picker (ADR-0041).
 */
import { describe, it, expect, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import { localDay } from '../lib/dayTasks'
import { SLOT_HOURS } from '../lib/when'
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

  it('keeps a follow-up on its day with no time, and moves it by day (ADR-0049)', async () => {
    const onSave = jest.fn()
    const followUp = { id: 'f1', text: 'Follow up with Acme', kind: 'follow_up', due_at: null, due_on: '2027-01-01' }
    const screen = await renderModal({ initial: followUp, onSave })

    expect(screen.getByText('Any time')).toBeTruthy()
    await fireEvent.press(screen.getByText('Save'))
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'follow_up', due_at: null, due_on: '2027-01-01' }),
    )

    await fireEvent.press(screen.getByText('Tomorrow'))
    await fireEvent.press(screen.getByText('Save'))
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ due_at: null, due_on: localDay(tomorrow) }))

    await fireEvent.press(screen.getByText('Evening'))
    await fireEvent.press(screen.getByText('Save'))
    const timed = onSave.mock.calls.at(-1)[0]
    expect(timed.due_at).toEqual(expect.any(String))
    expect(timed.due_on).toBeUndefined()
  })

  it('keeps any day task without a time when its kind is tapped after Tomorrow', async () => {
    const onSave = jest.fn()
    const plants = { id: 'p1', text: 'Water the plants', kind: 'todo', due_at: null, due_on: '2027-01-01' }
    const screen = await renderModal({ initial: plants, onSave })

    await fireEvent.press(screen.getByText('Tomorrow'))
    await fireEvent.press(screen.getByLabelText('Kind: Todo'))
    await fireEvent.press(screen.getByText('Save'))

    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ due_at: null, due_on: localDay(tomorrow) }))
  })

  it('gives a new follow-up no time unless one is picked, and offers no must-do for it (ADR-0049)', async () => {
    const onSave = jest.fn()
    const screen = await renderModal({ initial: null, onSave })
    await fireEvent.changeText(screen.getByPlaceholderText('What do you need to do?'), 'Follow up with Acme')
    expect(screen.getByTestId('must-do-card')).toBeTruthy()

    // The sheet opens on the next free slot, which nobody asked for.
    await fireEvent.press(screen.getByLabelText('Kind: Follow-up'))
    expect(screen.queryByTestId('must-do-card')).toBeNull()
    await fireEvent.press(screen.getByText('Save'))
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ due_at: null, due_on: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), must_do: false }),
    )

    // A picked time stays, also when the kind is tapped again.
    await fireEvent.press(screen.getByText('Evening'))
    await fireEvent.press(screen.getByLabelText('Kind: Follow-up'))
    await fireEvent.press(screen.getByText('Save'))
    expect(new Date(onSave.mock.calls.at(-1)[0].due_at).getHours()).toBe(SLOT_HOURS.evening)
  })

  it('does not carry a new task\'s suggested time into the next task edited', async () => {
    const onSave = jest.fn()
    const sheet = (props) => <AddEditTodoModal initial={null} onSave={onSave} onCancel={jest.fn()} {...props} />
    const screen = await render(sheet({ visible: true }))

    const anytime = { id: 't1', text: 'Email Sam', kind: 'todo', due_at: null }
    await screen.rerender(sheet({ visible: false }))
    await screen.rerender(sheet({ visible: true, initial: anytime }))
    await fireEvent.press(screen.getByLabelText('Kind: Routine'))
    await fireEvent.press(screen.getByText('Save'))
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'routine', due_at: null }))

    await screen.rerender(sheet({ visible: false }))
    await screen.rerender(sheet({ visible: true }))
    await screen.rerender(sheet({ visible: false }))
    await screen.rerender(sheet({ visible: true, initial: MEETING }))
    await fireEvent.press(screen.getByLabelText('Kind: Follow-up'))
    await fireEvent.press(screen.getByText('Save'))
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'follow_up', due_at: MEETING.due_at }))
  })

  it('opening "Pick time" and backing out gives a follow-up no time (ADR-0049)', async () => {
    const onSave = jest.fn()
    const initial = { id: 'f1', text: 'Follow up with Acme', kind: 'follow_up', due_at: null, due_on: '2027-01-01' }
    const screen = await renderModal({ initial, onSave })
    await fireEvent.press(screen.getByText('Pick time'))
    await fireEvent.press(screen.getByText('Save'))
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ due_at: null, due_on: '2027-01-01' }))
  })
})
