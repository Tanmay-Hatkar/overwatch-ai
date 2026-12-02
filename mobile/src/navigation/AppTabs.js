import { StyleSheet, View } from 'react-native'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import TodayScreen from '../screens/TodayScreen'
import ChatScreen from '../screens/ChatScreen'
import GoalsScreen from '../screens/GoalsScreen'
import ReflectScreen from '../screens/ReflectScreen'
import { color, font, radius, spacing } from '../theme'

const Tab = createBottomTabNavigator()

// [route name, outline icon, selected icon, screen]. The Reflect tab holds both the
// morning brief and the evening reflection (ADR-0033).
export const TABS = [
  ['Today', 'today-outline', 'today', TodayScreen],
  ['Chat', 'chatbubble-ellipses-outline', 'chatbubble-ellipses', ChatScreen],
  ['Goals', 'flag-outline', 'flag', GoalsScreen],
  ['Reflect', 'journal-outline', 'journal', ReflectScreen],
]

const TAB_BAR_HEIGHT = 64

/**
 * The app's bottom tab bar (ADR-0033): Today, Chat, Goals and Reflect, so
 * every part of the core loop is one tap away instead of hiding behind
 * small icons in the Today header. The selected tab gets a soft accent
 * pill behind its icon.
 *
 * Returns:
 *   The tab navigator; must be rendered inside a NavigationContainer.
 */
export default function AppTabs() {
  const insets = useSafeAreaInsets()
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: color.accentText,
        tabBarInactiveTintColor: color.textMuted,
        tabBarStyle: [styles.bar, { height: TAB_BAR_HEIGHT + insets.bottom, paddingBottom: insets.bottom + spacing.xs }],
        tabBarItemStyle: styles.item,
        tabBarLabelStyle: styles.label,
        sceneStyle: styles.scene,
      }}
    >
      {TABS.map(([name, icon, iconFocused, component]) => (
        <Tab.Screen
          key={name}
          name={name}
          component={component}
          options={{
            tabBarIcon: ({ focused, color: tint }) => (
              <View style={[styles.iconPill, focused && styles.iconPillActive]}>
                <Ionicons name={focused ? iconFocused : icon} size={22} color={tint} />
              </View>
            ),
          }}
        />
      ))}
    </Tab.Navigator>
  )
}

const styles = StyleSheet.create({
  scene: { backgroundColor: color.background },
  bar: {
    backgroundColor: color.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
    paddingTop: spacing.sm - 2,
    elevation: 0,
  },
  item: { paddingVertical: 0 },
  label: { fontSize: font.xs, fontWeight: '600', marginTop: spacing.xxs },
  iconPill: { width: 56, height: 30, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  iconPillActive: { backgroundColor: color.accentSoft },
})
