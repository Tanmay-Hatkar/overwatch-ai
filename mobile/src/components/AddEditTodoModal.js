import { useEffect, useState } from 'react'
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import DateTimePicker from '@react-native-community/datetimepicker'
import { color, font, radius, spacing } from '../theme'
import { DURATION_PRESETS, formatDuration, parseDurationInput } from '../lib/duration'

// The date/time picker and the focus guard are native-only; the web preview
// (ADR-0030) shows a short note in their place instead.
const IS_WEB = Platform.OS === 'web'

/**
 * Structured create/edit form for a single commitment.
 *
 * Structured (title + optional due date/time) rather than natural-language
 * capture on purpose — NL/voice input is explicitly out of scope for this
 * pass (that's the talkback-system follow-up), so this is the only way to
 * create a commitment for now. Mirrors CommitmentCreate/CommitmentUpdate's
 * shape (text, due_at, duration_minutes, focus) from
 * backend/app/models/commitment.py.
 *
 * Timed blocks (ADR-0027): once a due time is set, the item can get a
 * length (minutes field + quick-pick chips) and a "Guard this block" toggle
 * (focus). Both need a start, so they're hidden — and saved as
 * null/false — while the due date is off. On edit, saving with an empty
 * length sends an explicit null, which clears it server-side.
 *
 * There is no section/tag picker: ADR-0023 cut manual grouping as
 * list-management ceremony, and ADR-0028 removed the leftover UI. The
 * backend's group_name column is untouched, and edits never send it.
 *
 * When editing, a Delete action sits below Save/Cancel (`onDelete`) —
 * delete lives here rather than as an × on every list row.
 *
 * Wrapped in KeyboardAvoidingView + a ScrollView so the on-screen keyboard
 * doesn't cover the Save button when the text input is
 * focused — the sheet scrolls instead of being pushed off-screen.
 *
 * On web the picker has no implementation, so the date/time buttons are
 * read-only there and a note says picking a time needs the Android app.
 */
