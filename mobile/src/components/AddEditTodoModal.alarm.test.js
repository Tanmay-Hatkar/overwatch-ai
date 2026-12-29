/**
 * AddEditTodoModal.alarm.test.js — an alarm in the edit sheet (ADR-0050): it
 * is called an alarm, always has a time, and can be turned off or made a
 * reminder.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import AddEditTodoModal from './AddEditTodoModal'

const ALARM = { id: 'a1', text: 'Wake up', kind: 'alarm', status: 'open', due_at: '2030-05-14T12:00:00.000Z' }

function renderModal(props) {
  return render(<AddEditTodoModal visible onSave={jest.fn()} onCancel={jest.fn()} onDelete={jest.fn()} {...props} />)
}

describe('AddEditTodoModal (alarm)', () => {
  it('shows an alarm as one, without what only a task has, and turns it off', async () => {
    const onTurnOff = jest.fn()
    const screen = await renderModal({ initial: ALARM, onTurnOff })
    expect(screen.getByText('Edit alarm')).toBeTruthy()
    for (const label of ['Anytime', 'Duration', 'Guard this block', "Today's must-do"]) {
      expect(screen.queryByText(label)).toBeNull()
    }
    await fireEvent.press(screen.getByText('Turn off alarm'))
    expect(onTurnOff).toHaveBeenCalledWith(ALARM)
  })

  it('becomes a reminder at the same time', async () => {
    const onSave = jest.fn()
    const screen = await renderModal({ initial: ALARM, onSave })
    await fireEvent.press(screen.getByLabelText('Kind: Reminder'))
    expect(screen.getByText('Edit todo')).toBeTruthy()
    await fireEvent.press(screen.getByText('Save'))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ kind: 'reminder', due_at: ALARM.due_at }))
  })

  it('gives an item with no time one when it is made an alarm', async () => {
    const onSave = jest.fn()
    for (const when of [{ due_on: null }, { due_on: '2030-01-04' }]) {
      const initial = { id: 't1', text: 'Tea', kind: 'todo', status: 'open', due_at: null, must_do: true, ...when }
      const screen = await renderModal({ initial, onSave })
      await fireEvent.press(screen.getByLabelText('Kind: Alarm'))
      await fireEvent.press(screen.getByText('Save'))
      const saved = onSave.mock.calls.at(-1)[0]
      expect(saved).toMatchObject({ kind: 'alarm', focus: false, duration_minutes: null, must_do: false })
      expect(saved.due_on).toBeUndefined()
      const at = new Date(saved.due_at)
      expect(at.getTime()).toBeGreaterThan(0)
      if (when.due_on) expect([at.getFullYear(), at.getMonth(), at.getDate()]).toEqual([2030, 0, 4])
      await screen.unmount()
    }
  })
})
