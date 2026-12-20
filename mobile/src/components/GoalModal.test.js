/**
 * GoalModal.test.js — editing a weekly goal in the shared sheet: the
 * stepper changes the target, Save sends it, and the footer offers undo
 * and delete (ADR-0026, restyled in ADR-0033). One render per file.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import GoalModal from './GoalModal'

const goal = { id: 'g1', text: 'Gym', target_count: 4, done_this_week: 2 }

describe('GoalModal (edit)', () => {
  it('steps the target, saves, and offers undo and delete', async () => {
    const onSave = jest.fn()
    const onUndo = jest.fn()
    const onDelete = jest.fn()
    const screen = await render(
      <GoalModal visible initial={goal} onSave={onSave} onCancel={jest.fn()} onUndo={onUndo} onDelete={onDelete} />,
    )

    expect(screen.getByText('Weekly goal')).toBeTruthy()
    await fireEvent.press(screen.getByLabelText('More'))
    expect(screen.getByLabelText('5 times per week')).toBeTruthy()
    await fireEvent.press(screen.getByText('Save'))
    expect(onSave).toHaveBeenCalledWith({ text: 'Gym', target_count: 5 })

    await fireEvent.press(screen.getByLabelText('Undo the last logged one'))
    expect(onUndo).toHaveBeenCalledWith(goal)
    await fireEvent.press(screen.getByLabelText('Delete Gym'))
    expect(onDelete).toHaveBeenCalledWith(goal)
  })
})
