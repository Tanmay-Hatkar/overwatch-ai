/**
 * ChatScreen.planAdjust.test.js — while a day plan waits for a lock-in, the
 * next message carries it as pending_plan, and a re-proposed plan replaces
 * it on screen (ADR-0040). One scenario per file; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  lockDayPlan: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))

import { sendChatMessage } from '../api'
import { track } from '../lib/usageLog'
import ChatScreen from './ChatScreen'
import { navigation, sendViaInput } from './chatScreenTestUtils'

const MORNING = [{ text: 'Gym', start: '2030-01-02T09:00:00Z', duration_minutes: 60, kind: 'task' }]
const EVENING = [{ text: 'Gym', start: '2030-01-02T18:00:00Z', duration_minutes: 60, kind: 'task' }]

describe('ChatScreen — adjusting a day plan', () => {
  it('sends the pending plan back and shows the new one in its place', async () => {
    sendChatMessage
      .mockResolvedValueOnce({ reply: 'Gym at 9. Lock it in?', intent: 'plan_day', plan: MORNING })
      .mockResolvedValueOnce({ reply: 'Gym moved to 6. Lock it in?', intent: 'plan_day', plan: EVENING })

    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))
    await sendViaInput(screen, 'plan my day, gym')
    await waitFor(() => screen.getByText('Gym at 9. Lock it in?'))
    await sendViaInput(screen, 'move gym to the evening')
    await waitFor(() => screen.getByText('Gym moved to 6. Lock it in?'))

    expect(sendChatMessage.mock.calls[1][3]).toEqual(MORNING)
    expect(screen.getAllByLabelText('Lock it in')).toHaveLength(1)
    expect(screen.getByText('Replaced by a newer plan.')).toBeTruthy()
    const proposed = track.mock.calls.filter(([type]) => type === 'day_plan_proposed').map(([, p]) => p.adjusted)
    expect(proposed).toEqual([false, true])
  })
})
