/**
 * NowNextCard.now.test.js — a block in progress: time left, end, what follows.
 * One render per file (see screens/chatScreenTestUtils.js).
 */
import { describe, it, expect } from '@jest/globals'
import { render } from '@testing-library/react-native'
import NowNextCard from './NowNextCard'
import { pickNowNext } from '../lib/today'

const NOW = new Date(2026, 9, 9, 14, 0)
const running = {
  id: 'c1',
  text: 'Deep work: thesis',
  status: 'open',
  due_at: new Date(2026, 9, 9, 13, 30).toISOString(),
  duration_minutes: 65,
  focus: false,
}
const after = {
  id: 'c2',
  text: 'Gym',
  status: 'open',
  due_at: new Date(2026, 9, 9, 17, 0).toISOString(),
}

describe('NowNextCard (now)', () => {
  it('shows the time remaining and what comes next', async () => {
    const noop = () => {}
    const focus = pickNowNext([running, after], NOW)
    const screen = await render(<NowNextCard focus={focus} now={NOW} onDone={noop} onMove={noop} onTalk={noop} />)

    expect(screen.getByText('NOW')).toBeTruthy()
    expect(screen.getByText(/^35 min left · ends/)).toBeTruthy()
    expect(screen.getByText(/^Then: Gym at/)).toBeTruthy()
    expect(screen.queryByLabelText('Guarded block')).toBeNull()
  })
})
