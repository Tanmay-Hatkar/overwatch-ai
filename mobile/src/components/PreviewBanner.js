import { Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { font, makeStyles, radius, spacing, useTheme, weight } from '../theme'

/**
 * PreviewBanner — the strip pinned above every screen while the web preview
 * runs (ADR-0030), so sample data is never mistaken for a real account.
 *
 * Args (props):
 *   onExit: called when the viewer taps "Exit preview".
 */
export default function PreviewBanner({ onExit }) {
  const styles = useStyles()
  const { color } = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.banner, { paddingTop: insets.top + spacing.sm }]} accessibilityRole="alert">
      <Ionicons name="eye-outline" size={16} color={color.textSecondary} />
      <Text style={styles.text} numberOfLines={2}>
        <Text style={styles.label}>Preview</Text> · sample data, nothing is saved
      </Text>
      <Pressable
        hitSlop={4}
        style={({ pressed }) => [styles.exit, pressed && styles.pressed]}
        onPress={onExit}
        accessibilityRole="button"
        accessibilityLabel="Exit preview"
      >
        <Text style={styles.exitText}>Exit preview</Text>
      </Pressable>
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    backgroundColor: color.surfaceMuted,
  },
  text: { flex: 1, color: color.textSecondary, fontSize: font.sm, ...weight() },
  label: { color: color.textPrimary, ...weight('700') },
  exit: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
  },
  exitText: { color: color.textPrimary, fontSize: font.sm, ...weight('600') },
  pressed: { opacity: 0.7 },
}))
