import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { sendChatMessage, getChatHistory } from '../api'
import { color, contentMaxWidth, elevation, font, radius, spacing, type } from '../theme'
import ScreenHeader from '../components/ScreenHeader'
import EmptyState from '../components/EmptyState'
import { Ionicons } from '@react-native-vector-icons/ionicons'

const MAX_HISTORY_TURNS = 20
const HISTORY_FOR_PROMPT = 10
// Coming back to the Chat tab reloads history (server-written turns such
// as stale check-ins), unless it was loaded this recently.
const FOCUS_RELOAD_MIN_MS = 2000

/**
 * ChatScreen — the primary AI capture surface. Natural language (typed for
 * now; voice is a later addition) is the only channel that reliably fills
 * due_at/recurrence/reminder_phrase correctly — the structured form on
 * TodayScreen only fills what's explicitly typed into fields.
 *
 * Ports frontend/src/components/ChatBar.jsx's logic: server-backed history
 * (cross-device) with instant local state for optimistic UI, and structured
 * clarify — a clarify reply with clarify_options (confirm_recurring /
 * confirm_target, a yes/no or pick-one-of-a-few question) renders as
 * tap-only chips instead of forcing the user to type a free-text answer.
 *
 * Chat is a tab (ADR-0033), so it stays mounted between visits; it reloads
 * the history each time the tab comes back into focus, as the pushed
 * screen it replaced did on every open.
 */
