/**
 * keyboardTestUtils.js — plays Android's side of the on-screen keyboard for
 * tests: the layout sizes and keyboard events the native code would report.
 * Not a *.test.js file, so jest doesn't run it as a suite.
 */
import { act, fireEvent } from '@testing-library/react-native'
import { DeviceEventEmitter, StyleSheet } from 'react-native'

/** Report the height a view was laid out at, starting at the top of the window. */
export async function layOut(view, height) {
  await act(async () => {
    fireEvent(view, 'layout', {
      persist: () => {},
      nativeEvent: { layout: { x: 0, y: 0, width: 411, height } },
    })
  })
}

/** Report the keyboard open, with its top edge at `top`. */
export async function openKeyboard(top) {
  await emitKeyboard('keyboardDidShow', top)
}

/** Report the keyboard closed. */
export async function closeKeyboard() {
  await emitKeyboard('keyboardDidHide', 876)
}

/** The space a view keeps clear below its content. */
export function gapBelow(view) {
  return StyleSheet.flatten(view.props.style).paddingBottom ?? 0
}

async function emitKeyboard(name, screenY) {
  await act(async () => {
    DeviceEventEmitter.emit(name, { endCoordinates: { screenX: 0, screenY, width: 411, height: 300 } })
  })
}
