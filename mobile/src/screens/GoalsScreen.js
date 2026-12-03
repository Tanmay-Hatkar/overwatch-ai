import { useCallback, useState } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import ScreenHeader from '../components/ScreenHeader'
import WeeklyGoals from '../components/WeeklyGoals'
import GoalModal from '../components/GoalModal'
import ConfirmModal from '../components/ConfirmModal'
import { useWeeklyGoals } from '../lib/useWeeklyGoals'
import { contentMaxWidth, makeStyles, spacing, useTheme } from '../theme'

/**
 * GoalsScreen — weekly rate goals (ADR-0026), the Goals tab (ADR-0033).
 * They moved off Today (ADR-0028) so Today stays about planning this one
 * day; the goals, the +1, and the end-of-week check-in work exactly as
 * before.
 */
export default function GoalsScreen() {
  const styles = useStyles()
  const { color } = useTheme()
  const weekly = useWeeklyGoals()
  const [refreshing, setRefreshing] = useState(false)
  const [goalSheet, setGoalSheet] = useState(null) // { goal } — goal null = new; null = closed
  const [pendingDelete, setPendingDelete] = useState(null)

  const loadGoals = weekly.load
  useFocusEffect(
    useCallback(() => {
      loadGoals()
    }, [loadGoals]),
  )

  async function handleRefresh() {
    setRefreshing(true)
    await loadGoals()
    setRefreshing(false)
  }

  async function handleSave(fields) {
    const existing = goalSheet?.goal ?? null
    setGoalSheet(null)
    await weekly.save(existing, fields)
  }

  function handleDelete(goal) {
    setGoalSheet(null)
    setPendingDelete(goal)
  }

  function confirmDelete() {
    const goal = pendingDelete
    setPendingDelete(null)
    if (goal) weekly.remove(goal)
  }

  return (
    <View style={styles.container}>
      <ScreenHeader title="Goals" />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={color.accent} />}
      >
        <WeeklyGoals
          goals={weekly.goals}
          onLog={weekly.log}
          onOpen={(goal) => setGoalSheet({ goal })}
          onDecide={weekly.decide}
          onAdd={() => setGoalSheet({ goal: null })}
        />
      </ScrollView>

      <GoalModal
        visible={!!goalSheet}
        initial={goalSheet?.goal ?? null}
        onSave={handleSave}
        onCancel={() => setGoalSheet(null)}
        onUndo={(goal) => {
          setGoalSheet(null)
          weekly.undo(goal)
        }}
        onDelete={handleDelete}
      />

      <ConfirmModal
        visible={!!pendingDelete}
        title="Delete goal?"
        message={pendingDelete?.text}
        confirmLabel="Delete"
        destructive
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  container: { flex: 1, backgroundColor: color.background },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxxl,
    width: '100%',
    maxWidth: contentMaxWidth,
    alignSelf: 'center',
  },
}))
