/**
 * OnboardingModal.test.js — stepping through the walkthrough's three cards
 * (ADR-0032, ADR-0054). One render per file; see
 * src/screens/chatScreenTestUtils.js for why.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import OnboardingModal from './OnboardingModal'

async function press(screen, label) {
  await act(async () => {
    fireEvent.press(screen.getByText(label))
  })
}

describe('OnboardingModal', () => {
  it('steps forward and back, can be skipped, and starts over when opened again', async () => {
    const onClose = jest.fn()
    const modal = (visible) => <OnboardingModal visible={visible} preview={false} onClose={onClose} />
    const screen = await render(modal(true))

    expect(screen.getByText('Say the one thing')).toBeTruthy()
    expect(screen.queryByText('Back')).toBeNull()
    await press(screen, 'Next')
    expect(screen.getByText('Drift, and hear yourself')).toBeTruthy()
    await press(screen, 'Back')
    expect(screen.getByText('Say the one thing')).toBeTruthy()

    await press(screen, 'Next')
    await press(screen, 'Next')
    expect(screen.getByText('Say if you did it')).toBeTruthy()
    await press(screen, 'Got it')
    expect(onClose).toHaveBeenCalledTimes(1)
    await press(screen, 'Skip')
    expect(onClose).toHaveBeenCalledTimes(2)

    await act(async () => {
      await screen.rerender(modal(false))
    })
    await act(async () => {
      await screen.rerender(modal(true))
    })
    expect(screen.getByText('Say the one thing')).toBeTruthy()
    expect(screen.queryByText('Say if you did it')).toBeNull()
  })
})
