import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import ScreenHeader from '../components/ScreenHeader'
import SegmentedControl from '../components/SegmentedControl'
import BriefingScreen from './BriefingScreen'
import ReflectionScreen from './ReflectionScreen'
import { dailyNoteFor } from '../lib/focus'
import { contentMaxWidth, makeStyles, spacing, type } from '../theme'

const OPTIONS = [
  { value: 'morning', label: 'Morning', icon: 'partly-sunny-outline' },
  { value: 'evening', label: 'Evening', icon: 'moon-outline' },
]

/**
 * ReflectScreen — the Reflect tab (ADR-0033): the morning brief and the
 * evening reflection behind one segmented switch, opening on whichever
 * fits the time of day. Today's shortcut card can ask for one directly
 * through the `mode` route param.
 *
 * Args (props):
 *   navigation: the tab navigation, handed to the brief and reflection
 *     so their "in chat" buttons can open the Chat tab.
 *   route: `route.params.mode` ('morning' | 'evening') picks a segment;
 *     it is cleared once applied so asking again for the same note works.
 *
 * Returns:
 *   The header, the switch with today's date, and the picked note.
 */
export default function ReflectScreen({ navigation, route }) {
  const styles = useStyles()
  const asked = route?.params?.mode
  const [mode, setMode] = useState(() => asked ?? dailyNoteFor(new Date()))
  useEffect(() => {
    if (!asked) return
    setMode(asked)
    navigation?.setParams?.({ mode: undefined })
  }, [asked, navigation])

  return (
    <View style={styles.container}>
      <ScreenHeader title="Reflect" />
      <View style={styles.switchRow}>
        <View style={styles.switch}>
          <SegmentedControl options={OPTIONS} value={mode} onChange={setMode} />
        </View>
        <Text style={styles.date} numberOfLines={1}>
          {new Date().toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}
        </Text>
      </View>
      {mode === 'morning' ? <BriefingScreen navigation={navigation} /> : <ReflectionScreen navigation={navigation} />}
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  container: { flex: 1, backgroundColor: color.background },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xs,
    width: '100%',
    maxWidth: contentMaxWidth,
    alignSelf: 'center',
  },
  switch: { width: 230 },
  date: { ...type.label, color: color.textSecondary, flexShrink: 1, textAlign: 'right' },
}))
