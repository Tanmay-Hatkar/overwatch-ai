import { useEffect } from 'react'
import { Pressable, Text, View } from 'react-native'
import { font, makeStyles, radius, spacing, touchTarget, type, weight } from '../theme'

/** How long Undo stays on screen. */
export const UNDO_MS = 10_000

/**
 * Says where a task moved, with an Undo, for UNDO_MS. Give each move its own
 * `key` so a new one starts its own time.
 *
 * Args (props):
 *   message: what changed, in a few words.
 *   disabled: ignore presses while the undo is being saved.
 *   onUndo: called when Undo is pressed.
 *   onExpire: called when its time is up. Must be stable between renders.
 */
export default function MovedBar({ message, disabled = false, onUndo, onExpire }) {
  const styles = useStyles()
  useEffect(() => {
    if (disabled) return undefined
    const id = setTimeout(onExpire, UNDO_MS)
    return () => clearTimeout(id)
  }, [disabled, onExpire])
  return (
    <View style={styles.bar} accessibilityLiveRegion="polite">
      <Text style={styles.message}>{message}</Text>
      <Pressable
        onPress={onUndo}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel="Undo"
        style={({ pressed }) => [styles.undo, (pressed || disabled) && styles.pressed]}
      >
        <Text style={styles.undoText}>Undo</Text>
      </Pressable>
    </View>
  )
}

const useStyles = makeStyles(({ color, elevation }) => ({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.lg,
    paddingRight: spacing.xs,
    paddingVertical: spacing.xs,
    borderRadius: radius.lg,
    backgroundColor: color.nowSurface,
    ...elevation.raised,
  },
  message: { ...type.callout, flex: 1, color: color.nowText },
  undo: { minHeight: touchTarget, minWidth: touchTarget, justifyContent: 'center', alignItems: 'center', paddingHorizontal: spacing.md },
  pressed: { opacity: 0.6 },
  undoText: { color: color.nowAccent, fontSize: font.md, ...weight('700') },
}))
