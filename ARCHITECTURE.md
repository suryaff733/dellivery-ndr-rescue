# Architecture

How Dellivery NDR Rescue works, and why it is built this way. Setup and scores are in the [README](README.md); the client's problem is in the [discovery note](docs/discovery.md).

Three rules shape the design:

1. **The LLM only understands. Code decides and acts.**
2. **Nothing is written to the TMS until the customer says yes.**
3. **Every write can be repeated safely.**

## The flow

```mermaid
flowchart LR
  TMS[(Dellivery TMS)]
  Customer([Customer<br/>chat page or Telegram])
  Desk([NDR desk<br/>ops console])

  subgraph API["API server (Render)"]
    Poller[Poller<br/>reads every page]
    Hook[Webhook<br/>fast path]
    Service[Service<br/>one message at a time per chat]
    Engine[Engine<br/>state machine]
    Rules[Rules<br/>4 languages]
    Mask[Mask numbers<br/>and e-mails]
    Write[Write-back<br/>same key on every retry]
  end

  Gemini[[Gemini<br/>classifier]]
  DB[(Postgres)]

  TMS -- open NDRs --> Poller
  TMS -- ndr.created --> Hook
  Poller --> Service
  Hook --> Service
  Customer <--> Service
  Desk <--> Service
  Service <--> DB
  Service --> Engine
  Engine --> Rules
  Engine -- only if rules can't read it --> Mask --> Gemini
  Engine -- after the customer's yes --> Write --> TMS
```

What happens to one customer message:

```mermaid
sequenceDiagram
  participant C as Customer
  participant S as Service
  participant E as Engine
  participant G as Gemini
  participant T as TMS
  C->>S: "kal shaam ko bhej do"
  S->>S: wait for this chat's turn, load it
  S->>E: message + chat state
  E->>E: rules: re-attempt, tomorrow, evening
  opt rules can't read it, or day/time is missing
    E->>G: masked text
    G-->>E: intent and fields (JSON)
  end
  E->>E: check the date is allowed
  E-->>C: "Tomorrow evening. Is that correct?"
  C->>S: "haan"
  S->>E: message + chat state
  E->>T: book re-attempt (Idempotency-Key)
  T-->>E: OK
  S->>S: save chat, messages and timeline
  S-->>C: "Done. Your delivery is booked."
```

## Conversation states

```mermaid
stateDiagram-v2
  [*] --> awaiting_reply: first message sent
  awaiting_reply --> awaiting_reply: one reminder (30 min)
  awaiting_reply --> handed_off: still silent (60 min more)
  awaiting_reply --> collecting: customer writes
  collecting --> awaiting_confirm: outcome is complete and allowed
  awaiting_confirm --> collecting: "no", or the TMS refuses the value
  awaiting_confirm --> resolved: "yes" and the TMS has it
  awaiting_confirm --> handed_off: TMS write failed
  collecting --> handed_off: 3 unclear messages, or brand doesn't allow it
  handed_off --> collecting: desk hands back
  resolved --> [*]
```

Three moves are left out of the picture because they can start almost anywhere:

- **STOP → `opted_out`**, from any state, even while a person has the chat. The bot and the desk are both blocked from then on, and later NDRs for that shipment are skipped.
- **Abuse → `closed`**, with the desk's contact and no write.
- **Desk takeover → `handed_off`**, and the bot goes silent. When the desk hands back a chat that had an outcome waiting for a yes, it returns to `awaiting_confirm`. Taking over a resolved chat keeps it resolved.

If a customer writes again after a hand-off and nobody has taken over yet, the bot still answers. After `resolved`, it repeats what was booked and writes nothing more.

## Data model

```mermaid
erDiagram
  conversations ||--o{ messages : has
  conversations ||--o{ events : records
  conversations {
    text id PK
    text awb
    text ndr_id
    text brand
    text reason_code
    text language
    text state
    text source "poller, sandbox or eval"
    text tms_key
    jsonb data "full chat state"
  }
  messages {
    bigint id PK
    text conversation_id FK
    text role "customer, agent or human"
    text text
    timestamptz at
  }
  events {
    bigint id PK
    text awb
    text conversation_id
    text type
    jsonb detail
    timestamptz at
  }
```

- **`conversations`** keeps the full state as JSON, so the engine can gain a field without a migration. The columns beside it are the ones we filter on.
- **`events`** is the per-shipment timeline: what was understood and by what (rules or LLM), each write, its key and its result. It is how we explain a wrong booking afterwards.
- **One chat per NDR:** a unique index on `(tms_key, ndr_id)`. Chats started by the test hooks are exempt, because a grader may start the same AWB twice.

