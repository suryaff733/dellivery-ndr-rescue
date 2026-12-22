# Dellivery NDR Rescue

An AI agent that rescues failed cash-on-delivery shipments (NDRs) for Dellivery: it messages the customer in their own language (English, Hinglish, Hindi, Tamil), fixes the problem (new slot, corrected address, switch to prepaid, or return), and writes the outcome back to the TMS **exactly once**, even when the TMS fails or loses responses.

> India AI Open 2026, Round 2, Forward Deployed Engineer · Build.
>
> **Live demo (try it):** https://dellivery-ndr-rescue-lemon.vercel.app
> **Ops console:** https://dellivery-ndr-rescue-lemon.vercel.app/console (login needed)
> **API:** https://dellivery-ndr-rescue-b44u.onrender.com (health check: `/health`)

## How it works (short)

```
TMS NDR feed ──poll──▶ conversation engine ──▶ customer chat (WhatsApp-style)
                         │   rules first, Gemini fallback (masked text only)
                         │   code validates every outcome, customer confirms
                         ▼
                TMS write-back (Idempotency-Key + retries + reconcile) ──▶ timeline + ops console
```

- **The LLM only understands; code decides and acts.** Known phrasings are handled by local rules (free, instant, private). Anything else goes to Gemini, which returns structured fields only. Customer-facing text always comes from reviewed templates, so the bot cannot promise refunds or discounts. It also understands corrections ("no, morning", "change flat to 5"), "any time", a request to change language, and requests for the courier ("call before coming"), which reach the TMS as a fixed note. Common questions (who are you, how much do I pay, where is it) are answered from the order itself; when it has no fact, it points to the team.
- **Exactly-once write-back.** Every write carries a stable `Idempotency-Key` (NDR + action + payload). Retries reuse it. If retries run out, we re-read the shipment to see whether the write landed (the "lost response" case).
- **Personal data is kept from the LLM.** Every number (phone, house, pincode, in any of the scripts) and e-mail is masked before a Gemini call, and the customer's name, phone and address on file are never sent. Most messages never leave our server. If the rules can't read a message, its other words are sent, which can include a street name the customer typed.

Design, data model, state machine and trade-offs: **[ARCHITECTURE.md](ARCHITECTURE.md)**.

## Feature status

| ID | Requirement | Status |
|---|---|---|
| M1 | Discovery note ([docs/discovery.md](docs/discovery.md)) | ✅ |
| M2 | TMS client: retries + backoff, rate limit, pagination, idempotent writes | ✅ tested |
| M3 | Conversation agent (4 languages): per-reason flow, language match, confirm-back, one reminder, polite close | ✅ |
| M4 | Write-back + per-shipment timeline | ✅ timeline shown in the console |
| M5 | Ops console: list, filters, conversation view, takeover, metrics | ✅ [web/console.html](web/console.html) on `/api/ops/*` |
| M6 | Safety: PII masking, no promises, STOP opt-out | ✅ |
| G1 | Eval harness on 300 samples + ₹ cost per rescue | ✅ (`npm run eval`) |
| G2 | Per-brand config | ✅ [config/brands.json](config/brands.json) |
| Bonus | Pincode serviceability check · Hindi/Tamil script replies | ✅ |

## Eval results (`npm run eval`)

Against a fake TMS that fails 15% of requests and **loses 20% of write responses after applying them**:

| Set | First run, rules only | First run, with Gemini | Now, rules only | Now, with Gemini |
|---|---|---|---|---|
| 300 samples from the pack | (rules written on these) | | 300/300 | |
| [hidden_style](data/hidden_style.jsonl): 60 harder chats | 14/60 | 22/60 * | 60/60 | 60/60 |
| [blind_style](data/blind_style.jsonl): 40 chats written after the rules were fixed | 21/40 | **38/40 (95%)** | 23/40 | 39 to 40/40 |

**The number to trust is 38/40**: the first run on chats the agent had never been adjusted for. The other scores were measured on chats we had already looked at. Both extra sets were written with an AI assistant, not taken from real customers.

\* 25 of 42 Gemini calls were refused in that run: the free tier allows 15 calls a minute per model. The agent now asks a second model (`GEMINI_FALLBACK_MODEL`) at once when the first is limited or down.

- **Double write-backs: 0** in every run.
- When neither the rules nor Gemini can help, the agent asks again and hands over after three tries. In the rules-only blind run, none of the 17 misses wrote anything wrong to the TMS.
- **Cost:** about ₹0.015 to ₹0.018 of Gemini per rescued shipment on the blind set, where about a quarter of the messages needed it (limit from the client: ₹10). Prices are set in `src/config.ts`.

Run them with `npm run eval -- data/blind_style.jsonl --verbose`, adding `--llm` to use Gemini.

## Per-brand settings

[config/brands.json](config/brands.json) sets each brand's tone (friendly or formal), the actions the agent may take by itself, and the reply languages. An action a brand has not allowed goes to the desk with no write to the TMS. STOP works for every brand. The file is checked at start, so a typo stops the deploy. The client has not told us any brand's rules yet, so every brand allows everything and the tones are examples.

## Ops console

