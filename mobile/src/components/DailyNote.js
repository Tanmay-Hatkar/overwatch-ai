import { StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import Button from './Button'
import { color, elevation, font, radius, serif, spacing, type } from '../theme'

/**
 * The body shared by the morning brief and evening reflection: a date
 * line, the LLM-written prose (already plain, spoken-register text), a
 * row of quiet count pills, and one next step that hands off to chat —
 * the brief is a planning prompt, the reflection a renegotiation prompt,
 * and chat is where either actually happens.
 *
 * The prose sits on a paper card in a serif, like a short letter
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
  const today = new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
  return (
    <View>
      <View style={styles.card}>
        <View style={styles.cardTop}>
          <Text style={styles.date}>{today}</Text>
          {!!icon && (
            <View style={styles.glyph}>
              <Ionicons name={icon} size={20} color={color.earlier} />
            </View>
          )}
        </View>
        <Text style={styles.body}>{content}</Text>

        {stats.length > 0 && (
          <View style={styles.statsRow}>
            {stats.map((s) => (
              <View key={s} style={styles.stat}>
                <Text style={styles.statText}>{s}</Text>
              </View>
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

const styles = StyleSheet.create({
  card: {
    padding: spacing.xl,
    borderRadius: radius.xl,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    ...elevation.card,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  date: { ...type.eyebrow, color: color.textMuted },
  glyph: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    backgroundColor: color.earlierSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { fontFamily: serif, color: color.textPrimary, fontSize: font.xl + 1, lineHeight: 30 },
  statsRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xl, flexWrap: 'wrap' },
  stat: {
    backgroundColor: color.surfaceMuted,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 1,
  },
  statText: { color: color.textSecondary, fontSize: font.sm, fontWeight: '600' },
  action: { marginTop: spacing.xl },
})
