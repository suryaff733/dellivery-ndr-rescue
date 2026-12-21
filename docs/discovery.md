# Discovery note: Dellivery NDR rescue pilot

*Sources: client brief (Ritu Malhotra, Head of Last-Mile Ops), kick-off call (Ritu, Karan from TMS, Fatima from the NDR desk), the pilot pack data, and hands-on probing of the TMS sandbox.*

## 1. Users

| User | What they need from this |
|---|---|
| **Customer** with a failed COD delivery | A quick message in their own language and script, a one-reply fix, no spam, a way to say STOP. |
| **NDR desk agent** (40 people, Gurugram, led by Fatima) | One screen with every conversation, the ability to take over, and only the cases that really need a human. |
| **Ops head** (Ritu) | Rescued %, RTO rate, time to resolve, and ₹ cost per rescued shipment, to show finance. |
| **TMS team** (Karan) | No load spikes, no double re-attempts, writes that respect their rules. |
| **Brands** | Fewer RTOs, and nobody promising refunds, discounts or free delivery in their name. |

## 2. Today's process

1. The courier marks an NDR in the TMS (≈18% of COD shipments on the first attempt).
2. The desk pulls NDRs into a spreadsheet and phones customers by hand.
3. They reach ≈35%, often after the courier has already marked the shipment for return.
4. Outcomes are typed back into the TMS by hand; there is no shared record of what was said.

**Pain:** slow first contact, low reach, no language matching, manual write-back errors (one vendor double-booked a re-attempt last quarter), and no data on cost or outcome.

## 3. Success metrics

| Metric | Baseline | 4-week pilot target | How we measure it |
|---|---|---|---|
| RTO rate on pilot brands | 31% | **< 24%** | TMS shipment status (`RTO_CONFIRMED`) per brand |
| Re-attempt success | not tracked | **> 70%** | delivered ÷ re-attempts we scheduled |
| Median time to resolve | hours to days | **< 2 hours** | NDR `attempted_at` → outcome written to TMS |
| First contact within 30 min | ≈35% reached at all | **> 95%** | NDR `attempted_at` → first message sent |
| Cost per rescued shipment | n/a | **< ₹10** | LLM tokens × price ÷ rescued shipments |
| Rescued % | n/a | reported daily | (re-attempt + address fix + prepaid) ÷ contacted |

Guard-rail metrics: double-booked re-attempts (must be **0**), messages sent after STOP (must be **0**), discount or refund promises (must be **0**).

## 4. Scope

**In scope for the pilot**
- Poll the TMS NDR feed (the webhook drops events, per Karan), plus webhook as a fast path.
- Chat agent in English, Hinglish (Roman script), Hindi (Devanagari) and Tamil, replying in the customer's own language and script.
- Five NDR reasons → outcomes: new slot, corrected address (pincode checked first), switch to prepaid, RTO when the customer insists, opt-out on STOP.
- Confirm every outcome back to the customer before writing it.
- One reminder if no reply, then hand to the desk.
- Write-back with idempotency keys and reconciliation; per-shipment timeline.
- Ops console: live list, filters, conversation view, human takeover, metrics.
- Eval harness on the 300 sample conversations, and cost per rescue.

**Out of scope (and why)**
- Real WhatsApp Business API: needs Meta approval and templates; a WhatsApp-style web chat proves the flow.
- Payments: the TMS sends the payment link; we only switch the mode.
- Changing the order (items, amount) or handling refunds: brand policy, not ours.
- Voice calls: bonus only, after the core is solid.

## 5. Risks and how we handle them

| Risk | Mitigation |
|---|---|
| **Double re-attempt** if a write is retried (couriers get penalised) | One stable `Idempotency-Key` per NDR + action, reused on every retry. Probing showed the TMS does *not* block a second re-attempt sent with a new key, so the key is the only guard: we never generate a fresh one for the same action. |
| **Lost response** to a write that succeeded | Retry with the same key (TMS replays the first result); if retries run out, re-read the shipment to confirm before telling the customer. |
| TMS is slow and flaky (5xx, 30 req/min, pagination) | Client-side rate limiter under the limit, exponential backoff with jitter, honour `Retry-After`, walk all pages. |
| Wrong date or slot booked | The LLM only extracts; code validates the date window (today to +3 days IST, no Sundays) and confirms with the customer before writing. |
| Unserviceable or mistyped pincode | Check `/v1/pincodes` before writing; reject and ask again (11 of the 300 samples test this). |
| **PII leaking to the AI provider** (Legal) | Phone numbers and digits are masked before any LLM call; customer name and stored address are never sent; most messages are handled by local rules with no LLM call at all. |
| False promises (discounts, refunds, free delivery) | Customer-facing text comes from fixed, reviewed templates per language; the LLM never writes free text to the customer. |
| Messaging after STOP | STOP is detected by code before anything else, calls the TMS opt-out, and blocks all further sends. |
| Abuse, off-topic, "not ordered" | Close politely with the desk's contact; steer back; confirm once, then RTO without arguing. |
| Customer never replies | Exactly one reminder, then hand to the desk (no spam). |

## 6. Open questions for Dellivery

1. Should a "not ordered" case always get one offer of re-attempt (family member ordered) before RTO?
2. What is the desk's contact number to give abusive or stuck customers?
3. Does a prepaid switch also need a re-attempt date, or does the courier retry automatically once paid?
4. Per-brand tone and allowed actions: which brands want to restrict any outcome?
