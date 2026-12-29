/**
 * sampleData.js — the made-up day the web preview shows (ADR-0030).
 *
 * Every time is placed relative to "now" so the Today screen always has a
 * block in progress, one coming up, something carried over from earlier,
 * and something done, whatever time of day the preview is opened. Shapes
 * match the backend's response models (CommitmentResponse, GoalResponse,
 * BriefingResponse, ReflectionResponse, UserResponse) so the screens render
 * exactly as they would against the real API.
 */

import { localDay } from '../lib/dayTasks'

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

// Mirrors backend settings.goal_check_in_days_left: with this many days left
// in the week (Friday = 3, counting today), an unmet goal asks the check-in.
const GOAL_CHECK_IN_DAYS_LEFT = 3

export const SAMPLE_USER_ID = '00000000-0000-4000-8000-000000000001'

/**
 * The pretend signed-in user.
 *
 * Args:
 *   now: the current time.
 *
 * Returns:
 *   A UserResponse-shaped object.
 */
export function sampleUser(now = new Date()) {
  const iso = now.toISOString()
  return {
    id: SAMPLE_USER_ID,
    email: 'preview@example.com',
    name: 'Preview',
    picture: null,
    created_at: iso,
    last_login_at: iso,
  }
}

/** `now` rounded down to the quarter hour, so sample times read naturally. */
function quarterHour(now) {
  const d = new Date(now)
  d.setMinutes(d.getMinutes() - (d.getMinutes() % 15), 0, 0)
  return d
}

function commitment(id, fields, now) {
  const iso = new Date(now.getTime() - 2 * HOUR_MS).toISOString()
  return {
    id: `00000000-0000-4000-8000-0000000001${String(id).padStart(2, '0')}`,
    text: '',
    due_at: null,
    recurrence: 'none',
    reminder_lead_minutes: 0,
    reminder_phrase: null,
    duration_minutes: null,
    focus: false,
    group_name: 'General',
    status: 'open',
    created_at: iso,
    updated_at: iso,
    stale_check_sent_at: null,
    ...fields,
  }
}

/**
 * A realistic day of commitments around `now`.
 *
 * Args:
 *   now: the current time.
 *
 * Returns:
 *   CommitmentResponse-shaped objects covering every Today section.
 */
export function sampleCommitments(now = new Date()) {
  const base = quarterHour(now)
  const at = (offsetMs) => new Date(base.getTime() + offsetMs).toISOString()
  return [
    commitment(1, { text: 'Morning run', due_at: at(-3 * HOUR_MS), duration_minutes: 30, status: 'done', recurrence: 'daily' }, now),
    commitment(2, { text: 'Deep work: finish the pitch deck', due_at: at(-30 * MINUTE_MS), duration_minutes: 90, focus: true }, now),
    commitment(3, { text: 'Call mom', due_at: at(90 * MINUTE_MS), duration_minutes: 20, reminder_lead_minutes: 10, reminder_phrase: 'Call mom — you said you would after lunch' }, now),
    commitment(4, { text: 'Gym', due_at: at(4 * HOUR_MS), duration_minutes: 60, focus: true }, now),
    commitment(5, { text: 'Reply to Priya about the offsite' }, now),
    commitment(6, { text: 'Pick up dry cleaning' }, now),
    commitment(7, { text: 'Send invoice to the design client', due_at: at(-DAY_MS - 2 * HOUR_MS) }, now),
    commitment(8, { text: 'Dentist appointment', due_at: at(2 * DAY_MS + HOUR_MS), duration_minutes: 45, reminder_lead_minutes: 60 }, now),
    commitment(9, { text: 'Weekly review', due_at: at(3 * DAY_MS), recurrence: 'weekly' }, now),
    commitment(11, { text: 'Follow up with Acme', kind: 'follow_up', due_on: localDay(now), recurrence: 'every_n_days', repeat_every_days: 4, times_done: 1 }, now),
    commitment(12, { text: 'Renew the car insurance', due_at: at(-7 * DAY_MS) }, now),
    commitment(13, { text: 'Plan the team dinner', due_at: at(-7 * DAY_MS - HOUR_MS), duration_minutes: 30, status: 'done' }, now),
    commitment(14, { text: 'Follow up with Globex', kind: 'follow_up', due_on: localDay(new Date(now.getTime() - 6 * DAY_MS)) }, now),
    commitment(10, { text: 'Book flights for the wedding', status: 'done' }, now),
  ]
}

