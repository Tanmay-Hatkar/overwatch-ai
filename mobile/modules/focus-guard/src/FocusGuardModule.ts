import { NativeModule, requireOptionalNativeModule } from 'expo'

import { AnsweredNudge, FocusGuardModuleEvents, LaunchableApp } from './FocusGuard.types'

declare class FocusGuardModule extends NativeModule<FocusGuardModuleEvents> {
  setPlan(planJson: string): Promise<void>
  clearPlan(): Promise<void>
  setEnabled(enabled: boolean): Promise<void>
  isServiceEnabled(): Promise<boolean>
  openAccessibilitySettings(): Promise<void>
  listLaunchableApps(): Promise<LaunchableApp[]>
  drainAnsweredNudges(): Promise<AnsweredNudge[]>
}

// Android-only: optional, so importing this on iOS yields null instead of
// throwing. focusGuard.js checks the platform before every call.
export default requireOptionalNativeModule<FocusGuardModule>('FocusGuard')
