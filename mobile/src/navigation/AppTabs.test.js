/**
 * AppTabs.test.js — the app opens on Focus, with Today and Upcoming beside
 * it; Chat opens over the bar and comes back, and a tab that is put away
 * lands on Today (ADR-0054). The screens are stubbed: each has its own
 * tests. One render per file; see screens/chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native'

function mockScreen(label) {
  const { Text } = require('react-native')
  return function MockScreen() {
    return <Text>{label}</Text>
  }
}
jest.mock('../screens/FocusScreen', () => mockScreen('focus screen'))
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
  it('opens on Focus, and keeps Chat and the put-away tabs off the bar', async () => {
    const ref = createNavigationContainerRef()
    const screen = await render(
      <NavigationContainer ref={ref}>
        <AppTabs />
      </NavigationContainer>,
    )
    const go = (work) => act(async () => work())
    const at = () => ref.getCurrentRoute().name

    expect(screen.getByText('focus screen')).toBeTruthy()
    expect(screen.getAllByRole('tab').map((t) => t.props.accessibilityLabel)).toEqual(['Focus', 'Today', 'Upcoming'])
    await go(() => fireEvent.press(screen.getByText('Upcoming')))
    expect(screen.getByText('upcoming screen')).toBeTruthy()

    await go(() => fireEvent.press(screen.getByText('Today')))
    await go(() => ref.navigate('Chat'))
    expect(screen.getByText('chat screen')).toBeTruthy()
    expect(screen.queryByRole('tab')).toBeNull()
    await go(() => ref.goBack())
    expect(at()).toBe('Today')

    for (const putAway of ['Goals', 'Reflect']) {
      await go(() => fireEvent.press(screen.getByText('Focus')))
      await go(() => ref.navigate(putAway))
      expect(at()).toBe('Today')
      expect(screen.getAllByRole('tab')).toHaveLength(3)
    }
  })
})
