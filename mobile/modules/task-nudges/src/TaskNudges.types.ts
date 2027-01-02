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

/**
 * The Focus tab's session (ADR-0054). Times are in ms; `elapsedMs` and
 * `remainingMs` were true at `at` (epoch ms), and `remainingMs` is null when
 * it has no length and goes negative in overtime.
 */
export type FocusSession =
  | {
      phase: 'running' | 'paused'
      commitmentId: string
      text: string
      startedAt: number
      elapsedMs: number
      remainingMs: number | null
      at: number
    }
  | {
      /** The clock has stopped: 'asking' until "Did you do it?" is answered. */
      phase: 'asking' | 'answered'
      commitmentId: string
      text: string
      /** Left running for so long that it was stopped for the user. */
      forgotten: boolean
      done: boolean | null
      /** "45 minutes. Drifted twice, came back twice." */
      line: string
    }

export type TaskNudgesEvents = {
  changed: () => void
}
