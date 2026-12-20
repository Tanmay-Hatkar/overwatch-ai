/**
 * ChatScreen.usageLog.test.js — a sent message is logged in the private
 * usage log (ADR-0036) by length and outcome only, never its words, along
 * with the plan chat created. One scenario per file deliberately; see
 * chatScreenTestUtils.js for why.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))

import { sendChatMessage } from '../api'
import { track } from '../lib/usageLog'
import ChatScreen from './ChatScreen'
import { navigation, sendViaInput } from './chatScreenTestUtils'

describe('ChatScreen — usage log', () => {
  it('logs the message length and the created plan, never the text', async () => {
    sendChatMessage.mockResolvedValueOnce({
      reply: 'Got it — calling mom Wednesday at 3pm.',
      intent: 'add_commitment',
      commitment: { id: 'c1', text: 'Call mom', due_at: '2026-12-16T15:00:00Z', duration_minutes: 30, focus: false },
    })

    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))
    await sendViaInput(screen, 'call mom tomorrow at 3pm')

    await waitFor(() => expect(screen.getByText('Added a todo: Call mom')).toBeTruthy())
    const logged = Object.fromEntries(track.mock.calls.map(([type, props]) => [type, props]))
    expect(logged.chat_message_sent).toEqual({
      length: 'call mom tomorrow at 3pm'.length,
      intent: 'add_commitment',
      reply_ms: expect.any(Number),
      ok: true,
      via: 'typed',
      read_aloud: false,
    })
    expect(logged.plan_created).toEqual({
      commitment_id: 'c1',
      timed: true,
      focus: false,
      duration_minutes: 30,
      source: 'chat',
    })
    expect(JSON.stringify(track.mock.calls).toLowerCase()).not.toContain('mom')
  })
})
