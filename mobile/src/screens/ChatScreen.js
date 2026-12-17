import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  
  Text,
  TextInput,
  View,
} from 'react-native'
import { deleteCommitment, getChatHistory, sendChatMessage } from '../api'
import { contentMaxWidth, font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'
import ScreenHeader from '../components/ScreenHeader'
import EmptyState from '../components/EmptyState'
import ProgressRing from '../components/ProgressRing'
import { mergeReceipts, receiptFor } from '../lib/chatReceipts'
import { track } from '../lib/usageLog'
import { planProps } from '../lib/usageEvents'
import { Ionicons } from '@react-native-vector-icons/ionicons'

const MAX_HISTORY_TURNS = 20
const HISTORY_FOR_PROMPT = 10
// Coming back to the Chat tab reloads history (server-written turns such
// as stale check-ins), unless it was loaded this recently.
const FOCUS_RELOAD_MIN_MS = 2000
// Starters under an empty composer; tapping one only types it in.
export const SUGGESTIONS = ['Plan my evening', 'Log progress', "What's next?"]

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
 * screen it replaced did on every open, keeping this session's receipts
 * on the replies they belong to.
 *
 * Laid out after the Stitch "receipts" design (ADR-0033): near-black user
 * bubbles, assistant replies with a small sparkle, and under a reply a
 * slim receipt of what it changed (lib/chatReceipts.js), with Undo where
 * that can be done exactly. Suggestion chips over an empty composer type a
 * starter in; nothing is sent until the user taps send. There is no voice
 * input yet, so the design's mic is left out.
 */
export default function ChatScreen({ navigation, route }) {
  const styles = useStyles()
  const { color } = useTheme()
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
          const loaded = turns.slice(-MAX_HISTORY_TURNS).map((t) => ({ ...t, id: makeId() }))
          setHistory((prev) => mergeReceipts(loaded, prev))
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
    const sentAt = Date.now()

    try {
      const promptHistory = nextHistory
        .slice(-HISTORY_FOR_PROMPT - 1, -1)
        .map(({ role, content }) => ({ role, content }))
      const result = await sendChatMessage(trimmed, promptHistory)
      logChatResult(trimmed.length, Date.now() - sentAt, result)

      const assistantTurn = {
        id: makeId(),
        role: 'assistant',
        content: result.reply,
        clarifyKind: result.intent === 'clarify' ? result.clarify_kind : undefined,
        clarifyOptions: result.intent === 'clarify' ? result.clarify_options : undefined,
        receipt: receiptFor(result) ?? undefined,
      }
      setHistory((prev) => [...prev, assistantTurn].slice(-MAX_HISTORY_TURNS))
    } catch (err) {
      track('chat_message_sent', { length: trimmed.length, reply_ms: Date.now() - sentAt, ok: false })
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
  const lastTurn = history[history.length - 1]
  const clarifying = !!lastTurn?.clarifyOptions?.length
  const showSuggestions = !loadingHistory && !busy && !input && !clarifying

  /**
   * Take back what a receipt recorded, then mark the receipt undone. A
   * failed undo leaves the receipt as it was and says so on the receipt.
   */
  async function undoReceipt(turnId, receipt) {
    const mark = (state) =>
      setHistory((prev) => prev.map((t) => (t.id === turnId ? { ...t, receipt: { ...t.receipt, undoState: state } } : t)))
    mark('busy')
    try {
      await deleteCommitment(receipt.undo.id)
      track('plan_deleted', { commitment_id: receipt.undo.id, source: 'chat_undo' })
      mark('done')
    } catch {
      mark('failed')
    }
  }

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader title="Chat" />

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
              onUndo={(receipt) => undoReceipt(item.id, receipt)}
              disabled={busy}
            />
          )}
          contentContainerStyle={styles.listContent}
          onContentSizeChange={scrollToEnd}
          ListEmptyComponent={
            <EmptyState
              icon="chatbubbles-outline"
              title="Tell Hyperfocus what you said you'd do"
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
        {showSuggestions && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={styles.suggestionsScroll}
            contentContainerStyle={styles.suggestions}
          >
            {SUGGESTIONS.map((text) => (
              <Pressable
                key={text}
                onPress={() => setInput(text)}
                accessibilityRole="button"
                accessibilityLabel={`Type: ${text}`}
                style={({ pressed }) => [styles.suggestion, pressed && styles.suggestionPressed]}
              >
                <Text style={styles.suggestionText}>{text}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
        <View style={styles.composer}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Talk to Hyperfocus…"
            placeholderTextColor={color.textMuted}
            style={styles.input}
            editable={!busy}
            multiline
            // Web textareas default to two rows; Android sizes to content.
            numberOfLines={Platform.OS === 'web' ? 1 : undefined}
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
              <Ionicons name="arrow-up" size={22} color={canSend ? color.onAccent : color.textMuted} />
            )}
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  )
}

let idCounter = 0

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
function ChatBubble({ turn, isLatest, onChipTap, onUndo, disabled }) {
  const styles = useStyles()
  const { color } = useTheme()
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
        {!isUser && !turn.error && (
          <View style={styles.spark}>
            <Ionicons name="sparkles" size={13} color={color.accentText} />
          </View>
        )}
        <Text style={[styles.bubbleText, isUser && styles.bubbleTextUser]}>{turn.content}</Text>
      </View>
      {!!turn.receipt && <Receipt receipt={turn.receipt} onUndo={() => onUndo(turn.receipt)} />}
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
 * A slim row under a reply saying what chat just changed, with an orange
 * edge, and Undo when it can be taken back (lib/chatReceipts.js).
 */
function Receipt({ receipt, onUndo }) {
  const styles = useStyles()
  const { color } = useTheme()
  const { undoState } = receipt
  const undone = undoState === 'done'
  return (
    <View style={[styles.receipt, undone && styles.receiptUndone]}>
      {receipt.progress !== undefined ? (
        <ProgressRing progress={receipt.progress} size={32} stroke={4} color={color.accent} trackColor={color.surfaceMuted} />
      ) : (
        <Ionicons name={receipt.icon} size={20} color={color.accentText} />
      )}
      <View style={styles.receiptText}>
        <Text style={[styles.receiptTitle, undone && styles.receiptTitleUndone]} numberOfLines={2}>
          {receipt.title}
        </Text>
        {!!receipt.detail && <Text style={styles.receiptDetail}>{receipt.detail}</Text>}
        {undoState === 'failed' && <Text style={styles.receiptError}>Couldn't undo. Try again.</Text>}
      </View>
      {!!receipt.undo &&
        (undone ? (
          <Text style={styles.undoneText}>Undone</Text>
        ) : (
          <Pressable
            onPress={onUndo}
            disabled={undoState === 'busy'}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`Undo ${receipt.title}`}
            style={({ pressed }) => [styles.undo, pressed && styles.undoPressed]}
          >
            {undoState === 'busy' ? (
              <ActivityIndicator size="small" color={color.accentText} />
            ) : (
              <Text style={styles.undoText}>Undo</Text>
            )}
          </Pressable>
        ))}
    </View>
  )
}

/**
 * Usage log (ADR-0036): a sent message by length and outcome only (never
 * its words), and the plan it created or changed.
 */
function logChatResult(length, replyMs, result) {
  track('chat_message_sent', { length, intent: result?.intent ?? null, reply_ms: replyMs, ok: true })
  const commitment = result?.commitment
  if (!commitment?.id) return
  if (result.intent === 'add_commitment') track('plan_created', { ...planProps(commitment), source: 'chat' })
  if (result.intent === 'modify_commitment') {
    track('plan_changed', { commitment_id: commitment.id, source: 'chat', timed: planProps(commitment).timed })
  }
}

const useStyles = makeStyles(({ color, elevation, scheme }) => ({
  container: { flex: 1, backgroundColor: color.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  listContent: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
    flexGrow: 1,
    width: '100%',
    maxWidth: contentMaxWidth,
    alignSelf: 'center',
  },
  bubbleRow: { marginBottom: spacing.lg, maxWidth: '88%' },
  bubbleRowUser: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  bubbleRowAssistant: { alignSelf: 'flex-start', alignItems: 'stretch' },
  bubble: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md - 2,
    borderRadius: radius.xl,
  },
  bubbleUser: { backgroundColor: color.textPrimary, borderBottomRightRadius: spacing.xs },
  bubbleAssistant: {
    alignSelf: 'flex-start',
    backgroundColor: color.surface,
    borderBottomLeftRadius: spacing.xs,
    ...(scheme === 'dark' ? { borderWidth: 1, borderColor: color.border } : {}),
    ...elevation.card,
  },
  bubbleError: { alignSelf: 'flex-start', backgroundColor: color.dangerSoft, borderBottomLeftRadius: spacing.xs },
  spark: {
    width: 22,
    height: 22,
    borderRadius: radius.pill,
    backgroundColor: color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  bubbleText: { ...type.body, color: color.textPrimary, flexShrink: 1 },
  bubbleTextUser: { color: color.background },
  receipt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: spacing.sm,
    paddingVertical: spacing.md,
    paddingLeft: spacing.md + 2,
    paddingRight: spacing.sm,
    borderRadius: radius.md,
    borderLeftWidth: 4,
    borderLeftColor: color.accent,
    backgroundColor: color.surface,
    ...(scheme === 'dark' ? { borderWidth: 1, borderColor: color.border, borderLeftWidth: 4, borderLeftColor: color.accent } : {}),
    ...elevation.card,
  },
  receiptUndone: { borderLeftColor: color.borderStrong },
  receiptText: { flex: 1 },
  receiptTitle: { color: color.textPrimary, fontSize: font.md, lineHeight: 20, ...weight('700') },
  receiptTitleUndone: { color: color.textMuted, textDecorationLine: 'line-through' },
  receiptDetail: { ...type.footnote, color: color.textSecondary, marginTop: 1 },
  receiptError: { ...type.footnote, color: color.danger, marginTop: 2 },
  undo: { minHeight: 44, minWidth: 56, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: radius.pill },
  undoPressed: { backgroundColor: color.accentSoft },
  undoText: { color: color.accentText, fontSize: font.md, ...weight('700') },
  undoneText: { ...type.footnote, color: color.textMuted, paddingHorizontal: spacing.sm },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  clarifyChip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
  },
  clarifyChipPressed: { backgroundColor: color.surfaceMuted },
  clarifyChipDisabled: { opacity: 0.5 },
  clarifyChipText: { color: color.textPrimary, fontSize: font.md, ...weight('600') },
  typingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md - 2,
    borderRadius: radius.xl,
    borderBottomLeftRadius: spacing.xs,
    backgroundColor: color.surface,
  },
  typingText: { color: color.textMuted, fontSize: font.sm, ...weight() },
  composerBar: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    backgroundColor: color.background,
  },
  suggestionsScroll: { flexGrow: 0, width: '100%', maxWidth: contentMaxWidth, alignSelf: 'center', marginBottom: spacing.sm },
  suggestions: { gap: spacing.sm },
  suggestion: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
  },
  suggestionPressed: { backgroundColor: color.surfaceMuted },
  suggestionText: { color: color.textPrimary, fontSize: font.sm, ...weight('600') },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    width: '100%',
    maxWidth: contentMaxWidth,
    alignSelf: 'center',
    paddingLeft: spacing.xl,
    paddingRight: spacing.xs + 2,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    ...elevation.raised,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    paddingVertical: spacing.sm + 3,
    color: color.textPrimary,
    fontSize: font.lg,
    lineHeight: 22,
    ...weight(),
  },
  sendButton: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendPressed: { backgroundColor: color.accentPressed },
  sendButtonDisabled: { backgroundColor: color.surfaceMuted },
}))
