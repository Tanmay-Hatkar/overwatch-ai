import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { makeStyles, radius, spacing, type } from '../theme'

/**
 * The bottom sheet shared by the todo and goal editors (ADR-0033): a
 * dimmed backdrop that cancels on tap, a white sheet with a grab handle and
 * a title, and a scrolling body that stays above the on-screen keyboard.
 *
 * Args (props):
 *   visible: whether the sheet is open.
 *   title: sheet title.
 *   onCancel: called on backdrop tap or the Android back button.
 *   children: sheet body.
 *
 * Returns:
 *   A transparent, slide-up Modal.
 */
export default function Sheet({ visible, title, onCancel, children }) {
  const styles = useStyles()
  const insets = useSafeAreaInsets()
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onCancel}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.backdrop} onPress={onCancel}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.handle} />
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: spacing.xl + insets.bottom }}
            >
              <Text style={styles.title} accessibilityRole="header">
                {title}
              </Text>
              {children}
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const useStyles = makeStyles(({ color, elevation }) => ({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: color.backdrop, justifyContent: 'flex-end' },
  sheet: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    backgroundColor: color.surface,
    borderTopLeftRadius: radius.xl + 6,
    borderTopRightRadius: radius.xl + 6,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    maxHeight: '90%',
    ...elevation.overlay,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 5,
    borderRadius: radius.pill,
    backgroundColor: color.borderStrong,
    marginBottom: spacing.lg,
  },
  title: { ...type.title, color: color.textPrimary, marginBottom: spacing.lg },
}))
