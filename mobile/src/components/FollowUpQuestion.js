import { useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { updateCommitment } from '../api'
import { track } from '../lib/usageLog'
import { font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'

/**
 * Something odd about a follow-up, asked once with its answers as buttons
 * (ADR-0049): "lands on Sunday, Jan 3. Move it to Monday?". The server decides
 * what to ask and what each answer changes; this only shows it and sends the
 * picked answer. Nothing changes until one is picked.
 *
 * Args (props):
 *   commitments: follow-ups with follow_up_questions, asked one at a time.
 *     Letting one go skips the rest of its questions.
 *   textAbove: true when the first question is already in the text above
 *     (a chat reply ends with it), so only its answers are shown.
 *   disabled: ignore presses for now.
 *   onAnswered(commitment): called after each saved answer that changed
 *     something, with the updated commitment.
 *   onFinished: called when there is nothing left to ask.
 */
export default function FollowUpQuestion({ commitments, textAbove = false, disabled = false, onAnswered, onFinished }) {
  const styles = useStyles()
  const { color } = useTheme()
  const [queue, setQueue] = useState(() =>
    commitments.flatMap((c) => c.follow_up_questions.map((question) => ({ id: c.id, question }))),
  )
  const [isFirst, setIsFirst] = useState(true)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  if (queue.length === 0) return null
  const [{ id, question }, ...rest] = queue

  async function pick(answer) {
    setFailed(false)
    if (answer.changes) {
      let saved
      setBusy(true)
      try {
        saved = await updateCommitment(id, answer.changes)
      } catch {
        setFailed(true)
        return
      } finally {
        setBusy(false)
      }
      const fields = Object.keys(answer.changes).join(',')
      track('plan_changed', { commitment_id: id, source: 'follow_up_question', fields })
      onAnswered?.(saved)
    }
    const next = answer.changes?.status ? rest.filter((entry) => entry.id !== id) : rest
    setQueue(next)
    setIsFirst(false)
    if (next.length === 0) onFinished?.()
  }

  return (
    <View style={styles.box}>
      {!(textAbove && isFirst) && <Text style={styles.text}>{question.text}</Text>}
      <View style={styles.answers}>
        {question.answers.map((answer) => (
          <Pressable
            key={answer.label}
            onPress={() => pick(answer)}
            disabled={disabled || busy}
            accessibilityRole="button"
            accessibilityLabel={answer.label}
            style={({ pressed }) => [styles.answer, (disabled || busy) && styles.inactive, pressed && styles.pressed]}
          >
            <Text style={styles.answerText}>{answer.label}</Text>
          </Pressable>
        ))}
        {busy && <ActivityIndicator size="small" color={color.accentText} />}
      </View>
      {failed && <Text style={styles.error}>Couldn't save that. Try again.</Text>}
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  box: { gap: spacing.sm, marginTop: spacing.sm },
  text: { ...type.body, color: color.textPrimary },
  answers: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  answer: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: color.borderStrong,
    backgroundColor: color.surface,
  },
  pressed: { backgroundColor: color.surfaceMuted },
  inactive: { opacity: 0.5 },
  answerText: { color: color.textPrimary, fontSize: font.md, ...weight('600') },
  error: { color: color.danger, fontSize: font.sm },
}))
