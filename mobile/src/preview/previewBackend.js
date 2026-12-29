/**
 * previewBackend.js — answers the app's API calls from memory while the web
 * preview is running (ADR-0030).
 *
 * api.js hands every request here instead of calling fetch() when
 * isPreviewActive() is true, so the preview never touches the network or
 * any real account. Changes made in the preview (ticking a todo off,
 * logging a goal) only live in this object and vanish on reload.
 */

import {
  PREVIEW_CHAT_REPLY,
  sampleBriefing,
  sampleChatHistory,
  sampleCommitments,
  sampleGoals,
  sampleReflection,
  sampleUser,
  withWeekState,
} from './sampleData'

const clone = (value) => (value === null || value === undefined ? value : JSON.parse(JSON.stringify(value)))

function notFound(method, path) {
  const err = new Error(`HTTP 404: no preview data for ${method} ${path}`)
  err.status = 404
  return err
}

export class PreviewBackend {
  /**
   * Args:
   *   now: clock used to place the sample data; defaults to the real time.
   */
  constructor(now = () => new Date()) {
    this._now = now
    this.reset()
  }

  /** Throw away every preview change and start from fresh sample data. */
  reset() {
    const now = this._now()
    this._user = sampleUser(now)
    this._commitments = sampleCommitments(now)
    this._goals = sampleGoals(now)
    this._chat = sampleChatHistory()
    this._nextId = 1
  }

  /**
   * Answer one API request the way the backend would.
   *
   * Args:
   *   path: the request path, with any query string (e.g. '/goals?timezone=UTC').
   *   options: fetch-style options; only `method` and a JSON `body` are read.
   *
   * Returns:
   *   The response body, or null where the API answers 204.
   *
   * Raises:
   *   Error with status 404 for a route the preview doesn't cover.
   */
  async handle(path, options = {}) {
    const method = (options.method || 'GET').toUpperCase()
    const [pathname, query = ''] = path.split('?')
    const body = options.body ? JSON.parse(options.body) : {}
    const result = this._route(method, pathname.split('/').filter(Boolean), new URLSearchParams(query), body)
    if (result === undefined) throw notFound(method, pathname)
    return clone(result)
  }

  _route(method, parts, query, body) {
    const [resource, id, action] = parts
    switch (resource) {
      case 'auth':
        return this._auth(method, id)
      case 'commitments':
        return this._commitmentsRoute(method, id, query, body)
      case 'goals':
        return this._goalsRoute(method, id, action, body)
      case 'chat':
        return this._chatRoute(method, id, body)
      case 'briefings':
        return method === 'GET' && id === 'today' ? sampleBriefing(this._now()) : undefined
      case 'reflections':
        return method === 'GET' && id === 'today' ? sampleReflection(this._now()) : undefined
      default:
        return undefined
    }
  }

  _auth(method, action) {
    if (method === 'GET' && action === 'me') return this._user
    if (method === 'POST' && action === 'logout') return null
    return undefined
  }

  _commitmentsRoute(method, id, query, body) {
    if (!id && method === 'GET') {
      const status = query.get('status_filter')
      return status ? this._commitments.filter((c) => c.status === status) : this._commitments
    }
    if (!id && method === 'POST') return this._createCommitment(body)
    const index = this._commitments.findIndex((c) => c.id === id)
    if (index === -1) return undefined
    if (method === 'PATCH') {
      // A time and a day replace each other, as on the server (ADR-0049).
      const cleared = body.due_at ? { due_on: null } : body.due_on ? { due_at: null } : {}
      this._commitments[index] = { ...this._commitments[index], ...body, ...cleared, updated_at: this._now().toISOString() }
      return this._commitments[index]
    }
    if (method === 'DELETE') {
      this._commitments.splice(index, 1)
      return null
    }
    return undefined
  }

  _createCommitment(body) {
    const iso = this._now().toISOString()
    const created = {
      id: this._newId(),
      text: body.text,
      due_at: body.due_at ?? null,
      recurrence: 'none',
      reminder_lead_minutes: 0,
      reminder_phrase: null,
      duration_minutes: body.duration_minutes ?? null,
      focus: !!body.focus,
      kind: body.kind ?? 'todo',
      group_name: 'General',
      status: 'open',
      created_at: iso,
      updated_at: iso,
      stale_check_sent_at: null,
    }
    this._commitments.push(created)
    return created
  }

  _goalsRoute(method, id, action, body) {
    if (!id && method === 'GET') return this._goals
    if (!id && method === 'POST') return this._createGoal(body)
    const index = this._goals.findIndex((g) => g.id === id)
    if (index === -1) return undefined
    const goal = this._goals[index]
    let updated
    if (!action && method === 'PATCH') updated = { ...goal, ...body }
    else if (!action && method === 'DELETE') {
      this._goals.splice(index, 1)
      return null
    } else if (action === 'log' && method === 'POST') updated = { ...goal, done_this_week: goal.done_this_week + (body.amount ?? 1) }
    else if (action === 'log' && method === 'DELETE') updated = { ...goal, done_this_week: Math.max(0, goal.done_this_week - 1) }
    else if (action === 'week-decision' && method === 'POST') updated = { ...goal, decision: body.decision ?? null }
    else return undefined
    this._goals[index] = withWeekState({ ...updated, updated_at: this._now().toISOString() })
    return this._goals[index]
  }

  _createGoal(body) {
    const iso = this._now().toISOString()
    const template = this._goals[0] ?? sampleGoals(this._now())[0]
    const created = withWeekState({
      id: this._newId(),
      text: body.text,
      target_count: body.target_count,
      status: 'active',
      created_at: iso,
      updated_at: iso,
      week_start: template.week_start,
      days_left: template.days_left,
      done_this_week: 0,
      decision: null,
    })
    this._goals.push(created)
    return created
  }

  _chatRoute(method, action, body) {
    if (!action && method === 'POST') {
      this._chat.push({ role: 'user', content: body.message }, { role: 'assistant', content: PREVIEW_CHAT_REPLY })
      return { reply: PREVIEW_CHAT_REPLY, intent: 'general', commitment: null, goal: null, clarify_kind: null, clarify_options: null }
    }
    if (action === 'history' && method === 'GET') return this._chat
    if (action === 'history' && method === 'DELETE') {
      this._chat = []
      return null
    }
    return undefined
  }

  _newId() {
    const n = String(this._nextId++).padStart(12, '0')
    return `00000000-0000-4000-9000-${n}`
  }
}

export const previewBackend = new PreviewBackend()