export default function AddEditTodoModal({ visible, initial, onSave, onCancel, onDelete }) {
  const [text, setText] = useState('')
  const [hasDueDate, setHasDueDate] = useState(false)
  const [dueAt, setDueAt] = useState(new Date())
  const [pickerMode, setPickerMode] = useState(null) // 'date' | 'time' | null
  const [durationText, setDurationText] = useState('')
  const [focus, setFocus] = useState(false)
  const insets = useSafeAreaInsets()

  useEffect(() => {
    if (!visible) return
    if (initial) {
      setText(initial.text)
      setHasDueDate(!!initial.due_at)
      setDueAt(initial.due_at ? new Date(initial.due_at) : new Date())
      setDurationText(initial.duration_minutes ? String(initial.duration_minutes) : '')
      setFocus(!!initial.focus)
    } else {
      setText('')
      setHasDueDate(false)
      setDueAt(new Date())
      setDurationText('')
      setFocus(false)
    }
  }, [visible, initial])

  function handleSave() {
    const trimmed = text.trim()
    if (!trimmed) return
    onSave({
      text: trimmed,
      due_at: hasDueDate ? dueAt.toISOString() : null,
      duration_minutes: hasDueDate ? parseDurationInput(durationText) : null,
      focus: hasDueDate && focus,
    })
  }

  const durationMinutes = parseDurationInput(durationText)
  const durationInvalid = hasDueDate && durationText.trim() !== '' && durationMinutes === null

  function onPickerChange(event, selected) {
    const mode = pickerMode
    setPickerMode(null)
    if (event.type === 'dismissed' || !selected) return
    const next = new Date(dueAt)
    if (mode === 'date') {
      next.setFullYear(selected.getFullYear(), selected.getMonth(), selected.getDate())
    } else {
      next.setHours(selected.getHours(), selected.getMinutes())
    }
    setDueAt(next)
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onCancel}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.backdrop} onPress={onCancel}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.handle} />
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: spacing.lg + insets.bottom }}
            >
              <Text style={styles.title}>{initial ? 'Edit todo' : 'New todo'}</Text>

              <TextInput
                value={text}
                onChangeText={setText}
                placeholder="What do you need to do?"
                placeholderTextColor={color.textMuted}
                style={styles.input}
                autoFocus
                multiline
              />

              <View style={styles.dueRow}>
                <Text style={styles.dueLabel}>Due date</Text>
                <Switch
                  value={hasDueDate}
                  onValueChange={setHasDueDate}
                  trackColor={{ true: color.accentMuted, false: color.border }}
                  thumbColor={hasDueDate ? color.accent : '#9a9aa2'}
                />
              </View>

              {hasDueDate && (
                <View style={styles.dueButtons}>
                  <Pressable style={styles.dueBtn} onPress={() => setPickerMode('date')} disabled={IS_WEB}>
                    <Text style={styles.dueBtnText}>
                      {dueAt.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
                    </Text>
                  </Pressable>
                  <Pressable style={styles.dueBtn} onPress={() => setPickerMode('time')} disabled={IS_WEB}>
                    <Text style={styles.dueBtnText}>
                      {dueAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                    </Text>
                  </Pressable>
                </View>
              )}
              {hasDueDate && IS_WEB && (
                <Text style={styles.note}>Picking a date and time is in the Android app.</Text>
              )}

              {hasDueDate && (
                <View>
                  <View style={styles.dueRow}>
                    <Text style={styles.dueLabel}>Duration</Text>
                    <View style={styles.durationInputWrap}>
                      <TextInput
                        value={durationText}
                        onChangeText={setDurationText}
                        placeholder="—"
                        placeholderTextColor={color.textMuted}
                        keyboardType="number-pad"
                        maxLength={4}
                        style={[styles.durationInput, durationInvalid && styles.durationInputInvalid]}
                        accessibilityLabel="Duration in minutes"
                      />
                      <Text style={styles.durationUnit}>min</Text>
                    </View>
                  </View>
                  <View style={styles.durationChips}>
                    {DURATION_PRESETS.map((minutes) => {
                      const active = durationMinutes === minutes
                      return (
                        <Pressable
                          key={minutes}
                          style={[styles.chip, active && styles.chipActive]}
                          onPress={() => setDurationText(active ? '' : String(minutes))}
                          accessibilityRole="button"
                          accessibilityLabel={`Duration ${formatDuration(minutes)}`}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {formatDuration(minutes)}
                          </Text>
                        </Pressable>
                      )
                    })}
                  </View>
                  {durationInvalid && (
                    <Text style={styles.hint}>Use whole minutes, up to 1440 (a day).</Text>
                  )}
                  <View style={styles.dueRow}>
                    <Text style={styles.dueLabel}>Guard this block</Text>
                    <Switch
                      value={focus}
                      onValueChange={setFocus}
                      trackColor={{ true: color.accentMuted, false: color.border }}
                      thumbColor={focus ? color.accent : '#9a9aa2'}
                      accessibilityLabel="Guard this block"
                    />
                  </View>
                  {IS_WEB && <Text style={styles.note}>The guard itself runs in the Android app.</Text>}
                </View>
              )}

              {pickerMode && !IS_WEB && (
                <DateTimePicker
                  value={dueAt}
                  mode={pickerMode}
                  is24Hour={false}
                  display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                  onChange={onPickerChange}
                />
              )}

              <View style={styles.actions}>
                <Pressable
                  style={({ pressed }) => [styles.actionBtn, styles.cancelBtn, pressed && styles.pressed]}
                  onPress={onCancel}
                >
                  <Text style={styles.cancelText}>Cancel</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [
                    styles.actionBtn,
                    styles.saveBtn,
                    (!text.trim() || durationInvalid) && styles.saveBtnDisabled,
                    pressed && text.trim() && styles.pressed,
                  ]}
                  onPress={handleSave}
                  disabled={!text.trim() || durationInvalid}
                >
                  <Text style={styles.saveText}>Save</Text>
                </Pressable>
              </View>

              {initial && onDelete && (
                <Pressable
                  style={({ pressed }) => [styles.deleteBtn, pressed && styles.pressed]}
                  onPress={() => onDelete(initial)}
                  accessibilityRole="button"
                  accessibilityLabel={`Delete ${initial.text}`}
                >
                  <Text style={styles.deleteText}>Delete todo</Text>
                </Pressable>
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: color.backdrop, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: color.surfaceRaised,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderWidth: 1,
    borderColor: color.border,
    borderBottomWidth: 0,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    maxHeight: '88%',
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: color.borderStrong,
    marginBottom: spacing.md,
  },
  title: { color: color.textPrimary, fontSize: font.xl, fontWeight: '700', marginBottom: spacing.lg },
  input: {
    color: color.textPrimary,
    fontSize: font.lg,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    borderRadius: radius.md,
    padding: spacing.md,
    minHeight: 60,
    textAlignVertical: 'top',
  },
  dueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.lg,
  },
  dueLabel: { color: color.textSecondary, fontSize: font.md },
  dueButtons: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  dueBtn: {
    flex: 1,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    borderRadius: radius.sm,
    paddingVertical: spacing.sm + 2,
    alignItems: 'center',
  },
  dueBtnText: { color: color.textPrimary, fontSize: font.sm + 1 },
  durationInputWrap: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  durationInput: {
    color: color.textPrimary,
    fontSize: font.md,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    minWidth: 64,
    textAlign: 'right',
  },
  durationInputInvalid: { borderColor: color.danger },
  durationUnit: { color: color.textSecondary, fontSize: font.sm },
  durationChips: { flexDirection: 'row', flexWrap: 'wrap', marginTop: spacing.sm },
  hint: { color: color.danger, fontSize: font.sm, marginTop: spacing.xs },
  note: { color: color.textMuted, fontSize: font.sm, marginTop: spacing.xs },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.xl,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    marginRight: spacing.sm,
  },
  chipActive: { backgroundColor: color.accent, borderColor: color.accent },
  chipText: { color: color.textSecondary, fontSize: font.sm, fontWeight: '600' },
  chipTextActive: { color: color.onAccent },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xxl - 2 },
  pressed: { opacity: 0.8 },
  actionBtn: { flex: 1, paddingVertical: spacing.md, borderRadius: radius.md, alignItems: 'center' },
  cancelBtn: { backgroundColor: color.surface, borderWidth: 1, borderColor: color.border },
  cancelText: { color: color.textSecondary, fontSize: font.md, fontWeight: '600' },
  saveBtn: { backgroundColor: color.accent },
  saveBtnDisabled: { opacity: 0.4 },
  deleteBtn: { alignSelf: 'center', marginTop: spacing.lg, paddingVertical: spacing.sm, paddingHorizontal: spacing.lg },
  deleteText: { color: color.danger, fontSize: font.md, fontWeight: '600' },
  saveText: { color: color.onAccent, fontSize: font.md, fontWeight: '700' },
})
