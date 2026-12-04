import { useEffect, useState } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import Sheet from './Sheet'
import Button from './Button'
import { font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'

// Mirrors the backend's GoalCreate bounds (settings.goal_max_target).
const MIN_TARGET = 1
const MAX_TARGET = 100
const DEFAULT_TARGET = 5

/**
 * Create/edit sheet for a weekly goal (ADR-0026). Same sheet language as
 * AddEditTodoModal. Chat is the faster way in ("10 applications a week");
 * this is the manual path and the place to adjust or undo.
 *
 * Props:
 *   visible, initial (GoalResponse | null), onSave({text, target_count}),
 *   onCancel, onUndo(goal), onDelete(goal)
 */
export default function GoalModal({ visible, initial, onSave, onCancel, onUndo, onDelete }) {
  const styles = useStyles()
  const { color } = useTheme()
  const [text, setText] = useState('')
  const [target, setTarget] = useState(DEFAULT_TARGET)

  useEffect(() => {
    if (!visible) return
    setText(initial ? initial.text : '')
    setTarget(initial ? initial.target_count : DEFAULT_TARGET)
  }, [visible, initial])

  const clamp = (n) => Math.max(MIN_TARGET, Math.min(MAX_TARGET, n))
  const canSave = text.trim().length > 0

  return (
    <Sheet visible={visible} title={initial ? 'Weekly goal' : 'New weekly goal'} onCancel={onCancel}>
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder="What are you counting? e.g. Job applications"
        placeholderTextColor={color.textMuted}
        style={styles.input}
        autoFocus={!initial}
        maxLength={200}
        accessibilityLabel="Goal name"
      />

      <View style={styles.stepperCard}>
        <Text style={styles.label}>Times per week</Text>
        <View style={styles.stepper}>
          <StepButton icon="remove" label="Fewer" onPress={() => setTarget((t) => clamp(t - 1))} />
          <Text style={styles.target} accessibilityLabel={`${target} times per week`}>
            {target}
          </Text>
          <StepButton icon="add" label="More" onPress={() => setTarget((t) => clamp(t + 1))} />
        </View>
      </View>
      <Text style={styles.hint}>Counts reset every Monday. No streaks, no carryover. A rough week just ends.</Text>

      <View style={styles.actions}>
        <Button label="Cancel" variant="secondary" size="lg" block onPress={onCancel} />
        <Button
          label="Save"
          size="lg"
          block
          onPress={() => canSave && onSave({ text: text.trim(), target_count: target })}
          disabled={!canSave}
        />
      </View>

      {initial && (
        <View style={styles.footer}>
          {initial.done_this_week > 0 && (
            <Button
              label="Undo last +1"
              icon="arrow-undo-outline"
              variant="ghost"
              onPress={() => onUndo(initial)}
              accessibilityLabel="Undo the last logged one"
            />
          )}
          <Button
            label="Delete goal"
            icon="trash-outline"
            variant="dangerGhost"
            onPress={() => onDelete(initial)}
            accessibilityLabel={`Delete ${initial.text}`}
          />
        </View>
      )}
    </Sheet>
  )
}

function StepButton({ icon, label, onPress }) {
  const styles = useStyles()
  const { color } = useTheme()
  return (
    <Pressable
      style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]}
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Ionicons name={icon} size={22} color={color.textPrimary} />
    </Pressable>
  )
}

const useStyles = makeStyles(({ color }) => ({
  input: {
    ...type.body,
    color: color.textPrimary,
    backgroundColor: color.surfaceMuted,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md + 2,
  },
  stepperCard: {
    marginTop: spacing.lg,
    paddingVertical: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: color.background,
    alignItems: 'center',
  },
  label: { ...type.footnote, color: color.textSecondary, ...weight('600') },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxl, marginTop: spacing.sm },
  stepBtn: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  target: {
    color: color.textPrimary,
    fontSize: font.display + 6,
    ...weight('700'),
    minWidth: 56,
    textAlign: 'center',
  },
  hint: { ...type.footnote, color: color.textMuted, marginTop: spacing.md, textAlign: 'center' },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xxl },
  pressed: { backgroundColor: color.surfacePressed },
  footer: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
}))
