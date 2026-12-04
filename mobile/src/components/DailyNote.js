import { Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import Button from './Button'
import { font, makeStyles, radius, serif, spacing, type, useTheme, weight } from '../theme'

/**
 * The body shared by the morning brief and evening reflection: the
 * LLM-written prose (already plain, spoken-register text) on its own card,
 * a row of count tiles, optional extra content (the evening's open items),
 * and one next step that hands off to chat — the brief is a planning
 * prompt, the reflection a renegotiation prompt, and chat is where either
 * actually happens.
 *
 * Laid out after the Stitch "journal" design (ADR-0033): the note is set
 * large in a serif, like a short letter, under a small orange label. The
 * design's weekly bar chart is left out: there is no per-day history to
 * draw it from, and empty days must not read as failures.
 *
 * Props:
 *   icon        — Ionicons name beside the card's label
 *   label       — the card's small label, e.g. 'Evening note'
 *   content     — prose to show
 *   stats       — statsFor() tiles: [{ key, count, label }]
 *   actionLabel — call-to-action text
 *   onAction    — called when the call-to-action is tapped
 *   children    — optional content between the tiles and the action
 */
export default function DailyNote({ icon, label, content, stats, actionLabel, onAction, children }) {
  const styles = useStyles()
  const { color } = useTheme()
  return (
    <View>
      <View style={styles.card}>
        <View style={styles.cardTop}>
          {!!icon && <Ionicons name={icon} size={18} color={color.accentText} />}
          <Text style={styles.label}>{label}</Text>
        </View>
        <Text style={styles.body}>{content}</Text>
      </View>

      {stats.length > 0 && (
        <View style={styles.tiles}>
          {stats.map((s) => (
            <View key={s.key} style={styles.tile}>
              <Text style={styles.tileText}>
                <Text style={styles.tileCount}>{s.count}</Text>
                <Text style={styles.tileLabel}> {s.label}</Text>
              </Text>
            </View>
          ))}
        </View>
      )}

      {children}

      <Button label={actionLabel} icon="chatbubble-ellipses" size="lg" onPress={onAction} style={styles.action} />
    </View>
  )
}

/**
 * Build the count tiles from a briefing/reflection payload, skipping zeros.
 *
 * @param {object | null} data - the API payload
 * @param {Array<[string, string]>} pairs - [field, label] in display order
 * @returns {Array<{ key: string, count: number, label: string }>}
 *   e.g. [{ key: 'today_count', count: 2, label: 'today' }]
 */
export function statsFor(data, pairs) {
  return pairs.filter(([key]) => data?.[key] > 0).map(([key, label]) => ({ key, count: data[key], label }))
}

const useStyles = makeStyles(({ color, elevation, scheme }) => {
  const cardEdge = scheme === 'dark' ? { borderWidth: 1, borderColor: color.border } : {}
  return {
    card: {
      padding: spacing.xxl,
      borderRadius: radius.xxl,
      backgroundColor: color.surface,
      ...cardEdge,
      ...elevation.section,
    },
    cardTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.lg },
    label: { ...type.eyebrow, color: color.accentText },
    body: { fontFamily: serif, color: color.textPrimary, fontSize: font.xxl, lineHeight: 32 },
    tiles: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg },
    tile: {
      flex: 1,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.lg,
      borderRadius: radius.xl,
      backgroundColor: color.surface,
      ...cardEdge,
      ...elevation.card,
    },
    tileText: { color: color.textPrimary },
    tileCount: { fontSize: font.display - 2, lineHeight: 32, ...weight('800'), color: color.textPrimary },
    tileLabel: { fontSize: font.sm, ...weight('600'), color: color.textSecondary },
    action: { marginTop: spacing.xxl },
  }
})
