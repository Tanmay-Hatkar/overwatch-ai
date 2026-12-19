/**
 * TodoItem.kind.test.js — a row shows its kind as a small icon and word
 * (ADR-0041). One render per file.
 */
import { describe, it, expect } from '@jest/globals'
import { render } from '@testing-library/react-native'
import TodoItem from './TodoItem'

describe('TodoItem kind tag', () => {
  it("shows the item's kind in its meta line", async () => {
    const noop = () => {}
    const commitment = { id: 'c1', text: 'Sync with Sam', status: 'open', kind: 'meeting' }
    const screen = await render(<TodoItem commitment={commitment} onToggle={noop} onPress={noop} />)
    expect(screen.getByTestId('kind-meeting')).toBeTruthy()
    expect(screen.getByText('Meeting')).toBeTruthy()
  })
})
