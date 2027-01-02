/**
 * AppTabs.focusGuard.test.js — the distraction guard's screens (ADR-0034)
 * are reached from Today, not the bar: opening one hides the tab bar, and
 * going back returns to Today. One render per file.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

function mockScreen(label, target) {
  const { Pressable, Text } = require('react-native')
  return function MockScreen({ navigation }) {
    return (
      <Pressable onPress={() => (target ? navigation.navigate(target) : navigation.goBack())}>
        <Text>{label}</Text>
      </Pressable>
    )
  }
}
jest.mock('../screens/FocusScreen', () => mockScreen('focus screen', 'Today'))
jest.mock('../screens/TodayScreen', () => mockScreen('today screen', 'FocusGuard'))
jest.mock('../screens/UpcomingScreen', () => mockScreen('upcoming screen'))
jest.mock('../screens/ChatScreen', () => mockScreen('chat screen'))
jest.mock('../screens/GoalsScreen', () => mockScreen('goals screen'))
jest.mock('../screens/ReflectScreen', () => mockScreen('reflect screen'))
jest.mock('../screens/FocusDisclosureScreen', () => mockScreen('disclosure screen'))
jest.mock('../screens/FocusGuardScreen', () => mockScreen('guard screen'))
jest.mock('../screens/SettingsScreen', () => mockScreen('settings screen'))

import AppTabs from './AppTabs'

describe('AppTabs — distraction guard routes', () => {
  it('opens the guard without a tab bar and goes back to Today', async () => {
    const screen = await render(
      <NavigationContainer>
        <AppTabs />
      </NavigationContainer>,
    )

    await act(async () => {
      fireEvent.press(screen.getByText('focus screen'))
    })
    await act(async () => {
      fireEvent.press(screen.getByText('today screen'))
    })
    expect(screen.getByText('guard screen')).toBeTruthy()
    expect(screen.queryByRole('tab')).toBeNull()

    await act(async () => {
      fireEvent.press(screen.getByText('guard screen'))
    })
    expect(screen.getByText('today screen')).toBeTruthy()
    expect(screen.getAllByRole('tab')).toHaveLength(3)
  })
})
