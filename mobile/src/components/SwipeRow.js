import { useRef } from 'react'
import { Animated, PanResponder, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { hapticSuccess, hapticTick } from '../lib/haptics'
import { makeStyles, radius, spacing, type, useTheme } from '../theme'

// How far (dp) a row must travel to the right before letting go completes it.
export const SWIPE_THRESHOLD = 96
// A drag only becomes a swipe once it is clearly sideways, so vertical
// scrolling through the list still works.
const START_DX = 12

/**
 * Swipe a row to the right to mark it done (or not done again) — a quicker
 * path than the checkbox, which stays as the main, accessible control
 * (ADR-0033). The row slides over a tinted strip that says what letting
 * go will do; past the threshold it ticks, and on release it buzzes and
 * calls `onComplete`. A short drag springs back and does nothing.
 *
 * Args (props):
 *   done: whether the row is already done (the strip then reads "Not done").
 *   onComplete: called when a swipe passes the threshold.
 *   children: the row itself.
 *
 * Returns:
 *   The swipeable row.
 */
export default function SwipeRow({ done = false, onComplete, children }) {
  const styles = useStyles()
  const { color } = useTheme()
  const dx = useRef(new Animated.Value(0)).current
  const armed = useRef(false)
  // The latest callback, read when a gesture ends (the responder is made once).
  const complete = useRef(onComplete)
  complete.current = onComplete

  const responder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => g.dx > START_DX && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, g) => {
        const x = Math.max(0, g.dx)
        dx.setValue(x)
        const past = x >= SWIPE_THRESHOLD
        if (past !== armed.current) {
          armed.current = past
          if (past) hapticTick()
        }
      },
      onPanResponderRelease: (_, g) => {
        const fire = g.dx >= SWIPE_THRESHOLD
        armed.current = false
        Animated.spring(dx, { toValue: 0, useNativeDriver: false, bounciness: 4 }).start()
        if (fire) {
          hapticSuccess()
          complete.current?.()
        }
      },
      onPanResponderTerminate: () => {
        armed.current = false
        Animated.spring(dx, { toValue: 0, useNativeDriver: false }).start()
      },
    }),
  ).current

  const revealOpacity = dx.interpolate({ inputRange: [0, START_DX, SWIPE_THRESHOLD], outputRange: [0, 0.4, 1], extrapolate: 'clamp' })

  return (
    <View style={styles.wrap}>
      <Animated.View style={[styles.strip, { opacity: revealOpacity }]} pointerEvents="none">
        <Ionicons name={done ? 'arrow-undo' : 'checkmark-circle'} size={20} color={color.accentText} />
        <Text style={styles.stripText}>{done ? 'Not done' : 'Done'}</Text>
      </Animated.View>
      <Animated.View style={{ transform: [{ translateX: dx }] }} {...responder.panHandlers}>
        {children}
      </Animated.View>
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  wrap: { position: 'relative' },
  strip: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: color.accentSoft,
  },
  stripText: { ...type.label, color: color.accentText },
}))
