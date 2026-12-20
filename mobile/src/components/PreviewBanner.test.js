/**
 * PreviewBanner.test.js — the web preview's banner says it's sample data
 * and exits the preview (ADR-0030). One render per file.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import PreviewBanner from './PreviewBanner'

describe('PreviewBanner', () => {
  it('labels the preview and exits on tap', async () => {
    const onExit = jest.fn()
    const screen = await render(<PreviewBanner onExit={onExit} />)

    expect(screen.getByText(/sample data, nothing is saved/)).toBeTruthy()
    await fireEvent.press(screen.getByLabelText('Exit preview'))
    expect(onExit).toHaveBeenCalledTimes(1)
  })
})
