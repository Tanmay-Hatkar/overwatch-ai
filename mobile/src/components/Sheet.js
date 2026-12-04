import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import IconButton from './IconButton'
import { makeStyles, radius, spacing, type } from '../theme'

/**
 * The bottom sheet shared by the todo and goal editors (ADR-0033): a
 * dimmed backdrop that cancels on tap, a sheet with a grab handle, a bold
 * title and a close button, and a scrolling body that stays above the
 * on-screen keyboard. It is a full-screen modal, so the tab bar never
 * shows underneath it.
 *
 * Args (props):
 *   visible: whether the sheet is open.
 *   title: sheet title.
 *   onCancel: called on backdrop tap, the close button, or the Android
 *     back button.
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
            <View style={styles.titleRow}>
              <Text style={styles.title} accessibilityRole="header">
                {title}
              </Text>
              <IconButton icon="close" label="Close" tone="plain" size={22} onPress={onCancel} />
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: spacing.xl + insets.bottom }}
            >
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
    borderTopLeftRadius: radius.xxl,
    borderTopRightRadius: radius.xxl,
    paddingHorizontal: spacing.xxl,
    paddingTop: spacing.md,
    maxHeight: '92%',
    ...elevation.overlay,
  },
  handle: {
    alignSelf: 'center',
    width: 48,
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceMuted,
    marginBottom: spacing.sm,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm, marginRight: -spacing.sm },
  title: { ...type.title, color: color.textPrimary, flex: 1 },
}))
