/** One scheduled nudge, as sync() returns it (for debugging and tests). */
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

export type NotificationKind = 'reminders' | 'lastCall' | 'timer'

/** The kinds Android reports as off, silent or hidden. A maker's own switches may not show here. */
export type NotificationLimits = {
  off?: NotificationKind[]
  silent?: NotificationKind[]
  hiddenOnLockScreen?: NotificationKind[]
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
