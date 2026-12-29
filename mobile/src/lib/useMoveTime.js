import { useCallback, useRef, useState } from 'react'
import { movedMessage } from './moveDay'

/**
 * State behind "Move it" on Today (ADR-0053): which task is being moved, the
 * last move made, and undoing it.
 *
 * Args:
 *   save, putBack: from useCommitments(). They report their own errors.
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
export function useMoveTime({ save, putBack }) {
  const [asked, setAsked] = useState(null) // { commitment, source }
  const [moved, setMoved] = useState(null) // { key, message, before, changes }
  const [saving, setSaving] = useState(false)
  const latestMove = useRef(0)

  const forget = useCallback(() => {
    latestMove.current += 1 // a move still being saved no longer offers its Undo
    setMoved(null)
  }, [])

  function ask(commitment, source) {
    forget()
    setAsked({ commitment, source })
  }

  async function move(changes) {
    const { commitment: before, source } = asked
    const key = latestMove.current
    setAsked(null)
    if (!(await save(before, changes, source)) || key !== latestMove.current) return
    setMoved({ key, message: movedMessage(before, changes), before, changes })
  }

  async function undo() {
    setSaving(true)
    if (await putBack(moved.before, moved.changes)) setMoved((current) => (current === moved ? null : current))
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
