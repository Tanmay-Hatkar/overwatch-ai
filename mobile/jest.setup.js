/**
 * jest.setup.js — global test-environment mocks, loaded via package.json's
 * jest.setupFiles before each test file runs.
 *
 * react-native-safe-area-context's own published jest mock
 * (react-native-safe-area-context/jest/mock.tsx) ships as a default export
 * (`export default {...}`), which doesn't line up with this project's named
 * imports (`import { useSafeAreaInsets } from '...'`) once run through our
 * Babel/CJS interop -- named lookups come back undefined. Every screen uses
 * this hook (TodayScreen, ChatScreen, and more to come), so it's mocked
 * once here globally rather than per test file.
 */
jest.mock('react-native-safe-area-context', () => {
  const { createContext } = require('react')
  const insets = { top: 0, right: 0, bottom: 0, left: 0 }
  const frame = { x: 0, y: 0, width: 320, height: 640 }
  return {
    SafeAreaProvider: ({ children }) => children,
    // The bottom tab navigator (ADR-0033) reads insets and frame from context.
    SafeAreaInsetsContext: createContext(insets),
    SafeAreaFrameContext: createContext(frame),
    useSafeAreaInsets: () => insets,
    useSafeAreaFrame: () => frame,
    initialWindowMetrics: { insets, frame },
  }
})

/**
 * Animations (the Now card's countdown ring, goal rings, the swipe row's
 * spring-back) jump straight to their end value in tests, inside the
 * render's act(), instead of ticking on timers after the test has moved on.
 */
{
  const { Animated } = require('react-native')
  const instant = (value, config) => ({
    start: (callback) => {
      value.setValue(config.toValue)
      callback?.({ finished: true })
    },
    stop: () => {},
    reset: () => {},
  })
  Animated.timing = instant
  Animated.spring = instant
}
