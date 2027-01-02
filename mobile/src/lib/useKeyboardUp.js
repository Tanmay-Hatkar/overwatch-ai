import { useEffect, useState } from 'react'
import { Keyboard, Platform } from 'react-native'

/** Whether the on-screen keyboard is showing (Android only; false elsewhere). */
export function useKeyboardUp() {
  const [up, setUp] = useState(false)
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined
    const show = Keyboard.addListener('keyboardDidShow', () => setUp(true))
    const hide = Keyboard.addListener('keyboardDidHide', () => setUp(false))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])
  return up
}
