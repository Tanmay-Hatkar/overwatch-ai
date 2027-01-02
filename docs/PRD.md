# Product Requirements Document — Hyperfocus

**Status:** Draft (active development)
**Last updated:** 2027-01-02 (one thing at a time — see ADR-0054)
**Owner:** Tanmay Hatkar

---

## 1. One-line pitch

A conversational AI that captures the commitments you make to yourself in natural language and surgically reminds you of them — so your plans don't die from neglect.

## 2. The problem

You write a to-do list in the morning. You stop looking at it by 11am. By evening, you've forgotten half of it.

You tell yourself "I'll start interview prep at 2:30." You forget. You start at 4 in a panic.

You say "10 applications this week." By Friday you've done 6. You don't know exactly when you fell off.

The problem isn't *planning*. People plan all the time — on whiteboards, in journals, in conversations with themselves. **The problem is re-engagement.** Plans don't die from being unmade. They die from being forgotten.

## 3. Why current tools fail

- **Calendars are reactive.** They show events when you look at them. They don't pull you back when you don't.
- **To-do apps require ceremony.** Every task is a form: priority, due date, project, tag. Friction in equals nothing in.
- **Habit / streak apps shame you.** "You missed a day" makes things worse. The people who most need help quit the fastest.
- **AI schedulers (Motion, Reclaim) optimize.** Built for executives who already have it together. Not for people who feel behind.
- **Voice assistants (Siri, Pi, ChatGPT) are generic.** They don't know your week, your sprint, your gym split, or your application count.

There's a gap. People make informal commitments to themselves — verbally, in conversation, in passing — and those commitments have nowhere to live.

## 4. The product

A conversational system that:

1. **Captures commitments from natural language.**
   You speak or type the way you'd talk to a friend. The system extracts: what you said, when you said it, when it's due.
   *Example:* "I'll start prep at 2:30." → captures: commitment, `target_time=14:30`, today.

2. **Holds you to your own word.**
   At the moment you committed to, the system surfaces it. Not generic check-ins. Specific recall: *"You said you'd start interview prep at 2:30 — starting?"*

3. **Detects stale plans.**
   If you set a plan and four hours pass with no engagement, the system asks **once**: *"Is the plan still valid, or has the day changed?"* This is the only legitimate proactive interruption.

4. **Tracks rate goals as commitments.**
   "10 applications a week" or "gym 4× weekly" are just commitments with a count and a cadence. Same data model, different shape. Sprint goals, daily targets, fitness frequency — all unified.

5. **Frames recall as agency, not judgment.**
   *"Friday check: 8 applications this week, target was 10. Push 2 to weekend, or call it good?"* — never *"you're 2 behind!"* The framing IS the product.

6. **Bookends the day.**
   Morning brief (today's plan plus past commitments still in flight). End-of-day reflection (what got done, what didn't, what to renegotiate).

## 5. Design principles

1. **EASE in, EASE out.** Low friction to capture commitments. Low friction to ignore the system when needed.
2. **Respectful by default, aggressive on permission.** The system asks before interrupting. User-controlled modes raise or lower its volume.
3. **Recall, never judgment.** Every interaction preserves the user's agency. No shame language. No streak tyranny.
4. **One memory, many shapes.** Sprint goals, day plans, hour commitments, rate goals — same primitive, one conversational interface.
5. **Multi-channel from day 1.** Voice for hands-free moments. Text for normal use. Visual dashboard for at-a-glance. Voice is *one* mode, not the only one.

## 6. Who it's for

**Strugglers, not optimizers.**

Not the executive chasing 10× productivity. The student cramming, the job seeker grinding, the knowledge worker juggling sprints and personal goals. Anyone whose plans die of neglect.

ICP in one sentence: **Someone who writes a to-do list every morning and stops looking at it by 11am.**

**Mobile-first, as of the v1 refocus (ADR-0023).** The struggler this is for
lives on their phone, not at a desk with a browser tab open. The native
Android app (React Native / Expo, `mobile/`) is **the** product — the web
SPA and its Capacitor wrapper were removed in ADR-0024. Design and build
decisions default to mobile unless a reason is stated.

Positioning note, sharpened after a competitive pass (see ADR-0023): the
gap this fills isn't "no other app reminds you of things" — several do.
It's the combination nobody else has: a stale-plan check-in that asks
**once**, resolved conversationally, with zero penalty either way — sitting
between plain to-do apps (too soft, gets ignored) and financial-stakes
commitment-device apps like Beeminder/TaskRatchet (effective, but punitive,
and wrong tone for someone already struggling).

