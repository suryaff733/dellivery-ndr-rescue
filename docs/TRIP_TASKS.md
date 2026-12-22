# Daily tasks for the trip (phone only)

How to use, each day (about 1 to 2 hours):

1. Open **claude.ai/code** (or the Claude app → Code) on your phone and pick the repo `suryaff733/dellivery-ndr-rescue`, branch `main`.
2. Paste that day's prompt below.
3. When it finishes, read the summary and open the changed files in the GitHub app. Ask "explain X like I'm new" for anything unclear: you must be able to explain every line in the walkthrough.
4. Ask it to merge to `main`. Render redeploys the API and Vercel redeploys the website automatically (2-4 min). Then check:
   - https://dellivery-ndr-rescue-b44u.onrender.com/health says `"ok":true` and `"db":"postgres"`.
   - https://dellivery-ndr-rescue-lemon.vercel.app opens, says "API online", and a chat works.
5. Check the GitHub Actions tab shows a green tick for the "Test" run.

Rules for every day: keep the endpoints `/api/eval/conversations` and `/api/eval/conversations/{id}/messages` exactly as they are; `npm test` and `npm run eval` must still pass; never commit `.env` or any key.

---

## Wed 23 Dec: NDR poller + ops API

Done early, on 22 Dec (poller, webhook, `/api/ops/*`, metrics, tests). Go straight to the next task.

## Thu 24 Dec: ops console + customer chat UI

> The website lives in `web/` (static HTML/CSS/JS, no build step) and is hosted on Vercel; it calls the API at `window.API_BASE` from web/config.js. The customer demo chat already exists in web/index.html. Add `web/console.html` (+ console.js, reusing style.css) for the NDR desk, using the `/api/ops/*` routes: login form (keep the token in sessionStorage), live list of conversations with filters and auto-refresh every 5 s, a conversation view with the chat and the per-shipment timeline, Take over / Release buttons, a send box for the human agent, and a metrics bar (contacted, resolved, rescued %, median time to resolve, ₹ per rescue). Add a "Console" link in the header of index.html. Mobile-friendly; same look as index.html. Test it against the live API after Render redeploys. Commit.

## Fri 25 Dec: per-brand config + harder eval

> (1) G2: per-brand config in `config/brands.json` (tone: formal/friendly, allowed actions, languages), loaded at start and applied in the engine (a disallowed action hands off to the desk) and in templates. (2) Write `data/hidden_style.jsonl`: 60 new test conversations in the same format as data/sample_conversations.jsonl, with phrasings the rules do NOT already know (weekday names, "after lunch", "11 baje", typos, mixed scripts, relatives who ordered, long angry messages, addresses in a different order). Run `npm run eval -- --llm data/hidden_style.jsonl --verbose`, fix failures in rules.ts or the LLM prompt (never by special-casing a test), and record before/after accuracy and ₹ cost per rescue in README. Commit.

## Sat 26 Dec: docs

> Write ARCHITECTURE.md: a Mermaid diagram of the flow (TMS → poller/webhook → engine → chat → write-back → console), the data model (conversations, messages, events), the conversation state machine, and trade-offs (rules + LLM fallback vs LLM-only; templates vs generated replies; polling vs webhook; idempotency key design; why we re-read the shipment after a lost response; single instance + in-process lock; what we'd change for production). Finish README: setup, .env.example, test logins for the console, feature status, eval numbers, AI usage log. Check there are no secrets in git history (`git log -p | grep -i key`). Commit.

## Sun 27 Dec: final check + submit (by afternoon)

> Open https://dellivery-ndr-rescue-lemon.vercel.app in an incognito window. Run one full conversation per outcome (re-attempt, address, prepaid, return, STOP), and watch each one in the console. Then submit on the India AI Open page: GitHub link, live link (the Vercel one), and 3 lines.

Suggested 3 lines:
1. WhatsApp-style AI agent that rescues failed COD deliveries in English, Hinglish, Hindi and Tamil, and writes the outcome to the TMS exactly once.
2. Rules handle known phrasings for free; Gemini (masked, no PII) is a fallback classifier; code validates and the customer confirms before any write.
3. Idempotency keys + reconcile-after-lost-response give 0 double bookings under 15% errors and 20% lost responses; ops console with takeover and ₹ cost per rescue.

## After the trip, before 20 Jan: move the database to Neon

Render's free Postgres expires 30 days after creation (about 21 Jan); the live link must work until 31 Jan.
Create a free Neon project (neon.tech, region Singapore), then in Render → dellivery-ndr-rescue → Environment set `DATABASE_URL` to the Neon connection string and save. Check `/health` shows `"db":"postgres"` with the Neon host. Then delete the Render database and the old Railway project.

## Walkthrough prep (any spare time)

- Role-play: explain a wrong reschedule to Ritu. What happened, the customer impact, how we found it (timeline), the fix, and how we prevent it.
- Scoping: why no real WhatsApp, why templates, why rules first.
- Week 1 of a real rollout: first-contact time, reply rate, rescued %, RTO rate vs control brands, double-bookings (must be 0), opt-outs, cost per rescue, desk hand-off rate.
