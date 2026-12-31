import { useEffect, useState } from 'react'
import { AppState, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import Button from './Button'
import { alarmProblem, openAlarmSetting } from '../lib/alarms'
import { makeStyles, radius, spacing, type, useTheme } from '../theme'

/**
 * Says when this phone won't ring an alarm the way it should, with a button
 * to the setting that fixes it (ADR-0050). Renders nothing when all is well,
 * and checks again when the user comes back from that setting.
 *
 * Props:
 *   isSet — false when the alarm couldn't be set on this phone
 *   style — for the outer view
 */
export default function AlarmNotice({ isSet = true, style }) {
  const styles = useStyles()
  const { color } = useTheme()
  const [problem, setProblem] = useState(null)

  useEffect(() => {
    let cancelled = false
    const check = async () => {
      const found = await alarmProblem(isSet)
      if (!cancelled) setProblem(found)
    }
    check()
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') check()
    })
    return () => {
      cancelled = true
      subscription?.remove()
    }
  }, [isSet])

  if (!problem) return null
  return (
    <View style={[styles.notice, style]} testID="alarm-notice">
      <View style={styles.row}>
        <Ionicons name="alert-circle-outline" size={18} color={color.accentText} />
        <Text style={styles.text}>{problem.text}</Text>
      </View>
      {!!problem.action && (
        <Button label={problem.action} variant="ghost" onPress={() => openAlarmSetting(problem.key)} />
      )}
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  notice: {
    gap: spacing.xs,
    marginTop: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  text: { ...type.footnote, color: color.textPrimary, flexShrink: 1 },
}))
