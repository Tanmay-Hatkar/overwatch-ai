import { StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { color, radius, spacing, type } from '../theme'

/**
 * A friendly empty state: an icon in a soft tile, a short title and one
 * line of help, optionally followed by an action (ADR-0033).
 *
 * Args (props):
 *   icon: Ionicons name.
 *   title: one short line.
 *   body: optional supporting sentence.
 *   children: optional action(s) below the text.
 *
 * Returns:
 *   A centred column.
 */
export default function EmptyState({ icon, title, body, children }) {
  return (
    <View style={styles.wrap}>
      <View style={styles.glyph}>
        <Ionicons name={icon} size={26} color={color.accent} />
      </View>
      <Text style={styles.title}>{title}</Text>
      {!!body && <Text style={styles.body}>{body}</Text>}
      {!!children && <View style={styles.actions}>{children}</View>}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', paddingHorizontal: spacing.xxl, paddingVertical: spacing.xxxl + spacing.lg },
  glyph: {
    width: 64,
    height: 64,
    borderRadius: radius.xl,
    backgroundColor: color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  title: { ...type.headline, color: color.textPrimary, textAlign: 'center' },
  body: { ...type.callout, color: color.textSecondary, marginTop: spacing.xs + 2, textAlign: 'center', maxWidth: 320 },
  actions: { marginTop: spacing.xl, flexDirection: 'row', gap: spacing.sm },
})