## Writing exactly once

The TMS returns errors, and it sometimes applies a write and loses the response. Couriers are penalised for a double re-attempt, and when we probed the sandbox it accepted a second one sent under a new key. So:

1. **The key comes from the content:** a hash of NDR + action + details. A retry, a second "yes" or a restart produces the same key, and the TMS replays its first answer.
2. **Up to 6 attempts** with growing, randomised waits, honouring `Retry-After`. Clear refusals (4xx) are not retried.
3. **If all fail, re-read the shipment.** If it shows the outcome, the write had worked and only the reply was lost.
4. **If it doesn't, tell the truth.** The customer hears that it could not be saved, and the desk gets the chat with the outcome kept.

We tell the customer "done" only after step 1, 2 or 3 confirms it. The eval runs with 15% errors and 20% lost responses, and has 0 double writes.

## Trade-offs

| Choice | Instead of | Why | What it costs |
|---|---|---|---|
| Rules first, Gemini as fallback | LLM for everything | Free, instant, repeatable, and most text never leaves the server. The agent still works if Gemini is down | Rules need upkeep. On new phrasings they manage about half alone (21/40), against 38/40 with Gemini |
| Reviewed templates | Replies written by the LLM | It cannot promise a refund or discount, in any language | Less natural; each new reply is written four times |
| Confirm before every write | Act on the first message | A misread message costs one extra question instead of a wrong delivery | One more message per rescue |
| Poller is the source of truth, webhook is the fast path | Webhook only | The webhook drops events (per the TMS team). The poller finds what it missed | A full sweep of about 2,000 NDRs takes around 3 minutes |
| Webhook body not trusted | Using its data | The endpoint has no signature. We take only the AWB and read the NDR from the TMS | One extra TMS call, capped at 8 a minute |
| One server, in-memory lock per chat | Queue and distributed lock | Simple, and enough for a pilot | Can't run two servers yet |
| Chat state as JSON | A column per field | Quick to change | Harder to query in SQL |
| Login token in a header | Cookie | The console and the API are on different sites, where browsers block cookies | One shared desk login, 12 hours |

**Rate limit:** the TMS allows 30 requests a minute. We stop at 28, and the poller waits 4 seconds between pages, so live chats keep about half.

**Dates** are always IST: today to three days ahead, never Sunday. Code checks this, whatever the customer or the LLM says.

## When something breaks

| Failure | What happens |
|---|---|
| TMS slow or returning errors | Retry with the same key, re-read, then hand to the desk |
| Gemini limited or down | Try a second model at once, then ask the customer again; desk after three tries |
| Database unreachable at start | Runs from memory so the demo still answers. The poller stays off, or a restart would message everyone again |
| Server restarts between the TMS write and our save | The chat still waits for a yes. The next one sends the same key, so nothing is booked twice |
| Mistake in `brands.json` | The server refuses to start, so the previous version stays live |

## Known gaps

- **Opt-out not retried later:** if the TMS is down for every attempt at a STOP, we never message that customer again, but nothing re-sends the opt-out to the TMS. The timeline records it as not confirmed.
- **New details after a failed write:** if a write failed, the re-read failed too, and the customer then picks a different day, that is a new key. If the first write had landed, the shipment would get two bookings.
- **Typed words can reach Gemini:** numbers and e-mails are masked, but a name or street typed in a message the rules can't read is sent.
- **City from the pincode is approximate:** the TMS doesn't say where a pincode is, so the first three digits are matched to about 40 large cities, and the agent asks if the area is new to it. Suburbs can get the big city's name (Thane shows as Mumbai). The customer sees the city before saying yes and can correct it.
- **TMS keys are stored unencrypted** in the database, including keys passed to the test hooks.
- **The test chats are not real customers.** Accuracy on live traffic is unknown.

## Before real production

1. Close the first two gaps: keep unfinished writes in a table and retry them, and re-read the shipment before writing changed details.
2. Move the per-chat lock and the rate limiter into Postgres or Redis, so more than one server can run.
3. Connect the WhatsApp Business API, with approved templates for the first message and reminder.
4. Give each desk agent their own login, so takeovers show who did what.
5. Encrypt stored keys, and set how long chats are kept (Legal).
6. Have native speakers review the Hindi and Tamil replies, and grow the test set from real chats.
7. Alert on failed writes, unconfirmed opt-outs and a poller that has stopped.