/** Monday of `now`'s week as YYYY-MM-DD, in local time. */
function mondayOf(now) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Days left in the local Monday-to-Sunday week, counting today. */
function daysLeftInWeek(now) {
  return 7 - ((now.getDay() + 6) % 7)
}

/**
 * Derive a goal's week fields the way the server does (goal_service.py):
 * remaining, and a state of met / settled / check_in / in_progress.
 *
 * Args:
 *   goal: a goal with text, target_count, done_this_week, days_left and
 *     an optional decision.
 *
 * Returns:
 *   The goal with remaining and state filled in.
 */
export function withWeekState(goal) {
  const remaining = Math.max(0, goal.target_count - goal.done_this_week)
  let state = 'in_progress'
  if (remaining === 0) state = 'met'
  else if (goal.decision === 'call_it_good') state = 'settled'
  else if (goal.days_left <= GOAL_CHECK_IN_DAYS_LEFT && !goal.decision) state = 'check_in'
  return { ...goal, remaining, state }
}

/**
 * Weekly rate goals for the current week.
 *
 * Args:
 *   now: the current time.
 *
 * Returns:
 *   GoalResponse-shaped objects (plus a client-only `decision` field the
 *   preview uses to track the week check-in).
 */
export function sampleGoals(now = new Date()) {
  const iso = now.toISOString()
  const week = { week_start: mondayOf(now), days_left: daysLeftInWeek(now), status: 'active', created_at: iso, updated_at: iso, decision: null }
  return [
    { id: '00000000-0000-4000-8000-000000000201', text: 'Job applications', target_count: 10, done_this_week: 6, ...week },
    { id: '00000000-0000-4000-8000-000000000202', text: 'Gym', target_count: 4, done_this_week: 4, ...week },
    { id: '00000000-0000-4000-8000-000000000203', text: 'Read before bed', target_count: 5, done_this_week: 2, ...week },
  ].map(withWeekState)
}

/**
 * A short chat history showing how commitments get captured.
 *
 * Returns:
 *   ChatTurn-shaped objects, oldest first.
 */
export function sampleChatHistory() {
  return [
    { role: 'user', content: 'I need to finish the pitch deck today, block 90 minutes and keep me off my phone' },
    { role: 'assistant', content: "Done. Deep work on the pitch deck is on your plan, 90 minutes, guarded. I'll pull you back if you drift." },
    { role: 'user', content: 'also call mom after lunch' },
    { role: 'assistant', content: "Got it. I'll remind you to call mom after lunch, 10 minutes before." },
    { role: 'user', content: 'logged 2 more applications' },
    { role: 'assistant', content: 'Nice. Job applications: 6 of 10 this week.' },
  ]
}

/** The canned reply every chat message gets in the preview. */
export const PREVIEW_CHAT_REPLY =
  "This is the preview, so I can't act on that. In the Android app I'd turn it into a todo or a weekly goal and remind you at the time you said."

/**
 * Morning brief, counted from the sample commitments.
 *
 * Args:
 *   now: the current time.
 *
 * Returns:
 *   A BriefingResponse-shaped object.
 */
export function sampleBriefing(now = new Date()) {
  return {
    content:
      "Morning. You've got a 90-minute deep work block on the pitch deck, then a call with your mom after lunch and the gym this evening. The invoice for the design client is still open from yesterday; it's a five-minute job, so it might fit before the deck.",
    today_count: 3,
    overdue_count: 1,
    floating_count: 2,
    generated_at: now.toISOString(),
    cached: true,
  }
}

/**
 * Evening reflection for the sample day.
 *
 * Args:
 *   now: the current time.
 *
 * Returns:
 *   A ReflectionResponse-shaped object.
 */
export function sampleReflection(now = new Date()) {
  return {
    content:
      'You got your run in and booked the flights, which had been hanging around all week. The pitch deck and the call with your mom are still open. Want to put either on tomorrow?',
    done_count: 2,
    open_count: 6,
    abandoned_count: 0,
    generated_at: now.toISOString(),
    cached: true,
  }
}
