import { useEffect, useState } from 'react'
import { Modal, Pressable, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { onboardingSteps } from '../onboarding/onboardingSteps'
import Button from './Button'
import { track } from '../lib/usageLog'
import { font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'

/**
 * OnboardingModal — the short first-run walkthrough (ADR-0032): one card per
 * moment of the app, start, drift and finish (ADR-0054), with Back/Next and
 * Skip on every card.
 *
 * Laid out after the Stitch "three cards" onboarding in its phone framing
 * (ADR-0033): a full screen with Skip at the top, a small illustration of
 * the step, a bold title and its line, progress dots, and a big orange Next.
 *
 * Args (props):
 *   visible: whether the walkthrough is open; it restarts at card one
 *     each time it opens.
 *   preview: true in the web sample-data preview, for its wording.
 *   onClose: called when the walkthrough is finished or skipped.
 */
export default function OnboardingModal({ visible, preview, onClose }) {
  const styles = useStyles()
  const insets = useSafeAreaInsets()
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

  // Usage log (ADR-0036): each step seen, and how the walkthrough ended.
  const stepKey = step?.key
  useEffect(() => {
    if (visible && stepKey) track('onboarding_step', { step: stepKey, index, action: 'viewed' })
  }, [visible, stepKey, index])
  const finish = (action) => {
    track('onboarding_step', { step: stepKey, index, action })
    onClose()
  }

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={() => finish('dismissed')}>
      <View style={[styles.screen, { paddingTop: insets.top + spacing.md, paddingBottom: insets.bottom + spacing.xl }]}>
        <View style={styles.column} accessibilityViewIsModal>
          <View style={styles.topRow}>
            <Text style={styles.kicker}>How Hyperfocus works</Text>
            <Pressable
              onPress={() => finish('skipped')}
              hitSlop={8}
              style={({ pressed }) => [styles.skipBtn, pressed && styles.skipPressed]}
              accessibilityRole="button"
              accessibilityLabel="Skip walkthrough"
            >
              <Text style={styles.skip}>Skip</Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
            <View style={styles.art} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <Illustration stepKey={step.key} />
            </View>

            <Text style={styles.title} accessibilityRole="header">
              {step.title}
            </Text>
            <Text style={styles.body}>{step.body}</Text>
          </ScrollView>

          <View style={styles.dots} accessibilityLabel={`Step ${index + 1} of ${steps.length}`}>
            {steps.map((s, i) => (
              <View key={s.key} style={[styles.dot, i === index && styles.dotActive]} />
            ))}
          </View>

          <View style={styles.actions}>
            {!isFirst && (
              <Button label="Back" variant="secondary" size="lg" onPress={() => setIndex(index - 1)} style={styles.back} />
            )}
            <Button
              label={isLast ? 'Got it' : 'Next'}
              icon={isLast ? 'checkmark' : 'arrow-forward'}
              iconAfter
              size="lg"
              block
              onPress={isLast ? () => finish('finished') : () => setIndex(index + 1)}
              style={styles.next}
            />
          </View>
        </View>
      </View>
    </Modal>
  )
}

/**
 * A small drawing of the step, built from the app's own pieces.
 */
function Illustration({ stepKey }) {
  const styles = useStyles()
  const { color } = useTheme()
  if (stepKey === 'start') {
    return (
      <View style={styles.card}>
        <Text style={styles.small}>What’s the one thing?</Text>
        <Text style={styles.strong}>Finish 3 job applications</Text>
        <View style={styles.cardRow}>
          <Text style={styles.quietPill}>25 min</Text>
          <Text style={styles.mainPill}>Start</Text>
        </View>
      </View>
    )
  }
  if (stepKey === 'drift') {
    return (
      <View style={styles.card}>
        <View style={styles.cardHead}>
          <View style={styles.cardIcon}>
            <Ionicons name="shield-checkmark" size={14} color={color.onAccent} />
          </View>
          <Text style={styles.small}>You said:</Text>
        </View>
        <Text style={styles.strong}>Finish 3 job applications</Text>
        <Text style={styles.small}>20 minutes left</Text>
        <View style={styles.cardRow}>
          <Text style={styles.quietPill}>Take 5 minutes</Text>
          <Text style={styles.mainPill}>Go back</Text>
        </View>
      </View>
    )
  }
  return (
    <View style={styles.card}>
      <Text style={styles.small}>Did you do it?</Text>
      <Text style={styles.strong}>45 minutes. Drifted twice, came back twice.</Text>
    </View>
  )
}

const useStyles = makeStyles(({ color, elevation, scheme }) => {
  const pill = {
    ...type.label,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.sm,
    overflow: 'hidden',
  }
  const edge = scheme === 'dark' ? { borderWidth: 1, borderColor: color.border } : {}
  return {
    screen: { flex: 1, backgroundColor: color.background, paddingHorizontal: spacing.xl },
    column: { flex: 1, width: '100%', maxWidth: 480, alignSelf: 'center' },
    topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
    kicker: { ...type.eyebrow, color: color.textMuted },
    skipBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.pill },
    skipPressed: { backgroundColor: color.surfaceMuted },
    skip: { color: color.textSecondary, fontSize: font.md, ...weight('600') },
    scroll: { flexGrow: 1, justifyContent: 'center', paddingVertical: spacing.md },
    art: {
      height: 260,
      borderRadius: radius.xxl,
      backgroundColor: color.accentSoft,
      alignItems: 'center',
      justifyContent: 'center',
      padding: spacing.xl,
      marginBottom: spacing.xxl,
    },
    title: { ...type.largeTitle, color: color.textPrimary, paddingBottom: spacing.xs },
    body: { ...type.body, color: color.textSecondary, marginTop: spacing.sm },
    dots: { flexDirection: 'row', justifyContent: 'center', gap: spacing.xs + 2, marginTop: spacing.lg },
    dot: { width: 8, height: 8, borderRadius: radius.pill, backgroundColor: color.borderStrong },
    dotActive: { width: 24, backgroundColor: color.accent },
    actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xl },
    back: { borderRadius: radius.lg, minHeight: 56 },
    next: { borderRadius: radius.lg, minHeight: 56 },
    card: { width: '100%', gap: spacing.sm, padding: spacing.lg, borderRadius: radius.xl, backgroundColor: color.surface, ...edge, ...elevation.raised },
    cardHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    cardIcon: { width: 26, height: 26, borderRadius: radius.pill, backgroundColor: color.accent, alignItems: 'center', justifyContent: 'center' },
    small: { ...type.footnote, color: color.textSecondary },
    strong: { ...type.headline, color: color.textPrimary },
    cardRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: spacing.sm, marginTop: spacing.xs },
    quietPill: { ...pill, color: color.textPrimary, backgroundColor: color.surfaceMuted },
    mainPill: { ...pill, color: color.onAccent, backgroundColor: color.accent },
  }
})
