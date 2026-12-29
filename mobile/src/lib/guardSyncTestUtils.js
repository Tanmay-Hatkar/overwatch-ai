/**
 * guardSyncTestUtils.js — a small in-memory server for the *.guardSync
 * tests. Like the backend, it guards open focus blocks only. Each test file
 * mocks '../api', the native guard module and expo-secure-store itself.
 *
 * NOT a *.test.js file itself, so jest doesn't try to run it as a suite.
 */
import { act } from '@testing-library/react-native'

/** Tomorrow at this local hour, as an ISO string. */
export function tomorrowAt(hour) {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, hour).toISOString()
}

/** An open one-hour focus block tomorrow at 10 AM. */
export function focusBlock(id, overrides = {}) {
  return {
    id,
    text: `Block ${id}`,
    status: 'open',
    due_at: tomorrowAt(10),
    duration_minutes: 60,
    focus: true,
    recurrence: 'none',
    ...overrides,
  }
}

function localDay(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * Back the mocked api functions with an in-memory list of commitments.
 *
 * Args: api — the mocked '../api' module; commitments — the starting list.
 * Returns: { rows, add } to read and extend the list.
 */
export function fakeServer(api, commitments = []) {
  const server = {
    rows: [...commitments],
    add: (...items) => server.rows.push(...items),
  }
  const find = (id) => {
    const row = server.rows.find((c) => c.id === id)
    if (!row) throw Object.assign(new Error('Not found'), { status: 404 })
    return row
  }
  api.listCommitments.mockImplementation(async (status) =>
    server.rows.filter((c) => !status || c.status === status).map((c) => ({ ...c })),
  )
  api.getFocusToday.mockImplementation(async () => ({ day: localDay(new Date()), blocks: [], targets: [] }))
  api.updateCommitment.mockImplementation(async (id, fields) => ({ ...Object.assign(find(id), fields) }))
  api.deleteCommitment?.mockImplementation(async (id) => {
    find(id)
    server.rows = server.rows.filter((c) => c.id !== id)
  })
  return server
}

/** Let fire-and-forget work settle. */
export async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

/** Ids of the blocks in every plan handed to the native guard, oldest first. */
export function handedOver(guard) {
  return guard.setPlan.mock.calls.map(([json]) => JSON.parse(json).blocks.map((b) => b.id))
}
