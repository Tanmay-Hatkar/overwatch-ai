/**
 * ReflectScreen.repeatMode.test.js — the Reflect tab stays mounted, so a
 * second request for the same note (Today's "Morning brief" shortcut tapped
 * again after switching to Evening) must still switch the segment (ADR-0033).
 * The harness keeps params the way React Navigation does: `navigate` merges
 * them into the mounted tab and `setParams` replaces keys. One render per
 * file; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { useState } from 'react'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

jest.mock('../api', () => ({
  getMorningBriefing: jest.fn(() => Promise.resolve({ content: 'Brief: the standup first.', today_count: 1 })),
  getEveningReflection: jest.fn(() =>
    Promise.resolve({ content: 'Reflection: the report is still open.', done_count: 0, open_count: 1 }),
  ),
}))

import ReflectScreen from './ReflectScreen'

let askFromToday

function Harness() {
  const [params, setParams] = useState({ mode: 'morning' })
  const merge = (next) => setParams((prev) => ({ ...prev, ...next }))
  askFromToday = (mode) => merge({ mode })
  const navigation = { navigate: jest.fn(), setParams: merge }
  return <ReflectScreen navigation={navigation} route={{ params }} />
}

describe('ReflectScreen — asking for the same note twice', () => {
  it('switches back to the morning brief on a repeated request', async () => {
    const screen = await render(
      <NavigationContainer>
        <Harness />
      </NavigationContainer>,
    )
    await waitFor(() => expect(screen.getByText('Brief: the standup first.')).toBeTruthy())

    await act(async () => {
      fireEvent.press(screen.getByText('Evening'))
    })
    await waitFor(() => expect(screen.getByText('Reflection: the report is still open.')).toBeTruthy())

    await act(async () => {
      askFromToday('morning')
    })
    await waitFor(() => expect(screen.getByText('Brief: the standup first.')).toBeTruthy())
    expect(screen.queryByText('Reflection: the report is still open.')).toBeNull()
  })
})
