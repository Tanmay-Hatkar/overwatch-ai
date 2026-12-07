import { Modal, Pressable, Text, View } from 'react-native'
import Button from './Button'
import { makeStyles, radius, spacing, type } from '../theme'

/**
 * Themed replacement for `Alert.alert` confirmations.
 *
 * The native Android AlertDialog rendered with a large dead gap between the
 * message and the action row (visually "chopped") and didn't match the
 * app's look. This is a compact card instead (ADR-0033), so short
 * messages don't leave stray empty space.
 */
export default function ConfirmModal({
  visible,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
  onCancel,
}) {
  const styles = useStyles()
  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onCancel}>
      <Pressable style={styles.backdrop} onPress={onCancel}>
        <Pressable style={styles.card} onPress={() => {}}>
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
          {message ? <Text style={styles.message}>{message}</Text> : null}

          <View style={styles.actions}>
            <Button label={cancelLabel} variant="secondary" block onPress={onCancel} />
            <Button label={confirmLabel} variant={destructive ? 'danger' : 'primary'} block onPress={onConfirm} />
          </View>
        </Pressable>
      </Pressable>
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
    maxWidth: 360,
    backgroundColor: color.surface,
    borderRadius: radius.xl,
    padding: spacing.xxl,
    ...elevation.overlay,
  },
  title: { ...type.headline, color: color.textPrimary },
  message: { ...type.callout, color: color.textSecondary, marginTop: spacing.sm },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xxl },
}))
