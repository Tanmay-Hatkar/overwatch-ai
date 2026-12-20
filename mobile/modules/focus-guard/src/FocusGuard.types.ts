/** One answered nudge, as queued natively (ADR-0034). occurredAt is epoch ms. */
export type AnsweredNudge = {
  blockId: string
  outcome: 'went_back' | 'moved' | 'snoozed' | 'dismissed'
  occurredAt: number
}

/**
 * One usage-log entry queued by the guard (ADR-0036): distraction_detected,
 * nudge_shown, nudge_response or native_error. `at` is epoch ms.
 */
export type NativeUsageEntry = {
  type: string
  at: number
  properties: Record<string, string | number | boolean>
}

/** A launchable app for the distracting-apps picker. */
export type LaunchableApp = {
  packageName: string
  label: string
}

export type FocusGuardModuleEvents = {
  /** No payload: a signal to call drainAnsweredNudges(). */
  nudgeAnswered: () => void
}
