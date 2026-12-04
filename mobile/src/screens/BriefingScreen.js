import { useCallback, useState } from 'react'
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { getMorningBriefing } from '../api'
import DailyNote, { statsFor } from '../components/DailyNote'
import { contentMaxWidth, font, makeStyles, spacing, useTheme, weight } from '../theme'

/**
 * BriefingScreen — the morning brief, generated + cached server-side per
 * calendar day. Purely a display screen; all content authoring already
 * lives in backend/app/services/briefing_service.py's prompt (plain prose,
 * no markdown/bullets, already written in a spoken register).
 *
 * Shown under the Reflect tab's header when its morning segment is picked
 * (ADR-0033), so it has no header of its own.
 */
export default function BriefingScreen({ navigation }) {
  const styles = useStyles()
  const { color } = useTheme()
  const [briefing, setBriefing] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async (forceRegenerate = false) => {
    try {
      const data = await getMorningBriefing({ forceRegenerate })
      setBriefing(data)
      setError(null)
    } catch (err) {
      setError(err.message || 'Could not load your briefing.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useFocusEffect(
    useCallback(() => {
      load()
    }, [load]),
  )

  async function handleRefresh() {
    setRefreshing(true)
    await load(true)
  }

  return (
    <View style={styles.container}>
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={color.accent} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={color.accent} />}
        >
          {error ? (
            <Text style={styles.error}>{error}</Text>
          ) : (
            <DailyNote
              icon="partly-sunny-outline"
              label="Morning brief"
              content={briefing?.content}
              stats={statsFor(briefing, [['today_count', 'today'], ['overdue_count', 'from earlier'], ['floating_count', 'anytime']])}
              actionLabel="Plan the day in chat"
              onAction={() => navigation.navigate('Chat')}
            />
          )}
        </ScrollView>
      )}
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  container: { flex: 1, backgroundColor: color.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxxl,
    width: '100%',
    maxWidth: contentMaxWidth,
    alignSelf: 'center',
  },
  error: { color: color.danger, fontSize: font.md, padding: spacing.md, ...weight() },
}))
