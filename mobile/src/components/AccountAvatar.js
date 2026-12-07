import { useState } from 'react'
import { Pressable, Text } from 'react-native'
import { useOptionalAuth } from '../contexts/AuthContext'
import { firstNameOf } from '../lib/focus'
import ConfirmModal from './ConfirmModal'
import { font, makeStyles, radius, touchTarget, weight } from '../theme'

/**
 * The signed-in user's initial in a round avatar, at the left of every
 * tab's header (ADR-0033). Tapping it shows who is signed in, with Sign out.
 *
 * Renders nothing outside an AuthProvider, so screens render in isolation.
 *
 * Returns:
 *   The avatar button and its sign-out dialog.
 */
export default function AccountAvatar() {
  const styles = useStyles()
  const auth = useOptionalAuth()
  const [open, setOpen] = useState(false)
  if (!auth) return null
  const { user, logout } = auth
  const initial = (firstNameOf(user) || '?').charAt(0).toUpperCase()
  return (
    <>
      <Pressable
        style={({ pressed }) => [styles.avatar, pressed && styles.pressed]}
        onPress={() => setOpen(true)}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel="Account"
      >
        <Text style={styles.initial}>{initial}</Text>
      </Pressable>
      <ConfirmModal
        visible={open}
        title="Signed in"
        message={user?.email}
        confirmLabel="Sign out"
        destructive
        onConfirm={() => {
          setOpen(false)
          logout()
        }}
        onCancel={() => setOpen(false)}
      />
    </>
  )
}

const useStyles = makeStyles(({ color }) => ({
  avatar: {
    width: touchTarget,
    height: touchTarget,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { backgroundColor: color.surfacePressed },
  initial: { color: color.textPrimary, fontSize: font.lg, ...weight('700') },
}))
