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

- **The LLM only understands; code decides and acts.** Known phrasings are handled by local rules (free, instant, private). Anything else goes to Gemini, which returns structured fields only. Customer-facing text always comes from reviewed templates, so the bot cannot promise refunds or discounts.
- **Exactly-once write-back.** Every write carries a stable `Idempotency-Key` (NDR + action + payload). Retries reuse it. If retries run out, we re-read the shipment to see whether the write landed (the "lost response" case).
- **PII never reaches the LLM.** All digits and e-mails are masked before any LLM call; the customer's name and stored address are never sent. Addresses are parsed locally.

## Feature status

| ID | Requirement | Status |
|---|---|---|
| M1 | Discovery note ([docs/discovery.md](docs/discovery.md)) | ✅ |
| M2 | TMS client: retries + backoff, rate limit, pagination, idempotent writes | ✅ tested |
| M3 | Conversation agent: per-reason flow, language match, confirm-back, one reminder, polite close | ✅ |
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
| [blind_style](data/blind_style.jsonl): 40 chats written after the rules were fixed | 21/40 | **38/40 (95%)** | 22/40 | 39/40 |

**The number to trust is 38/40**: the first run on chats the agent had never been adjusted for. The other scores were measured on chats we had already looked at. Both extra sets were written with an AI assistant, not taken from real customers.

\* 25 of 42 Gemini calls were refused in that run: the free tier allows 15 calls a minute per model. The agent now asks a second model (`GEMINI_FALLBACK_MODEL`) at once when the first is limited or down.

- **Double write-backs: 0** in every run.
- When neither the rules nor Gemini can help, the agent asks again and hands over after three tries. In the rules-only blind run, none of the 18 misses wrote anything wrong to the TMS.
- **Cost:** about ₹0.013 of Gemini per rescued shipment on the blind set, where 26% of messages needed it (limit from the client: ₹10). Prices are set in `src/config.ts`.

Run them with `npm run eval -- data/blind_style.jsonl --verbose`, adding `--llm` to use Gemini.

## Per-brand settings

[config/brands.json](config/brands.json) sets each brand's tone (friendly or formal), the actions the agent may take by itself, and the reply languages. An action a brand has not allowed goes to the desk with no write to the TMS. STOP works for every brand. The file is checked at start, so a typo stops the deploy. The client has not told us any brand's rules yet, so every brand allows everything and the tones are examples.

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
cp .env.example .env     # fill in DATABASE_URL, GEMINI_API_KEY, TMS_API_KEY
npm install
npm run dev              # http://localhost:3000
npm test                 # unit tests
npm run eval             # eval harness (add -- --llm to use Gemini for unknown phrasings)
```

Create a TMS sandbox key with `POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants {"name": "..."}`.

## Deployment

- **Frontend:** static page in [web/](web/) on Vercel (project root `web/`, no build step). Every push to `main` redeploys it. It talks to the API's `/api/demo/*` routes, which use the server's own sandbox key, so no key is ever in the browser.
- **App:** Render web service (free), defined in [render.yaml](render.yaml). Every push to `main` redeploys automatically.
- **Database:** Postgres. `DATABASE_URL` may be Render's internal address; the app switches to the external TLS host itself (see `src/db/url.ts`). If Postgres is unreachable the app still serves requests from memory and `/health` reports why.
- **Keep-awake:** a scheduled GitHub Action pings `/health` every ~5 minutes (repo variable `LIVE_URL`), so the free instance never sleeps during grading.
- **CI:** every push runs type check, tests and the eval.

## Project layout

```
src/tms/        TMS client, rate limiter, types
src/agent/      engine (state machine), rules, LLM, PII masking, templates, write-back
src/db/         Postgres + in-memory storage
src/eval/       fake TMS + eval harness
docs/           discovery note
```

## AI usage log

Built with Claude Code (Anthropic) as a pair programmer. I specified the design, reviewed every file, and can explain each part. Gemini (`gemini-3.5-flash-lite`) is used at runtime only as a fallback classifier.
