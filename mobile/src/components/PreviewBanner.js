import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@react-native-vector-icons/ionicons'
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
      <Ionicons name="eye-outline" size={16} color={color.accentText} />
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

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    backgroundColor: color.accentSoft,
    borderBottomWidth: 1,
    borderBottomColor: color.accentBorder,
  },
  text: { flex: 1, color: color.textSecondary, fontSize: font.sm },
  label: { color: color.accentText, fontWeight: '700' },
  exit: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.accentBorder,
  },
  exitText: { color: color.accentText, fontSize: font.sm, fontWeight: '600' },
  pressed: { opacity: 0.7 },
})
