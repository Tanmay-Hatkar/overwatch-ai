/**
 * LoginScreen.androidSignIn.test.js — where the preview isn't offered
 * (every native build), the login screen is unchanged: Google sign-in
 * only, no preview entry. One scenario per file; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react-native'

const mockEnterPreview = jest.fn()
const mockLogin = jest.fn(() => Promise.resolve())

jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ login: mockLogin, error: null, loading: false, canPreview: false, enterPreview: mockEnterPreview }),
}))

import LoginScreen from './LoginScreen'

describe('LoginScreen on Android', () => {
  it('shows Google sign-in and no preview', async () => {
    const screen = await render(<LoginScreen />)

    expect(screen.queryByText('Explore the preview')).toBeNull()
    fireEvent.press(screen.getByText('Sign in with Google'))
    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1))
    expect(mockEnterPreview).not.toHaveBeenCalled()
  })
})
