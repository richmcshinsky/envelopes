# Envelopes

A small, private envelope-budget web app for one household. Add it to an iPhone Home Screen and it works like an app: envelopes with what's left this month, a quick "I spent" button, bills by due date, goals, a next-month plan, a weekly check-in, and reminders with a badge on the icon.

- Plain HTML/CSS/JS, no build step. `supabase.js` is a bundled copy of supabase-js v2.
- Data lives in Supabase behind sign-in and row-level security. Nothing personal is stored in this repo.
- `sw.js` handles offline start, push notifications and the app-icon badge.
