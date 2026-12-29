import { useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { updateCommitment } from '../api'
import { formatDuration } from '../lib/duration'
import { presetTime, SLOT_HOURS } from '../lib/when'
import { clockTime } from '../lib/today'
import { track } from '../lib/usageLog'
import { font, makeStyles, radius, spacing, useTheme, weight } from '../theme'

// Lengths offered under a chat receipt; the task timer counts down from it.
export const QUICK_LENGTHS = [30, 60, 120, 180]

const SLOT_LABELS = { morning: 'Morning', afternoon: 'After lunch', evening: 'Evening' }

/**
 * The "When?" picks still ahead today, then Tomorrow.
 *
 * Args:
 *   now: the current time.
 *
 * Returns:
 *   [{ key, label }] for presetTime().
 */
export function quickWhenOptions(now = new Date()) {
  const minutes = now.getHours() * 60 + now.getMinutes()
  const today = Object.keys(SLOT_HOURS)
    .filter((key) => SLOT_HOURS[key] * 60 > minutes)
    .map((key) => ({ key, label: SLOT_LABELS[key] }))
  return [...today, { key: 'tomorrow', label: 'Tomorrow' }]
}

/**
 * One-tap "When?" and "How long?" under the receipt of a task chat just
 * added (ADR-0044): every task gets a when, so its nudge comes at a time the
 * user picked, and a length makes its timer count down. "When?" first (only
 * if the task has no time, or its time has passed), then "How long?".
 *
 * Args (props):
 *   plan: chatReceipts.quickPlanFor()'s { id, needsWhen, needsLength }.
 *   onChanged: called after a pick is saved, so nudges re-plan.
 */
export default function QuickPlanChips({ plan, onChanged }) {
  const styles = useStyles()
  const { color } = useTheme()
  const [when, setWhen] = useState(null) // { label, at: Date } once picked
  const [minutes, setMinutes] = useState(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function save(changes, apply, field) {
    setBusy(true)
    setFailed(false)
    try {
      await updateCommitment(plan.id, changes)
      apply()
      track('plan_changed', { commitment_id: plan.id, source: 'chat_quick', fields: field })
      onChanged?.()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  function pickWhen({ key, label }) {
    const at = presetTime(key, new Date())
    save({ due_at: at.toISOString() }, () => setWhen({ label, at }), 'due_at')
  }

  function pickLength(value) {
    save({ duration_minutes: value }, () => setMinutes(value), 'duration_minutes')
  }

  const askWhen = plan.needsWhen && !when
  const askLength = plan.needsLength && !minutes && !askWhen
  const picked = [when && `${when.label}, ${clockTime(when.at)}`, minutes && formatDuration(minutes)].filter(Boolean)

  return (
    <View style={styles.box}>
      {askWhen && (
        <Row label="When?">
          {quickWhenOptions().map((option) => (
            <Chip key={option.key} label={option.label} disabled={busy} onPress={() => pickWhen(option)} />
          ))}
        </Row>
      )}
      {askLength && (
        <Row label="How long?">
          {QUICK_LENGTHS.map((value) => (
            <Chip key={value} label={formatDuration(value)} disabled={busy} onPress={() => pickLength(value)} />
          ))}
        </Row>
      )}
      {picked.length > 0 && <Text style={styles.picked}>✓ {picked.join(' · ')}. I'll nudge you then.</Text>}
      {busy && <ActivityIndicator size="small" color={color.accentText} />}
      {failed && <Text style={styles.error}>Couldn't save that. Try again.</Text>}
    </View>
  )
}

function Row({ label, children }) {
  const styles = useStyles()
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.chips}>{children}</View>
    </View>
  )
}

function Chip({ label, disabled, onPress }) {
  const styles = useStyles()
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.chip, pressed && styles.chipPressed, disabled && styles.chipDisabled]}
    >
      <Text style={styles.chipText}>{label}</Text>
    </Pressable>
  )
}

const useStyles = makeStyles(({ color }) => ({
  box: { marginTop: spacing.sm, gap: spacing.sm },
  row: { gap: spacing.xs },
  label: { color: color.textSecondary, fontSize: font.sm, ...weight('600') },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: color.accent,
    backgroundColor: color.surface,
  },
  chipPressed: { backgroundColor: color.accentSoft },
  chipDisabled: { opacity: 0.5 },
  chipText: { color: color.accentText, fontSize: font.sm, ...weight('600') },
  picked: { color: color.textSecondary, fontSize: font.sm },
  error: { color: color.danger, fontSize: font.sm },
}))
