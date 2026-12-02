/**
 * OnboardingModal.test.js — stepping through the walkthrough, and the
 * example button on the last card (ADR-0032). One render per file; see
 * src/screens/chatScreenTestUtils.js for why.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import OnboardingModal from './OnboardingModal'
import { EXAMPLE_CHAT_MESSAGE } from '../onboarding/onboardingSteps'

async function press(screen, label) {
  await act(async () => {
    fireEvent.press(screen.getByText(label))
  })
}

describe('OnboardingModal', () => {
  it('steps forward and back, then offers the example on the last card', async () => {
    const onClose = jest.fn()
    const onTryExample = jest.fn()
    const screen = await render(
      <OnboardingModal visible preview={false} onClose={onClose} onTryExample={onTryExample} />,
    )

    expect(screen.getByText('Say what you’ll do')).toBeTruthy()
    expect(screen.queryByText('Back')).toBeNull()
    await press(screen, 'Next')
    expect(screen.getByText('See your day on Today')).toBeTruthy()
    await press(screen, 'Back')
    expect(screen.getByText('Say what you’ll do')).toBeTruthy()

    await press(screen, 'Next')
    await press(screen, 'Next')
    await press(screen, 'Next')
    expect(screen.getByText('Get pulled back on time')).toBeTruthy()
    expect(screen.getByText('Got it')).toBeTruthy()

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Try an example in chat'))
    })
    expect(onTryExample).toHaveBeenCalledWith(EXAMPLE_CHAT_MESSAGE)

    await press(screen, 'Got it')
    expect(onClose).toHaveBeenCalledTimes(1)
    await press(screen, 'Skip')
    expect(onClose).toHaveBeenCalledTimes(2)

    await act(async () => {
      await screen.rerender(
        <OnboardingModal visible={false} preview={false} onClose={onClose} onTryExample={onTryExample} />,
      )
    })
    await act(async () => {
      await screen.rerender(
        <OnboardingModal visible preview={false} onClose={onClose} onTryExample={onTryExample} />,
      )
    })
    expect(screen.getByText('Say what you’ll do')).toBeTruthy()
    expect(screen.queryByText('Get pulled back on time')).toBeNull()
  })
})
