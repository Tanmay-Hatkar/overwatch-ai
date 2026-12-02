import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { color, font, radius, spacing } from '../theme'

/**
 * PreviewBanner — the strip pinned above every screen while the web preview
 * runs (ADR-0030), so sample data is never mistaken for a real account.
 *
 * Args (props):
 *   onExit: called when the viewer taps "Exit preview".
 */
export default function PreviewBanner({ onExit }) {
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.banner, { paddingTop: insets.top + spacing.sm }]} accessibilityRole="alert">
      <Text style={styles.text} numberOfLines={2}>
        <Text style={styles.label}>Preview</Text> · sample data, nothing is saved
      </Text>
      <Pressable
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

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    backgroundColor: color.focusTint,
    borderBottomWidth: 1,
    borderBottomColor: color.focusBorder,
  },
  text: { flex: 1, color: color.textSecondary, fontSize: font.sm },
  label: { color: color.accent, fontWeight: '700' },
  exit: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: color.borderStrong,
  },
  exitText: { color: color.textPrimary, fontSize: font.sm, fontWeight: '600' },
  pressed: { opacity: 0.7 },
})
