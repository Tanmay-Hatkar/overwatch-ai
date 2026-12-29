/** One answered nudge, as queued natively (ADR-0034). occurredAt is epoch ms. */
export type AnsweredNudge = {
  blockId: string
  outcome: 'went_back' | 'moved' | 'snoozed' | 'dismissed'
  occurredAt: number
}

/**
 * One usage-log entry queued by the guard (ADR-0036): distraction_detected,
 * nudge_shown, nudge_blocked, nudge_response or native_error. `at` is epoch ms.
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

/** The guard's switch in Android settings, whether its service runs now, and when a popup was last blocked. */
export type ServiceStatus = {
  enabled: boolean
  running: boolean
  /** Epoch ms; 0 when the latest popup appeared. */
  popupBlockedAt: number
}

/** Phone settings the guard and the timer depend on (ADR-0048); the last two exist on some phones only. */
export type PhoneSettingsPage = 'popups' | 'battery' | 'notifications' | 'autostart' | 'quick_ball'

export type FocusGuardModuleEvents = {
  /** No payload: a signal to call drainAnsweredNudges(). */
  nudgeAnswered: () => void
}
