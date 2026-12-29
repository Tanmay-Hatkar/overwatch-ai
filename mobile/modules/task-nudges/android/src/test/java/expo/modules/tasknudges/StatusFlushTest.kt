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

    private val queue = CopyOnWriteArrayList<StatusOp>()
    private val sent = CopyOnWriteArrayList<StatusOp>()

    private fun flush(send: (StatusOp) -> StatusFlush.Outcome): Boolean =
        StatusFlush.run(read = { queue.toList() }, send = send, remove = { queue.remove(it) })

    @Test
    fun `overlapping runs send a routine's Done once`() {
        queue += StatusOp("routine", "done")
        val requestStarted = CountDownLatch(1)
        val answer = CountDownLatch(1)
        val first = thread {
            flush { op ->
                sent += op
                requestStarted.countDown()
                answer.await(5, TimeUnit.SECONDS)
                StatusFlush.Outcome.SENT
            }
        }
        assertTrue(requestStarted.await(5, TimeUnit.SECONDS))
        queue += StatusOp("other", "done")
        val second = thread {
            flush { op ->
                sent += op
                StatusFlush.Outcome.SENT
            }
        }
        second.join(200)
        answer.countDown()
        first.join(5_000)
        second.join(5_000)
        assertEquals(listOf(StatusOp("routine", "done"), StatusOp("other", "done")), sent.toList())
        assertTrue(queue.isEmpty())
    }

    @Test
    fun `a write withdrawn while an earlier one is sending is not sent`() {
        queue += listOf(StatusOp("a", "done"), StatusOp("reopened", "done"))
        flush { op ->
            sent += op
            queue.remove(StatusOp("reopened", "done"))
            StatusFlush.Outcome.SENT
        }
        assertEquals(listOf(StatusOp("a", "done")), sent.toList())
    }

    @Test
    fun `a failed write stays queued for a retry, and a signed-out one waits`() {
        queue += listOf(StatusOp("a", "done"), StatusOp("b", "abandoned"))
        assertFalse(flush { op -> if (op.commitmentId == "a") StatusFlush.Outcome.FAILED else StatusFlush.Outcome.SENT })
        assertEquals(listOf(StatusOp("a", "done")), queue.toList())
        assertTrue(flush { StatusFlush.Outcome.SIGNED_OUT })
        assertEquals(listOf(StatusOp("a", "done")), queue.toList())
    }

    @Test
    fun `a Done retried after a lost reply names the same occurrence, so a server applies it once`() {
        for (step in listOf(1L, 7L)) {
            val monday = 1_798_000_000_000L
            val period = step * 24 * 60 * 60_000L
            var dueAt = monday
            var replyLost = true
            queue += StatusOp("routine", "done", monday)
            val server = { op: StatusOp ->
                if (dueAt <= op.occurrenceMillis!!) dueAt += period
                if (replyLost) StatusFlush.Outcome.FAILED else StatusFlush.Outcome.SENT
            }
            assertFalse(flush(server))
            replyLost = false
            assertTrue(flush(server))
            assertEquals(monday + period, dueAt)
            assertTrue(queue.isEmpty())
        }
    }

    @Test
    fun `the next occurrence's Done, queued while the last one was sending, is kept`() {
        val monday = StatusOp("routine", "done", 1_000L)
        val tuesday = StatusOp("routine", "done", 2_000L)
        queue += monday
        flush {
            queue.clear()
            queue += tuesday
            StatusFlush.Outcome.SENT
        }
        assertEquals(listOf(tuesday), queue.toList())
    }
}
