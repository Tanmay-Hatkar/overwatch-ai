import { NativeModule, registerWebModule } from 'expo'
import type { NudgeSettings, TaskNudgesEvents } from './TaskNudges.types'

/** Task nudges are Android-only (alarms, notification buttons): every call is a no-op on web. */
class TaskNudgesModule extends NativeModule<TaskNudgesEvents> {
  async configure(): Promise<void> {}
  async clear(): Promise<void> {}
  async sync(): Promise<[]> {
    return []
  }
  async replan(): Promise<[]> {
    return []
  }
  async getSettings(): Promise<NudgeSettings> {
    return { intensity: 'normal', dailyBudget: 3 }
  }
  async setIntensity(): Promise<void> {}
  async startTimer(): Promise<void> {}
  async stopTimer(): Promise<null> {
    return null
  }
  async getTimer(): Promise<null> {
    return null
  }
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