## 7. What it is NOT

- Not a calendar — Google Calendar exists, we read from it (see ADR-0022:
  the UI briefly grew a full calendar grid on the home screen; it was
  removed to keep this line true). Today's events appear read-only on the
  Today timeline as context for planning the day (ADR-0031) — never a
  calendar grid, never edited here.
- Not a to-do app — those exist too
- Not Motion / Reclaim — built for executives at peak productivity, wrong audience
- Not Habitica — streaks are tyranny
- Not a voice-only assistant — voice is one channel, not all of them
- Not a coach with fake personality — no manufactured warmth

## 8. The novel mechanic — in one sentence

**The system captures every commitment you make in conversation and follows up at exactly the time you said.**

That's the kernel. Everything else — morning briefs, rate goal tracking, stale plan detection, multi-channel surfacing — flows from there.

## 9. Scope

**Revised 2026-07-15 (ADR-0023).** The original v1 scope below (drafted
2026-05-12) undersold what actually got built — auth, multi-tenancy, and a
native mobile app all shipped before this revision — and included a
calendar-UI direction that turned out to work against the product's own
positioning. This section reflects where the product actually stands and
where it's deliberately headed next, not the original MVP guess.

### In scope for v1

- **Mobile-only.** The native Android app (`mobile/`) is the only client
  (ADR-0024).
- Single active user in practice today; auth + multi-tenant data scoping
  exist in the codebase (ADR-0013) but are not exposed as a public product
  yet — see "Deferred," below.
- Local + cloud LLM via fallback chain (OpenAI → Groq → Ollama)
- Conversational input: text and voice, both first-class, opened from the bar
  on Today (ADR-0054). Voice in the
  app's Chat uses the phone's own speech services (ADR-0039; Android's may
  send audio to Google, nothing goes to the Hyperfocus backend): speak a
  message, hear the reply read aloud, and keep talking hands-free.
- **One thing at a time (ADR-0054), the first screen and what the app is
  about.** Three moments:
  1. *Start.* "What's the one thing you're doing now?" Type it, pick a time,
     press Start. At most three suggestions from today's open items and the
     calendar; nothing else competes for attention.
  2. *Drift.* Opening a distracting app brings back the words typed and the
     minutes left: Go back, or Take 5 minutes.
  3. *Finish.* "Did you do it?", then one line: "45 minutes. Drifted twice,
     came back twice." A timer left running is stopped and never counts the
     hours nobody worked.
- Commitment capture + surgical, exactly-timed follow-up
- A "Today" tab for planning the day (ADR-0028): a Now/Next card,
  today's timeline of timed blocks (ADR-0027), and the untimed todos
- "Upcoming", a page for looking around beyond today (ADR-0051): last week,
  this week and next week, only the days with something planned. It shows what
  was done and what slipped; a missed task, or one with no day, moves in one
  tap, with Undo. An alarm that already rang is over, so it isn't offered
  another day. No scores or summaries
- Google Calendar connect from the app (Settings), with today's events
  shown read-only on the Today timeline next to the user's blocks, so the
  day is planned around fixed meetings (ADR-0031)
- AI day planner in chat (ADR-0040, ADR-0042): "plan my day", "plan my
  tomorrow", "plan Saturday" or a brain-dump of a day's tasks gets a
  proposed time-blocked plan for that day around the calendar, existing
  blocks and times the user says they're taken (a shift), adjusted by
  talking, saved as commitments only on "Lock it in". After 8pm, "plan my
  day" means tomorrow. One day at a time; nothing is written to Google
  Calendar
- Finish, drop or delete commitments from chat (ADR-0043): "I finished the
  report", "cancel my meeting with Sam", "delete the gym ones". Done and
  dropped can be undone from the reply's receipt; a delete is permanent
- Commitment kinds (ADR-0041): chat, the planner and the edit sheet mark
  each item as a todo, meeting, event, reminder, focus block or routine,
  with sensible defaults (a meeting's length, a focus block's guard) and a
  small icon on Today
- Follow-ups as tasks (ADR-0049): "Applied to Acme, follow up every 4 days"
  puts "Follow up with Acme" on that day's list, with no reminder. Doing it
  sets the next one; "Acme replied" ends it. It asks, and the user decides,
  when the next one lands on a Sunday or the third gets no reply. Not a job
  tracker, and mail isn't read: the user says when someone replies
