/**
 * focusSession.js — the one thing the user is doing now (ADR-0054).
 *
 * The session itself is native (modules/task-nudges): the clock, the drift
 * count, the question and its answer all survive the app being closed. This
 * file saves the task, hands it over, and reads the session back:
 *
 *   saveSessionTask() save the words as a task
 *   startSession()    start a saved task's timer
 *   finishSession()   Done: stop the clock, which leaves the question
 *   answerSession()   Yes, Not yet, or Stop
 *   extendSession()   +15 min, resumeSession(), dismissSession()
 *   getSession()      what is on now
 *   phaseOf()         which view that is, at a given moment
 *
 * A session is { phase, commitmentId, text, ... } as TaskNudges.types.ts
 * says, or null. In the browser preview it lives in memory and has no popup.
 */
import { Platform } from 'react-native'
import TaskNudges from '../../modules/task-nudges'
import { createCommitment, updateCommitment } from '../api'
import { readDevice, writeDevice } from './deviceStore'
import { parseDurationInput } from './duration'
import { syncFocusPlan } from './focusGuard'
import { drainNativeUsageEvents } from './taskNudges'
import { planProps } from './usageEvents'
import { track, trackNativeError } from './usageLog'

/** The lengths offered, in minutes; any other can be typed. */
export const SESSION_LENGTHS = [15, 25, 45, 60]
export const DEFAULT_SESSION_MINUTES = 25

/** What "+15 min" adds. Must match EXTEND_MINUTES in NudgeConstants.kt. */
export const EXTEND_MINUTES = 15

const LAST_MINUTES_KEY = 'ow.focusSession.lastMinutes'

/** The length last started, or the default. */
export async function lastMinutes() {
  return parseDurationInput(await readDevice(LAST_MINUTES_KEY)) ?? DEFAULT_SESSION_MINUTES
}

/** The task a session is saved as: for now, with its length, guarded. */
export function sessionTask(text, minutes, now = new Date()) {
  return { text, due_at: now.toISOString(), duration_minutes: minutes, focus: true, kind: 'focus' }
}

async function native(operation, call) {
  try {
    const session = await call()
    drainNativeUsageEvents()
    return session ?? null
  } catch (err) {
    trackNativeError('task_nudges', operation, err)
    return null
  }
}

/**
 * Save the task. Throws what the API throws, so the caller can keep the words
 * and say so.
 *
 * Returns:
 *   The commitment, as the server returned it.
 */
export async function saveSessionTask(text, minutes) {
  const commitment = await createCommitment(sessionTask(text, minutes))
  track('plan_created', { ...planProps(commitment), source: 'focus_tab' })
  return commitment
}

/**
 * Start a session on a saved task. It is guarded as soon as this returns; the
 * guard's plan is refreshed afterwards, without waiting.
 *
 * Returns:
 *   The session, or null when this phone couldn't start it.
 */
export async function startSession(commitment, minutes) {
  const session = await native('startSession', () => TaskNudges.startSession(JSON.stringify(commitment), minutes))
  if (session) {
    writeDevice(LAST_MINUTES_KEY, String(minutes))
    syncFocusPlan()
  }
  return session
}

export const getSession = () => native('getSession', () => TaskNudges.getSession())
export const finishSession = () => native('finishSession', () => TaskNudges.finishSession())
export const extendSession = () => native('extendSession', () => TaskNudges.extendSession())
export const resumeSession = () => native('resumeSession', () => TaskNudges.resumeSession())

/**
 * Yes (`done`) closes the task; Not yet, and Stop, leave it open. The native
 * side tells the server itself, offline answers included; the browser preview
 * has no native side, so the task is closed here.
 */
export async function answerSession(session, done) {
  const answered = await native('answerSession', () => TaskNudges.answerSession(session.commitmentId, done))
  if (done && Platform.OS === 'web') await updateCommitment(session.commitmentId, { status: 'done' })
  return answered
}

/** Put the summary away. */
export const dismissSession = () => native('dismissSession', () => TaskNudges.dismissSession())

/**
 * Which view a session is, at `now`.
 *
 * Returns:
 *   'idle' | 'running' | 'paused' | 'time_up' | 'asking' | 'answered'
 */
export function phaseOf(session, now) {
  if (!session) return 'idle'
  return session.phase === 'running' && remainingMs(session, now) <= 0 ? 'time_up' : session.phase
}

/** Whether the session is waiting for "Did you do it?". */
export function needsAnswer(session, now) {
  return ['time_up', 'asking'].includes(phaseOf(session, now))
}

const sinceRead = (session, now) => (session.phase === 'running' ? Math.max(0, now.getTime() - session.at) : 0)

/** Time left at `now`, in ms: negative in overtime, Infinity when it has no length. */
export function remainingMs(session, now) {
  return session.remainingMs == null ? Infinity : session.remainingMs - sinceRead(session, now)
}

/** Time run by `now`, in ms, without pauses. */
export function elapsedMs(session, now) {
  return session.elapsedMs + sinceRead(session, now)
}

/** "24:05", or "1:24:05" past an hour; rounded up, so a running clock never shows 0:00. */
export function clockText(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const pad = (n) => String(n).padStart(2, '0')
  const [h, m, s] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}
