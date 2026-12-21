/** One scheduled nudge, as sync() and replan() return it (for debugging and tests). */
export type PlannedNudge = {
  key: string
  commitmentId: string
  fireAt: number
  kind: 'task' | 'ladder' | 'ladder_stop'
  step: number
  fullScreen: boolean
}

export type Intensity = 'chill' | 'normal' | 'unhinged'

export type NudgeSettings = { intensity: Intensity; dailyBudget: number }

export type TimerInfo = {
  commitmentId: string
  plannedMinutes: number | null
  running: boolean
  elapsedMs: number
  remainingMs: number | null
}

/** A usage-log event recorded natively (ADR-0036): ids and numbers only. */
export type NativeUsageEvent = {
  id: string
  type: string
  at: number
  properties: Record<string, string | number | boolean | null>
}

export type TaskNudgesEvents = {
  changed: () => void
}