[/console](https://dellivery-ndr-rescue-lemon.vercel.app/console) shows every chat with its timeline, filters, takeover and metrics. For the hackathon the login is `admin` / `admin`, also shown on the login page, because the shipments there are sandbox data. A real deployment needs its own `OPS_PASSWORD`. Locally, set `OPS_USER`, `OPS_PASSWORD` and `OPS_SECRET` in `.env`.

Most chats there are sandbox NDRs opened by the poller, with no real customer behind them, so the reply and rescue rates are low. The list opens on chats where someone replied.

## Telegram (optional)

The same agent can also run as a Telegram bot, with Yes/No buttons. It is off unless `TELEGRAM_BOT_TOKEN` is set. Setup: [docs/TELEGRAM.md](docs/TELEGRAM.md).

## Private data

- **Secrets are removed before anything else happens.** Card numbers, CVV, OTP, PIN, passwords, Aadhaar, PAN and bank account numbers are cut out before a message is read, saved or sent to Gemini, and the customer is asked not to share them. This is pattern matching, so an unusual format can slip through.
- **The console hides phone numbers, e-mails, UPI ids and street addresses**, because its hackathon login is public. The TMS still gets the full address. Set `OPS_SHOW_PRIVATE=true` only with a private login.
- **Errors and `/health` give no internal details**, and API replies are not cached.
- **Not done yet:** addresses and each chat's TMS key are stored unencrypted in the database, and old chats are not deleted automatically. A real rollout needs both.

## Required test hooks

Enabled when `EVAL_HOOKS_ENABLED=true`.

```
POST /api/eval/conversations            {"awb", "tms_api_key"}  -> {"conversation_id", "messages":[{"text"}]}
POST /api/eval/conversations/{id}/messages   {"text"}           -> {"messages":[{"text"}]}
```

The second call returns only after any TMS write-back has finished.

## Intake

A poller (`src/intake.ts`) reads every page of the open NDR feed and opens one conversation per NDR. The TMS webhook (`POST /webhooks/tms`) is a faster path, but it can drop events, so the poller is the source of truth. A unique index in Postgres stops the two from contacting anyone twice, and a shipment whose customer sent STOP is never contacted again. Pages are read 4 s apart, so a sweep uses about half of the 30 requests/minute and live chats get the rest.

## Run locally

```bash
cp .env.example .env     # fill in TMS_API_KEY; the rest is optional (see below)
npm install              # Node 22 or newer
npm run dev              # http://localhost:3000
npm test                 # unit tests, no network or keys needed
npm run eval             # eval harness (add -- --llm to use Gemini for unknown phrasings)
```

| Setting | If you leave it out |
|---|---|
| `DATABASE_URL` | Chats are kept in memory and lost on restart; the poller stays off |
| `GEMINI_API_KEY` | Rules only; the agent asks again when it doesn't understand |
| `OPS_USER`, `OPS_PASSWORD`, `OPS_SECRET` | Console login is refused |
| `TELEGRAM_BOT_TOKEN` | No Telegram bot |
| `POLLER_ENABLED=true` | NDRs are not picked up on their own |

To use the web pages against a local API, serve `web/` on any localhost port and open `/?api=http://localhost:3000` or `/console.html?api=http://localhost:3000`.

Create a TMS sandbox key with `POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants {"name": "..."}`.

## Deployment

- **Frontend:** static page in [web/](web/) on Vercel (project root `web/`, no build step). Every push to `main` redeploys it. The demo page uses the API's `/api/demo/*` routes and the console uses `/api/ops/*`. The TMS key stays on the server.
- **App:** Render web service (free), defined in [render.yaml](render.yaml). Every push to `main` redeploys automatically.
- **Database:** Postgres. `DATABASE_URL` may be Render's internal address; the app switches to the external TLS host itself (see `src/db/url.ts`). If Postgres is unreachable the app still serves requests from memory and `/health` reports why.
- **Keep-awake:** Render's free plan sleeps after 15 minutes without requests, so the server calls its own public `/health` every 10 minutes (`src/keepAwake.ts`). A scheduled GitHub Action also calls it, to wake the server if it ever stops. `/health` shows when the server started and its last ping.
- **CI:** every push runs type check, tests and the eval, and fails if the score drops.

## Project layout

```
src/tms/        TMS client, rate limiter, types
src/agent/      engine (state machine), rules, LLM, PII masking, templates, brands, write-back
src/service.ts  one chat at a time: load, run the engine, save; reminders, takeover
src/intake.ts   NDR poller and TMS webhook
src/ops.ts      console API: login, list, takeover, metrics
src/demo.ts     public demo API
src/db/         Postgres + in-memory storage
src/eval/       fake TMS + eval harness
web/            demo page and ops console (plain HTML and JS)
config/         per-brand settings
data/           test conversations
test/           unit tests
docs/           discovery note, day plan
```

## AI usage log

- **Building:** Claude Code (Anthropic) wrote most of the code, tests, documents and the two extra test sets, working from my instructions. I chose the stack and hosting, set up the accounts, and checked the live console.
- **Running:** Gemini (`gemini-3.5-flash-lite`, backup `gemini-3.1-flash-lite`) classifies messages the rules can't read. It never writes to customers.
