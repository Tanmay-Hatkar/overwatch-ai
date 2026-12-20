import { Platform } from 'react-native'
import * as Haptics from 'expo-haptics'

/**
 * haptics.js — a light tap of feedback when something is marked done or
 * logged (ADR-0033). Best-effort: no-op on web, and a device without a
 * vibration motor (or with haptics off) never surfaces an error.
 */

/** A success buzz, for Done, swipe-to-complete and a goal's +1. */
export function hapticSuccess() {
  if (Platform.OS === 'web') return
  try {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
  } catch {
    // Haptics unavailable: the action itself already happened.
  }
}

/** A light tick, for crossing the swipe threshold. */
export function hapticTick() {
  if (Platform.OS === 'web') return
  try {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {})
  } catch {
    // Haptics unavailable.
  }
}
