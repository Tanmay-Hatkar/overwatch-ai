/**
 * ChatScreen.followUp.test.js — a follow-up that lands on a Sunday (ADR-0047):
 * the reply asks, the answers are buttons, nothing changes until one is
 * tapped, and a tap saves it without another chat message. One scenario per
 * file; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
  updateCommitment: jest.fn(() => Promise.resolve({})),
}))

import { sendChatMessage, updateCommitment } from '../api'
import ChatScreen from './ChatScreen'
import { navigation, sendViaInput } from './chatScreenTestUtils'

const QUESTION = 'The next “Follow up with Acme” lands on Sunday, Jan 3. Move it to Monday?'
const FOLLOW_UP = {
  id: 'f1',
  text: 'Follow up with Acme',
  kind: 'follow_up',
  due_at: null,
  due_on: '2027-01-03',
  repeat_every_days: 4,
  times_done: 0,
  follow_up_questions: [
    {
      kind: 'sunday',
      text: QUESTION,
      answers: [
        { label: 'Move to Monday', changes: { due_on: '2027-01-04' } },
        { label: 'Keep Sunday', changes: null },
      ],
    },
  ],
}

describe('ChatScreen — the Sunday question', () => {
  it('asks once and moves it only when told to', async () => {
    sendChatMessage.mockResolvedValueOnce({
      reply: `Added a follow-up with Acme. ${QUESTION}`,
      intent: 'add_commitment',
      commitment: FOLLOW_UP,
      follow_ups: [FOLLOW_UP],
    })
    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))
    await sendViaInput(screen, 'Applied to Acme, follow up every 4 days')
    await waitFor(() => screen.getByLabelText('Move to Monday'))

    expect(screen.getAllByText(/Move it to Monday\?/)).toHaveLength(1) // in the reply, not repeated
    expect(updateCommitment).not.toHaveBeenCalled()

    updateCommitment.mockResolvedValueOnce({ ...FOLLOW_UP, due_on: '2027-01-04', follow_up_questions: [] })
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Move to Monday'))
    })
    expect(updateCommitment).toHaveBeenCalledWith('f1', { due_on: '2027-01-04' })
    expect(sendChatMessage).toHaveBeenCalledTimes(1)
    // The receipt follows the task to its new day.
    await waitFor(() => screen.getByText(/Jan 4 · every 4 days/))
    await waitFor(() => expect(screen.queryByLabelText('Keep Sunday')).toBeNull())
  })

  it('shows the new day of a follow-up that has a time', async () => {
    const sunday = new Date(2027, 0, 3, 10, 0).toISOString()
    const monday = new Date(2027, 0, 4, 10, 0).toISOString()
    const answers = [{ label: 'Move to Monday', changes: { due_at: monday } }]
    const timed = {
      ...FOLLOW_UP,
      due_on: null,
      due_at: sunday,
      follow_up_questions: [{ kind: 'sunday', text: QUESTION, answers }],
    }
    sendChatMessage.mockResolvedValueOnce({
      reply: `Added. ${QUESTION}`,
      intent: 'add_commitment',
      commitment: timed,
      follow_ups: [timed],
    })
    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))
    await sendViaInput(screen, 'follow up with Acme every 4 days at 10')
    await waitFor(() => screen.getByText(/^Sun .*every 4 days/))

    updateCommitment.mockResolvedValueOnce({ ...timed, due_at: monday, follow_up_questions: [] })
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Move to Monday'))
    })
    await waitFor(() => screen.getByText(/^Mon .*every 4 days/))
    expect(screen.queryByText(/^Sun /)).toBeNull()
  })
})
