import { useState } from 'react'
import { Modal, Pressable, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { EXAMPLE_CHAT_MESSAGE, onboardingSteps } from '../onboarding/onboardingSteps'
import Button from './Button'
import { font, makeStyles, radius, spacing, type, useTheme } from '../theme'

/**
 * OnboardingModal — the short first-run walkthrough of the core loop
 * (ADR-0032): one card at a time, Back/Next, Skip on every card, and on
 * the last card a button that opens chat with an example already typed.
 *
 * Args (props):
 *   visible: whether the walkthrough is open; it restarts at card one
 *     each time it opens.
 *   preview: true in the web sample-data preview, for its wording.
 *   onClose: called when the walkthrough is finished or skipped.
 *   onTryExample: called with the example message when the viewer taps
 *     the example button; the caller closes the walkthrough and opens chat.
 */
export default function OnboardingModal({ visible, preview, onClose, onTryExample }) {
  const styles = useStyles()
  const { color } = useTheme()
  const steps = onboardingSteps({ preview })
  const [index, setIndex] = useState(0)
  const [wasVisible, setWasVisible] = useState(visible)

  if (visible !== wasVisible) {
    setWasVisible(visible)
    if (visible) setIndex(0)
  }

  const step = steps[index]
  const isFirst = index === 0
  const isLast = index === steps.length - 1

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card} accessibilityViewIsModal>
          <View style={styles.topRow}>
            <Text style={styles.kicker}>How Overwatch works</Text>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              style={({ pressed }) => [styles.skipBtn, pressed && styles.skipPressed]}
              accessibilityRole="button"
              accessibilityLabel="Skip walkthrough"
            >
              <Text style={styles.skip}>Skip</Text>
            </Pressable>
          </View>

          <View style={styles.glyph}>
            <Ionicons name={step.icon} size={30} color={color.accentText} />
          </View>
          <Text style={styles.title} accessibilityRole="header">
            {step.title}
          </Text>
          <Text style={styles.body}>{step.body}</Text>

          {isLast && (
            <Pressable
              style={({ pressed }) => [styles.example, pressed && styles.pressed]}
              onPress={() => onTryExample(EXAMPLE_CHAT_MESSAGE)}
              accessibilityRole="button"
              accessibilityLabel="Try an example in chat"
            >
              <Ionicons name="chatbubble-ellipses" size={16} color={color.textSecondary} />
              <Text style={styles.exampleText} numberOfLines={2}>
                Try it: “{EXAMPLE_CHAT_MESSAGE}”
              </Text>
            </Pressable>
          )}

          <View style={styles.dots} accessibilityLabel={`Step ${index + 1} of ${steps.length}`}>
            {steps.map((s, i) => (
              <View key={s.key} style={[styles.dot, i === index && styles.dotActive]} />
            ))}
          </View>

          <View style={styles.actions}>
            {isFirst ? (
              <View style={styles.spacer} />
            ) : (
              <Button label="Back" variant="secondary" size="lg" block onPress={() => setIndex(index - 1)} />
            )}
            <Button
              label={isLast ? 'Got it' : 'Next'}
              size="lg"
              block
              onPress={isLast ? onClose : () => setIndex(index + 1)}
            />
          </View>
        </View>
      </View>
    </Modal>
  )
}

const useStyles = makeStyles(({ color, elevation }) => ({
  backdrop: {
    flex: 1,
    backgroundColor: color.backdrop,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: color.surface,
    borderRadius: radius.xl + 6,
    padding: spacing.xxl,
    ...elevation.overlay,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.xl },
  kicker: { ...type.eyebrow, color: color.textMuted },
  skipBtn: { minHeight: 36, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.pill },
  skipPressed: { backgroundColor: color.surfaceMuted },
  skip: { color: color.textSecondary, fontSize: font.md, fontWeight: '600' },
  glyph: {
    width: 64,
    height: 64,
    borderRadius: radius.xl,
    backgroundColor: color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xl,
  },
  title: { ...type.title, color: color.textPrimary },
  body: { ...type.body, color: color.textSecondary, marginTop: spacing.sm },
  example: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    minHeight: 48,
    borderRadius: radius.lg,
    backgroundColor: color.surfaceMuted,
  },
  exampleText: { color: color.textPrimary, fontSize: font.md, fontWeight: '600', flexShrink: 1 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: spacing.xs + 2, marginTop: spacing.xxl },
  dot: { width: 8, height: 8, borderRadius: radius.pill, backgroundColor: color.borderStrong },
  dotActive: { width: 22, backgroundColor: color.textPrimary },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xl },
  spacer: { flex: 1 },
  pressed: { opacity: 0.7 },
}))
