import { useCallback, useState } from 'react'
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { getEveningReflection } from '../api'
import DailyNote, { statsFor } from '../components/DailyNote'
import { contentMaxWidth, font, makeStyles, spacing, useTheme } from '../theme'

/**
 * ReflectionScreen — the evening reflection, generated + cached
 * server-side per calendar day. Same shape as BriefingScreen; content
 * authoring lives in backend/app/services/reflection_service.py's prompt.
 *
 * Shown under the Reflect tab's header when its evening segment is picked
 * (ADR-0033), so it has no header of its own.
 */
export default function ReflectionScreen({ navigation }) {
  const styles = useStyles()
  const { color } = useTheme()
  const [reflection, setReflection] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async (forceRegenerate = false) => {
    try {
      const data = await getEveningReflection({ forceRegenerate })
      setReflection(data)
      setError(null)
    } catch (err) {
      setError(err.message || 'Could not load your reflection.')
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
              icon="moon-outline"
              content={reflection?.content}
              stats={statsFor(reflection, [['done_count', 'done'], ['open_count', 'still open'], ['abandoned_count', 'let go']])}
              actionLabel="Renegotiate in chat"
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
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxxl,
    width: '100%',
    maxWidth: contentMaxWidth,
    alignSelf: 'center',
  },
  error: { color: color.danger, fontSize: font.md, padding: spacing.md },
}))
