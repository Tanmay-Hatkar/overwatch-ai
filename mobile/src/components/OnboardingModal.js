import { useEffect, useState } from 'react'
import { Modal, Pressable, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { EXAMPLE_CHAT_MESSAGE, onboardingSteps } from '../onboarding/onboardingSteps'
import Button from './Button'
import ProgressRing from './ProgressRing'
import { track } from '../lib/usageLog'
import { font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'

/**
 * OnboardingModal — the short first-run walkthrough of the core loop
 * (ADR-0032): one card at a time, Back/Next, Skip on every card, and on
 * the last card a button that opens chat with an example already typed.
 *
 * Laid out after the Stitch "three cards" onboarding in its phone framing
 * (ADR-0033): a full screen with the wordmark and Skip at the top, a
 * small illustration of the step (a chat line becoming a block, the Now
 * card, a goal ring, a reminder), a bold title and its line, progress
 * dots, and a big orange Next.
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

  // Usage log (ADR-0035): each step seen, and how the walkthrough ended.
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

            {isLast && (
              <Pressable
                style={({ pressed }) => [styles.example, pressed && styles.pressed]}
                onPress={() => {
                  track('onboarding_step', { step: stepKey, index, action: 'try_example' })
                  onTryExample(EXAMPLE_CHAT_MESSAGE)
                }}
                accessibilityRole="button"
                accessibilityLabel="Try an example in chat"
              >
                <Ionicons name="chatbubble-ellipses" size={16} color={color.accentText} />
                <Text style={styles.exampleText} numberOfLines={2}>
                  Try it: “{EXAMPLE_CHAT_MESSAGE}”
                </Text>
              </Pressable>
            )}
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
  if (stepKey === 'chat') {
    return (
      <View style={styles.artCol}>
        <View style={styles.saidCard}>
          <View style={styles.saidHead}>
            <View style={styles.saidIcon}>
              <Ionicons name="chatbubble" size={12} color={color.accentText} />
            </View>
            <Text style={styles.saidWho}>You, just now</Text>
          </View>
          <Text style={styles.saidText}>“{EXAMPLE_CHAT_MESSAGE}”</Text>
        </View>
        <View style={styles.arrow}>
          <Ionicons name="arrow-down" size={18} color={color.accentText} />
        </View>
        <View style={styles.blockCard}>
          <View style={styles.blockDot} />
          <Text style={styles.blockText}>Call mom</Text>
          <Text style={styles.blockTime}>Tomorrow · 3:00 PM</Text>
        </View>
      </View>
    )
  }
  if (stepKey === 'today') {
    return (
      <View style={styles.nowMini}>
        <View style={styles.nowMiniText}>
          <View style={styles.nowBadge}>
            <Text style={styles.nowBadgeText}>NOW</Text>
          </View>
          <Text style={styles.nowMiniTitle}>Deep work</Text>
          <Text style={styles.nowMiniSub}>Then: call mom</Text>
        </View>
        <ProgressRing progress={0.6} size={64} stroke={5} color={color.accent} trackColor={color.nowRaised} duration={900}>
          <Text style={styles.nowMiniRing}>52m</Text>
        </ProgressRing>
      </View>
    )
  }
  if (stepKey === 'goals') {
    return (
      <View style={styles.goalMini}>
        <ProgressRing progress={0.6} size={56} stroke={5} color={color.accent} trackColor={color.surfaceMuted} duration={900}>
          <Text style={styles.goalMiniCount}>6/10</Text>
        </ProgressRing>
        <View style={styles.goalMiniText}>
          <Text style={styles.goalMiniTitle}>Read before bed</Text>
          <Text style={styles.goalMiniSub}>4 to go this week</Text>
        </View>
        <View style={styles.goalMiniPlus}>
          <Ionicons name="add" size={22} color={color.onAccent} />
        </View>
      </View>
    )
  }
  return (
    <View style={styles.nudge}>
      <View style={styles.nudgeHead}>
        <View style={styles.nudgeIcon}>
          <Ionicons name="notifications" size={14} color={color.onAccent} />
        </View>
        <Text style={styles.nudgeApp}>Hyperfocus</Text>
        <Text style={styles.nudgeTime}>3:00 PM</Text>
      </View>
      <Text style={styles.nudgeText}>You said you'd call mom at 3. Starting?</Text>
      <View style={styles.nudgeActions}>
        <Text style={styles.nudgeSnooze}>Snooze</Text>
        <Text style={styles.nudgeDone}>Done</Text>
      </View>
    </View>
  )
}

const useStyles = makeStyles(({ color, elevation, scheme }) => {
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
    title: { ...type.largeTitle, color: color.textPrimary },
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
      backgroundColor: color.surface,
      ...edge,
      ...elevation.card,
    },
    exampleText: { color: color.textPrimary, fontSize: font.md, ...weight('600'), flexShrink: 1 },
    dots: { flexDirection: 'row', justifyContent: 'center', gap: spacing.xs + 2, marginTop: spacing.lg },
    dot: { width: 8, height: 8, borderRadius: radius.pill, backgroundColor: color.borderStrong },
    dotActive: { width: 24, backgroundColor: color.accent },
    actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xl },
    back: { borderRadius: radius.lg, minHeight: 56 },
    next: { borderRadius: radius.lg, minHeight: 56 },
    pressed: { opacity: 0.7 },
    // Step 1: a chat line becomes a block.
    artCol: { width: '100%', alignItems: 'center' },
    saidCard: { width: '100%', padding: spacing.md + 2, borderRadius: radius.lg, backgroundColor: color.surface, ...edge, ...elevation.card },
    saidHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xs + 2 },
    saidIcon: { width: 24, height: 24, borderRadius: radius.pill, backgroundColor: color.accentSoft, alignItems: 'center', justifyContent: 'center' },
    saidWho: { ...type.label, color: color.textSecondary },
    saidText: { ...type.callout, ...weight('600'), color: color.textPrimary },
    arrow: { width: 32, height: 32, borderRadius: radius.pill, backgroundColor: color.surface, alignItems: 'center', justifyContent: 'center', marginVertical: spacing.sm },
    blockCard: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      padding: spacing.md + 2,
      borderRadius: radius.lg,
      backgroundColor: color.nowSurface,
    },
    blockDot: { width: 8, height: 8, borderRadius: radius.pill, backgroundColor: color.accent },
    blockText: { ...type.callout, ...weight('700'), color: color.nowText, flex: 1 },
    blockTime: { ...type.label, color: color.nowTextSecondary },
    // Step 2: the Now card.
    nowMini: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      padding: spacing.xl,
      borderRadius: radius.xl,
      backgroundColor: color.nowSurface,
      ...elevation.hero,
    },
    nowMiniText: { flex: 1 },
    nowBadge: { alignSelf: 'flex-start', paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: color.accent },
    nowBadgeText: { ...type.label, color: color.onAccent },
    nowMiniTitle: { ...type.headline, color: color.nowText, marginTop: spacing.sm },
    nowMiniSub: { ...type.footnote, color: color.nowTextSecondary, marginTop: 2 },
    nowMiniRing: { color: color.nowText, fontSize: font.sm, ...weight('800') },
    // Step 3: a goal with its ring.
    goalMini: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      padding: spacing.lg,
      borderRadius: radius.xl,
      backgroundColor: color.surface,
      ...edge,
      ...elevation.section,
    },
    goalMiniCount: { color: color.textPrimary, fontSize: font.xs, ...weight('700') },
    goalMiniText: { flex: 1 },
    goalMiniTitle: { ...type.callout, ...weight('700'), color: color.textPrimary },
    goalMiniSub: { ...type.footnote, color: color.textSecondary, marginTop: 2 },
    goalMiniPlus: { width: 44, height: 44, borderRadius: radius.md, backgroundColor: color.accent, alignItems: 'center', justifyContent: 'center' },
    // Step 4: a reminder.
    nudge: { width: '100%', padding: spacing.lg, borderRadius: radius.xl, backgroundColor: color.surface, ...edge, ...elevation.raised },
    nudgeHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    nudgeIcon: { width: 26, height: 26, borderRadius: radius.pill, backgroundColor: color.accent, alignItems: 'center', justifyContent: 'center' },
    nudgeApp: { ...type.label, color: color.accentText, flex: 1 },
    nudgeTime: { ...type.caption, color: color.textMuted },
    nudgeText: { ...type.callout, ...weight('600'), color: color.textPrimary, marginTop: spacing.sm },
    nudgeActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, marginTop: spacing.md },
    nudgeSnooze: {
      ...type.label,
      color: color.textPrimary,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs + 2,
      borderRadius: radius.sm,
      backgroundColor: color.surfaceMuted,
      overflow: 'hidden',
    },
    nudgeDone: {
      ...type.label,
      color: color.onAccent,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs + 2,
      borderRadius: radius.sm,
      backgroundColor: color.accent,
      overflow: 'hidden',
    },
  }
})
