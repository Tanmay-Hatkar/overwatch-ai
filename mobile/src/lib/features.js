/**
 * features.js — parts of the app that are built but put away (ADR-0054), so
 * it holds the user to one thing at a time. Their code stays; each switch
 * brings its part back.
 *
 *   goals    the weekly Goals tab (ADR-0026)
 *   reflect  the Reflect tab: morning brief and evening reflection, and
 *            Today's link to it
 *   alarms   the notices about alarms on Today and in chat. An alarm already
 *            saved still rings, shows and can be edited or deleted. The server
 *            has its own switch, `alarms_enabled` in backend/app/config.py.
 */
export const FEATURES = { goals: false, reflect: false, alarms: false }
