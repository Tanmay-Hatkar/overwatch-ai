import { useCallback, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import {
  createCommitment,
  deleteCommitment,
  listCommitments,
  updateCommitment,
} from '../api'
import { useAuth } from '../contexts/AuthContext'
import { dailyNoteFor, firstNameOf, greetingFor } from '../lib/focus'
import { pickNowNext, planToday, todaySections } from '../lib/today'
import { useNow } from '../lib/useNow'
import { syncCommitmentReminders } from '../lib/notifications'
import { reconcileRingAlarms } from '../lib/ringAlarm'
import TodoItem from '../components/TodoItem'
import TimelineBlock, { NowLine } from '../components/TimelineBlock'
import NowNextCard from '../components/NowNextCard'
import AddEditTodoModal from '../components/AddEditTodoModal'
import ConfirmModal from '../components/ConfirmModal'
import OnboardingModal from '../components/OnboardingModal'
import ScreenHeader from '../components/ScreenHeader'
import IconButton from '../components/IconButton'
import EmptyState from '../components/EmptyState'
import { useOnboarding } from '../onboarding/useOnboarding'
import { color, contentMaxWidth, elevation, font, radius, spacing, type } from '../theme'

// The Today shortcut to the day's note on the Reflect tab (ADR-0033).
const DAILY_NOTE_SHORTCUT = {
  morning: { icon: 'partly-sunny-outline', label: 'Morning brief', hint: 'Start the day with a quick read' },
  evening: { icon: 'moon-outline', label: 'Evening reflection', hint: 'Look back on the day' },
}

/**
 * TodayScreen — the home screen: planning this one day (ADR-0028).
 *
 * Top to bottom: the Now/Next card (the block in progress, or the next
 * one), today's timeline of timed blocks, untimed todos for today, then
 * what's carried over from earlier days, what's coming up, and what's
 * done. Bucketing and Now/Next selection are pure (lib/today.js); this
 * screen only fetches, renders, and wires actions.
 *
 * Carried-over items read "from earlier" in amber, never "overdue" in red
 * (ADR-0025, PRD §5 principle 3). Weekly goals, chat and the daily notes
 * are tabs of their own (ADR-0033); a card under the greeting opens the
 * morning brief or evening reflection, whichever fits the time of day.
 *
 * A new device gets a short walkthrough of the core loop on top of this
 * screen once; "How it works" in the header replays it (ADR-0032).
 */
export default function TodayScreen({ navigation }) {
  const { user, logout, preview } = useAuth()
  const onboarding = useOnboarding()
  const now = useNow()
  const [commitments, setCommitments] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [modalVisible, setModalVisible] = useState(false)
  const [editing, setEditing] = useState(null) // commitment being edited, or null for "new"
  const [pendingDelete, setPendingDelete] = useState(null) // commitment awaiting delete confirmation
  const [signOutVisible, setSignOutVisible] = useState(false)

  const load = useCallback(async () => {
    try {
      const data = await listCommitments()
      setCommitments(data)
      // Reconcile the OS notification schedule with whatever's actually
      // in the list now -- best-effort, never blocks the UI on failure.
      syncCommitmentReminders(data)
      reconcileRingAlarms(data)
    } catch (err) {
      Alert.alert('Could not load todos', err.message || 'Try again.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  // Refetch every time this screen regains focus, not just on mount --
  // commitments created via ChatScreen need to show up on the way back.
  useFocusEffect(
    useCallback(() => {
      load()
    }, [load]),
  )

  async function handleRefresh() {
    setRefreshing(true)
    await load()
  }

  async function handleToggle(commitment) {
    const newStatus = commitment.status === 'done' ? 'open' : 'done'
    setCommitments((prev) =>
      prev.map((c) => (c.id === commitment.id ? { ...c, status: newStatus } : c)),
    )
    try {
      await updateCommitment(commitment.id, { status: newStatus })
    } catch (err) {
      Alert.alert("Couldn't update", err.message || 'Try again.')
      load()
    }
  }

  function handleDelete(commitment) {
    setModalVisible(false)
    setPendingDelete(commitment)
  }

  async function handleDone(commitment) {
    if (commitment.status !== 'done') await handleToggle(commitment)
  }

  async function confirmDelete() {
    const commitment = pendingDelete
    setPendingDelete(null)
    if (!commitment) return
    setCommitments((prev) => prev.filter((c) => c.id !== commitment.id))
    try {
      await deleteCommitment(commitment.id)
    } catch (err) {
      Alert.alert("Couldn't delete", err.message || 'Try again.')
      load()
    }
  }

  function openCreate() {
    setEditing(null)
    setModalVisible(true)
  }

  function openEdit(commitment) {
    setEditing(commitment)
    setModalVisible(true)
  }

  function tryExample(message) {
    onboarding.close()
    navigation.navigate('Chat', { draft: message })
  }

  async function handleSave(fields) {
    setModalVisible(false)
    try {
      if (editing) {
        await updateCommitment(editing.id, fields)
      } else {
        await createCommitment(fields)
      }
      await load()
    } catch (err) {
      Alert.alert("Couldn't save", err.message || 'Try again.')
    }
  }

  const sections = useMemo(() => todaySections(planToday(commitments, now)), [commitments, now])
  const focus = pickNowNext(commitments, now)

  const firstName = firstNameOf(user)
  const initial = (firstName || '?').charAt(0).toUpperCase()
  const today = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
  const noteMode = dailyNoteFor(now)

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={color.accent} />
      </View>
    )
  }

  function renderItem({ item, index, section }) {
    if (item.kind === 'now-line') return <NowLine now={now} />
    if (item.kind === 'block') {
      return (
        <TimelineBlock
          block={item.block}
          onToggle={handleToggle}
          onPress={openEdit}
          isFirst={index === 0}
          isLast={index === section.data.length - 1}
        />
      )
    }
    return <TodoItem commitment={item.commitment} onToggle={handleToggle} onPress={openEdit} />
  }

  return (
    <View style={styles.container}>
      <ScreenHeader
        eyebrow={today}
        title={`${greetingFor(now)}${firstName ? `, ${firstName}` : ''}`}
        right={
          <>
            <IconButton icon="help-circle-outline" label="How it works" onPress={onboarding.replay} />
            <Pressable
              style={({ pressed }) => [styles.avatar, pressed && styles.avatarPressed]}
              onPress={() => setSignOutVisible(true)}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel="Account"
            >
              <Text style={styles.avatarText}>{initial}</Text>
            </Pressable>
          </>
        }
      />

      <SectionList
        sections={sections}
        keyExtractor={(item) => item.key}
        ListHeaderComponent={
          <>
            <DailyNoteShortcut mode={noteMode} onPress={() => navigation.navigate('Reflect', { mode: noteMode })} />
            {focus && (
              <NowNextCard
                focus={focus}
                now={now}
                onDone={handleDone}
                onMove={openEdit}
                onTalk={() => navigation.navigate('Chat')}
              />
            )}
          </>
        }
        stickySectionHeadersEnabled={false}
        renderItem={renderItem}
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionHeader} accessibilityRole="header">
              {section.title}
            </Text>
            <View style={styles.countPill}>
              <Text style={styles.sectionCount}>{section.count}</Text>
            </View>
          </View>
        )}
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={color.accent} />}
        ListEmptyComponent={
          <EmptyState
            icon="sparkles-outline"
            title="Nothing planned yet"
            body="Tell Overwatch what you'll do today. It'll check in at the time you said."
          />
        }
      />

      <View style={styles.captureWrap}>
        <View style={styles.captureBar}>
          <Pressable
            style={({ pressed }) => [styles.captureInput, pressed && styles.capturePressed]}
            onPress={() => navigation.navigate('Chat')}
            accessibilityRole="button"
            accessibilityLabel="Chat with Overwatch"
          >
            <View style={styles.captureIcon}>
              <Ionicons name="sparkles" size={16} color={color.onAccent} />
            </View>
            <Text style={styles.capturePlaceholder} numberOfLines={1}>
              Tell Overwatch what you'll do…
            </Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.addButton, pressed && styles.capturePressed]}
            onPress={openCreate}
            accessibilityRole="button"
            accessibilityLabel="Add a todo manually"
          >
            <Ionicons name="add" size={26} color={color.textPrimary} />
          </Pressable>
        </View>
      </View>

      <AddEditTodoModal
        visible={modalVisible}
        initial={editing}
        onSave={handleSave}
        onCancel={() => setModalVisible(false)}
        onDelete={handleDelete}
      />

      <ConfirmModal
        visible={!!pendingDelete}
        title="Delete todo?"
        message={pendingDelete?.text}
        confirmLabel="Delete"
        destructive
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />

      <OnboardingModal
        visible={onboarding.visible}
        preview={preview}
        onClose={onboarding.close}
        onTryExample={tryExample}
      />

      <ConfirmModal
        visible={signOutVisible}
        title="Signed in"
        message={user?.email}
        confirmLabel="Sign out"
        destructive
        onConfirm={() => {
          setSignOutVisible(false)
          logout()
        }}
        onCancel={() => setSignOutVisible(false)}
      />
    </View>
  )
}

