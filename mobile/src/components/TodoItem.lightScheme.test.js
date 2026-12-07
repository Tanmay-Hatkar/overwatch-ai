/**
 * TodoItem.lightScheme.test.js — with the device in light mode, a row draws
 * near-black text (not pure black) meant for a warm off-white canvas
 * (ADR-0033). One render per file.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render } from '@testing-library/react-native'
import { StyleSheet } from 'react-native'
import TodoItem from './TodoItem'
import { luminance } from '../lib/contrast'

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }))

describe('TodoItem in light mode', () => {
  it('uses dark, near-black text', async () => {
    const noop = () => {}
    const screen = await render(
      <TodoItem commitment={{ id: 'c1', text: 'Call mom', status: 'open' }} onToggle={noop} onPress={noop} />,
    )
    const { color } = StyleSheet.flatten(screen.getByText('Call mom').props.style)
    expect(luminance(color)).toBeLessThan(0.05)
    expect(color.toUpperCase()).not.toBe('#000000')
  })
})
