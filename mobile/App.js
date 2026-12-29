import { useEffect } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { StatusBar } from 'expo-status-bar'
import { NavigationContainer, DarkTheme, DefaultTheme, useNavigationContainerRef } from '@react-navigation/native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import {
  useFonts,
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans'
import { AuthProvider, useAuth } from './src/contexts/AuthContext'
import LoginScreen from './src/screens/LoginScreen'
import AppTabs from './src/navigation/AppTabs'
import PreviewBanner from './src/components/PreviewBanner'
import { ensureNotificationPermission, initNotificationActions } from './src/lib/notifications'
import { initRingActionListener } from './src/lib/ringAlarm'
import { initFocusGuard } from './src/lib/focusGuard'
import { startTaskNudges } from './src/lib/taskNudges'
import { getStoredToken } from './src/lib/auth'
import { installErrorHandlers, startUsageLog, trackScreen } from './src/lib/usageLog'
import { makeStyles, themes, useTheme } from './src/theme'

/**
 * The navigation theme for the current light/dark scheme, so navigation
 * surfaces match theme.js (ADR-0033).
 */
function navThemeFor({ scheme, color }) {
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme
  return {
    ...base,
    dark: scheme === 'dark',
    colors: {
      ...base.colors,
      primary: color.accent,
      background: color.background,
      card: color.surface,
      text: color.textPrimary,
      border: color.border,
    },
  }
}

const NAV_THEMES = { light: navThemeFor(themes.light), dark: navThemeFor(themes.dark) }

function Root() {
  const { user, loading, preview, logout } = useAuth()
  const { color } = useTheme()
  const styles = useStyles()

  // Register the Snooze/Done response listener + ask for permission once
  // signed in. Best-effort: notifications never block the rest of the app.
  useEffect(() => {
    if (!user) return
    let unsubscribe
    ensureNotificationPermission()
    initNotificationActions().then((unsub) => {
      unsubscribe = unsub
    })
    const unsubscribeRing = initRingActionListener()
    const unsubscribeFocus = initFocusGuard()
    const stopUsageLog = startUsageLog()
    // Task nudges (ADR-0044): re-plan on start and on every return to the
    // foreground, not only when Today loads. Not in the sample-data preview.
    const stopTaskNudges = preview ? () => {} : startTaskNudges(getStoredToken)
    return () => {
      unsubscribe?.()
      unsubscribeRing?.()
      unsubscribeFocus?.()
      stopUsageLog?.()
      stopTaskNudges?.()
    }
  }, [user, preview])

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={color.accent} />
      </View>
    )
  }

  if (!user) return <LoginScreen />

  // The main screens live in a bottom tab bar (ADR-0033; the tabs are listed in AppTabs).
  const screens = <AppTabs />
  if (!preview) return screens

  // Web preview (ADR-0030): keep the "sample data" banner above every screen.
  return (
    <View style={styles.fill}>
      <PreviewBanner onExit={logout} />
      {screens}
    </View>
  )
}

// Plus Jakarta Sans, one file per weight (ADR-0033); theme.js names them.
const FONTS = {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
}

export default function App() {
  const { scheme, color } = useTheme()
  const navigationRef = useNavigationContainerRef()
  // Usage log (ADR-0036): JS exceptions and unhandled rejections become events.
  useEffect(() => installErrorHandlers(), [])
  // Which screen is showing: logged on every change, and kept as error context.
  const onNavigationChange = () => trackScreen(navigationRef.getCurrentRoute()?.name)
  // Wait for the fonts so text doesn't jump from the system font; if they
  // fail to load, carry on with the system font rather than a blank screen.
  const [fontsLoaded, fontError] = useFonts(FONTS)
  if (!fontsLoaded && !fontError) {
    return <View style={{ flex: 1, backgroundColor: color.background }} />
  }
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <NavigationContainer
          ref={navigationRef}
          theme={NAV_THEMES[scheme]}
          onReady={onNavigationChange}
          onStateChange={onNavigationChange}
        >
          <StatusBar style="auto" />
          <Root />
        </NavigationContainer>
      </AuthProvider>
    </SafeAreaProvider>
  )
}

const useStyles = makeStyles(({ color }) => ({
  fill: { flex: 1, backgroundColor: color.background },
  center: { flex: 1, backgroundColor: color.background, alignItems: 'center', justifyContent: 'center' },
}))
