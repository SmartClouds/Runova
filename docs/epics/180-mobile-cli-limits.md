# E180 Each CLI's limits on the phone's dashboard

Milestone: standalone (Mobile). Depends on: E179.

## Goal

The dashboard showed how many AI tokens went through and each provider's share, but not where each
CLI stood against its plan. That was only on the Status page, as "Resets in 3h 12m", and Gemini CLI
was not there at all.

Now the dashboard has a card per CLI (Claude Code, Codex, Cursor and Gemini CLI). Each says how much
of every limit is used and how much is left, the tokens it spent today and this week, and exactly
when each limit resets, as a time on the phone's own clock ("Resets today at 14:40") with the time
left beside it.

## Design

- `dashboard.info` gains `limits`, one entry per CLI the computer knows about, in a fixed order.
  - Claude Code, Codex and Cursor give the same windows the desktop's status bar draws (the
    account's own numbers, an estimate from the logs, or the last numbers read), with the tokens of
    today and the last 7 days. Every window is sent, whatever the status bar is set to show.
  - Gemini CLI never reports its limit. Google gives a daily request quota that resets at midnight
    Pacific time and depends on the sign-in: 1,000 a day for a free Google sign-in (1,500 on AI
    Pro, 2,000 on AI Ultra) and 250 for a free Gemini API key. Vertex AI and paid keys set their own.
    The desktop counts the requests in the Gemini CLI logs since the last midnight Pacific, reads
    the sign-in from `security.auth.selectedType` in `~/.gemini/settings.json` (or the older
    `selectedAuthType`), and sends it as an estimate against the quota of that sign-in, saying which
    quota it assumed. With no known quota it sends the requests alone.
- The reset is sent as milliseconds from now, measured on the computer. The core adds it to the
  phone's time when the answer came, so a computer whose clock is off still gives the right moment,
  and writes it in the phone's time zone.
- Nothing about this changes the desktop's own Usage page, status bar or alerts.

## Acceptance

- [x] AC1 The dashboard has a card per CLI with each limit's percent used and left
- [x] AC2 Each limit says exactly when it resets, in the phone's time, and how long that is
- [x] AC3 Each CLI shows its tokens today and this week
- [x] AC4 Gemini CLI shows an estimate against its sign-in's daily quota, marked as one
- [x] AC5 Limits that are an estimate, out of date or missing say so
- [ ] AC6 Tried on a real phone

## Status

The desktop methods, the Gemini count, the core and the Android screens are tested. The Gemini
quotas are the ones Google's Gemini CLI documentation gave in December 2026. A Google sign-in on AI
Pro or Ultra and a paid API key look the same on the computer as the free ones, so the card says
which quota it assumed; Vertex AI shows the requests alone. The iOS screens and tests are written
to match but have never been compiled.
