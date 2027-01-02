package expo.modules.focusguard

/**
 * What the nudge says about a block: the task as the headline, a line under
 * it, and for a running session "You said:" above it. Pure, so the JVM tests
 * pin it.
 */
data class NudgeContent(val title: String, val detail: String, val saidByUser: Boolean = false) {

    companion object {

        /**
         * What to show for a planned block or the guard test.
         *
         * @param untilLine the localized "You planned this until 5:00 PM"
         * @param fallbackTitle shown when the block has no text
         */
        fun planned(block: GuardedBlock, untilLine: String, fallbackTitle: String): NudgeContent {
            // Nobody planned the guard test, so it says what it is instead.
            val testLine = block.reminderPhrase?.takeIf { it.isNotBlank() && UsageEvents.isGuardTestId(block.id) }
            return NudgeContent(title = block.text.trim().ifEmpty { fallbackTitle }, detail = testLine ?: untilLine)
        }

        /**
         * What to show for the running session: the exact words typed.
         *
         * @param detail the localized "20 minutes left."
         */
        fun session(block: GuardedBlock, detail: String, fallbackTitle: String): NudgeContent =
            NudgeContent(title = block.text.trim().ifEmpty { fallbackTitle }, detail = detail, saidByUser = true)

        /** Whole minutes left of [block], rounded up so a running session never says 0. */
        fun minutesLeft(block: GuardedBlock, nowMillis: Long): Int =
            maxOf(1L, (block.endMillis - nowMillis + MS_PER_MINUTE - 1) / MS_PER_MINUTE).toInt()

        private const val MS_PER_MINUTE = 60_000L
    }
}
