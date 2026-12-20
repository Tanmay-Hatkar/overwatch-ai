/**
 * TodoItem.darkScheme.test.js — with the device in dark mode, a row draws
 * off-white text (not pure white) meant for a near-black canvas (ADR-0033).
 * One render per file.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render } from '@testing-library/react-native'
import { StyleSheet } from 'react-native'
import TodoItem from './TodoItem'
import { luminance } from '../lib/contrast'

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'dark' }))

describe('TodoItem in dark mode', () => {
  it('uses light, off-white text', async () => {
    const noop = () => {}
    const screen = await render(
      <TodoItem commitment={{ id: 'c1', text: 'Call mom', status: 'open' }} onToggle={noop} onPress={noop} />,
    )
    const { color } = StyleSheet.flatten(screen.getByText('Call mom').props.style)
    expect(luminance(color)).toBeGreaterThan(0.7)
    expect(color.toUpperCase()).not.toBe('#FFFFFF')
  })
})
