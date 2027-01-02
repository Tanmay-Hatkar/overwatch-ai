import { useEffect, useRef, useState } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { SESSION_LENGTHS, lastMinutes } from '../lib/focusSession'
import { parseDurationInput } from '../lib/duration'
import { useSuggestions } from '../lib/useSuggestions'
import Button from './Button'
import { font, makeStyles, radius, spacing, touchTarget, type, useTheme, weight } from '../theme'

// As the server's limit on a commitment's text.
const MAX_TEXT = 500

/**
 * The Focus tab with nothing on: one question, one box, a length and Start
 * (ADR-0054). Suggestions sit quietly underneath; tapping one fills the box.
 *
 * Args (props):
 *   onStart({ text, minutes, task }): `task` is the user's existing task
 *     behind a suggestion, when its words weren't changed, else null.
 *     Resolves false when it didn't start, and then what was typed stays.
 *   starting: whether a start is on its way.
 *   problem: why the last start failed, or null.
 *   guardProblem: from useGuardProblem(); `onSetUpGuard` opens its setup.
 */
export default function FocusStart({ onStart, starting, problem, guardProblem, onSetUpGuard }) {
  const styles = useStyles()
  const { color } = useTheme()
  const suggestions = useSuggestions()
  const [text, setText] = useState('')
  const [task, setTask] = useState(null)
  const { minutes, picker } = useLength()
  const said = text.trim()

  function fill(suggestion) {
    setText(suggestion.text)
    setTask(suggestion.task)
  }

  function start() {
    onStart({ text: said, minutes, task: task?.text.trim() === said ? task : null })
  }

  return (
    <View>
      <Text style={styles.question} accessibilityRole="header">
        What’s the one thing you’re doing now?
      </Text>
      <TextInput
        style={styles.input}
        value={text}
        onChangeText={setText}
        placeholder="e.g. finish 3 job applications"
        placeholderTextColor={color.textMuted}
        accessibilityLabel="The one thing you’re doing now"
        maxLength={MAX_TEXT}
        multiline
        submitBehavior="blurAndSubmit"
        returnKeyType="done"
      />
      {picker}
      <Button
        label="Start"
        size="lg"
        onPress={start}
        disabled={!said || !minutes}
        loading={starting}
        accessibilityLabel="Start"
        style={styles.start}
      />
      {!!problem && (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem}
        </Text>
      )}
      {!!guardProblem && (
        <Pressable style={styles.guard} onPress={onSetUpGuard} accessibilityRole="button">
          <Ionicons name="shield-outline" size={16} color={color.textSecondary} />
          <Text style={styles.guardText}>The distraction popup isn’t on. Set it up</Text>
          <Ionicons name="chevron-forward" size={14} color={color.textMuted} />
        </Pressable>
      )}
      {suggestions.length > 0 && (
        <View style={styles.suggestions}>
          <Text style={styles.suggestionsTitle}>From your day</Text>
          {suggestions.map((s) => (
            <Pressable
              key={s.key}
              style={({ pressed }) => [styles.suggestion, pressed && styles.suggestionPressed]}
              onPress={() => fill(s)}
              accessibilityRole="button"
              accessibilityHint="Fills the box"
            >
              <Text style={styles.suggestionText} numberOfLines={2}>
                {s.text}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  )
}

/**
 * The length, starting from the last one used.
 *
 * Returns:
 *   minutes: the chosen length, or null while a typed one isn't valid.
 *   picker: the row of chips, with a box for any other length.
 */
function useLength() {
  const styles = useStyles()
  const [minutes, setMinutes] = useState(null)
  const [custom, setCustom] = useState(null) // what is typed in "Custom", or null when a chip is picked
  const picked = useRef(false)

  useEffect(() => {
    lastMinutes().then((last) => {
      if (picked.current) return
      setMinutes(last)
      if (!SESSION_LENGTHS.includes(last)) setCustom(String(last))
    })
  }, [])

  function pick(length, typed = null) {
    picked.current = true
    setMinutes(length)
    setCustom(typed)
  }

  const picker = (
    <>
      <View style={styles.chips}>
        {SESSION_LENGTHS.map((n) => (
          <Chip key={n} label={`${n} min`} active={custom === null && minutes === n} onPress={() => pick(n)} />
        ))}
        <Chip label="Custom" active={custom !== null} onPress={() => custom === null && pick(null, '')} />
      </View>
      {custom !== null && (
        <View style={styles.customRow}>
          <TextInput
            style={styles.customInput}
            value={custom}
            onChangeText={(typed) => pick(parseDurationInput(typed), typed)}
            keyboardType="number-pad"
            maxLength={4}
            autoFocus={custom === ''}
            accessibilityLabel="Minutes"
          />
          <Text style={styles.customUnit}>minutes</Text>
        </View>
      )}
    </>
  )
  return { minutes, picker }
}

function Chip({ label, active, onPress }) {
  const styles = useStyles()
  return (
    <Pressable
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && !active && styles.chipPressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  )
}

const useStyles = makeStyles(({ color }) => ({
  // The padding keeps Android from cutting the tails of letters like g and y.
  question: { ...type.largeTitle, color: color.textPrimary, paddingBottom: spacing.xs },
  input: {
    ...type.headline,
    color: color.textPrimary,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.borderStrong,
    borderRadius: radius.lg,
    minHeight: 60,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md + 2,
    marginTop: spacing.xl,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.lg },
  chip: {
    minHeight: touchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.md + 2,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceMuted,
  },
  chipPressed: { backgroundColor: color.surfacePressed },
  chipActive: { backgroundColor: color.accent },
  chipText: { color: color.textPrimary, fontSize: font.md, ...weight('600') },
  chipTextActive: { color: color.onAccent, ...weight('700') },
  customRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md },
  customInput: {
    ...type.headline,
    color: color.textPrimary,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.borderStrong,
    borderRadius: radius.md,
    minWidth: 84,
    minHeight: touchTarget,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    textAlign: 'center',
  },
  customUnit: { ...type.callout, color: color.textSecondary },
  start: { marginTop: spacing.xl, borderRadius: radius.lg, minHeight: 56 },
  problem: { ...type.callout, color: color.danger, marginTop: spacing.md },
  guard: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: touchTarget, marginTop: spacing.sm },
  guardText: { ...type.footnote, color: color.textSecondary, flexShrink: 1 },
  suggestions: { marginTop: spacing.xl },
  suggestionsTitle: { ...type.footnote, color: color.textMuted },
  suggestion: { minHeight: touchTarget, justifyContent: 'center', paddingVertical: spacing.sm, borderRadius: radius.sm },
  suggestionPressed: { backgroundColor: color.surfaceMuted },
  suggestionText: { ...type.callout, color: color.textSecondary },
}))
