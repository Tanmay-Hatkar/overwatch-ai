import { Pressable, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { font, makeStyles, radius, spacing, useTheme, weight } from '../theme'

// Takes the track's padding into each target: 46dp tall.
const SEGMENT_SLOP = { top: spacing.xs, bottom: spacing.xs }

/**
 * A two-or-more-way switch drawn as a pill track with a raised selection,
 * used to flip the Reflect tab between the morning brief and the evening
 * reflection (ADR-0033), and Upcoming between weeks (ADR-0051).
 *
 * Args (props):
 *   options: [{ value, label, icon? }] in display order.
 *   value: the selected option's value.
 *   onChange: called with the tapped option's value.
 *
 * Returns:
 *   A row of tab-role buttons with `selected` state.
 */
export default function SegmentedControl({ options, value, onChange }) {
  const styles = useStyles()
  const { color } = useTheme()
  return (
    <View style={styles.track} accessibilityRole="tablist">
      {options.map((option) => {
        const selected = option.value === value
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            hitSlop={SEGMENT_SLOP}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            style={[styles.segment, selected && styles.selected]}
          >
            {!!option.icon && (
              <Ionicons name={option.icon} size={16} color={selected ? color.accentText : color.textSecondary} />
            )}
            <Text style={[styles.label, selected && styles.labelSelected]} numberOfLines={1}>
              {option.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const useStyles = makeStyles(({ color, elevation }) => ({
  track: {
    flexDirection: 'row',
    padding: spacing.xs,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceMuted,
  },
  segment: {
    flex: 1,
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs + 2,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
  },
  selected: { backgroundColor: color.surface, ...elevation.card },
  label: { color: color.textSecondary, fontSize: font.sm, ...weight('600') },
  labelSelected: { color: color.textPrimary, ...weight('700') },
}))
