import { useEffect } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { StatusBar } from 'expo-status-bar'
import { NavigationContainer, DefaultTheme } from '@react-navigation/native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { AuthProvider, useAuth } from './src/contexts/AuthContext'
import LoginScreen from './src/screens/LoginScreen'
import AppTabs from './src/navigation/AppTabs'
import PreviewBanner from './src/components/PreviewBanner'
import { ensureNotificationPermission, initNotificationActions } from './src/lib/notifications'
import { initRingActionListener } from './src/lib/ringAlarm'
import { color } from './src/theme'

// Light "paper" theme (ADR-0033); navigation surfaces match theme.js.
const navTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: color.accent,
    background: color.background,
    card: color.surface,
    text: color.textPrimary,
    border: color.border,
  },
}

function Root() {
  const { user, loading, preview, logout } = useAuth()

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
    return () => {
      unsubscribe?.()
      unsubscribeRing?.()
    }
  }, [user])

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={color.accent} />
      </View>
    )
  }

  if (!user) return <LoginScreen />

  // Today, Chat, Goals and Reflect live in a bottom tab bar (ADR-0033).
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

export default function App() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <NavigationContainer theme={navTheme}>
          <StatusBar style="dark" />
          <Root />
        </NavigationContainer>
      </AuthProvider>
    </SafeAreaProvider>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.background },
  center: { flex: 1, backgroundColor: color.background, alignItems: 'center', justifyContent: 'center' },
})
