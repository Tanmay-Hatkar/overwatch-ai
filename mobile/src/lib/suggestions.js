/**
 * suggestions.js — what the Focus tab may quietly offer to type (ADR-0054):
 * the user's own open tasks for today and the calendar event on now or next.
 */
import { isAlarm } from './kinds'
import { localDay } from './dayTasks'
import { planToday } from './today'

export const MAX_SUGGESTIONS = 3

// What is on now first, then what comes next, then today's with no time, then what slipped by.
const ORDER = { now: 0, later: 1, untimed: 2, past: 3 }

/**
 * At most three things to fill the box with.
 *
 * @param {Array} commitments the user's commitments
 * @param {Array} events today's calendar events ([] when not connected)
 * @param {Date} now
 * @returns {Array<{ key: string, text: string, task: object|null }>} `task` is
 *   the commitment to start, or null for an event, which is not the user's task
 */
export function pickSuggestions(commitments, events, now) {
  const plan = planToday(commitments, now, events)
  const entries = plan.timeline.filter((e) => (e.event ? e.phase !== 'past' : e.commitment.status === 'open' && !isAlarm(e.commitment)))
  const event = entries.filter((e) => e.event).sort(byNearest(now))[0]
  const untimed = plan.untimed.filter((c) => c.due_on === localDay(now)).map((c) => ({ commitment: c, phase: 'untimed', start: now }))
  const seen = new Set()
  return [...entries.filter((e) => !e.event || e === event), ...untimed]
    .sort(byNearest(now))
    .map(toSuggestion)
    .filter(({ text }) => text && !seen.has(text) && seen.add(text))
    .slice(0, MAX_SUGGESTIONS)
}

const byNearest = (now) => (a, b) => ORDER[a.phase] - ORDER[b.phase] || Math.abs(a.start - now) - Math.abs(b.start - now)

function toSuggestion({ event, commitment }) {
  if (event) return { key: `event:${event.id}`, text: (event.title ?? '').trim(), task: null }
  return { key: commitment.id, text: commitment.text.trim(), task: commitment }
}
