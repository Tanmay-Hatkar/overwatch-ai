import { NativeModule, requireNativeModule } from 'expo'
import type {
  NativeUsageEvent,
  NotificationLimits,
  NudgeSettings,
  PlannedNudge,
  TaskNudgesEvents,
} from './TaskNudges.types'

declare class TaskNudgesModule extends NativeModule<TaskNudgesEvents> {
  configure(baseUrl: string, token: string): Promise<boolean>
  clear(): Promise<boolean>
  /** Number a commitments fetch as it starts, for sync. */
  startFetch(): number
  /** Dropped when a list whose fetch started later was already used, or after a sign-out. */
  sync(commitmentsJson: string, order: number): Promise<PlannedNudge[]>
  /** Take in one commitment the server just returned and re-plan: an alarm is set at once. False when signed out. */
  upsert(commitmentJson: string): Promise<boolean>
  /** A task was done, dropped or deleted in the app: take down its nudge, stop its timer, if running, and forget its Later and Keep. */
  stopTimer(commitmentId: string, outcome: 'done' | 'dropped' | 'deleted'): Promise<boolean>
  /** A task was reopened in the app: withdraw a queued Done / Drop and stop treating it as closed. */
  reopenTask(commitmentId: string): Promise<boolean>
  /** The phone's 12/24-hour clock setting. */
  is24HourClock(): boolean
  /** Which notifications Android reports as off, silent or hidden. */
  notificationLimits(): NotificationLimits
  getSettings(): Promise<NudgeSettings>
  setIntensity(intensity: string): Promise<boolean>
  drainEvents(): Promise<NativeUsageEvent[]>
  /** Android 14+: whether the must-do last call may take over the screen. */
  canUseFullScreen(): Promise<boolean>
  /** Open the system switch for full-screen alerts; false when the OS has none. */
  openFullScreenSettings(): Promise<boolean>
}

export default requireNativeModule<TaskNudgesModule>('TaskNudges')