export default function ChatScreen({ navigation, route }) {
  const [history, setHistory] = useState([])
  // The walkthrough's example button opens chat with a line already typed
  // (ADR-0032); it's only a draft, so nothing is sent until the user taps send.
  // The tab stays mounted, so a draft arriving later replaces the input too;
  // the param is cleared once applied so the same draft can be sent again.
  const draft = route?.params?.draft
  const [input, setInput] = useState(draft ?? '')
  useEffect(() => {
    if (!draft) return
    setInput(draft)
    navigation?.setParams?.({ draft: undefined })
  }, [draft, navigation])
  const [busy, setBusy] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(true)
  const listRef = useRef(null)

  const busyRef = useRef(false)
  const lastLoadRef = useRef(0)

  const loadHistory = useCallback(() => {
    let cancelled = false
    lastLoadRef.current = Date.now()
    getChatHistory()
      .then((turns) => {
        if (!cancelled && Array.isArray(turns)) {
          setHistory(turns.slice(-MAX_HISTORY_TURNS).map((t) => ({ ...t, id: makeId() })))
        }
      })
      .catch(() => {
        // Offline / not signed in yet — start with empty history rather
        // than blocking the screen; the user can still send a message.
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancel = loadHistory()
    const unsubscribe = navigation?.addListener?.('focus', () => {
      if (busyRef.current || Date.now() - lastLoadRef.current < FOCUS_RELOAD_MIN_MS) return
      cancel()
      cancel = loadHistory()
    })
    return () => {
      cancel()
      unsubscribe?.()
    }
  }, [navigation, loadHistory])

  const scrollToEnd = useCallback(() => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }))
  }, [])

  useEffect(() => {
    if (history.length > 0) scrollToEnd()
  }, [history.length, scrollToEnd])

  async function sendMessage(text) {
    const trimmed = text.trim()
    if (!trimmed || busy) return

    const userTurn = { id: makeId(), role: 'user', content: trimmed }
    const nextHistory = [...history, userTurn].slice(-MAX_HISTORY_TURNS)
    setHistory(nextHistory)
    setInput('')
    setBusy(true)
    busyRef.current = true

    try {
      const promptHistory = nextHistory
        .slice(-HISTORY_FOR_PROMPT - 1, -1)
        .map(({ role, content }) => ({ role, content }))
      const result = await sendChatMessage(trimmed, promptHistory)

      const assistantTurn = {
        id: makeId(),
        role: 'assistant',
        content: result.reply,
        clarifyKind: result.intent === 'clarify' ? result.clarify_kind : undefined,
        clarifyOptions: result.intent === 'clarify' ? result.clarify_options : undefined,
        commitmentCreated: result.intent === 'add_commitment' && result.commitment ? result.commitment.text : undefined,
        commitmentUpdated: result.intent === 'modify_commitment' && result.commitment ? result.commitment.text : undefined,
        goalTag: goalTagFor(result),
      }
      setHistory((prev) => [...prev, assistantTurn].slice(-MAX_HISTORY_TURNS))
    } catch (err) {
      const message = err.message?.includes('503')
        ? "I'm having trouble thinking right now. Try again in a moment."
        : err.message || 'Something went wrong.'
      setHistory((prev) =>
        [...prev, { id: makeId(), role: 'assistant', content: message, error: true }].slice(
          -MAX_HISTORY_TURNS,
        ),
      )
    } finally {
      setBusy(false)
      busyRef.current = false
    }
  }

  const canSend = !busy && !!input.trim()

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader title="Chat" subtitle="Plan out loud, in plain words" />

      {loadingHistory ? (
        <View style={styles.center}>
          <ActivityIndicator color={color.accent} />
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={history}
          keyExtractor={(turn) => turn.id}
          renderItem={({ item, index }) => (
            <ChatBubble
              turn={item}
              isLatest={index === history.length - 1}
              onChipTap={sendMessage}
              disabled={busy}
            />
          )}
          contentContainerStyle={styles.listContent}
          onContentSizeChange={scrollToEnd}
          ListEmptyComponent={
            <EmptyState
              icon="chatbubbles-outline"
              title="Tell Overwatch what you said you'd do"
              body={'"call mom tomorrow at 3pm", "gym 4 times a week"…'}
            />
          }
          ListFooterComponent={
            busy ? (
              <View style={styles.typingRow}>
                <ActivityIndicator size="small" color={color.textMuted} />
                <Text style={styles.typingText}>thinking…</Text>
              </View>
            ) : null
          }
        />
      )}

      <View style={styles.composerBar}>
        <View style={styles.composer}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Talk to Overwatch…"
            placeholderTextColor={color.textMuted}
            style={styles.input}
            editable={!busy}
            multiline
            onSubmitEditing={() => sendMessage(input)}
            blurOnSubmit={false}
          />
          <Pressable
            testID="chat-send-button"
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel="Send"
            onPress={() => sendMessage(input)}
            disabled={!canSend}
            style={({ pressed }) => [
              styles.sendButton,
              !canSend && styles.sendButtonDisabled,
              pressed && styles.sendPressed,
            ]}
          >
            {busy ? (
              <ActivityIndicator size="small" color={color.textSecondary} />
            ) : (
              <Ionicons name="arrow-up" size={20} color={canSend ? color.onAccent : color.textMuted} />
            )}
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  )
}

let idCounter = 0
// Small confirmation under the reply when chat changed a weekly goal (ADR-0026).
function goalTagFor(result) {
  if (!result.goal) return undefined
  const { text, done_this_week, target_count } = result.goal
  if (result.intent === 'add_goal') return `Weekly goal: ${text} · ${target_count}/week`
  if (result.intent === 'log_goal') return `${text}: ${done_this_week} of ${target_count} this week`
  return undefined
}

function makeId() {
  idCounter += 1
  return `t${Date.now()}-${idCounter}`
}

/**
 * Renders one turn. When the latest assistant turn is a 'clarify' with
 * clarify_options (confirm_recurring / confirm_target), shows tap-only
 * chips instead of leaving the user to type a free-text answer. Tapping a
 * chip sends its exact label as the next message via onChipTap — same
 * pipeline as typing it, no new endpoint. 'time'/'open' clarify_kinds have
 * no fixed options and fall back to the plain bubble, same as today.
 */
