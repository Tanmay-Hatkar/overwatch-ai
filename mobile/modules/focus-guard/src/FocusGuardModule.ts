import { NativeModule, requireOptionalNativeModule } from 'expo'

import { AnsweredNudge, FocusGuardModuleEvents, LaunchableApp, PhoneSettingsPage, ServiceStatus } from './FocusGuard.types'

declare class FocusGuardModule extends NativeModule<FocusGuardModuleEvents> {
  setPlan(planJson: string): Promise<void>
  clearPlan(): Promise<void>
  setEnabled(enabled: boolean): Promise<void>
  getServiceStatus(): Promise<ServiceStatus>
  openAccessibilitySettings(): Promise<void>
  /** This app's Android App info page ("Allow restricted settings" for sideloaded builds). */
  openAppSettings(): Promise<void>
  /** Open the closest page a Xiaomi phone has for this; false when none opened. */
  openPhoneSettings(page: PhoneSettingsPage): Promise<boolean>
  listLaunchableApps(): Promise<LaunchableApp[]>
  drainAnsweredNudges(): Promise<AnsweredNudge[]>
  /** Private usage log (ADR-0036): off until JS switches it on; off drops the queue. */
  setUsageLogEnabled(enabled: boolean): Promise<void>
  /** Queued usage-log entries as a JSON array of NativeUsageEntry (read and cleared). */
  drainUsageEvents(): Promise<string>
}

// Android-only: optional, so importing this on iOS yields null instead of
// throwing. focusGuard.js checks the platform before every call.
export default requireOptionalNativeModule<FocusGuardModule>('FocusGuard')
