package expo.modules.focusguard

/**
 * What the nudge says about a block: the task as the headline, and one line
 * under it. Pure, so the JVM tests pin it.
 */
data class NudgeContent(val title: String, val detail: String) {

    companion object {

        /**
         * @param untilLine the localized "You planned this until 5:00 PM"
         * @param fallbackTitle shown when the block has no text
         */
        fun of(blockId: String, text: String, phrase: String?, untilLine: String, fallbackTitle: String): NudgeContent {
            // Nobody planned the guard test, so it says what it is instead.
            val testLine = phrase?.takeIf { it.isNotBlank() && UsageEvents.isGuardTestId(blockId) }
            return NudgeContent(title = text.trim().ifEmpty { fallbackTitle }, detail = testLine ?: untilLine)
        }
    }
}
