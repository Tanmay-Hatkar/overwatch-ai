export type RingActionEvent = {
  id: number
  commitmentId: string
  action: string
}

export type RingAlarmModuleEvents = {
  ringAction: (event: RingActionEvent) => void
}

/** Whether Android lets an alarm show, ring at its exact time, and take over the screen. */
export type AlarmReadiness = {
  notifications: boolean
  exact: boolean
  fullScreen: boolean
}
