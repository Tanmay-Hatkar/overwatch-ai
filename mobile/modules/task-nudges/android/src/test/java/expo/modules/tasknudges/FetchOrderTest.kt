package expo.modules.tasknudges

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A commitments list fetched earlier never replaces one fetched later (ADR-0044). */
class FetchOrderTest {

    private val fetches = FetchOrder()

    @Test
    fun `an older response arriving after a newer one is dropped`() {
        val worker = fetches.start()
        val app = fetches.start()
        assertTrue(fetches.apply(app))
        assertFalse(fetches.apply(worker))
        assertTrue(fetches.apply(fetches.start()))
    }

    @Test
    fun `responses in order are all used, and a fetch that failed holds nothing up`() {
        val first = fetches.start()
        fetches.start()
        val third = fetches.start()
        assertTrue(fetches.apply(first))
        assertTrue(fetches.apply(third))
    }

    @Test
    fun `a fetch in flight at sign-out is dropped, the next account's is used`() {
        val old = fetches.start()
        fetches.dropStarted()
        assertFalse(fetches.apply(old))
        assertTrue(fetches.apply(fetches.start()))
        assertFalse(fetches.apply(old))
    }
}
