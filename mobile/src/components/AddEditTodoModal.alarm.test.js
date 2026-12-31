/**
 * AddEditTodoModal.alarm.test.js — an alarm in the edit sheet (ADR-0050): it
 * is called an alarm, always has a time, and can be made a reminder. Other
 * items can't be made alarms here.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import AddEditTodoModal from './AddEditTodoModal'

const ALARM = { id: 'a1', text: 'Wake up', kind: 'alarm', status: 'open', due_at: '2030-05-14T12:00:00.000Z' }

function renderModal(props) {
  return render(<AddEditTodoModal visible onSave={jest.fn()} onCancel={jest.fn()} onDelete={jest.fn()} {...props} />)
}

describe('AddEditTodoModal (alarm)', () => {
  it('shows an alarm as one, without what only a task has', async () => {
    const screen = await renderModal({ initial: ALARM })
    expect(screen.getByText('Edit alarm')).toBeTruthy()
    for (const label of ['Anytime', 'Duration', 'Guard this block', "Today's must-do"]) {
      expect(screen.queryByText(label)).toBeNull()
    }
    expect(screen.getByText('Delete alarm')).toBeTruthy()
  })

  it('becomes a reminder at the same time', async () => {
    const onSave = jest.fn()
    const screen = await renderModal({ initial: ALARM, onSave })
    await fireEvent.press(screen.getByLabelText('Kind: Reminder'))
    expect(screen.getByText('Edit todo')).toBeTruthy()
    await fireEvent.press(screen.getByText('Save'))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ kind: 'reminder', due_at: ALARM.due_at }))
  })

  it('can go back to being an alarm before saving, with the time it had', async () => {
    const onSave = jest.fn()
    const screen = await renderModal({ initial: ALARM, onSave })
    await fireEvent.press(screen.getByLabelText('Kind: Reminder'))
    await fireEvent.press(screen.getByText('Anytime'))
    await fireEvent.press(screen.getByLabelText('Kind: Alarm'))
    await fireEvent.press(screen.getByText('Save'))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ kind: 'alarm', due_at: ALARM.due_at }))
  })

  it('does not offer to make a new or other item an alarm', async () => {
    for (const initial of [null, { ...ALARM, kind: 'reminder' }]) {
      const screen = await renderModal({ initial })
      expect(screen.getByLabelText('Kind: Reminder')).toBeTruthy()
      expect(screen.queryByLabelText('Kind: Alarm')).toBeNull()
      await screen.unmount()
    }
  })
})
