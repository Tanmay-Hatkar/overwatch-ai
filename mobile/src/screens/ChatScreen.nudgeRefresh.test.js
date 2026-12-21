/**
 * ChatScreen.nudgeRefresh.test.js — when chat adds, changes, closes or locks
 * in commitments, the phone's task nudges re-plan at once (ADR-0044) instead
 * of waiting for the next Today load. One scenario per file; see
 * chatScreenTestUtils.js for why.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))
jest.mock('../lib/taskNudges', () => ({ refreshTaskNudges: jest.fn(() => Promise.resolve([])) }))

import { sendChatMessage } from '../api'
import { refreshTaskNudges } from '../lib/taskNudges'
import ChatScreen, { changesPlan } from './ChatScreen'
import { navigation, sendViaInput } from './chatScreenTestUtils'

describe('ChatScreen — task nudges follow chat changes', () => {
  it('re-plans nudges after chat adds a commitment', async () => {
    sendChatMessage.mockResolvedValueOnce({
      reply: 'Added: the YouTube video, today.',
      intent: 'add_commitment',
      commitment: { id: 'c1', text: 'YouTube video' },
    })

    const screen = await render(<ChatScreen navigation={navigation} />)
    await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))
    await sendViaInput(screen, 'I will do the youtube video today')

    await waitFor(() => expect(refreshTaskNudges).toHaveBeenCalledTimes(1))
  })

  it('knows which replies change the plan', () => {
    expect(changesPlan({ intent: 'add_commitment' })).toBe(true)
    expect(changesPlan({ intent: 'modify_commitment' })).toBe(true)
    expect(changesPlan({ intent: 'close_commitment' })).toBe(true)
    expect(changesPlan({ intent: 'confirm_plan', locked_in: { created: [] } })).toBe(true)
    expect(changesPlan({ intent: 'confirm_plan' })).toBe(false)
    expect(changesPlan({ intent: 'chat' })).toBe(false)
    expect(changesPlan(null)).toBe(false)
  })
})
