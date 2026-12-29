package expo.modules.tasknudges

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/** Queued Done / Drop writes reach the server once each (ADR-0044). */
class StatusFlushTest {

    private val queue = CopyOnWriteArrayList<Pair<String, String>>()
    private val sent = CopyOnWriteArrayList<Pair<String, String>>()

    private fun flush(send: (String, String) -> StatusFlush.Outcome): Boolean =
        StatusFlush.run(read = { queue.toList() }, send = send, remove = { queue.remove(it) })

    @Test
    fun `overlapping runs send a routine's Done once`() {
        queue += "routine" to "done"
        val requestStarted = CountDownLatch(1)
        val answer = CountDownLatch(1)
        val first = thread {
            flush { id, status ->
                sent += id to status
                requestStarted.countDown()
                answer.await(5, TimeUnit.SECONDS)
                StatusFlush.Outcome.SENT
            }
        }
        assertTrue(requestStarted.await(5, TimeUnit.SECONDS))
        queue += "other" to "done"
        val second = thread {
            flush { id, status ->
                sent += id to status
                StatusFlush.Outcome.SENT
            }
        }
        second.join(200)
        answer.countDown()
        first.join(5_000)
        second.join(5_000)
        assertEquals(listOf("routine" to "done", "other" to "done"), sent.toList())
        assertTrue(queue.isEmpty())
    }

    @Test
    fun `a write withdrawn while an earlier one is sending is not sent`() {
        queue += listOf("a" to "done", "reopened" to "done")
        flush { id, status ->
            sent += id to status
            queue.remove("reopened" to "done")
            StatusFlush.Outcome.SENT
        }
        assertEquals(listOf("a" to "done"), sent.toList())
    }

    @Test
    fun `a failed write stays queued for a retry, and a signed-out one waits`() {
        queue += listOf("a" to "done", "b" to "abandoned")
        assertFalse(flush { id, _ -> if (id == "a") StatusFlush.Outcome.FAILED else StatusFlush.Outcome.SENT })
        assertEquals(listOf("a" to "done"), queue.toList())
        assertTrue(flush { _, _ -> StatusFlush.Outcome.SIGNED_OUT })
        assertEquals(listOf("a" to "done"), queue.toList())
    }
}
