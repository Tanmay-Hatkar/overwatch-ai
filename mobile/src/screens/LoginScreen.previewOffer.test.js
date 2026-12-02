/**
 * LoginScreen.previewOffer.test.js — on web the login screen offers the
 * sample-data preview instead of a Google sign-in that can't complete in a
 * browser (ADR-0030). One scenario per file; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'

const mockEnterPreview = jest.fn()
const mockLogin = jest.fn()

jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ login: mockLogin, error: null, loading: false, canPreview: true, enterPreview: mockEnterPreview }),
}))

import LoginScreen from './LoginScreen'

describe('LoginScreen on web', () => {
  it('offers the preview, says it is sample data, and hides Google sign-in', async () => {
    const screen = await render(<LoginScreen />)

    expect(screen.queryByText('Sign in with Google')).toBeNull()
    expect(screen.getByText(/preview with sample data/)).toBeTruthy()

    fireEvent.press(screen.getByText('Explore the preview'))
    expect(mockEnterPreview).toHaveBeenCalledTimes(1)
    expect(mockLogin).not.toHaveBeenCalled()
  })
})
