import { useEffect, useState } from 'react'
import { Platform, Pressable, Switch, Text, TextInput, View } from 'react-native'
import DateTimePicker from '@react-native-community/datetimepicker'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import Sheet from './Sheet'
import Button from './Button'
import { font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'
import { DURATION_PRESETS, formatDuration, parseDurationInput } from '../lib/duration'
import { defaultWhen, presetTime, WHEN_PRESETS } from '../lib/when'
import { is24HourClock } from '../lib/phoneClock'
import { clockTime } from '../lib/today'
import { dayStart, localDay } from '../lib/dayTasks'
import { guardForKind, kindMeta, KINDS } from '../lib/kinds'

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
 * shape (text, due_at, duration_minutes, focus, kind) from
 * backend/app/models/commitment.py.
 *
 * A follow-up (ADR-0049) is for a day: with no time picked, the date button
 * stays and the time button reads "Any time", and it saves as `due_on`.
 * Tomorrow then means the day; the other quick picks and the time button
 * give it a time, and with it a reminder.
 *
 * Kind (ADR-0041): a "What is it?" chip row — Todo, Meeting, Event,
 * Reminder, Alarm, Focus, Routine. Picking Focus turns the guard on; Meeting,
 * Event, Reminder, Alarm and Follow-up turn it off (the server applies the same rule).
 *
 * An alarm (ADR-0050) rings at its time, so it always has one: no Anytime,
 * length, guard or must-do. Picking Reminder turns it into a reminder, and
 * "Turn off alarm" (`onTurnOff`) stops it without deleting it.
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
 * Rendered in the shared bottom Sheet (ADR-0033), which scrolls above the
 * on-screen keyboard so it never covers the Save button. Laid out after
 * the Stitch "compact" add-task design: a borderless title, "When?" quick
 * picks (Now, Morning, After lunch, Evening, Tomorrow, Pick time, Anytime —
 * lib/when.js) with the exact date and time underneath, length chips, and
 * the guard as a dark card that says what it will do. Anytime means no due
 * time. A new task starts on the next slot (ADR-0044), so a quick save
 * still has a when; the phone nudges then.
 *
 * "Today's must-do" stars the task (ADR-0044): its nudges escalate until
 * it's done. The server keeps one must-do at a time.
 *
 * On web the date/time picker has no implementation, so the date/time
 * buttons are read-only there (the quick picks still work) and a note says
 * picking an exact time needs the Android app.
 */
export default function AddEditTodoModal({ visible, initial, onSave, onCancel, onDelete, onTurnOff }) {
  const styles = useStyles()
  const { color } = useTheme()
  const [text, setText] = useState('')
  const [hasDueDate, setHasDueDate] = useState(false)
  const [dueAt, setDueAt] = useState(new Date())
  const [pickerMode, setPickerMode] = useState(null) // 'date' | 'time' | null
  const [durationText, setDurationText] = useState('')
  const [focus, setFocus] = useState(false)
  const [preset, setPreset] = useState(null) // the quick pick in use, if any
  const [isSuggestedWhen, setIsSuggestedWhen] = useState(false) // a new task's slot, not picked yet
  const [kind, setKind] = useState('todo')
  const [mustDo, setMustDo] = useState(false)

  useEffect(() => {
    if (!visible) return
    if (initial) {
      setText(initial.text)
      setHasDueDate(!!initial.due_at)
      setDueAt(initial.due_at ? new Date(initial.due_at) : (dayStart(initial.due_on) ?? new Date()))
      setDurationText(initial.duration_minutes ? String(initial.duration_minutes) : '')
      setFocus(!!initial.focus)
      setPreset(null)
      setIsSuggestedWhen(false)
      setKind(kindMeta(initial.kind).value)
      setMustDo(!!initial.must_do)
    } else {
      // A new task starts on the next slot, so even a quick save has a when
      // and gets its nudge then (ADR-0044); Anytime is one tap away.
      const now = new Date()
      const when = defaultWhen(now)
      setText('')
      setHasDueDate(true)
      setDueAt(presetTime(when, now))
      setDurationText('')
      setFocus(false)
      setPreset(when)
      setIsSuggestedWhen(true)
      setKind('todo')
      setMustDo(false)
    }
  }, [visible, initial])

  // With no time picked, this one belongs to a day (ADR-0049).
  const isDayKind = (value) => value !== 'alarm' && (value === 'follow_up' || !!initial?.due_on)
  const isDayTask = isDayKind(kind)
  const isAlarmKind = kind === 'alarm'
  const isUntimedDayTask = isDayTask && !hasDueDate

  function pickKind(value) {
    setKind(value)
    const guard = guardForKind(value)
    if (guard !== null) setFocus(guard)
    // "Tomorrow" is a day for a day task and 9 AM for anything else. So is the
    // slot a new task starts with: nobody picked that time (ADR-0049).
    if (preset === 'tomorrow' || isSuggestedWhen) setHasDueDate(!isDayKind(value))
    if (value === 'alarm' && !hasDueDate && preset !== 'tomorrow') giveTime()
  }

  /** An alarm needs a time: keep the day, at the next slot; the server moves a passed one on. */
  function giveTime() {
    const now = new Date()
    const slot = presetTime(defaultWhen(now), now)
    const day = initial?.due_on ? dueAt : slot
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), slot.getHours(), slot.getMinutes())
    setDueAt(at)
    setHasDueDate(true)
    setPreset(null)
  }

  function isWhenActive(key) {
    if (key === 'anytime') return !hasDueDate && preset !== 'tomorrow'
    if (key === 'pick') return hasDueDate && preset === null
    return preset === key && (hasDueDate || key === 'tomorrow')
  }

  function pickWhen(key) {
    setIsSuggestedWhen(false)
    if (key === 'anytime') {
      setHasDueDate(false)
      setPreset(null)
      return
    }
    if (key === 'pick') {
      // A day task gets its time once one is picked, not when the picker opens.
      if (!isDayTask) setHasDueDate(true)
      setPreset(null)
      if (!IS_WEB) setPickerMode('time')
      return
    }
    setHasDueDate(!(isDayTask && key === 'tomorrow'))
    setDueAt(presetTime(key, new Date()))
    setPreset(key)
  }

  function handleSave() {
    const trimmed = text.trim()
    if (!trimmed) return
    onSave({
      text: trimmed,
      due_at: hasDueDate ? dueAt.toISOString() : null,
      duration_minutes: hasDueDate && !isAlarmKind ? parseDurationInput(durationText) : null,
      focus: hasDueDate && focus,
      kind,
      ...(isUntimedDayTask ? { due_on: localDay(dueAt) } : {}),
      must_do: mustDo && !isUntimedDayTask && !isAlarmKind,
    })
  }

  const durationMinutes = parseDurationInput(durationText)
  const durationInvalid = hasDueDate && !isAlarmKind && durationText.trim() !== '' && durationMinutes === null

  function onPickerChange(event, selected) {
    const mode = pickerMode
    setPickerMode(null)
    if (event.type === 'dismissed' || !selected) return
    const next = new Date(dueAt)
    if (mode === 'date') {
      next.setFullYear(selected.getFullYear(), selected.getMonth(), selected.getDate())
    } else {
      next.setHours(selected.getHours(), selected.getMinutes())
      setHasDueDate(true)
    }
    setDueAt(next)
    setPreset(null)
    setIsSuggestedWhen(false)
  }

  const noun = isAlarmKind ? 'alarm' : 'todo'
  const canSave = !!text.trim() && !durationInvalid

  return (
    <Sheet visible={visible} title={`${initial ? 'Edit' : 'New'} ${noun}`} onCancel={onCancel}>
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder="What do you need to do?"
        placeholderTextColor={color.textMuted}
        style={styles.input}
        autoFocus
        multiline
      />

      <Text style={styles.label}>What is it?</Text>
      <View style={styles.chips}>
        {KINDS.map(({ value, label, icon }) => (
          <Chip
            key={value}
            label={label}
            icon={icon}
            active={kind === value}
            onPress={() => pickKind(value)}
            accessibilityLabel={`Kind: ${label}`}
          />
        ))}
      </View>

      <Text style={styles.label}>When?</Text>
      <View style={styles.chips}>
        {WHEN_PRESETS.filter(({ key }) => !(isAlarmKind && key === 'anytime')).map(({ key, label }) => (
          <Chip
            key={key}
            label={label}
            active={isWhenActive(key)}
            onPress={() => pickWhen(key)}
          />
        ))}
      </View>

      {(hasDueDate || isDayTask) && (
        <View style={styles.dueButtons}>
          <Pressable
            style={({ pressed }) => [styles.dueBtn, pressed && styles.dueBtnPressed]}
            onPress={() => setPickerMode('date')}
            disabled={IS_WEB}
            accessibilityRole="button"
            accessibilityLabel="Pick the date"
          >
            <Ionicons name="calendar-outline" size={16} color={color.textSecondary} />
            <Text style={styles.dueBtnText}>
              {dueAt.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
            </Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.dueBtn, pressed && styles.dueBtnPressed]}
            onPress={() => setPickerMode('time')}
            disabled={IS_WEB}
            accessibilityRole="button"
            accessibilityLabel="Pick the time"
          >
            <Ionicons name="time-outline" size={16} color={color.textSecondary} />
            <Text style={styles.dueBtnText}>{hasDueDate ? clockTime(dueAt) : 'Any time'}</Text>
          </Pressable>
        </View>
      )}
      {(hasDueDate || isDayTask) && IS_WEB && <Text style={styles.note}>Picking an exact date and time is in the Android app.</Text>}

      {isAlarmKind && (
        <Text style={styles.note}>Your phone rings at this time until you stop or snooze it.</Text>
      )}

      {hasDueDate && !isAlarmKind && (
        <>
          <View style={styles.labelRow}>
            <Text style={[styles.label, styles.labelInRow]}>Duration</Text>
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
          <View style={styles.chips}>
            {DURATION_PRESETS.map((minutes) => {
              const active = durationMinutes === minutes
              return (
                <Chip
                  key={minutes}
                  label={formatDuration(minutes)}
                  active={active}
                  accessibilityLabel={`Duration ${formatDuration(minutes)}`}
                  onPress={() => setDurationText(active ? '' : String(minutes))}
                />
              )
            })}
          </View>
          {durationInvalid && <Text style={styles.hint}>Use whole minutes, up to 1440 (a day).</Text>}

          <View style={styles.guard}>
            <View style={styles.guardIcon}>
              <Ionicons name="shield" size={18} color={color.nowAccent} />
            </View>
            <View style={styles.guardText}>
              <Text style={styles.guardTitle}>Guard this block</Text>
              <Text style={styles.guardBody}>
                {IS_WEB ? 'The guard runs in the Android app.' : guardLine(dueAt, durationMinutes)}
              </Text>
            </View>
            <Switch
              value={focus}
              onValueChange={setFocus}
              trackColor={{ true: color.accent, false: color.nowTrack }}
              thumbColor={color.thumbOff}
              activeThumbColor={color.thumbOff}
              accessibilityLabel="Guard this block"
            />
          </View>
        </>
      )}

      {/* The whole card toggles it (found on the emulator: taps on the words did nothing).
          A day task never nudges, so it has no must-do to offer (ADR-0049). */}
      {!isUntimedDayTask && !isAlarmKind && (
        <Pressable
          style={styles.mustDo}
          onPress={() => setMustDo((on) => !on)}
          accessibilityRole="switch"
          accessibilityState={{ checked: mustDo }}
          accessibilityHint="Star this as today's one must-do"
          testID="must-do-card"
        >
          <Ionicons name={mustDo ? 'star' : 'star-outline'} size={20} color={mustDo ? color.accent : color.textMuted} />
          <View style={styles.guardText}>
            <Text style={styles.mustDoTitle}>Today's must-do</Text>
            <Text style={styles.mustDoBody}>
              {mustDo ? 'I’ll keep nudging until it’s done. Only one at a time.' : 'Other tasks get one quiet nudge.'}
            </Text>
          </View>
          <Switch
            value={mustDo}
            onValueChange={setMustDo}
            trackColor={{ true: color.accent, false: color.nowTrack }}
            thumbColor={color.thumbOff}
            activeThumbColor={color.thumbOff}
            accessibilityLabel="Today's must-do"
          />
        </Pressable>
      )}

      {pickerMode && !IS_WEB && (
        <DateTimePicker
          value={dueAt}
          mode={pickerMode}
          is24Hour={is24HourClock() ?? false}
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          onChange={onPickerChange}
        />
      )}

      <Button label="Save" size="lg" onPress={handleSave} disabled={!canSave} style={styles.save} />
      <Button label="Cancel" variant="ghost" onPress={onCancel} style={styles.cancel} />

      {initial?.kind === 'alarm' && initial.status !== 'done' && onTurnOff && (
        <Button
          label="Turn off alarm"
          icon="notifications-off-outline"
          variant="ghost"
          onPress={() => onTurnOff(initial)}
          accessibilityLabel={`Turn off alarm ${initial.text}`}
          style={styles.deleteBtn}
        />
      )}
      {initial && onDelete && (
        <Button
          label={`Delete ${noun}`}
          icon="trash-outline"
          variant="dangerGhost"
          onPress={() => onDelete(initial)}
          accessibilityLabel={`Delete ${initial.text}`}
          style={styles.deleteBtn}
        />
      )}
    </Sheet>
  )
}

