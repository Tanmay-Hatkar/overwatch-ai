import { StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { color, contentMaxWidth, spacing, type } from '../theme'

/**
 * The large-title header at the top of every tab (ADR-0033): a small
 * eyebrow line (usually the date), a big title, an optional subtitle, and
 * optional actions on the right. One copy instead of a header per screen.
 *
 * Args (props):
 *   title: the screen title.
 *   eyebrow: optional small uppercase line above the title.
 *   subtitle: optional line under the title.
 *   right: optional node (icon buttons) aligned to the title row.
 *   inset: add the status-bar inset on top. Defaults to true; pass false
 *     when something above (the preview banner) already covers it.
 *
 * Returns:
 *   The header view; the title carries role "header".
 */
export default function ScreenHeader({ title, eyebrow, subtitle, right, inset = true }) {
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.outer, { paddingTop: (inset ? insets.top : 0) + spacing.lg }]}>
      <View style={styles.header}>
        <View style={styles.textCol}>
          {!!eyebrow && <Text style={styles.eyebrow}>{eyebrow}</Text>}
          <Text style={styles.title} accessibilityRole="header" numberOfLines={2}>
            {title}
          </Text>
          {!!subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}
        </View>
        {!!right && <View style={styles.right}>{right}</View>}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  outer: { paddingHorizontal: spacing.xl, paddingBottom: spacing.md, backgroundColor: color.background },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.md,
    width: '100%',
    maxWidth: contentMaxWidth - spacing.lg * 2,
    alignSelf: 'center',
  },
  textCol: { flex: 1 },
  eyebrow: { ...type.eyebrow, color: color.textMuted, marginBottom: spacing.xxs },
  title: { ...type.largeTitle, color: color.textPrimary },
  subtitle: { ...type.callout, color: color.textSecondary, marginTop: spacing.xxs },
  right: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingBottom: spacing.xxs },
})
