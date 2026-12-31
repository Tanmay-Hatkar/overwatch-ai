import { NativeModule, registerWebModule } from 'expo'
import type { NudgeSettings, TaskNudgesEvents } from './TaskNudges.types'

/** Task nudges are Android-only (alarms, notification buttons): every call is a no-op on web. */
class TaskNudgesModule extends NativeModule<TaskNudgesEvents> {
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