/**
 * A slim card under the greeting that opens the morning brief (before mid
 * afternoon) or the evening reflection (after) on the Reflect tab.
 */
function DailyNoteShortcut({ mode, onPress }) {
  const { icon, label, hint } = DAILY_NOTE_SHORTCUT[mode]
  return (
    <Pressable
      style={({ pressed }) => [styles.shortcut, pressed && styles.shortcutPressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <View style={styles.shortcutIcon}>
        <Ionicons name={icon} size={18} color={color.earlier} />
      </View>
      <View style={styles.shortcutText}>
        <Text style={styles.shortcutLabel}>{label}</Text>
        <Text style={styles.shortcutHint} numberOfLines={1}>
          {hint}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={color.textMuted} />
    </Pressable>
  )
}

const CAPTURE_HEIGHT = 52

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: color.background },
  center: { flex: 1, backgroundColor: color.background, alignItems: 'center', justifyContent: 'center' },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarPressed: { backgroundColor: color.accentPressed },
  avatarText: { color: color.onAccent, fontSize: font.lg, fontWeight: '700' },
  shortcut: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: spacing.xs,
    marginBottom: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    minHeight: 56,
    borderRadius: radius.lg,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
  },
  shortcutPressed: { backgroundColor: color.surfaceMuted },
  shortcutIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    backgroundColor: color.earlierSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shortcutText: { flex: 1 },
  shortcutLabel: { ...type.callout, color: color.textPrimary, fontWeight: '600' },
  shortcutHint: { ...type.footnote, color: color.textMuted },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xxl,
    marginBottom: spacing.md,
  },
  sectionHeader: { ...type.headline, color: color.textPrimary },
  countPill: {
    minWidth: 24,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceMuted,
    alignItems: 'center',
  },
  sectionCount: { color: color.textSecondary, fontSize: font.xs, fontWeight: '700' },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: CAPTURE_HEIGHT + spacing.xxxl * 2,
    width: '100%',
    maxWidth: contentMaxWidth,
    alignSelf: 'center',
  },
  // box-none: taps between the pills fall through to the list underneath.
  captureWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: spacing.md,
    alignItems: 'center',
    pointerEvents: 'box-none',
  },
  captureBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    width: '100%',
    maxWidth: contentMaxWidth,
    pointerEvents: 'box-none',
  },
  captureInput: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    height: CAPTURE_HEIGHT,
    paddingLeft: spacing.sm,
    paddingRight: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    ...elevation.raised,
  },
  captureIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  capturePressed: { backgroundColor: color.surfaceMuted },
  capturePlaceholder: { ...type.body, color: color.textSecondary, flexShrink: 1 },
  addButton: {
    width: CAPTURE_HEIGHT,
    height: CAPTURE_HEIGHT,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.raised,
  },
})