- *Put away for now (ADR-0054; the code stays, one switch each):* morning
  brief and evening reflection, the Goals tab, and making new alarms
- Morning brief, evening reflection — the daily bookending ritual
- Rate-goal tracking with agency-preserving renegotiation — shipped as
  weekly goals (ADR-0026): chat or one-tap +1 logging, Monday reset, and a
  once-a-week "keep going / adjust / call it good" check-in
- Stale-plan detection (one-time, conversational, ADR-0017)
- Task nudges on Android (ADR-0044, ADR-0045): every open task gets a
  reminder answered from the notification (Start / Done / Later), Start runs
  a live timer on the lock screen and status bar, and one starred must-do a
  day gets louder if ignored
- Alarms (ADR-0050): "set an alarm for 8", "wake me at 6:30 every day" rings
  the Android phone at that time, full screen, until Stop or Snooze. "Remind
  me" stays a reminder. Alarms are made in chat; the edit sheet changes or
  deletes one. While put away, one asked for is saved as a reminder for that
  time; alarms already saved still ring
- Ring alarm for ignored meetings and events (ADR-0019, ADR-0044)
- Home-screen widget (ADR-0020)
- **Usage-aware, plan-aware distraction intervention — in progress.**
  Nudge in the moment when a distracting app or site is opened during a
  guarded block, rather than only on a clock/staleness trigger. Built so
  far: timed blocks with a focus flag (ADR-0027) and the focus rules API —
  distraction targets, today's guarded blocks, outcome-only events — with
  detection on the device and only outcomes synced (ADR-0029), and the
  Android popup, with setup status and a test on Today (ADR-0034,
  ADR-0046), which says when the phone itself blocks the popup or has
  stopped the guard (ADR-0047). Not built yet: detection in the browser.

### Out of scope for v1

- **Calendar as a visible screen.** No calendar grid
  (ADR-0022); Upcoming is a list of days (ADR-0051). Google Calendar is read-only context: today's events on the
  Today timeline (ADR-0031) and the morning briefing.
- **List-management ceremony:** groups/sections, manual reschedule-from-list
  (except moving a missed or dayless task on Upcoming, ADR-0051, and the
  one-tap "Move it" times on Today, ADR-0053).
  Cut as friction that doesn't serve the core loop (ADR-0023).
- **Completion stats / streaks.** Built, then deliberately removed — direct
  contradiction of principle #3 ("no streak tyranny," §5) if ever shipped
  (ADR-0023).
- Multiple calendar providers (Outlook, Apple) — one read-only Google calendar is enough for planning today
- A full desktop app or web client (web client removed, ADR-0024; the
  browser build is only a read-only sample-data preview, ADR-0030). The
  one laptop-side exception is a Chrome/Edge browser extension for
  distraction guarding, which is in scope and in progress (see the
  distraction-intervention item above, ADR-0029)
- Production hosting for users other than the author

### Deferred (built or partially built, intentionally not turned on)

- **Public / multi-user hosting.** Multi-tenancy exists at the data layer.
  Turning it into a real product for other strugglers/students is a
  distinct project — LLM cost-per-user, Google OAuth verification for a
  public app, app-store distribution — not a flag flip. Revisit once the
  solo core loop is proven.

### Maybe later

- Open-source release vs. hosted product, once the "for other users"
  question above is actually being pursued
- Outlook / Apple calendar via abstraction, only if calendar ever becomes a
  feature again
- Long-term pattern recognition over months of data

## 10. Success criteria (for MVP)

- Author uses the app daily for 2+ weeks
- The app surfaces at least one commitment per day that the author would otherwise have forgotten
- The author would feel uncomfortable going back to using a whiteboard instead

## 11. Open questions

- ~~**Cadence parsing for rate goals:** how does the LLM disambiguate "10 apps a week" (Mon-Fri? calendar week? sliding 7 days?)~~
  Answered in ADR-0026: the user's local calendar week, Monday to Sunday.
- **Reconciliation:** if a user mentions a commitment that resembles an existing one, do we update it or create new?
- **Verification:** how does the system know a workout actually happened? (Self-report or integrations?)
- **Privacy:** what data goes to OpenAI vs Ollama? Is there a "sensitive commitment" mode?

These get answered as we hit them in slices.
