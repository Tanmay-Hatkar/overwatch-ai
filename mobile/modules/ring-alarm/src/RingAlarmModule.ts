import { NativeModule, requireNativeModule } from 'expo'

import { AlarmReadiness, RingActionEvent, RingAlarmModuleEvents } from './RingAlarm.types'

declare class RingAlarmModule extends NativeModule<RingAlarmModuleEvents> {
  ring(
    id: number,
    commitmentId: string,
    title: string,
    body: string,
    atMillis: number
  ): Promise<void>
  cancelRing(id: number): Promise<void>
  checkFullScreenIntentPermission(): Promise<boolean>
  openFullScreenIntentSettings(): Promise<void>
  drainPendingRingActions(): Promise<RingActionEvent[]>
  /** What Android lets an alarm do right now (ADR-0050). */
  alarmReadiness(): Promise<AlarmReadiness>
  /** Open the system switch for one of them. */
  openAlarmSetting(key: keyof AlarmReadiness): Promise<void>
}

export default requireNativeModule<RingAlarmModule>('RingAlarm')