function ChatBubble({ turn, isLatest, onChipTap, disabled }) {
  const isUser = turn.role === 'user'
  const showChips = isLatest && !isUser && turn.clarifyOptions && turn.clarifyOptions.length > 0

  return (
    <View style={[styles.bubbleRow, isUser ? styles.bubbleRowUser : styles.bubbleRowAssistant]}>
      <View
        style={[
          styles.bubble,
          isUser ? styles.bubbleUser : turn.error ? styles.bubbleError : styles.bubbleAssistant,
        ]}
      >
        <Text style={[styles.bubbleText, isUser && styles.bubbleTextUser]}>{turn.content}</Text>
      </View>
      {turn.commitmentCreated && <ResultTag icon="checkmark-circle" text={`Added: ${turn.commitmentCreated}`} />}
      {turn.goalTag && <ResultTag icon="flag" text={turn.goalTag} />}
      {turn.commitmentUpdated && <ResultTag icon="create" text={`Updated: ${turn.commitmentUpdated}`} />}
      {showChips && (
        <View style={styles.chipRow}>
          {turn.clarifyOptions.map((option) => (
            <Pressable
              key={option}
              testID={`clarify-chip-${option}`}
              disabled={disabled}
              onPress={() => onChipTap(option)}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.clarifyChip,
                disabled && styles.clarifyChipDisabled,
                pressed && styles.clarifyChipPressed,
              ]}
            >
              <Text style={styles.clarifyChipText}>{option}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  )
}

/**
 * A small confirmation under an assistant reply: what chat just changed.
 */
function ResultTag({ icon, text }) {
  return (
    <View style={styles.tag}>
      <Ionicons name={icon} size={14} color={color.accentText} />
      <Text style={styles.tagText} numberOfLines={2}>
        {text}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: color.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xl,
    flexGrow: 1,
    width: '100%',
    maxWidth: contentMaxWidth,
    alignSelf: 'center',
  },
  bubbleRow: { marginBottom: spacing.md, maxWidth: '85%' },
  bubbleRowUser: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  bubbleRowAssistant: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  bubble: { paddingHorizontal: spacing.lg - 2, paddingVertical: spacing.sm + 2, borderRadius: radius.xl },
  bubbleUser: { backgroundColor: color.accent, borderBottomRightRadius: spacing.xs + 2 },
  bubbleAssistant: {
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    borderBottomLeftRadius: spacing.xs + 2,
    ...elevation.card,
  },
  bubbleError: {
    backgroundColor: color.dangerSoft,
    borderWidth: 1,
    borderColor: color.danger,
    borderBottomLeftRadius: spacing.xs + 2,
  },
  bubbleText: { ...type.callout, color: color.textPrimary },
  bubbleTextUser: { color: color.onAccent },
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    marginTop: spacing.sm - 2,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs + 1,
    borderRadius: radius.pill,
    backgroundColor: color.accentSoft,
  },
  tagText: { color: color.accentText, fontSize: font.sm, fontWeight: '600', flexShrink: 1 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  clarifyChip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1.5,
    borderColor: color.accent,
  },
  clarifyChipPressed: { backgroundColor: color.accentSoft },
  clarifyChipDisabled: { opacity: 0.5 },
  clarifyChipText: { color: color.accentText, fontSize: font.md, fontWeight: '600' },
  typingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg - 2,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.xl,
    borderBottomLeftRadius: spacing.xs + 2,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
  },
  typingText: { color: color.textMuted, fontSize: font.sm },
  composerBar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    backgroundColor: color.background,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    width: '100%',
    maxWidth: contentMaxWidth,
    alignSelf: 'center',
    paddingLeft: spacing.lg,
    paddingRight: spacing.xs + 2,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.xl + 4,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    ...elevation.raised,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 120,
    paddingVertical: spacing.sm + 1,
    color: color.textPrimary,
    fontSize: font.lg,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendPressed: { backgroundColor: color.accentPressed },
  sendButtonDisabled: { backgroundColor: color.surfaceMuted },
})
