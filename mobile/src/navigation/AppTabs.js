import { useEffect } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { FEATURES } from '../lib/features'
import { useKeyboardUp } from '../lib/useKeyboardUp'
import FocusScreen from '../screens/FocusScreen'
import TodayScreen from '../screens/TodayScreen'
import UpcomingScreen from '../screens/UpcomingScreen'
import ChatScreen from '../screens/ChatScreen'
import GoalsScreen from '../screens/GoalsScreen'
import ReflectScreen from '../screens/ReflectScreen'
import FocusDisclosureScreen from '../screens/FocusDisclosureScreen'
import FocusGuardScreen from '../screens/FocusGuardScreen'
import SettingsScreen from '../screens/SettingsScreen'
import { contentMaxWidth, font, makeStyles, radius, spacing, useTheme, weight } from '../theme'

const Tab = createBottomTabNavigator()

// [route name, outline icon, selected icon, screen]. Focus comes first, so the
// app opens on it (ADR-0054).
const ALL_TABS = [
  ['Focus', 'radio-button-off-outline', 'radio-button-on', FocusScreen],
  ['Today', 'today-outline', 'today', TodayScreen],
  ['Upcoming', 'calendar-outline', 'calendar', UpcomingScreen],
  ['Goals', 'flag-outline', 'flag', GoalsScreen],
  ['Reflect', 'journal-outline', 'journal', ReflectScreen],
]
const PUT_AWAY = { Goals: !FEATURES.goals, Reflect: !FEATURES.reflect }
export const TABS = ALL_TABS.filter(([name]) => !PUT_AWAY[name])
// Routes reached from a screen rather than the bar: Chat (ADR-0054), the
// distraction guard's disclosure and app picker (ADR-0034), and Settings
// (ADR-0031). The bar hides while one is open, and back returns to where it
// was opened from.
const HIDDEN = [
  ['Chat', ChatScreen],
  ['FocusDisclosure', FocusDisclosureScreen],
  ['FocusGuard', FocusGuardScreen],
  ['Settings', SettingsScreen],
  // A tab that is put away still answers to its name, so an old link lands on Today.
  ...ALL_TABS.filter(([name]) => PUT_AWAY[name]).map(([name]) => [name, GoToToday]),
]
// The labels share a 360dp bar: past this, large system text would cut
// "Upcoming" short, sooner when all five tabs are switched on.
const LABEL_MAX_SCALE = TABS.length > 3 ? 1.05 : 1.3
const ICONS = Object.fromEntries(TABS.map(([name, icon, iconFocused]) => [name, { icon, iconFocused }]))

/**
 * The app's bottom tab bar (ADR-0033): Focus, Today and Upcoming
 * (ADR-0054), and Goals and Reflect when they are switched on
 * (lib/features.js). The same bar shows on every tab: the
 * selected tab sits on an orange pill with a near-black icon and label,
 * and its icon fills in (Stitch "bold hero").
 *
 * Returns:
 *   The tab navigator; must be rendered inside a NavigationContainer.
 */
export default function AppTabs() {
  const styles = useStyles()
  return (
    <Tab.Navigator
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false, sceneStyle: styles.scene }}
      backBehavior="history"
    >
      {TABS.map(([name, , , component]) => (
        // Today is ready from the start: "Move it" on the distraction popup opens it.
        <Tab.Screen key={name} name={name} component={component} options={{ lazy: name !== 'Today' }} />
      ))}
      {HIDDEN.map(([name, component]) => (
        <Tab.Screen key={name} name={name} component={component} />
      ))}
    </Tab.Navigator>
  )
}

/** Stands in for a tab that is put away: opens Today instead. */
function GoToToday({ navigation }) {
  useEffect(
    () => navigation.addListener('focus', () => navigation.navigate('Today')),
    [navigation],
  )
  return null
}

/**
 * The bar itself: one pill per tab. Hidden while the Android keyboard is
 * up, so what is being typed sits right on the keyboard.
 */
function TabBar({ state, navigation }) {
  const styles = useStyles()
  const { color } = useTheme()
  const insets = useSafeAreaInsets()
  const keyboardUp = useKeyboardUp()
  if (keyboardUp || !ICONS[state.routes[state.index].name]) return null

  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom + spacing.sm }]} accessibilityRole="tablist">
      <View style={styles.row}>
        {state.routes.map((route, index) => {
          if (!ICONS[route.name]) return null
          const focused = state.index === index
          const { icon, iconFocused } = ICONS[route.name]
          function onPress() {
            const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true })
            if (!focused && !event.defaultPrevented) navigation.navigate(route.name, route.params)
          }
          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={route.name}
              style={({ pressed }) => [styles.item, focused && styles.itemActive, pressed && !focused && styles.itemPressed]}
            >
              <Ionicons name={focused ? iconFocused : icon} size={22} color={focused ? color.onAccent : color.textMuted} />
              <Text style={[styles.label, focused && styles.labelActive]} numberOfLines={1} maxFontSizeMultiplier={LABEL_MAX_SCALE}>{route.name}</Text>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

const useStyles = makeStyles(({ color, scheme }) => ({
  scene: { backgroundColor: color.background },
  bar: {
    backgroundColor: color.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.sm,
    ...(scheme === 'dark'
      ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border }
      : { boxShadow: '0px -4px 16px rgba(17, 17, 17, 0.06)' }),
  },
  row: { flexDirection: 'row', justifyContent: 'space-around', gap: spacing.xxs, width: '100%', maxWidth: contentMaxWidth, alignSelf: 'center' },
  item: {
    flex: 1,
    maxWidth: 96,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.button,
  },
  itemActive: { backgroundColor: color.accent },
  itemPressed: { backgroundColor: color.surfaceMuted },
  label: { fontSize: font.xs, lineHeight: 16, ...weight('600'), color: color.textMuted },
  labelActive: { color: color.onAccent, ...weight('700') },
}))
