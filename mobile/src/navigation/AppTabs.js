import { useEffect, useState } from 'react'
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@react-native-vector-icons/ionicons'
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

// [route name, outline icon, selected icon, screen]. The Reflect tab holds both the
// morning brief and the evening reflection (ADR-0033).
export const TABS = [
  ['Today', 'today-outline', 'today', TodayScreen],
  ['Upcoming', 'calendar-outline', 'calendar', UpcomingScreen],
  ['Chat', 'chatbubble-outline', 'chatbubble', ChatScreen],
  ['Goals', 'flag-outline', 'flag', GoalsScreen],
  ['Reflect', 'journal-outline', 'journal', ReflectScreen],
]
// Routes reached from a screen rather than the bar: the distraction guard's
// disclosure and app picker (ADR-0034), and Settings (ADR-0031). The bar hides while one is open, and
// back returns to the first tab, Today, where they are opened from.
const HIDDEN = [
  ['FocusDisclosure', FocusDisclosureScreen],
  ['FocusGuard', FocusGuardScreen],
  ['Settings', SettingsScreen],
]
// Five labels share a 360dp bar: past this, large system text would cut "Upcoming" short.
const LABEL_MAX_SCALE = 1.05
const ICONS = Object.fromEntries(TABS.map(([name, icon, iconFocused]) => [name, { icon, iconFocused }]))

/**
 * The app's bottom tab bar (ADR-0033): Today, Upcoming (ADR-0051), Chat,
 * Goals and Reflect, so every part of the core loop is one tap away instead of hiding behind
 * small icons in the Today header. The same bar shows on every tab: the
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
    >
      {TABS.map(([name, , , component]) => (
        <Tab.Screen key={name} name={name} component={component} />
      ))}
      {HIDDEN.map(([name, component]) => (
        <Tab.Screen key={name} name={name} component={component} />
      ))}
    </Tab.Navigator>
  )
}

/**
 * The bar itself: one pill per tab. Hidden while the Android keyboard is
 * up, so the chat composer sits right on the keyboard.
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

/** Whether the on-screen keyboard is showing (Android only; false elsewhere). */
function useKeyboardUp() {
  const [up, setUp] = useState(false)
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined
    const show = Keyboard.addListener('keyboardDidShow', () => setUp(true))
    const hide = Keyboard.addListener('keyboardDidHide', () => setUp(false))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])
  return up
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
