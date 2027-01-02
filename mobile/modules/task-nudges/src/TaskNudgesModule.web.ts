import { NativeModule, registerWebModule } from 'expo'
import type { FocusSession, NudgeSettings, TaskNudgesEvents } from './TaskNudges.types'

const MINUTE_MS = 60_000
const EXTEND_MINUTES = 15

type Clock = { commitmentId: string; text: string; startedAt: number; endsAt: number; unanswered: number }

/**
 * Task nudges are Android-only (alarms, notification buttons): those calls do
 * nothing on web. The focus session (ADR-0054) runs in memory, so the web
 * preview can show it; there is no popup, so it never mentions drifts.
 */
class TaskNudgesModule extends NativeModule<TaskNudgesEvents> {
  private clock: Clock | null = null
  private ended: FocusSession | null = null

  async startSession(commitmentJson: string, minutes: number): Promise<FocusSession | null> {
    const { id, text } = JSON.parse(commitmentJson)
    const now = Date.now()
    this.clock = { commitmentId: id, text, startedAt: now, endsAt: now + minutes * MINUTE_MS, unanswered: 0 }
    this.ended = null
    return this.getSession()
  }
  async finishSession(): Promise<FocusSession | null> {
    if (!this.clock) return this.ended
    const { commitmentId, text, startedAt, endsAt, unanswered } = this.clock
    const minutes = Math.round((Math.min(Date.now(), endsAt) - startedAt - unanswered) / MINUTE_MS)
    const line = minutes < 1 ? 'Less than a minute.' : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`
    this.ended = { phase: 'asking', commitmentId, text, forgotten: false, done: null, line }
    this.clock = null
    return this.ended
  }
  async answerSession(_commitmentId: string, done: boolean): Promise<FocusSession | null> {
    await this.finishSession()
    if (this.ended?.phase === 'asking') this.ended = { ...this.ended, phase: 'answered', done }
    return this.ended
  }
  async extendSession(): Promise<FocusSession | null> {
    if (this.clock) {
      const overtime = Math.max(0, Date.now() - this.clock.endsAt)
      this.clock.unanswered += overtime
      this.clock.endsAt += overtime + EXTEND_MINUTES * MINUTE_MS
    }
    return this.getSession()
  }
  async resumeSession(): Promise<FocusSession | null> {
    return this.getSession()
  }
  async dismissSession(): Promise<boolean> {
    if (this.ended?.phase === 'answered') this.ended = null
    return true
  }
  async getSession(): Promise<FocusSession | null> {
    if (!this.clock) return this.ended
    const { commitmentId, text, startedAt, endsAt, unanswered } = this.clock
    const at = Date.now()
    return { phase: 'running', commitmentId, text, startedAt, elapsedMs: at - startedAt - unanswered, remainingMs: endsAt - at, at }
  }
  async configure(): Promise<void> {}
  async clear(): Promise<void> {}
  startFetch(): number {
    return 0
  }
  async sync(): Promise<[]> {
    return []
  }
  async upsert(): Promise<boolean> {
    return false
  }
  async stopTimer(): Promise<void> {}
  async reopenTask(): Promise<void> {}
  async getSettings(): Promise<NudgeSettings> {
    return { intensity: 'normal', dailyBudget: 3 }
  }
  async setIntensity(): Promise<void> {}
  async drainEvents(): Promise<[]> {
    return []
  }
  async canUseFullScreen(): Promise<boolean> {
    return false
  }
  async openFullScreenSettings(): Promise<boolean> {
    return false
  }
}

export default registerWebModule(TaskNudgesModule, 'TaskNudgesModule')