/** What the guard will do, in a line: until the block's end, or while it runs. */
function guardLine(dueAt, minutes) {
  if (!minutes) return 'Keep distracting apps closed during this block'
  return `Keep distracting apps closed until ${clockTime(new Date(dueAt.getTime() + minutes * 60000))}`
}

/**
 * A quick-pick chip: grey, or orange when picked.
 */
function Chip({ label, icon, active, onPress, accessibilityLabel }) {
  const styles = useStyles()
  const { color } = useTheme()
  return (
    <Pressable
      hitSlop={4}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && !active && styles.chipPressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={accessibilityLabel ?? label}
    >
      {!!icon && <Ionicons name={icon} size={14} color={active ? color.onAccent : color.textSecondary} />}
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  )
}

const useStyles = makeStyles(({ color }) => ({
  input: {
    ...type.headline,
    ...weight('600'),
    color: color.textPrimary,
    borderBottomWidth: 1,
    borderBottomColor: color.border,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm + 2,
    minHeight: 48,
    textAlignVertical: 'top',
  },
  label: { ...type.label, color: color.textSecondary, marginTop: spacing.xl, marginBottom: spacing.sm },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.lg, marginBottom: spacing.sm },
  labelInRow: { marginTop: 0, marginBottom: 0 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: color.surfaceMuted,
  },
  chipPressed: { backgroundColor: color.surfacePressed },
  chipActive: { backgroundColor: color.accent },
  chipText: { color: color.textPrimary, fontSize: font.sm, ...weight('600') },
  chipTextActive: { color: color.onAccent, ...weight('700') },
  dueButtons: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  dueBtn: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm - 2,
    borderWidth: 1,
    borderColor: color.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
  },
  dueBtnPressed: { backgroundColor: color.surfaceMuted },
  dueBtnText: { color: color.textPrimary, fontSize: font.md, ...weight('600') },
  durationInputWrap: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs + 2 },
  durationInput: {
    color: color.textPrimary,
    fontSize: font.md,
    ...weight('600'),
    backgroundColor: color.surfaceMuted,
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm + 2,
    minHeight: 36,
    width: 64,
    textAlign: 'right',
  },
  durationInputInvalid: { borderColor: color.danger },
  durationUnit: { color: color.textSecondary, fontSize: font.sm, ...weight('500') },
  hint: { ...type.footnote, color: color.danger, marginTop: spacing.sm },
  note: { ...type.footnote, color: color.textMuted, marginTop: spacing.sm },
  guard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: spacing.xl,
    padding: spacing.md + 2,
    borderRadius: radius.lg,
    backgroundColor: color.nowSurface,
  },
  guardIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    backgroundColor: color.nowRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  guardText: { flex: 1 },
  mustDo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: spacing.xl,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: color.border,
  },
  mustDoTitle: { ...type.rowTitle, color: color.textPrimary },
  mustDoBody: { ...type.footnote, color: color.textSecondary, marginTop: 1 },
  guardTitle: { ...type.rowTitle, color: color.nowText },
  guardBody: { ...type.footnote, color: color.nowTextSecondary, marginTop: 1 },
  save: { marginTop: spacing.xxl },
  cancel: { marginTop: spacing.xs },
  deleteBtn: { alignSelf: 'center', marginTop: spacing.xs },
}))
