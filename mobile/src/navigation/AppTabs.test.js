/**
 * AppTabs.test.js — the bottom tab bar reaches Today, Upcoming, Chat,
 * Goals and Reflect (ADR-0033, ADR-0051). The screens are stubbed: each has its own tests.
 * One render per file; see screens/chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

function mockScreen(label) {
  const { Text } = require('react-native')
  return function MockScreen() {
    return <Text>{label}</Text>
  }
}
jest.mock('../screens/TodayScreen', () => mockScreen('today screen'))
jest.mock('../screens/UpcomingScreen', () => mockScreen('upcoming screen'))
jest.mock('../screens/ChatScreen', () => mockScreen('chat screen'))
jest.mock('../screens/GoalsScreen', () => mockScreen('goals screen'))
jest.mock('../screens/ReflectScreen', () => mockScreen('reflect screen'))
jest.mock('../screens/FocusDisclosureScreen', () => mockScreen('disclosure screen'))
jest.mock('../screens/FocusGuardScreen', () => mockScreen('guard screen'))
jest.mock('../screens/SettingsScreen', () => mockScreen('settings screen'))

import AppTabs from './AppTabs'

describe('AppTabs', () => {
  it('opens on Today and switches between the five tabs', async () => {
    const screen = await render(
      <NavigationContainer>
        <AppTabs />
      </NavigationContainer>,
    )

    expect(screen.getByText('today screen')).toBeTruthy()
    for (const [tab, body] of [
      ['Upcoming', 'upcoming screen'],
      ['Chat', 'chat screen'],
      ['Goals', 'goals screen'],
      ['Reflect', 'reflect screen'],
    ]) {
      await act(async () => {
        fireEvent.press(screen.getByText(tab))
      })
      expect(screen.getByText(body)).toBeTruthy()
    }
  })
})
