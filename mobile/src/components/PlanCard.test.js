/**
 * PlanCard.test.js — a plan card names the day it plans and shows each
 * task's kind (ADR-0040, ADR-0041).
 */
import { describe, it, expect, jest } from '@jest/globals'
import { render } from '@testing-library/react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import PlanCard from './PlanCard'

const tomorrowAt = (h) => {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, h).toISOString()
}

const glyph = async (name) => (await render(<Ionicons name={name} testID="glyph" />)).getByTestId('glyph').props.children

describe('PlanCard', () => {
  it("heads a plan for tomorrow as tomorrow's and shows task kinds", async () => {
    const plan = [
      { text: 'Work shift', start: tomorrowAt(6), duration_minutes: 460, kind: 'fixed', item_kind: 'event' },
      { text: 'Gym', start: tomorrowAt(16), duration_minutes: 60, kind: 'task', item_kind: 'routine' },
      { text: 'Video', start: tomorrowAt(19), duration_minutes: 45, kind: 'task', item_kind: 'meeting' },
    ]
    const screen = await render(<PlanCard plan={plan} pending canLock onLock={jest.fn()} />)
    expect(screen.getByText("Tomorrow's plan")).toBeTruthy()
    expect(screen.getByTestId('plan-kind-routine')).toBeTruthy()
    expect(screen.getByTestId('plan-kind-meeting')).toBeTruthy()
    expect(screen.getByText('Work shift')).toBeTruthy()
  })

  it("shows a stated fixed time with its kind's icon, and a calendar event with the calendar's", async () => {
    const plan = [
      { text: 'Class', start: tomorrowAt(9), duration_minutes: 60, kind: 'fixed', item_kind: 'meeting', stated: true },
      { text: 'Sync', start: tomorrowAt(11), duration_minutes: 30, kind: 'fixed', item_kind: 'meeting' },
    ]
    const screen = await render(<PlanCard plan={plan} pending canLock onLock={jest.fn()} />)
    const [stated, calendar] = screen.getAllByTestId('plan-kind-meeting').map((icon) => icon.props.children)
    expect([stated, calendar]).toEqual([await glyph('people-outline'), await glyph('calendar-outline')])
  })
})
