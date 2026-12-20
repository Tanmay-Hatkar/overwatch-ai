/**
 * ReflectScreen.test.js — the Reflect tab opens on the note Today asked
 * for and flips between the evening reflection and the morning brief
 * (ADR-0033). One render per file; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

jest.mock('../api', () => ({
  getMorningBriefing: jest.fn(() =>
    Promise.resolve({ content: 'Two things today: the standup and the report.', today_count: 2 }),
  ),
  getEveningReflection: jest.fn(() =>
    Promise.resolve({ content: 'You called mom. The gym session is still open.', done_count: 1, open_count: 1 }),
  ),
}))

import ReflectScreen from './ReflectScreen'

const navigation = { navigate: jest.fn() }

describe('ReflectScreen', () => {
  it('opens on the requested note and switches to the other one', async () => {
    const screen = await render(
      <NavigationContainer>
        <ReflectScreen navigation={navigation} route={{ params: { mode: 'evening' } }} />
      </NavigationContainer>,
    )

    await waitFor(() => expect(screen.getByText('You called mom. The gym session is still open.')).toBeTruthy())
    expect(screen.getByText('Reflect')).toBeTruthy()

    await act(async () => {
      fireEvent.press(screen.getByText('Morning'))
    })
    await waitFor(() => expect(screen.getByText('Two things today: the standup and the report.')).toBeTruthy())
    expect(screen.getByText('2 today')).toBeTruthy()

    await act(async () => {
      fireEvent.press(screen.getByText('Plan the day in chat'))
    })
    expect(navigation.navigate).toHaveBeenCalledWith('Chat')
  })
})
