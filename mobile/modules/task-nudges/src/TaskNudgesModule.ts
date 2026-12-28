import { NativeModule, requireNativeModule } from 'expo'
import type {
  NativeUsageEvent,
  NudgeSettings,
  PlannedNudge,
  TaskNudgesEvents,
} from './TaskNudges.types'

declare class TaskNudgesModule extends NativeModule<TaskNudgesEvents> {
  configure(baseUrl: string, token: string): Promise<boolean>
  clear(): Promise<boolean>
  sync(commitmentsJson: string): Promise<PlannedNudge[]>
  /** A task was done, dropped or deleted in the app: stop its timer, if running, and forget its Keep. */
  stopTimer(commitmentId: string, outcome: 'done' | 'dropped' | 'deleted'): Promise<boolean>
  /** A task was reopened in the app: withdraw a queued Done / Drop and stop treating it as closed. */
  reopenTask(commitmentId: string): Promise<boolean>
  getSettings(): Promise<NudgeSettings>
  setIntensity(intensity: string): Promise<boolean>
  drainEvents(): Promise<NativeUsageEvent[]>
  /** Android 14+: whether the must-do last call may take over the screen. */
  canUseFullScreen(): Promise<boolean>
  /** Open the system switch for full-screen alerts; false when the OS has none. */
  openFullScreenSettings(): Promise<boolean>
}

export default requireNativeModule<TaskNudgesModule>('TaskNudges')
