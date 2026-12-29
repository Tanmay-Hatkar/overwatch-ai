import { useCallback, useState } from 'react'
import { movedMessage, undoMove } from './moveTime'

/**
 * State behind "Move it" on Today (ADR-0053): which task is being moved, the
 * last move made, and undoing it.
 *
 * Args:
 *   save: async (before, changes, source) => whether it was saved. It
 *     reports its own errors.
 *
 * Returns:
 *   moving: the task whose choices are open, or null; `source`: where from.
 *   ask(commitment, source) / cancel(): open and close the choices; `source`
 *     goes in the usage log.
 *   move(changes): make the move picked.
 *   moved: { key, message } of the last move, while it can be undone, or null.
 *   saving: whether an undo is on its way.
 *   undo(), forget(): take the last move back, or stop offering to. `forget`
 *     is stable between renders.
 */
export function useMoveTime(save) {
  const [asked, setAsked] = useState(null) // { commitment, source }
  const [moved, setMoved] = useState(null) // { key, message, before, changes }
  const [saving, setSaving] = useState(false)
  const forget = useCallback(() => setMoved(null), [])

  function ask(commitment, source) {
    forget()
    setAsked({ commitment, source })
  }

  async function move(changes) {
    const { commitment, source } = asked
    setAsked(null)
    if (!(await save(commitment, changes, source))) return
    setMoved({ key: Date.now(), message: movedMessage(changes), before: commitment, changes })
  }

  async function undo() {
    const { before, changes } = moved
    setSaving(true)
    let current = { ...before, ...changes }
    let restored = true
    for (const step of undoMove(before)) {
      restored = restored && (await save(current, step, 'undo'))
      current = { ...current, ...step }
    }
    if (restored) forget()
    setSaving(false)
  }

  return {
    moving: asked?.commitment ?? null,
    source: asked?.source,
    ask,
    cancel: () => setAsked(null),
    move,
    moved,
    saving,
    undo,
    forget,
  }
}
