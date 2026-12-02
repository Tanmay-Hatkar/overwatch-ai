import { useState } from 'react'
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { EXAMPLE_CHAT_MESSAGE, onboardingSteps } from '../onboarding/onboardingSteps'
import { color, font, radius, spacing } from '../theme'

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
            <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel="Skip walkthrough">
              <Text style={styles.skip}>Skip</Text>
            </Pressable>
          </View>

          <View style={styles.glyph}>
            <Ionicons name={step.icon} size={26} color={color.accent} />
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
              <Ionicons name="chatbubble-ellipses" size={16} color={color.accent} />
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
              <Pressable
                style={({ pressed }) => [styles.button, styles.secondary, pressed && styles.pressed]}
                onPress={() => setIndex(index - 1)}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryText}>Back</Text>
              </Pressable>
            )}
            <Pressable
              style={({ pressed }) => [styles.button, styles.primary, pressed && styles.primaryPressed]}
              onPress={isLast ? onClose : () => setIndex(index + 1)}
              accessibilityRole="button"
            >
              <Text style={styles.primaryText}>{isLast ? 'Got it' : 'Next'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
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
    backgroundColor: color.surfaceRaised,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: color.borderStrong,
    padding: spacing.xl,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.xl },
  kicker: {
    color: color.textMuted,
    fontSize: font.xs,
    fontWeight: '700',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  skip: { color: color.textSecondary, fontSize: font.md, fontWeight: '600' },
  glyph: {
    width: 52,
    height: 52,
    borderRadius: radius.pill,
    backgroundColor: color.focusTint,
    borderWidth: 1,
    borderColor: color.focusBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  title: { color: color.textPrimary, fontSize: font.xxl, fontWeight: '800', letterSpacing: -0.3 },
  body: { color: color.textSecondary, fontSize: font.lg, lineHeight: 22, marginTop: spacing.sm },
  example: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: color.focusTint,
    borderWidth: 1,
    borderColor: color.focusBorder,
  },
  exampleText: { color: color.textPrimary, fontSize: font.md, fontWeight: '600', flexShrink: 1 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: spacing.xs + 2, marginTop: spacing.xl },
  dot: { width: 6, height: 6, borderRadius: radius.pill, backgroundColor: color.borderStrong },
  dotActive: { width: 18, backgroundColor: color.accent },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xl },
  spacer: { flex: 1 },
  button: { flex: 1, height: 46, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  secondary: { borderWidth: 1, borderColor: color.borderStrong },
  secondaryText: { color: color.textPrimary, fontSize: font.lg, fontWeight: '600' },
  primary: { backgroundColor: color.accent },
  primaryPressed: { backgroundColor: color.accentPressed },
  primaryText: { color: color.onAccent, fontSize: font.lg, fontWeight: '700' },
  pressed: { opacity: 0.7 },
})
