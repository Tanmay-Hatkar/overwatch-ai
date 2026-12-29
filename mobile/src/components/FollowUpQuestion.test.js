/**
 * FollowUpQuestion.test.js — two questions about one follow-up (ADR-0049):
 * a failed save keeps asking, and letting it go drops the Sunday question.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({ updateCommitment: jest.fn() }))

import { updateCommitment } from '../api'
import FollowUpQuestion from './FollowUpQuestion'

const commitment = {
  id: 'f1',
  follow_up_questions: [
    {
      kind: 'no_reply',
      text: 'Keep going, or let it go?',
      answers: [{ label: 'Keep going', changes: null }, { label: 'Let it go', changes: { status: 'abandoned' } }],
    },
    { kind: 'sunday', text: 'Move it to Monday?', answers: [{ label: 'Keep Sunday', changes: null }] },
  ],
}

describe('FollowUpQuestion', () => {
  it('asks one at a time and ends when the follow-up is let go', async () => {
    const onFinished = jest.fn()
    const onAnswered = jest.fn()
    updateCommitment.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({})
    const screen = await render(
      <FollowUpQuestion commitments={[commitment]} onAnswered={onAnswered} onFinished={onFinished} />,
    )
    expect(screen.queryByText('Move it to Monday?')).toBeNull()

    await act(async () => fireEvent.press(screen.getByLabelText('Let it go')))
    await waitFor(() => screen.getByText("Couldn't save that. Try again."))
    expect(onFinished).not.toHaveBeenCalled()

    await act(async () => fireEvent.press(screen.getByLabelText('Let it go')))
    expect(updateCommitment).toHaveBeenLastCalledWith('f1', { status: 'abandoned' })
    expect(onAnswered).toHaveBeenCalledTimes(1)
    expect(onFinished).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Move it to Monday?')).toBeNull()
  })
})
