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

/**
 * The private usage log (ADR-0036) is imported by api.js and most screens.
 * Its real import graph (backend URL, token store, native modules) doesn't
 * load under the per-test module mocks, and no test should upload events,
 * so every test sees inert stubs. Tests that check what gets logged assert
 * on these mocks; usageLog's own tests call jest.unmock('./usageLog').
 */
jest.mock('./src/lib/usageLog', () => ({
  track: jest.fn(),
  trackOnce: jest.fn(() => true),
  trackScreen: jest.fn(),
  trackError: jest.fn(),
  trackApiError: jest.fn(),
  trackNativeError: jest.fn(),
  trackPermission: jest.fn(),
  setCurrentScreen: jest.fn(),
  isUsageLogEnabled: jest.fn(() => false),
  onUsageLogEnabledChange: jest.fn(() => () => {}),
  flushUsageEvents: jest.fn(() => Promise.resolve()),
  startUsageLog: jest.fn(() => () => {}),
  endUsageSession: jest.fn(() => Promise.resolve()),
  installErrorHandlers: jest.fn(() => () => {}),
}))

/**
 * Voice in Chat (ADR-0039): the phone's speech recognizer and TTS engine
 * are native modules, so every test sees inert fakes. The recognizer fake
 * keeps its listeners so a test can play the recognizer's side with
 * `ExpoSpeechRecognitionModule.__emit('result', {...})`; it reports a
 * recognizer present and the mic already allowed unless a test says
 * otherwise. Tests that check reading aloud assert on expo-speech's mocks.
 */
jest.mock('expo-speech-recognition', () => {
  const listeners = new Map()
  const module = {
    isRecognitionAvailable: jest.fn(() => true),
    getPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true, status: 'granted', canAskAgain: true })),
    requestPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true, status: 'granted', canAskAgain: true })),
    start: jest.fn(),
    stop: jest.fn(),
    abort: jest.fn(),
    addListener: jest.fn((name, fn) => {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(fn)
      return { remove: () => listeners.get(name)?.delete(fn) }
    }),
    __emit: (name, event) => listeners.get(name)?.forEach((fn) => fn(event)),
  }
  return { ExpoSpeechRecognitionModule: module, useSpeechRecognitionEvent: jest.fn() }
})

jest.mock('expo-speech', () => ({
  speak: jest.fn(),
  stop: jest.fn(() => Promise.resolve()),
  isSpeakingAsync: jest.fn(() => Promise.resolve(false)),
  maxSpeechInputLength: 4000,
}))

/**
 * Task nudges (ADR-0044) are a local native module with no JS fallback on
 * Android, so every test sees inert stubs. Tests that check what gets
 * scheduled import the module and assert on these mocks.
 */
jest.mock('./modules/task-nudges', () => ({
  __esModule: true,
  default: {
    startFetch: jest.fn(((n) => () => (n += 1))(0)),
    configure: jest.fn(() => Promise.resolve(true)),
    clear: jest.fn(() => Promise.resolve(true)),
    sync: jest.fn(() => Promise.resolve([])),
    upsert: jest.fn(() => Promise.resolve(true)),
    stopTimer: jest.fn(() => Promise.resolve(true)),
    reopenTask: jest.fn(() => Promise.resolve(true)),
    getSettings: jest.fn(() => Promise.resolve({ intensity: 'normal', dailyBudget: 3 })),
    setIntensity: jest.fn(() => Promise.resolve(true)),
    drainEvents: jest.fn(() => Promise.resolve([])),
    startSession: jest.fn(() => Promise.resolve(null)),
    finishSession: jest.fn(() => Promise.resolve(null)),
    answerSession: jest.fn(() => Promise.resolve(null)),
    extendSession: jest.fn(() => Promise.resolve(null)),
    resumeSession: jest.fn(() => Promise.resolve(null)),
    dismissSession: jest.fn(() => Promise.resolve(true)),
    getSession: jest.fn(() => Promise.resolve(null)),
    canUseFullScreen: jest.fn(() => Promise.resolve(true)),
    openFullScreenSettings: jest.fn(() => Promise.resolve(true)),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  },
}))

/** The ring-alarm module (ADR-0019, ADR-0050), likewise native only: a phone that allows everything. */
jest.mock('./modules/ring-alarm', () => ({
  __esModule: true,
  default: {
    ring: jest.fn(() => Promise.resolve()),
    cancelRing: jest.fn(() => Promise.resolve()),
    checkFullScreenIntentPermission: jest.fn(() => Promise.resolve(true)),
    openFullScreenIntentSettings: jest.fn(() => Promise.resolve()),
    drainPendingRingActions: jest.fn(() => Promise.resolve([])),
    alarmReadiness: jest.fn(() => Promise.resolve({ notifications: true, exact: true, fullScreen: true })),
    openAlarmSetting: jest.fn(() => Promise.resolve()),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  },
}))
