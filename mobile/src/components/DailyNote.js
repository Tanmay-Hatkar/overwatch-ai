import { Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import Button from './Button'
import { font, makeStyles, radius, serif, spacing, type, useTheme } from '../theme'

/**
 * The body shared by the morning brief and evening reflection: a date
 * line, the LLM-written prose (already plain, spoken-register text), a
 * row of quiet counts, and one next step that hands off to chat —
 * the brief is a planning prompt, the reflection a renegotiation prompt,
 * and chat is where either actually happens.
 *
 * The prose sits on a plain card in a serif, like a short letter
 * (ADR-0033).
 *
 * Props:
 *   icon        — Ionicons name for the card's corner glyph
 *   content     — prose to show
 *   stats       — array of strings, e.g. ['2 today', '1 from earlier']
 *   actionLabel — call-to-action text
 *   onAction    — called when the call-to-action is tapped
 */
export default function DailyNote({ icon, content, stats, actionLabel, onAction }) {
  const styles = useStyles()
  const { color } = useTheme()
  const today = new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
  return (
    <View>
      <View style={styles.card}>
        <View style={styles.cardTop}>
          {!!icon && <Ionicons name={icon} size={16} color={color.textMuted} />}
          <Text style={styles.date}>{today}</Text>
        </View>
        <Text style={styles.body}>{content}</Text>

        {stats.length > 0 && (
          <View style={styles.statsRow}>
            {stats.map((s) => (
              <Text key={s} style={styles.statText}>
                {s}
              </Text>
            ))}
          </View>
        )}
      </View>

      <Button label={actionLabel} icon="chatbubble-ellipses" size="lg" onPress={onAction} style={styles.action} />
    </View>
  )
}

/**
 * Build the count pills from a briefing/reflection payload, skipping zeros.
 *
 * @param {object | null} data - the API payload
 * @param {Array<[string, string]>} pairs - [field, label] in display order
 * @returns {string[]} e.g. ['2 today', '1 from earlier']
 */
export function statsFor(data, pairs) {
  return pairs.filter(([key]) => data?.[key] > 0).map(([key, label]) => `${data[key]} ${label}`)
}

const useStyles = makeStyles(({ color, elevation }) => ({
  card: {
    padding: spacing.xl,
    borderRadius: radius.xl,
    backgroundColor: color.surface,
    ...elevation.card,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  date: { ...type.eyebrow, color: color.textMuted },
  body: { fontFamily: serif, color: color.textPrimary, fontSize: font.xl + 1, lineHeight: 30 },
  statsRow: { flexDirection: 'row', columnGap: spacing.lg, rowGap: spacing.xs, marginTop: spacing.lg, flexWrap: 'wrap' },
  statText: { color: color.textSecondary, fontSize: font.sm, fontWeight: '600' },
  action: { marginTop: spacing.xl },
}))
