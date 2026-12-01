/** One answered nudge, as queued natively (ADR-0030). occurredAt is epoch ms. */
export type AnsweredNudge = {
  blockId: string
  outcome: 'went_back' | 'moved' | 'snoozed' | 'dismissed'
  occurredAt: number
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
