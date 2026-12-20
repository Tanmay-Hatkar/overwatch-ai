/**
 * NowNextCard.next.test.js — one render per file, matching the
 * convention in screens/chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import NowNextCard from './NowNextCard'

const NOW = new Date('2026-10-09T21:00:00')
const commitment = {
  id: 'c1',
  text: 'Finish GenAI interview prep',
  status: 'open',
  due_at: new Date(NOW.getTime() + 45 * 60000).toISOString(),
  reminder_phrase: "You said you'd finish interview prep — starting?",
  duration_minutes: 90,
  focus: true,
}

describe('NowNextCard (next)', () => {
  it('shows the countdown, reminder line, length and guard, and wires the actions', async () => {
    const onDone = jest.fn()
    const onMove = jest.fn()
    const onTalk = jest.fn()
    const screen = await render(
      <NowNextCard
        focus={{ commitment, kind: 'next', start: new Date(commitment.due_at), end: null }}
        now={NOW}
        onDone={onDone}
        onMove={onMove}
        onTalk={onTalk}
      />,
    )

    expect(screen.getByText('UP NEXT')).toBeTruthy()
    expect(screen.getByText(/in 45 min/)).toBeTruthy()
    expect(screen.getByText(commitment.reminder_phrase)).toBeTruthy()
    expect(screen.getByText('1.5 hr block')).toBeTruthy()
    expect(screen.getByLabelText('Guarded block')).toBeTruthy()

    fireEvent.press(screen.getByLabelText('Mark Finish GenAI interview prep done'))
    fireEvent.press(screen.getByLabelText('Move Finish GenAI interview prep'))
    fireEvent.press(screen.getByLabelText('Talk it through in chat'))
    expect(onDone).toHaveBeenCalledWith(commitment)
    expect(onMove).toHaveBeenCalledWith(commitment)
    expect(onTalk).toHaveBeenCalled()
  })
})
