# Daily tasks for the trip (phone only)

How to use, each day (about 1 to 2 hours):

1. Open **claude.ai/code** (or the Claude app → Code) on your phone and pick the repo `suryaff733/dellivery-ndr-rescue`, branch `main`.
2. Paste that day's prompt below.
3. When it finishes, read the summary and open the changed files in the GitHub app. Ask "explain X like I'm new" for anything unclear: you must be able to explain every line in the walkthrough.
4. Ask it to merge to `main`. Render redeploys the API and Vercel redeploys the website automatically (2-4 min). Then check:
   - https://dellivery-ndr-rescue-b44u.onrender.com/health says `"ok":true` and `"db":"postgres"`.
   - https://dellivery-ndr-rescue-lemon.vercel.app opens, says "Live", and a chat works.
5. Check the GitHub Actions tab shows a green tick for the "Test" run.

Rules for every day: keep the endpoints `/api/eval/conversations` and `/api/eval/conversations/{id}/messages` exactly as they are; `npm test` and `npm run eval` must still pass; never commit `.env` or any key.

---

The first plan (poller, console, brand settings, docs) was finished early, on 22 Dec. These are the real gaps still open.

## Wed 23 Dec: test the Telegram bot

Send `/start` to @DelliveryRescueBot and book a delivery using only the buttons. Then try your own words in two languages. For anything wrong:

> In the Telegram bot I wrote "..." and it answered "...". It should have ... Fix it, add a test, and run all checks.

## Thu 24 Dec: delete old chats

Chats are kept forever today, which is a privacy gap.

> Delete the messages of finished chats automatically after a set number of days (setting, default 90). Keep the outcome and timeline for metrics. Never touch open chats. Add tests and update ARCHITECTURE.md.

## Fri 25 Dec: a friend's test

Give the live link to someone who has not seen it, and don't help them. Note where they stop or get confused.

> A first-time user got stuck here: "..." Fix the cause, add a test, and run all checks.

## Sat 26 Dec: final check + submit (by evening)

> Check that README.md and ARCHITECTURE.md match the code, and that every link works. Run all checks.

Then open the live link in an incognito window, run one chat per outcome (re-attempt, address, prepaid, return, STOP), and submit on the India AI Open page: GitHub link, live link (the Vercel one), and these 3 lines:

An AI agent that rescues failed COD deliveries: it chats with the customer in English, Hinglish, Hindi or Tamil, agrees a new slot, address fix, online payment or return, and writes it to the TMS once.

Built in TypeScript (Fastify, Postgres): rules first, Gemini only for unclear messages with numbers masked, code makes every decision, and idempotency keys prevent double bookings when the TMS fails. Includes an ops console and Telegram bot.

Next: WhatsApp Business, real customer chats for testing, and private logins for the desk.

Sun 27 Dec, 11:59 PM is the deadline: keep it as the spare day.

## After the trip, before 20 Jan: move the database to Neon

Render's free Postgres expires 30 days after creation (about 21 Jan); the live link must work until 31 Jan.
Create a free Neon project (neon.tech, region Singapore), then in Render → dellivery-ndr-rescue → Environment set `DATABASE_URL` to the Neon connection string and save. Check `/health` shows `"db":"postgres"` with the Neon host. Then delete the Render database and the old Railway project.

## Walkthrough prep (any spare time)

- Role-play: explain a wrong reschedule to Ritu. What happened, the customer impact, how we found it (timeline), the fix, and how we prevent it.
- Scoping: why no real WhatsApp, why templates, why rules first.
- Week 1 of a real rollout: first-contact time, reply rate, rescued %, RTO rate vs control brands, double-bookings (must be 0), opt-outs, cost per rescue, desk hand-off rate.
