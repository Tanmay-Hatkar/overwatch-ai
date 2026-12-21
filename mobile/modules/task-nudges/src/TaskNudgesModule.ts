import { NativeModule, requireNativeModule } from 'expo'
import type {
  NativeUsageEvent,
  NudgeSettings,
  PlannedNudge,
  TaskNudgesEvents,
  TimerInfo,
} from './TaskNudges.types'

declare class TaskNudgesModule extends NativeModule<TaskNudgesEvents> {
  configure(baseUrl: string, token: string): Promise<boolean>
  clear(): Promise<boolean>
  sync(commitmentsJson: string): Promise<PlannedNudge[]>
  replan(): Promise<PlannedNudge[]>
  getSettings(): Promise<NudgeSettings>
  setIntensity(intensity: string): Promise<boolean>
  startTimer(commitmentId: string): Promise<boolean>
  stopTimer(done: boolean): Promise<string | null>
  getTimer(): Promise<TimerInfo | null>
  drainEvents(): Promise<NativeUsageEvent[]>
  /** Android 14+: whether the must-do last call may take over the screen. */
  canUseFullScreen(): Promise<boolean>
  /** Open the system switch for full-screen alerts; false when the OS has none. */
  openFullScreenSettings(): Promise<boolean>
}

export default requireNativeModule<TaskNudgesModule>('TaskNudges')
