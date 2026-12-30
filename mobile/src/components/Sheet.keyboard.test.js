/**
 * Sheet.keyboard.test.js — on Android the bottom sheet ends at the top of
 * the keyboard, so the field being typed in can scroll into view.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'
import { render } from '@testing-library/react-native'
import { Platform, Text } from 'react-native'

import { closeKeyboard, gapBelow, layOut, openKeyboard } from '../lib/keyboardTestUtils'
import Sheet from './Sheet'

const originalOS = Platform.OS

describe('Sheet — Android keyboard', () => {
  beforeEach(() => {
    Platform.OS = 'android'
  })

  afterEach(() => {
    Platform.OS = originalOS
  })

  it('ends at the top of the keyboard and drops back when it closes', async () => {
    const screen = await render(
      <Sheet visible title="Edit todo" onCancel={jest.fn()}>
        <Text>Duration</Text>
      </Sheet>,
    )
    const window = screen.root.children[0]

    await layOut(window, 876)
    expect(gapBelow(window)).toBe(0)
    await openKeyboard(550)
    expect(gapBelow(window)).toBe(876 - 550)
    await closeKeyboard()
    expect(gapBelow(window)).toBe(0)
  })
})
