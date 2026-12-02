/**
 * onboardingSteps.js — the words of the first-run walkthrough (ADR-0032).
 *
 * Four cards, one per step of the core loop: say it in chat, see it on
 * Today, keep weekly goals moving, get pulled back by reminders. The web
 * preview (ADR-0030) runs on sample data with no backend and no
 * notifications, so it gets its own wording rather than promises it can't
 * keep.
 */

/** The sample line the last card's button types into chat. */
export const EXAMPLE_CHAT_MESSAGE = 'Call mom tomorrow at 3pm'

/**
 * The walkthrough cards to show.
 *
 * Args:
 *   preview: true while the web sample-data preview is running.
 *
 * Returns:
 *   An array of { key, icon, title, body } cards, in order. `icon` is an
 *   Ionicons name.
 */
export function onboardingSteps({ preview = false } = {}) {
  return [
    {
      key: 'chat',
      icon: 'chatbubble-ellipses-outline',
      title: 'Say what you’ll do',
      body: preview
        ? 'In Overwatch you tell it your plans in plain words: “call mom tomorrow at 3pm”, “deep work 9 to 11”, “gym 4 times a week”. In the app it turns them into todos, timed blocks and weekly goals. This preview runs on sample data, so chat won’t save anything.'
        : 'Tell Overwatch your plans in plain words: “call mom tomorrow at 3pm”, “deep work 9 to 11”, “gym 4 times a week”. It turns them into todos, timed blocks and weekly goals.',
    },
    {
      key: 'today',
      icon: 'today-outline',
      title: 'See your day on Today',
      body: preview
        ? 'Today is filled with a sample day: what’s on now and next, a timeline of timed blocks, and anything still open from earlier. Tap an item to edit it or tick it off. Changes last until you leave the preview.'
        : 'Today shows what’s on now and next, a timeline of your timed blocks, and anything still open from earlier. Tap an item to edit it, or + to add one by hand.',
    },
    {
      key: 'goals',
      icon: 'repeat',
      title: 'Keep weekly goals moving',
      body: preview
        ? 'Goals like “read 3 times a week” live behind the ↻ button at the top of Today. Try logging one of the sample goals with a single tap.'
        : 'Goals like “read 3 times a week” live behind the ↻ button at the top of Today. Log one by saying “went to the gym” in chat, or with a single tap.',
    },
    {
      key: 'reminders',
      icon: 'notifications-outline',
      title: 'Get pulled back on time',
      body: preview
        ? 'In the Android app, Overwatch reminds you at the time you said, so plans don’t fade from neglect. The web preview can’t send reminders.'
        : 'Overwatch reminds you at the time you said, so plans don’t fade from neglect. Reminders need notifications turned on. If you turned them off, switch them back on for Overwatch in your phone’s settings.',
    },
  ]
}
