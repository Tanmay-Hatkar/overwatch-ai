import { StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import AccountAvatar from './AccountAvatar'
import { contentMaxWidth, makeStyles, spacing, type } from '../theme'

/**
 * The header at the top of every tab (ADR-0033), one style everywhere:
 * the account avatar on the left, an optional small eyebrow line (usually
 * the date) over a bold title, and optional actions on the right. It sits
 * on a surface bar with a soft shadow (a hairline in dark mode).
 *
 * Args (props):
 *   title: the screen title.
 *   eyebrow: optional small uppercase line above the title.
 *   right: optional node (icon buttons) at the right.
 *
 * Returns:
 *   The header view; the title carries role "header".
 */
export default function ScreenHeader({ title, eyebrow, right }) {
  const styles = useStyles()
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.outer, { paddingTop: insets.top + spacing.sm }]}>
      <View style={styles.header}>
        <AccountAvatar />
        <View style={styles.textCol}>
          {!!eyebrow && <Text style={styles.eyebrow}>{eyebrow}</Text>}
          <Text style={styles.title} accessibilityRole="header" numberOfLines={2}>
            {title}
          </Text>
        </View>
        {!!right && <View style={styles.right}>{right}</View>}
      </View>
    </View>
  )
}

const useStyles = makeStyles(({ color, scheme }) => ({
  outer: {
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.sm + 2,
    backgroundColor: color.surface,
    zIndex: 1,
    ...(scheme === 'dark'
      ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border }
      : { boxShadow: '0px 1px 3px rgba(17, 17, 17, 0.06)' }),
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    width: '100%',
    maxWidth: contentMaxWidth - spacing.lg * 2,
    alignSelf: 'center',
  },
  textCol: { flex: 1 },
  eyebrow: { ...type.eyebrow, color: color.textMuted },
  title: { ...type.largeTitle, fontSize: 24, lineHeight: 30, color: color.textPrimary },
  right: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
}))
