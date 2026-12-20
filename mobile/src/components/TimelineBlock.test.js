/**
 * TimelineBlock.test.js — a block in progress on the Today timeline: start
 * and end times, the guard marker, and no "from earlier" even though its
 * start has passed. One render per file (see screens/chatScreenTestUtils.js).
 */
import { describe, it, expect } from '@jest/globals'
import { render } from '@testing-library/react-native'
import TimelineBlock from './TimelineBlock'
import { clockTime, planToday } from '../lib/today'

const NOW = new Date(2026, 9, 9, 14, 0)
const running = {
  id: 'c1',
  text: 'Deep work: thesis',
  status: 'open',
  due_at: new Date(2026, 9, 9, 13, 30).toISOString(),
  duration_minutes: 90,
  focus: true,
}

describe('TimelineBlock (in progress)', () => {
  it('shows start and end, the guard, and no slipped framing', async () => {
    const noop = () => {}
    const [block] = planToday([running], NOW).timeline
    const screen = await render(<TimelineBlock block={block} onToggle={noop} onPress={noop} />)

    expect(screen.getByText(clockTime(new Date(2026, 9, 9, 13, 30)))).toBeTruthy()
    expect(screen.getByText(clockTime(new Date(2026, 9, 9, 15, 0)))).toBeTruthy()
    expect(screen.getByLabelText('Guarded block')).toBeTruthy()
    expect(screen.queryByText(/from earlier/)).toBeNull()
  })
})
