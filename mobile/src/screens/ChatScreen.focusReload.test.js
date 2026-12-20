/**
 * ChatScreen.focusReload.test.js — Chat is a tab that stays mounted
 * (ADR-0033), so coming back to it reloads the history and shows turns
 * the server added meanwhile, such as a stale check-in. One scenario per
 * file; see chatScreenTestUtils.js for why.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(),
}))

import { getChatHistory } from '../api'
import ChatScreen from './ChatScreen'

describe('ChatScreen — back on the tab', () => {
  it('reloads history when the tab regains focus', async () => {
    getChatHistory
      .mockResolvedValueOnce([{ role: 'assistant', content: 'Morning! What is on today?' }])
      .mockResolvedValueOnce([
        { role: 'assistant', content: 'Morning! What is on today?' },
        { role: 'assistant', content: 'Still on for the gym tonight?' },
      ])
    let onFocus
    const navigation = {
      navigate: () => {},
      addListener: (event, callback) => {
        if (event === 'focus') onFocus = callback
        return () => {}
      },
    }
    const now = jest.spyOn(Date, 'now')
    now.mockReturnValue(1_000_000)

    const screen = await render(<ChatScreen navigation={navigation} route={{}} />)
    await waitFor(() => expect(screen.getByText('Morning! What is on today?')).toBeTruthy())

    // A focus right after the first load is skipped; a later one reloads.
    await act(async () => onFocus())
    expect(getChatHistory).toHaveBeenCalledTimes(1)
    now.mockReturnValue(1_000_000 + 60_000)
    await act(async () => onFocus())
    await waitFor(() => expect(screen.getByText('Still on for the gym tonight?')).toBeTruthy())
    expect(getChatHistory).toHaveBeenCalledTimes(2)
    now.mockRestore()
  })
})
