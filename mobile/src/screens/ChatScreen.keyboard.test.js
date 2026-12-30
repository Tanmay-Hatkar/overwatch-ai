/**
 * ChatScreen.keyboard.test.js — on Android the message box moves up by
 * exactly the part of the screen the keyboard covers, and back down when it
 * closes. One scenario per file; see chatScreenTestUtils.js for why.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'
import { act, render } from '@testing-library/react-native'
import { Platform } from 'react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))

import { closeKeyboard, gapBelow, layOut, openKeyboard } from '../lib/keyboardTestUtils'
import ChatScreen from './ChatScreen'
import { navigation } from './chatScreenTestUtils'

const KEYBOARD_TOP = 550
const originalOS = Platform.OS

describe('ChatScreen — Android keyboard', () => {
  beforeEach(() => {
    Platform.OS = 'android'
  })

  afterEach(() => {
    Platform.OS = originalOS
  })

  it('keeps the message box above the keyboard, with no second gap in a window that shrank', async () => {
    const screen = await render(<ChatScreen navigation={navigation} route={{}} />)
    await act(async () => {})

    // Tab bar showing, keyboard closed.
    await layOut(screen.root, 780)
    expect(gapBelow(screen.root)).toBe(0)

    // The keyboard opens over the window; the tab bar then hides, so the
    // screen grows to the bottom edge and more of it is covered.
    await openKeyboard(KEYBOARD_TOP)
    expect(gapBelow(screen.root)).toBe(780 - KEYBOARD_TOP)
    await layOut(screen.root, 876)
    expect(gapBelow(screen.root)).toBe(876 - KEYBOARD_TOP)

    // A window the phone already shrank to the keyboard's top needs no gap.
    await layOut(screen.root, KEYBOARD_TOP)
    expect(gapBelow(screen.root)).toBe(0)

    await layOut(screen.root, 876)
    await closeKeyboard()
    expect(gapBelow(screen.root)).toBe(0)
  })
})
